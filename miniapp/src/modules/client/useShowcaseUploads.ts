import { useEffect, useRef, useState } from 'react';
import { commandKey } from '../../shared/api/commandKey';
import { useFileUploadReady } from '../../shared/ui/FilePickerInput';
import { showcaseErrorMessage, validShowcaseUpload, type ShowcaseUpload } from './clubShowcase.types';
import { authorityLost, errorMessage, OnboardingError, onboardingRequest } from './onboarding.api';
import { useClubRequestScope } from './clubRequestScope';
import { prepareShowcaseImage } from './showcaseImagePreparation';

export type UploadTarget = 'logo' | 'cover' | 'poster' | 'photos';
type Status = 'queued' | 'preparing' | 'uploading' | 'waiting' | 'paused' | 'unknown' | 'error' | 'success' | 'skipped';
export interface UploadResult { id: string; target: UploadTarget; name: string; status: Status; detail?: string }
interface Job { id: string; target: UploadTarget; file: File; prepared?: File; unknown?: boolean; waitingForConnection?: boolean }
const busyRetryDelays = [800, 1_600];
export const pendingShowcaseUpload = (status: Status) => !['error', 'success', 'skipped'].includes(status);

function waitForRetry(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      window.clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = window.setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}

export function useShowcaseUploads(credential: string, path: string, busy: boolean, accept: (target: UploadTarget, asset: ShowcaseUpload) => void) {
  const scope = useClubRequestScope();
  const ready = useFileUploadReady();
  const jobs = useRef<Job[]>([]);
  const controller = useRef<AbortController>();
  const currentInput = useRef({ busy, ready });
  currentInput.current = { busy, ready };
  const resumeWhenConnected = useRef<() => void>();
  const [items, setItems] = useState<UploadResult[]>([]);
  const [active, setActive] = useState(false);
  const uploadPath = path + '/upload';
  useEffect(() => () => {
    controller.current?.abort();
    jobs.current = [];
  }, []);
  useEffect(() => {
    const resume = () => resumeWhenConnected.current?.();
    window.addEventListener('online', resume);
    window.addEventListener('client-session-resumed', resume);
    return () => {
      window.removeEventListener('online', resume);
      window.removeEventListener('client-session-resumed', resume);
    };
  }, []);
  useEffect(() => { resumeWhenConnected.current?.(); }, [busy, ready]);

  function mark(id: string, status: Status, detail?: string) {
    setItems((previous) => previous.map((item) => item.id === id ? { ...item, status, detail } : item));
  }

  const connected = () => !currentInput.current.busy && currentInput.current.ready() && navigator.onLine !== false;

  async function work(retryUnknown = false) {
    if (controller.current || !jobs.current.length) return;
    if (jobs.current[0].unknown && !retryUnknown) return;
    const operation = new AbortController();
    controller.current = operation;
    const ticket = scope?.capture(credential, uploadPath);
    const current = () => !operation.signal.aborted && (!scope || scope.current(ticket));
    const untrack = scope?.track(ticket, () => operation.abort());
    let busyReplies = 0;
    setActive(true);
    try {
      while (current() && jobs.current.length) {
        const job = jobs.current[0];
        job.waitingForConnection = false;
        let sent = false;
        try {
          if (!job.prepared && connected()) {
            mark(job.id, 'preparing');
            job.prepared = await prepareShowcaseImage(job.file, job.target === 'poster', true);
          }
          if (!current()) break;
          if (!connected() || !job.prepared) {
            job.waitingForConnection = !job.unknown;
            mark(job.id, job.unknown ? 'unknown' : 'paused', 'Ожидаем восстановления связи и доступа.');
            break;
          }
          const body = new FormData();
          body.set('file', job.prepared);
          mark(job.id, 'uploading');
          sent = true;
          const asset = await onboardingRequest<ShowcaseUpload>(credential, uploadPath, {
            body, key: job.id, signal: operation.signal, isCurrent: current, timeoutMs: 60_000,
          });
          if (!current()) break;
          if (!validShowcaseUpload(asset, path)) throw new OnboardingError(502, 'invalid_response');
          accept(job.target, asset);
          mark(job.id, 'success');
          jobs.current.shift();
          busyReplies = 0;
        } catch (error) {
          if (!current()) break;
          if (authorityLost(error)) {
            scope?.reject(ticket, error, uploadPath, 'POST');
            mark(job.id, 'error', errorMessage(error));
            jobs.current = [];
            setItems((previous) => previous.map((item) => pendingShowcaseUpload(item.status)
              ? { ...item, status: 'error', detail: errorMessage(error) } : item));
            break;
          }
          if (error instanceof OnboardingError && error.code === 'session_restoring') {
            job.waitingForConnection = !job.unknown;
            mark(job.id, job.unknown ? 'unknown' : 'paused');
            break;
          }
          // The server reports this before reading or storing the file. Keep the
          // original key, including when an earlier response was already lost.
          if (error instanceof OnboardingError && error.status === 503 && error.code === 'showcase_busy') {
            const delay = busyRetryDelays[busyReplies++];
            if (delay === undefined) {
              mark(job.id, job.unknown ? 'unknown' : 'paused', 'Сервер занят обработкой изображений. Продолжите загрузку чуть позже.');
              break;
            }
            mark(job.id, 'waiting', 'Сервер занят. Повторим отправку автоматически.');
            await waitForRetry(delay, operation.signal);
            continue;
          }
          // A quota rejection is issued after the server checks for this upload's receipt.
          const quotaRejected = error instanceof OnboardingError &&
            error.status === 409 && error.code === 'showcase_quota_exceeded';
          if (!quotaRejected &&
              (job.unknown || (sent && error instanceof OnboardingError && (error.status === 0 || error.status >= 500)))) {
            job.unknown = true;
            mark(job.id, 'unknown', showcaseErrorMessage(error));
            break;
          }
          mark(job.id, 'error', showcaseErrorMessage(error) ?? (error instanceof OnboardingError
            ? errorMessage(error) : error instanceof Error ? error.message : 'Не удалось подготовить файл.'));
          jobs.current.shift();
          busyReplies = 0;
        }
      }
    } finally {
      untrack?.();
      if (controller.current === operation) {
        controller.current = undefined;
        setActive(false);
      }
    }
  }

  resumeWhenConnected.current = () => {
    if (jobs.current[0]?.waitingForConnection && connected()) void work();
  };

  function enqueue(target: UploadTarget, files: File[], free: number) {
    const available = Math.max(0, free - jobs.current.filter((job) => job.target === target).length);
    const results = files.map((file, index): UploadResult => {
      const id = commandKey();
      const status = index < available ? 'queued' : 'skipped';
      if (status === 'queued') jobs.current.push({ id, target, file });
      return { id, target, name: file.name, status };
    });
    setItems((previous) => [...previous.filter((item) => item.target !== target || pendingShowcaseUpload(item.status)), ...results]);
    void work();
  }

  function cancelWaiting() {
    if (controller.current || jobs.current[0]?.unknown) return;
    jobs.current = [];
    setItems((previous) => previous.map((item) => pendingShowcaseUpload(item.status)
      ? { ...item, status: 'skipped', detail: 'Вы остановили загрузку до отправки.' } : item));
  }

  function stopWaiting(id: string) {
    const job = jobs.current[0];
    if (job?.id !== id || !controller.current || !items.some((item) => item.id === id && item.status === 'uploading')) return;
    job.unknown = true;
    mark(id, 'unknown');
    controller.current.abort();
  }

  return {
    items, active, blocked: items.some((item) => pendingShowcaseUpload(item.status)),
    hasPending: () => jobs.current.length > 0,
    enqueue, cancelWaiting, stopWaiting, resume: work,
  };
}
