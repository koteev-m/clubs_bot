import { useEffect, useRef, useState } from 'react';
import { commandKey } from '../../shared/api/commandKey';
import { FilePickerInput, fileUploadPaused, useFileUploadReady } from '../../shared/ui/FilePickerInput';
import { maxShowcaseBytes } from './clubShowcase.types';
import { useClubRequestScope } from './clubRequestScope';
import { errorMessage, onboardingRequest, OnboardingError } from './onboarding.api';
import { prepareShowcaseImage } from './showcaseImagePreparation';

type DraftPhoto = { key: string; file: File; prepared?: File; id?: string; error?: string };
const limit = 5;
const photoId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const photoErrors: Record<string, string> = {
  invalid_showcase_image: 'Не удалось прочитать фотографию. Выберите другой файл.',
  unsupported_media_type: 'Поддерживаются только JPEG и PNG.',
  payload_too_large: 'Фотография превышает допустимый размер.',
  task_photo_limit: 'Достигнут лимит фотографий или черновиков.',
  showcase_busy: 'Обработчик фото занят. Повторите загрузку.',
};

export function useStaffTaskPhotos(credential: string, path: string | undefined, version: string | undefined) {
  const scope = useClubRequestScope();
  const uploadReady = useFileUploadReady();
  const [items, setItems] = useState<DraftPhoto[]>([]);
  const [waiting, setWaiting] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const changing = useRef(false);
  const lifetime = useRef(new AbortController());
  useEffect(() => {
    const abort = new AbortController();
    lifetime.current = abort;
    changing.current = false;
    setBusy(false);
    setItems([]);
    setWaiting(0);
    setError('');
    return () => abort.abort();
  }, [credential, path]);

  function operation() {
    if (!path || changing.current) return;
    changing.current = true;
    setBusy(true);
    setError('');
    const abort = lifetime.current;
    const ticket = scope?.capture(credential, path);
    const untrack = scope?.track(ticket, () => abort.abort());
    const current = () => !abort.signal.aborted && (!scope || scope.current(ticket));
    return { signal: abort.signal, current, finish: () => {
      untrack?.();
      if (current()) { changing.current = false; setBusy(false); }
    } };
  }

  async function upload(queue: DraftPhoto[]) {
    const action = operation();
    if (!action || !path) return;
    try {
      for (const item of queue) {
        try {
          const prepared = item.prepared ?? await prepareShowcaseImage(item.file, false);
          if (!action.current()) return;
          if (prepared.size > maxShowcaseBytes) throw new Error('Файл превышает 1,75 МиБ.');
          setItems(previous => previous.map(photo => photo.key === item.key ? { ...photo, prepared } : photo));
          if (!uploadReady()) {
            setItems(previous => previous.map(photo => photo.key === item.key ? { ...photo, error: fileUploadPaused } : photo));
            continue;
          }
          const body = new FormData();
          body.append('file', prepared);
          const result = await onboardingRequest<{photo: string}>(credential, path + '/photos', {
            body, key: item.key, signal: action.signal, isCurrent: action.current,
          });
          if (!action.current()) return;
          if (!result || !photoId.test(result.photo)) throw new OnboardingError(502, 'invalid_response');
          setItems(previous => previous.map(photo => photo.key === item.key
            ? { ...photo, id: result.photo, error: undefined } : photo));
        } catch (failure) {
          if (!action.current()) return;
          const message = failure instanceof OnboardingError
            ? photoErrors[failure.code] ?? errorMessage(failure)
            : failure instanceof Error ? failure.message : 'Не удалось загрузить фото.';
          setItems(previous => previous.map(photo => photo.key === item.key
            ? { ...photo, error: message } : photo));
        }
      }
    } finally { action.finish(); }
  }

  function choose(files: File[]) {
    if (changing.current) return;
    if (items.length + files.length > limit) { setError('Можно приложить до пяти фотографий.'); return; }
    if (files.some(file => !['image/jpeg', 'image/png'].includes(file.type))) {
      setError('Выберите фотографии JPEG или PNG.'); return;
    }
    const next = files.map(file => ({ key: commandKey(), file }));
    setItems(previous => [...previous, ...next]);
    void upload(next);
  }

  async function remove(item: DraftPhoto) {
    if (changing.current) return;
    if (!item.id) { setItems(previous => previous.filter(photo => photo.key !== item.key)); return; }
    const action = operation();
    if (!action || !path || !version) return;
    try {
      await onboardingRequest(credential, path, {
        body: { action: 'discard_photo', expectedVersion: version, photo: item.id },
        key: commandKey(), signal: action.signal, isCurrent: action.current,
      });
      if (action.current()) setItems(previous => previous.filter(photo => photo.key !== item.key));
    } catch (failure) {
      if (action.current()) setError(errorMessage(failure));
    } finally { action.finish(); }
  }

  return {
    items, busy, error, waiting, setWaiting, choose, remove, retry: (item: DraftPhoto) => upload([item]),
    ids: items.flatMap(item => item.id ? [item.id] : []),
    awaiting: waiting > 0 || items.some(item => !item.id),
    clear: () => { setItems([]); setWaiting(0); },
  };
}

