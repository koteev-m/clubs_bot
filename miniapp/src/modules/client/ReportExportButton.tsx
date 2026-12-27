import { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { useClubRequestScope } from './clubRequestScope';
import { assertClientSession, onboardingRequest, OnboardingError } from './onboarding.api';

type ExportProps = {
  credential: string;
  path: string;
  filters?: object;
  version?: string;
  filename: string;
  description: string;
  refresh: () => void;
  onInvalidated?: () => void;
};

export default function ReportExportButton(props: ExportProps) {
  if (!props.version || !/^[0-9a-f]{64}$/.test(props.version)) return null;
  return <ReportExport key={props.path + ':' + props.version} {...props} />;
}

function ReportExport({ credential, path, filters, version, filename, description, refresh, onInvalidated }: ExportProps) {
  const scope = useClubRequestScope();
  const active = useRef<AbortController>();
  const [pending, setPending] = useState(false);
  const [prepared, setPrepared] = useState<{ blob: Blob; credential: string; current: () => boolean }>();
  const blob = prepared?.credential === credential && prepared.current() ? prepared.blob : undefined;
  const [error, setError] = useState<'changed' | 'access' | 'request' | 'save'>();
  useEffect(() => {
    setPrepared(undefined);
    setError(undefined);
    setPending(false);
    return () => active.current?.abort();
  }, [credential, scope]);

  async function prepare() {
    if (active.current || error === 'changed' || error === 'access') return;
    const controller = new AbortController();
    const ticket = scope?.capture(credential, path);
    const current = () => !controller.signal.aborted && (!scope || scope.current(ticket));
    const untrack = scope?.track(ticket, () => controller.abort());
    active.current = controller;
    setPending(true);
    setPrepared(undefined);
    setError(undefined);
    try {
      const result = await onboardingRequest<Blob>(credential, path, {
        body: { ...filters, exportVersion: version },
        signal: controller.signal,
        isCurrent: current,
        responseType: 'blob',
        redirect: 'error',
      });
      if (!current()) return;
      if (!/^text\/csv(?:;|$)/i.test(result.type) || result.size === 0) {
        throw new OnboardingError(502, 'invalid_response');
      }
      setPrepared({ blob: result, credential, current });
    } catch (failure) {
      if (current()) {
        const status = failure instanceof OnboardingError ? failure.status : 0;
        setError(status === 409 ? 'changed' : [401, 403, 404].includes(status) ? 'access' : 'request');
        if ([401, 403, 404, 409].includes(status)) onInvalidated?.();
      }
    } finally {
      if (active.current === controller) active.current = undefined;
      if (current()) setPending(false);
      untrack?.();
    }
  }

  async function save() {
    if (!blob || !prepared?.current()) return;
    if (error === 'access') return;
    try {
      assertClientSession(credential);
    } catch {
      setPrepared(undefined);
      setError('access');
      return;
    }
    const file = new File([blob], filename, { type: blob.type });
    if (typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
      } catch (failure) {
        if (!(failure instanceof DOMException && failure.name === 'AbortError')) setError('save');
      }
      return;
    }
    download();
  }

  function download() {
    if (!blob || !prepared?.current()) return;
    try {
      assertClientSession(credential);
    } catch {
      setPrepared(undefined);
      setError('access');
      return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.rel = 'noreferrer';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  }

  return (
    <div className="period-finance-block">
      <p className="po-muted">{description}</p>
      {!blob && (
        <button type="button" className="ob-button" onClick={prepare} disabled={pending || error === 'changed' || error === 'access'}>
          <Download size={16} aria-hidden="true" /> {pending ? 'Формируем CSV…' : 'Подготовить CSV'}
        </button>
      )}
      {blob && (
        <button type="button" className="ob-button" onClick={save}>
          <Download size={16} aria-hidden="true" /> Сохранить CSV
        </button>
      )}
      {error === 'changed' && (
        <>
          <p role="status">Данные изменились. Обновите отчёт и заново проверьте показатели перед выгрузкой.</p>
          <button type="button" className="ob-button" onClick={refresh}>Обновить отчёт</button>
        </>
      )}
      {error === 'access' && <p role="status">Выгрузка недоступна для текущего назначения.</p>}
      {error === 'request' && <p role="status">Не удалось получить CSV. Повторите попытку.</p>}
      {error === 'save' && <button type="button" className="ob-button" onClick={download}>Скачать через браузер</button>}
    </div>
  );
}
