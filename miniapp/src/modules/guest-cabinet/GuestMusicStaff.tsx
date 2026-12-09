import { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { FilePickerInput, fileUploadPaused, useFileUploadReady } from '../../shared/ui/FilePickerInput';
import { commandKey } from '../../shared/api/commandKey';
import { errorStatus, guestApi, guestError } from './guest-api';
import { musicPath, nightLabel, ReleaseCard, type MusicContext, type MusicWorkspace, type Release } from './GuestMusic';

type StaffMusicContext = MusicContext & {
  openNews?: (release: Release, trigger: HTMLButtonElement) => void;
  reportPending?: (pending: boolean) => void;
};

export function GuestMusicStaff(props: StaffMusicContext) {
  return <MusicWorkspaceView key={props.clubId + '/' + props.credential} {...props} />;
}

function MusicWorkspaceView({ clubId, credential, openNews, reportPending }: StaffMusicContext) {
  const [workspace, setWorkspace] = useState<MusicWorkspace>();
  const [cursor, setCursor] = useState<string | null>(null);
  const [attempt, retry] = useState(0);
  const [selected, select] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const uploadReady = useFileUploadReady();
  const mutating = useRef(false);
  const [newDraft, showForm] = useState(false);
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [type, setType] = useState('TRACK');
  const [night, setNight] = useState('');
  const creation = useRef<{ json: string; key: string }>();
  const base = musicPath(clubId) + '/staff';
  const request = guestApi(credential);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError('');
    void guestApi(credential)<MusicWorkspace>(base + (cursor ? '?before=' + cursor : ''), { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setWorkspace(value); })
      .catch(reason => { if (!controller.signal.aborted) { setError(guestError(reason)); setWorkspace(undefined); } })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [base, credential, cursor, attempt]);
  useEffect(() => {
    reportPending?.(busy);
    return () => reportPending?.(false);
  }, [busy, reportPending]);
  async function change(action: () => Promise<void>) {
    if (mutating.current) return;
    mutating.current = true; setBusy(true); setError('');
    try { await action(); }
    catch (reason) {
      if ([401, 403, 404].includes(errorStatus(reason) ?? 0)) setWorkspace(undefined);
      setError(errorStatus(reason) === 413 ? 'Файл превышает допустимый размер.' :
        errorStatus(reason) === 415 ? 'Этот формат файла не поддерживается.' :
          errorStatus(reason) === 409 ? 'Материал изменился. Обновите список и проверьте текущую версию.' : guestError(reason));
    }
    finally { mutating.current = false; setBusy(false); }
  }
  function updated(release: Release) {
    setWorkspace(current => current && ({
      ...current, catalogue: { ...current.catalogue, items: current.catalogue.items.map(it => it.id === release.id ? release : it) },
    }));
  }
  const create = () => change(async () => {
    const draft = { title: title.trim(), artist: artist.trim(), type, nightId: night || null };
    const json = JSON.stringify(draft);
    if (creation.current?.json !== json) creation.current = { json, key: commandKey() };
    await request<Release>(base, { method: 'POST', data: draft, key: creation.current.key });
    creation.current = undefined; showForm(false); setTitle(''); setArtist(''); setNight(''); setCursor(null);
    retry(n => n + 1);
  });
  return <section className="gc-music-staff">
    <h2>Музыка клуба</h2>
    {loading && <p role="status">Загружаем материалы…</p>}
    {error && <p role="alert">{error} <button type="button" className="gc-link" onClick={() => retry(n => n + 1)}>Обновить</button></p>}
    {!loading && workspace && <>
      {workspace.upload && !newDraft && <button className="gc-secondary" onClick={() => showForm(true)}>Добавить трек или DJ-сет</button>}
      {workspace.upload && newDraft && <form onSubmit={e => { e.preventDefault(); void create(); }}>
        <label>Формат<select value={type} onChange={e => setType(e.target.value)}><option value="TRACK">Трек</option><option value="SET">DJ-сет</option></select></label>
        <label>Название<input maxLength={160} required value={title} onChange={e => setTitle(e.target.value)} /></label>
        <label>Исполнитель<input maxLength={160} required value={artist} onChange={e => setArtist(e.target.value)} /></label>
        <label>Клубная ночь<select value={night} onChange={e => setNight(e.target.value)}>
          <option value="">Без привязки к ночи</option>
          {workspace.nights.map(n => <option key={n.id} value={n.id}>{[nightLabel(n.date), n.title].filter(Boolean).join(' · ')}</option>)}
        </select></label>
        <button type="submit" className="gc-primary" disabled={busy || !title.trim() || !artist.trim()}>Создать черновик</button>
        <button type="button" className="gc-link" disabled={busy} onClick={() => showForm(false)}>Закрыть</button>
      </form>}
      {!workspace.catalogue.items.length && <p>В клубной медиатеке пока нет материалов.</p>}
      {workspace.catalogue.items.map(item => <ReleaseCard key={item.id} item={item} base={base} credential={credential}
        selected={selected === item.id} listen={() => select(item.id)}>
        <MusicReleaseEditor key={item.id + '/' + item.revision} item={item} workspace={workspace} busy={busy}
          upload={async (kind, file) => {
            if (!uploadReady()) {
              setError(fileUploadPaused);
              return;
            }
            await change(async () => {
              const data = new FormData(); data.set('file', file);
              const result = await axios.post<Release>(base + '/' + item.id + '/' + kind + '?revision=' + item.revision, data, {
                headers: { 'X-Telegram-Init-Data': credential }, timeout: 300_000,
              });
              updated(result.data);
            });
          }}
          publish={confirmed => change(async () => updated(await request<Release>(base + '/' + item.id + '/publication', {
            method: 'POST', data: { revision: item.revision, publish: !item.published, rightsConfirmed: confirmed },
          })))} />
        {workspace.publish && item.published && openNews && <button className="gc-secondary" type="button"
          disabled={busy} onClick={event => { select(''); openNews(item, event.currentTarget); }}>
          К предпросмотру новости
        </button>}
      </ReleaseCard>)}
      {workspace.catalogue.next && <button className="gc-secondary" onClick={() => setCursor(workspace.catalogue.next)}>Следующие материалы</button>}
      {cursor && <button className="gc-link" onClick={() => setCursor(null)}>К новым материалам</button>}
    </>}
  </section>;
}

