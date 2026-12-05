import { useEffect, useRef, useState } from 'react';
import { commandKey } from '../../shared/api/commandKey';
import { useFileUploadReady } from '../../shared/ui/FilePickerInput';
import { showcaseErrorMessage, validShowcaseUpload, type ShowcaseUpload } from './clubShowcase.types';
import { authorityLost, errorMessage, OnboardingError, onboardingRequest } from './onboarding.api';
import { useClubRequestScope } from './clubRequestScope';
import { prepareShowcaseImage } from './showcaseImagePreparation';

export type UploadTarget = 'logo' | 'cover' | 'poster' | 'photos';
type Status = 'queued' | 'preparing' | 'uploading' | 'paused' | 'unknown' | 'error' | 'success' | 'skipped';
export interface UploadResult { id: string; target: UploadTarget; name: string; status: Status; detail?: string }
interface Job { id: string; target: UploadTarget; file: File; prepared?: File; unknown?: boolean }
const live = (status: Status) => ['queued', 'preparing', 'uploading', 'paused', 'unknown'].includes(status);

export function useShowcaseUploads(credential: string, path: string, busy: boolean, accept: (target: UploadTarget, asset: ShowcaseUpload) => void) {
  const scope = useClubRequestScope();
  const ready = useFileUploadReady();
  const jobs = useRef<Job[]>([]);
  const controller = useRef<AbortController>();
  const [items, setItems] = useState<UploadResult[]>([]);
  const [active, setActive] = useState(false);
  const uploadPath = path + '/upload';
  useEffect(() => () => {
    controller.current?.abort();
    jobs.current = [];
  }, []);

  function mark(id: string, status: Status, detail?: string) {
    setItems((previous) => previous.map((item) => item.id === id ? { ...item, status, detail } : item));
  }

  async function work(retryUnknown = false) {
    if (controller.current || !jobs.current.length) return;
    if (jobs.current[0].unknown && !retryUnknown) return;
    const operation = new AbortController();
    controller.current = operation;
    const ticket = scope?.capture(credential, uploadPath);
    const current = () => !operation.signal.aborted && (!scope || scope.current(ticket));
    const untrack = scope?.track(ticket, () => operation.abort());
    const connected = () => !busy && ready() && navigator.onLine !== false;
    setActive(true);
    try {
      while (current() && jobs.current.length) {
        const job = jobs.current[0];
        let sent = false;
        try {
          if (!job.prepared && connected()) {
            mark(job.id, 'preparing');
            job.prepared = await prepareShowcaseImage(job.file, job.target === 'poster');
          }
          if (!current()) break;
          if (!connected() || !job.prepared) {
            mark(job.id, job.unknown ? 'unknown' : 'paused', 'Дождитесь восстановления связи и доступа, затем продолжите.');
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
        } catch (error) {
          if (!current()) break;
          if (authorityLost(error)) {
            scope?.reject(ticket, error, uploadPath, 'POST');
            mark(job.id, 'error', errorMessage(error));
            jobs.current = [];
            setItems((previous) => previous.map((item) => live(item.status)
              ? { ...item, status: 'error', detail: errorMessage(error) } : item));
            break;
          }
          if (error instanceof OnboardingError && error.code === 'session_restoring') {
            mark(job.id, job.unknown ? 'unknown' : 'paused');
            break;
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

  function enqueue(target: UploadTarget, files: File[], free: number) {
    const available = Math.max(0, free - jobs.current.filter((job) => job.target === target).length);
    const results = files.map((file, index): UploadResult => {
      const id = commandKey();
      const status = index < available ? 'queued' : 'skipped';
      if (status === 'queued') jobs.current.push({ id, target, file });
      return { id, target, name: file.name, status };
    });
    setItems((previous) => [...previous.filter((item) => item.target !== target || live(item.status)), ...results]);
    void work();
  }

  function cancelWaiting() {
    if (controller.current || jobs.current[0]?.unknown) return;
    jobs.current = [];
    setItems((previous) => previous.map((item) => live(item.status)
      ? { ...item, status: 'skipped', detail: 'Вы остановили загрузку до отправки.' } : item));
  }

  function stopWaiting(id: string) {
    const job = jobs.current[0];
    if (job?.id !== id || !controller.current || !items.some((item) => item.id === id && item.status === 'uploading')) return;
    job.unknown = true;
    mark(id, 'unknown');
    controller.current.abort();
  }

  return { items, active, blocked: items.some((item) => live(item.status)), enqueue, cancelWaiting, stopWaiting, resume: work };
}
