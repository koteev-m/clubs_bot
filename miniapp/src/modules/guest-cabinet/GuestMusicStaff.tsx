import { useContext, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Plus } from 'lucide-react';
import { FilePickerSession, fileUploadPaused } from '../../shared/ui/FilePickerInput';
import { errorStatus, guestApi, guestError } from './guest-api';
import { musicPath, ReleaseCard, type MusicContext, type MusicWorkspace, type Release } from './GuestMusic';
import { MusicDraftForm, MusicPicker, type Change } from './MusicDraftForm';
import { findStaffRelease, mediaError, mediaProblem, uploadMedia, type MediaKind } from './musicUpload';

type StaffMusicContext = MusicContext & {
  openNews?: (release: Release, trigger: HTMLButtonElement) => void;
  reportPending?: (pending: boolean) => void;
  reportEditing?: (active: boolean) => void;
  reportDirty?: (dirty: boolean) => void;
};

export function GuestMusicStaff(props: StaffMusicContext) {
  return <MusicWorkspaceView key={props.clubId + '/' + props.credential} {...props} />;
}

const accessLost = (error: unknown) => [401, 403, 404].includes(errorStatus(error) ?? 0);

function MusicWorkspaceView({ clubId, credential, openNews, reportPending, reportDirty, reportEditing }: StaffMusicContext) {
  const [workspace, setWorkspace] = useState<MusicWorkspace>();
  const [cursor, setCursor] = useState<string | null>(null);
  const [attempt, retry] = useState(0);
  const [selected, select] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(true);
  const [readFailed, setReadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [newDraft, showForm] = useState(false);
  const session = useContext(FilePickerSession);
  const active = useRef<AbortController>();
  const reading = useRef<AbortController>();
  const refreshAfterWrite = useRef(false);
  const mounted = useRef(false);
  const base = musicPath(clubId) + '/staff';
  const request = guestApi(credential);

  useEffect(() => {
    mounted.current = true;
    function pause() {
      reading.current?.abort();
      active.current?.abort();
      setLoading(true);
    }
    function resume() {
      if (document.hidden) pause();
      else { setLoading(true); retry(n => n + 1); }
    }
    function restored(event: PageTransitionEvent) { if (event.persisted) resume(); }
    window.addEventListener('pageshow', restored);
    window.addEventListener('pagehide', pause);
    document.addEventListener('visibilitychange', resume);
    return () => {
      mounted.current = false;
      active.current?.abort();
      window.removeEventListener('pageshow', restored);
      window.removeEventListener('pagehide', pause);
      document.removeEventListener('visibilitychange', resume);
    };
  }, []);

  useEffect(() => {
    if (!session.ready) {
      setLoading(true);
      active.current?.abort();
      return;
    }
    if (document.hidden) return;
    if (active.current) {
      refreshAfterWrite.current = true;
      return;
    }
    const controller = new AbortController();
    reading.current = controller;
    setLoading(true);
    setError('');
    void guestApi(credential)<MusicWorkspace>(base + (cursor ? '?before=' + cursor : ''), { signal: controller.signal })
      .then(value => {
        if (controller.signal.aborted) return;
        if (!value.upload) showForm(false);
        setReadFailed(false);
        setWorkspace(value);
      })
      .catch(reason => {
        if (controller.signal.aborted) return;
        select('');
        setReadFailed(true);
        setError(guestError(reason));
        if (accessLost(reason)) {
          setWorkspace(undefined);
          showForm(false);
          setNotice('');
        }
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [base, credential, cursor, attempt, session.ready]);

  useEffect(() => {
    reportEditing?.(newDraft);
    return () => reportEditing?.(false);
  }, [newDraft, reportEditing]);

  useEffect(() => {
    reportPending?.(busy);
    return () => reportPending?.(false);
  }, [busy, reportPending]);

  const blocked = busy || loading || readFailed || !session.ready;
  const change: Change = async (action, failed) => {
    if (blocked || active.current) return;
    if (!session.isCurrent() || document.hidden) { setError(fileUploadPaused); return; }
    const controller = new AbortController();
    reading.current?.abort();
    active.current = controller;
    setBusy(true); setError(''); setNotice('');
    try {
      await action(controller.signal);
    } catch (reason) {
      if (!mounted.current) return;
      if (accessLost(reason)) {
        setWorkspace(undefined);
        showForm(false);
        setError('Доступ к музыке изменился. Обновите медиатеку.');
      } else if (failed) failed(reason);
      else setError(errorStatus(reason) === 409 ? 'Материал изменился. Обновите список и проверьте текущую версию.' :
        controller.signal.aborted ? 'Действие прервано. Проверьте состояние материала.' : guestError(reason));
    } finally {
      active.current = undefined;
      if (mounted.current) {
        setBusy(false);
        if (refreshAfterWrite.current) {
          refreshAfterWrite.current = false;
          retry(n => n + 1);
        }
      }
    }
  };

  function updated(release: Release) {
    setWorkspace(current => current && ({
      ...current, catalogue: { ...current.catalogue, items: current.catalogue.items.map(it => it.id === release.id ? release : it) },
    }));
  }
  function close(release?: Release, message = '', before: string | null = null) {
    showForm(false);
    setNotice(message);
    setSaved(!!release);
    if (release) {
      setWorkspace(previous => previous && ({
        ...previous, catalogue: { ...previous.catalogue, items: [release, ...previous.catalogue.items.filter(it => it.id !== release.id)] },
      }));
    }
    if (release || message) { setCursor(before); retry(n => n + 1); }
  }

  // FilePickerInput retains a native selection until the refreshed workspace
  // confirms access. A different revision or account remounts its editor.
  return <FilePickerSession.Provider value={{ ready: !blocked, isCurrent: session.isCurrent }}>
    <section className="gc-music-staff">
      {loading && <p role="status">Загружаем материалы…</p>}
      {error && <p role="alert" className="gc-media-alert">{error} <button type="button" className="gc-link"
        disabled={busy || loading} onClick={() => retry(n => n + 1)}>Обновить</button></p>}
      {workspace && (workspace.upload && newDraft ?
        <MusicDraftForm clubId={clubId} credential={credential} workspace={workspace} busy={blocked}
          change={change} reportDirty={reportDirty} close={close} refreshed={setWorkspace} /> :
        <>
          <div className="gc-library-label">
            <h2>Медиатека</h2>
            <span>{workspace.upload && workspace.publish ? 'Подготовка и публикация'
              : workspace.upload ? 'Только подготовка' : workspace.publish ? 'Только публикация' : 'Просмотр'}</span>
          </div>
          {workspace.upload && <button type="button" className="gc-primary gc-music-add" disabled={blocked}
            onClick={() => { setError(''); setNotice(''); select(''); showForm(true); }}>
            <Plus size={18} aria-hidden />Добавить трек или DJ-сет
          </button>}
          {notice && <div role="status" className="gc-music-notice">{saved && <CheckCircle2 size={18} aria-hidden />}{notice}</div>}
          {!loading && !readFailed && !workspace.catalogue.items.length && <p>В клубной медиатеке пока нет материалов.</p>}
          <div hidden={readFailed}>{workspace.catalogue.items.map(item => <ReleaseCard key={item.id} item={item} base={base} credential={credential}
            selected={selected === item.id} listen={() => select(item.id)}>
            <MusicReleaseEditor key={item.id + '/' + item.revision + '/' + workspace.upload + '/' + workspace.publish}
              item={item} workspace={workspace} busy={blocked}
              upload={(kind, file, failed, retrying) => change(async signal => {
                if (retrying) {
                  const { page, found, before } = await findStaffRelease(request, base, item.id, signal);
                  if (signal.aborted) return;
                  if (!page.upload || !found || found.revision !== item.revision || found.published) {
                    setCursor(before);
                    setWorkspace(page);
                    setSaved(false);
                    setNotice('Материал изменился. Проверьте сохранённые файлы.');
                    return;
                  }
                }
                if (!session.isCurrent() || document.hidden) { setError(fileUploadPaused); return; }
                const result = await uploadMedia(base, credential, item, kind, file, signal);
                if (!signal.aborted) updated(result);
              }, failed)}
              refresh={() => retry(n => n + 1)}
              publish={confirmed => change(async signal => {
                const saved = await request<Release>(base + '/' + item.id + '/publication', {
                  method: 'POST', data: { revision: item.revision, publish: !item.published, rightsConfirmed: confirmed }, signal,
                });
                if (!signal.aborted) updated(saved);
              })} />
            {workspace.publish && item.published && openNews && <button className="gc-secondary" type="button"
              disabled={blocked} onClick={event => { select(''); openNews(item, event.currentTarget); }}>
              К предпросмотру новости
            </button>}
          </ReleaseCard>)}</div>
          {workspace.catalogue.next && <button className="gc-secondary" disabled={blocked}
            onClick={() => setCursor(workspace.catalogue.next)}>Следующие материалы</button>}
          {cursor && <button className="gc-link" disabled={blocked} onClick={() => setCursor(null)}>К новым материалам</button>}
        </>)}
    </section>
  </FilePickerSession.Provider>;
}

function MusicReleaseEditor({ item, workspace, busy, upload, publish, refresh }: {
  item: Release; workspace: MusicWorkspace; busy: boolean;
  upload: (kind: MediaKind, file: File, failed: (reason: unknown) => void, retrying: boolean) => Promise<void>;
  publish: (confirmed: boolean) => Promise<void>; refresh: () => void;
}) {
  const [inspecting, setInspecting] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [failure, setFailure] = useState<{ message: string; retry?: () => void; conflict?: boolean }>();
  const [pending, setPending] = useState('');
  async function replace(kind: MediaKind, file: File, retrying = false) {
    setConfirmed(false);
    const problem = mediaProblem(kind, file);
    if (problem) { setFailure({ message: problem }); return; }
    setFailure(undefined);
    setPending(file.name);
    await upload(kind, file, reason => {
      const status = errorStatus(reason);
      if (status === 409) setFailure({ message: 'Версия изменилась. Сверьте файлы в медиатеке.', retry: refresh, conflict: true });
      else setFailure({ message: mediaError(kind, reason), retry: !status || status >= 500 ? () => void replace(kind, file, true) : undefined });
    }, retrying);
    setPending('');
  }
  return <div className="gc-music-actions">
    <div className="gc-release-state" data-live={item.published}>
      <strong>{item.published ? 'Опубликовано' : 'Черновик'}</strong>
      <span>Версия {item.revision}</span>
      <small>{item.published ? 'На витрине клуба' : [
        item.hasAudio ? 'Аудио сохранено' : 'Нет аудио',
        item.hasCover ? 'Обложка сохранена' : 'Нет обложки',
      ].join(' · ')}</small>
    </div>
    {workspace.upload && !item.published && <>
      {(!item.hasAudio || !item.hasCover) && <small className="gc-muted">Выберите недостающие файлы заново на устройстве.</small>}
      <MusicPicker kind="audio" label={item.hasAudio ? 'Заменить аудио' : 'Добавить аудио'} disabled={busy || inspecting}
        pick={file => void replace('audio', file)} />
      <MusicPicker kind="cover" label={item.hasCover ? 'Заменить обложку' : 'Добавить обложку'} disabled={busy}
        inspecting={setInspecting} reject={message => {
          setConfirmed(false);
          setFailure({ message });
        }} pick={file => void replace('cover', file)} />
      {pending && <div role="status" className="gc-upload-progress">Загружаем {pending}…</div>}
      {failure && <div role="alert" className="gc-media-alert">{failure.message}
        {failure.retry && <button type="button" className="gc-link" disabled={busy} onClick={failure.retry}>
          {failure.conflict ? 'Обновить' : 'Повторить'}
        </button>}
        {!failure.retry && <button type="button" className="gc-link" disabled={busy} onClick={() => setFailure(undefined)}>Оставить сохранённые файлы</button>}
      </div>}
    </>}
    {workspace.publish && (item.published ?
      <button className="gc-secondary" disabled={busy} onClick={() => void publish(false)}>Снять с публикации</button> :
      item.hasAudio && item.hasCover ? <>
        <label className="gc-music-rights"><input type="checkbox" disabled={busy || inspecting || Boolean(failure)} checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
          Подтверждаю права клуба на публикацию аудио и обложки.</label>
        <button disabled={busy || inspecting || !!failure || !confirmed} className="gc-primary" onClick={() => void publish(confirmed)}>Опубликовать</button>
      </> : !workspace.upload && <p>Для публикации нужны аудио и обложка.</p>)}
  </div>;
}