function MusicReleaseEditor({ item, workspace, busy, upload, publish }: {
  item: Release; workspace: MusicWorkspace; busy: boolean;
  upload: (kind: 'audio' | 'cover', file: File) => Promise<void>; publish: (confirmed: boolean) => Promise<void>;
}) {
  const [confirmed, setConfirmed] = useState(false);
  return <div className="gc-music-actions">
    <strong>{item.published ? 'Опубликовано' : 'Черновик'}</strong>
    {workspace.upload && !item.published && <>
      <label>{item.hasAudio ? 'Заменить аудио' : 'Добавить аудио'} · до 50 МБ
        <FilePickerInput accept="audio/mpeg,audio/mp4,audio/aac,audio/ogg" disabled={busy} onFiles={([file]) => {
          if (file) void upload('audio', file);
        }} /></label>
      <label>{item.hasCover ? 'Заменить обложку' : 'Добавить обложку'} · до 5 МБ
        <FilePickerInput accept="image/jpeg,image/png,image/webp" disabled={busy} onFiles={([file]) => {
          if (file) void upload('cover', file);
        }} /></label>
    </>}
    {workspace.publish && (item.published ?
      <button className="gc-secondary" disabled={busy} onClick={() => void publish(false)}>Снять с публикации</button> :
      item.hasAudio && item.hasCover ? <>
        <label className="gc-music-rights"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
          Подтверждаю права клуба на публикацию аудио и обложки.</label>
        <button disabled={busy || !confirmed} className="gc-primary" onClick={() => void publish(confirmed)}>Опубликовать</button>
      </> : <p>Для публикации нужны аудио и обложка.</p>)}
  </div>;
}