export function TaskPhotoPicker({ draft, disabled }: { draft: ReturnType<typeof useStaffTaskPhotos>; disabled: boolean }) {
  return <fieldset className="task-photo-picker" disabled={disabled || draft.busy}>
    <legend>Фотографии <small>необязательно</small></legend>
    <p className="po-muted">До 5 фото JPEG или PNG. Исходник до 32 МиБ, после подготовки до 1,75 МиБ.</p>
    <label className="ob-button task-photo-input">Добавить фотографии
      <FilePickerInput aria-label="Добавить фотографии" accept="image/jpeg,image/png" multiple
        disabled={draft.items.length >= limit} onFiles={draft.choose} onFilesWaiting={draft.setWaiting} />
    </label>
    {draft.waiting > 0 && <p role="status">Ожидаем восстановления рабочей сессии для загрузки фото.</p>}
    {draft.busy && <p role="status" aria-busy="true">Подготавливаем и загружаем фотографии…</p>}
    {draft.error && <p role="alert">{draft.error}</p>}
    <ol className="task-photos">
      {draft.items.map((item, index) => <li key={item.key}>
        {item.prepared && <LocalPhoto file={item.prepared} alt={`Фото ${index + 1}`} />}
        {item.id ? <span>Загружено</span> : item.error && <span role="alert">{item.error}</span>}
        {item.error && <button type="button" className="ob-button" onClick={() => void draft.retry(item)}>Повторить</button>}
        <button type="button" className="ob-button" onClick={() => void draft.remove(item)}>Убрать фото {index + 1}</button>
      </li>)}
    </ol>
    {draft.awaiting && !draft.busy && !draft.waiting && <p>Повторите загрузку или уберите незагруженное фото.</p>}
  </fieldset>;
}

function LocalPhoto({ file, alt }: { file: File; alt: string }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return url ? <img src={url} alt={alt} /> : null;
}

export function StaffTaskPhoto({ credential, path, index }: { credential: string; path: string; index: number }) {
  const scope = useClubRequestScope();
  const [shown, setShown] = useState<{url: string; credential: string; path: string}>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const active = useRef<AbortController>();
  useEffect(() => () => active.current?.abort(), [credential, path]);
  useEffect(() => {
    if (shown) return () => URL.revokeObjectURL(shown.url);
  }, [shown]);
  async function show() {
    active.current?.abort();
    const abort = new AbortController();
    active.current = abort;
    const ticket = scope?.capture(credential, path);
    const untrack = scope?.track(ticket, () => abort.abort());
    const current = () => !abort.signal.aborted && (!scope || scope.current(ticket));
    setLoading(true);
    setError('');
    try {
      const photo = await onboardingRequest<Blob>(credential, path, { responseType: 'blob', redirect: 'error', signal: abort.signal, isCurrent: current });
      if (!current()) return;
      if (photo.type !== 'image/jpeg') throw new Error('Фотография недоступна.');
      setShown({ url: URL.createObjectURL(photo), credential, path });
    } catch {
      if (current()) setError('Фотография недоступна. Проверьте назначение или повторите загрузку.');
    } finally {
      untrack?.();
      if (current()) setLoading(false);
    }
  }
  return <li>
    {shown?.credential === credential && shown.path === path
      ? <img src={shown.url} alt={`Фото отчёта ${index + 1}`} />
      : <button type="button" className="ob-button" disabled={loading} onClick={() => void show()}>Открыть фото {index + 1}</button>}
    {error && <span role="alert">{error}</span>}
  </li>;
}
