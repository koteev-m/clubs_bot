import { useEffect, useRef, useState } from 'react';
import { Check, ChevronRight, FileAudio, ImagePlus, Loader2, X } from 'lucide-react';
import { FilePickerInput, useFileUploadReady } from '../../shared/ui/FilePickerInput';
import { errorStatus, guestApi } from './guest-api';
import { musicPath, nightLabel, type MusicContext, type MusicWorkspace, type Release } from './GuestMusic';
import { acceptMedia, CreationStorageError, findStaffRelease, media, mediaError, mediaProblem, pendingCreation, uploadMedia, type MediaKind } from './musicUpload';

const coverUnreadable = 'Не удалось открыть обложку. Выберите другое изображение JPG, PNG или WebP.';

export function MusicPicker({ kind, label, file, saved, disabled, pick, reject, inspecting }: {
  kind: MediaKind; label: string; file?: File; saved?: boolean; disabled: boolean; pick: (file: File) => void;
  reject?: (message: string, keep: boolean) => void; inspecting?: (value: boolean) => void;
}) {
  const [waiting, setWaiting] = useState(0);
  const Icon = kind === 'audio' ? FileAudio : ImagePlus;
  // The old, readable cover stays selected until its replacement has decoded.
  const [candidate, setCandidate] = useState<File>();
  const [decoded, setDecoded] = useState<File>();
  const preview = kind === 'cover' ? candidate ?? file : undefined;
  const [image, setImage] = useState<{ file: File; url: string }>();
  useEffect(() => {
    if (!preview) return;
    const url = URL.createObjectURL(preview);
    setImage({ file: preview, url });
    return () => URL.revokeObjectURL(url);
  }, [preview]);
  useEffect(() => {
    if (!candidate || candidate !== decoded || disabled) return;
    setCandidate(undefined);
    setDecoded(undefined);
    inspecting?.(false);
    pick(candidate);
  }, [candidate, decoded, disabled, inspecting, pick]);
  function choose(next: File) {
    if (kind !== 'cover' || mediaProblem(kind, next)) { pick(next); return; }
    inspecting?.(true);
    setCandidate(next);
  }
  function unreadable() {
    setCandidate(undefined);
    setDecoded(undefined);
    setImage(undefined);
    inspecting?.(false);
    reject?.(coverUnreadable, !!candidate && !!file);
  }
  const info = media[kind];
  return <label className="gc-file-choice" data-saved={!!saved} data-selected={!!file}>
    <span className="gc-file-icon">
      {image && image.file === preview
        ? <img key={image.url} src={image.url} alt="" onLoad={() => { if (candidate) setDecoded(candidate); }}
          onError={unreadable} /> : <Icon aria-hidden size={21} />}
    </span>
    <span className="gc-file-copy">
      <strong>{file ? file.name : saved ? info.label : label}</strong>
      <small>{candidate ? 'Проверяем изображение…' : waiting ? 'Ожидаем подтверждения доступа…' : saved ? 'Сохранено' :
        file ? formatSize(file.size) + ' · Заменить' : info.types + ' · до ' + info.limit + ' МиБ'}</small>
    </span>
    {saved ? <Check size={19} aria-hidden /> : <ChevronRight size={18} aria-hidden />}
    {!saved && <FilePickerInput aria-label={label} accept={acceptMedia(kind)} disabled={disabled || !!candidate}
      onFilesWaiting={setWaiting} onFiles={([next]) => { if (next) choose(next); }} />}
  </label>;
}

function formatSize(size: number) {
  return size >= 1024 ** 2 ? (size / 1024 ** 2).toLocaleString('ru-RU', { maximumFractionDigits: 1 }) + ' МиБ'
    : Math.ceil(size / 1024) + ' КиБ';
}

export type Change = (action: (signal: AbortSignal) => Promise<void>, failed?: (error: unknown) => void) => Promise<void>;

type Props = MusicContext & {
  workspace: MusicWorkspace; busy: boolean; change: Change;
  close: (release?: Release, notice?: string, before?: string | null) => void;
  refreshed: (workspace: MusicWorkspace) => void;
  reportDirty?: (dirty: boolean) => void;
};

export function MusicDraftForm({ workspace, clubId, credential, change, busy, close, refreshed, reportDirty }: Props) {
  const [type, setType] = useState<Release['type']>('TRACK');
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [night, setNight] = useState('');
  const [audio, setAudio] = useState<File>();
  const [cover, setCover] = useState<File>();
  const [problem, setProblem] = useState('');
  const [phase, setPhase] = useState('');
  const [created, setCreated] = useState<Release>();
  const [locked, setLocked] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const [needsFile, setNeedsFile] = useState<MediaKind>();
  const creation = useRef<Awaited<ReturnType<typeof pendingCreation>>>();
  const edited = useRef({ artist: false, title: false });
  const dirty = Boolean(title || artist || night || audio || cover || inspecting);
  const missingNight = !!night && !locked && !workspace.nights.some(n => n.id === night);
  const pageCursor = useRef<string | null>(null);
  const base = musicPath(clubId) + '/staff';
  const request = guestApi(credential);
  const isCurrent = useFileUploadReady();
  useEffect(() => {
    reportDirty?.(dirty);
    return () => reportDirty?.(false);
  }, [dirty, reportDirty]);

  function pick(kind: MediaKind, file: File) {
    const error = mediaProblem(kind, file);
    if (error) {
      const kept = kind === 'audio' ? audio : cover;
      setProblem(error + (kept ? ' Остался прежний файл.' : ''));
      return;
    }
    if (!needsFile || kind === needsFile) { setProblem(''); setNeedsFile(undefined); }
    if (kind === 'cover') { setCover(file); return; }
    setAudio(file);
    if (locked) return;
    const parts = file.name.replace(/\.[^.]*$/, '').split(/\s+[–—-]\s+/);
    const by = parts.length > 1 ? parts.shift()! : '';
    if (!edited.current.artist) setArtist(by.trim().slice(0, 160));
    if (!edited.current.title) setTitle(parts.join(' — ').trim().slice(0, 160));
  }

  function save() {
    if (inspecting || missingNight || needsFile || !audio || !title.trim() || !artist.trim()) return;
    let part: MediaKind | undefined;
    let checking = false;
    void change(async signal => {
      const ensureActive = () => {
        if (signal.aborted || !isCurrent() || document.hidden) throw new Error('Session paused');
      };
      setProblem('');
      const draft = { type, title: title.trim(), artist: artist.trim(), nightId: night || null };
      let current = created;
      if (!current) {
        setLocked(true);
        setPhase(locked ? 'Проверяем черновик…' : 'Сохраняем черновик…');
        creation.current ??= await pendingCreation(credential, clubId, draft);
        ensureActive();
        try {
          current = await request<Release>(base, { method: 'POST', data: draft, key: creation.current.key, signal });
        } catch (error) {
          // An unavailable night and a revoked permission both return 404.
          // Retain the form only after the server reconfirms upload access.
          if (!night || errorStatus(error) !== 404) throw error;
          const fresh = await request<MusicWorkspace>(base, { signal });
          ensureActive();
          if (!fresh.upload || fresh.nights.some(n => n.id === night)) throw error;
          creation.current.clear();
          creation.current = undefined;
          refreshed(fresh);
          setLocked(false);
          setPhase('');
          return;
        }
        ensureActive();
        if (!current?.id || !current.revision || current.title !== draft.title || current.artist !== draft.artist ||
          current.type !== type) throw new Error('Missing draft receipt');
        // A previous WebView may already have stored media. A matching title
        // is not evidence that the newly selected file is the stored one.
        if (current.published || current.hasAudio || current.hasCover) {
          creation.current.clear();
          close(current, 'Этот релиз уже в медиатеке. Сверьте файлы перед заменой.');
          return;
        }
        setCreated(current);
      } else {
        // An upload may have reached the server even if its HTTP response was lost.
        setPhase('Проверяем сохранённые файлы…');
        checking = true;
        const { page, found, before } = await findStaffRelease(request, base, current.id, signal);
        ensureActive();
        pageCursor.current = before;
        if (!page.upload || !found || found.revision !== current.revision || found.published) {
          if (found) creation.current?.clear();
          close(undefined, 'Состояние изменилось. Проверьте файлы в медиатеке перед продолжением.', before);
          return;
        }
        current = found;
        checking = false;
      }
      for (const kind of ['audio', 'cover'] as const) {
        const file = kind === 'audio' ? audio : cover;
        if (!file || (kind === 'audio' ? current.hasAudio : current.hasCover)) continue;
        part = kind;
        setPhase(kind === 'audio' ? 'Загружаем аудио…' : 'Загружаем обложку…');
        ensureActive();
        current = await uploadMedia(base, credential, current, kind, file, signal);
        ensureActive();
        setCreated(current);
      }
      creation.current?.clear();
      close(current, current.hasCover ? 'Черновик сохранён в медиатеке.' : 'Черновик сохранён. Добавьте обложку для публикации.', pageCursor.current);
    }, error => {
      setPhase('');
      if (error instanceof CreationStorageError) {
        setLocked(false);
        setProblem('Не удалось сохранить данные для повтора на устройстве. Освободите место или разрешите хранение данных и повторите. Запрос не отправлен.');
      } else if (errorStatus(error) === 409) {
        close(undefined, 'Версия изменилась. Сверьте файлы в медиатеке.');
      } else if (part) {
        if ([400, 413, 415].includes(errorStatus(error) ?? 0)) setNeedsFile(part);
        setProblem((part === 'cover' ? 'Обложка' : 'Аудио') + ' · ' + mediaError(part, error));
      } else if (checking) {
        setProblem('Не удалось проверить черновик. Попробуйте снова, когда появится связь.');
      } else if (errorStatus(error) === 400) {
        creation.current?.clear();
        creation.current = undefined;
        setLocked(false);
        setProblem('Проверьте название, исполнителя и выбранную ночь.');
      } else {
        setProblem('Сохранение не подтверждено. Нажмите «Проверить и продолжить». После повторного входа сначала проверьте медиатеку.');
      }
    });
  }

  function submitLabel() {
    if (needsFile) return 'Выберите другой файл';
    if (created?.hasAudio) return 'Повторить загрузку обложки';
    if (created) return 'Повторить загрузку аудио';
    return locked ? 'Проверить и продолжить' : 'Сохранить черновик';
  }

  function cancel() {
    if (dirty && !window.confirm(created ? 'Черновик останется в медиатеке. Несохранённые файлы нужно будет выбрать заново. Закрыть?' :
      'Закрыть форму? Несохранённые поля и выбранные файлы будут потеряны.')) return;
    if (created) creation.current?.clear();
    close(created, undefined, pageCursor.current);
  }
  return <form className="gc-draft" onSubmit={event => { event.preventDefault(); save(); }}>
    <div className="gc-draft-heading">
      <h2>{created ? 'Загрузка в черновик' : 'Новый релиз'}</h2>
      <button type="button" aria-label="Закрыть форму" disabled={busy} onClick={cancel}><X size={20} aria-hidden /></button>
    </div>
    {created && <div className="gc-release-state">
      <strong>Черновик · версия {created.revision}</strong>
      <small>{created.hasAudio ? 'Аудио сохранено' : 'Аудио не подтверждено'} · {created.hasCover
        ? 'Обложка сохранена' : 'Обложка не подтверждена'}</small>
    </div>}
    {locked ? <div className="gc-draft-summary">
      <strong>{title}</strong><span>{artist} · {type === 'SET' ? 'DJ-сет' : 'Трек'}</span>
      {night && workspace.nights.filter(n => n.id === night).map(n => <small key={n.id}>{nightLabel(n.date)}</small>)}
    </div> : <div className="gc-kind" role="group" aria-label="Формат">
      {(['TRACK', 'SET'] as const).map(value => <button type="button" key={value} aria-pressed={type === value}
        disabled={busy} onClick={() => setType(value)}>{value === 'SET' ? 'DJ-сет' : 'Трек'}</button>)}
    </div>}
    <MusicPicker kind="audio" label="Выбрать аудиофайл" disabled={busy} file={audio} saved={created?.hasAudio}
      pick={file => pick('audio', file)} />
    <MusicPicker kind="cover" label="Добавить обложку" disabled={busy} file={cover} saved={created?.hasCover}
      inspecting={setInspecting} reject={(message, keep) => {
        setProblem(keep ? message + ' Осталась прежняя обложка.' : message);
        if (!keep) { setCover(undefined); setNeedsFile('cover'); }
      }} pick={file => pick('cover', file)} />
    {problem && <div role="alert" className="gc-media-alert">{problem}</div>}
    {needsFile === 'cover' && !cover && !created && <button type="button" className="gc-link"
      disabled={busy || inspecting} onClick={() => { setNeedsFile(undefined); setProblem(''); }}>
      Продолжить без обложки
    </button>}
    {!locked && <>
      <label>Название<input maxLength={160} required value={title} disabled={busy} placeholder="Название релиза"
        onChange={e => { edited.current.title = true; setTitle(e.target.value); }} /></label>
      <label>Исполнитель<input maxLength={160} required value={artist} disabled={busy} placeholder="Имя или псевдоним"
        onChange={e => { edited.current.artist = true; setArtist(e.target.value); }} /></label>
      <label>Клубная ночь<select disabled={busy} value={night} onChange={e => setNight(e.target.value)}>
        {missingNight && <option disabled value={night}>Выбранная ночь недоступна</option>}
        <option value="">Без привязки к ночи</option>
        {workspace.nights.map(n => <option key={n.id} value={n.id}>{[nightLabel(n.date), n.title].filter(Boolean).join(' · ')}</option>)}
      </select></label>
      {missingNight && <div role="alert" className="gc-media-alert">
        Ночь больше недоступна. Выберите другую ночь или «Без привязки к ночи».
      </div>}
    </>}
    <button type="submit" className="gc-primary" disabled={busy || inspecting || missingNight || !!needsFile || !audio || !title.trim() || !artist.trim()}>
      {busy && phase ? <><Loader2 aria-hidden size={18} />{phase}</> : submitLabel()}
    </button>
    {created && !busy
      ? <button type="button" className="gc-link" onClick={cancel}>Вернуться в медиатеку</button>
      : <small className="gc-muted">Черновик виден сотрудникам с доступом к музыке. Обложку можно добавить позже.</small>}
  </form>;
}
