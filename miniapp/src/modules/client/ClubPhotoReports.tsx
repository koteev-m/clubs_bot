import { matchesWorkSearch, WorkPage, WorkSearch } from './WorkPage';
import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Images, Trash2 } from 'lucide-react';
import { CommandState, Field, RemoteState, useUnsavedChanges } from './OnboardingShared';
import { authorityLost, errorMessage, onboardingRequest, OnboardingError } from './onboarding.api';
import { useCommand, useRemote } from './onboarding.hooks';
import { useClubRequestScope } from './clubRequestScope';
import ClubShowcaseImage from './ClubShowcaseImage';
import { newShowcaseRef, validShowcaseUpload } from './clubShowcase.types';
import { prepareShowcaseImage } from './showcaseImagePreparation';
import { FilePickerInput, fileUploadPaused, useFileUploadReady } from '../../shared/ui/FilePickerInput';
import { commandKey } from '../../shared/api/commandKey';
import { photoReportDate } from '../guest-cabinet/GuestPhotoReportCard';
import type { PhotoReportSummary } from '../guest-cabinet/PhotoReports';
import type { GuestImagePair } from '../guest-cabinet/guest-api';
import './club-showcase-editor.css';

interface Quota { clubBytes: number; clubLimit: number; albumCount: number; albumLimit: number; photoLimit: number }
interface Draft { title: string; eventDate: string; photos: string[]; cover: string | null }
interface Collection { items: PhotoReportSummary[]; quota: Quota }
interface Snapshot {
  report: PhotoReportSummary;
  draft: Draft;
  version: string;
  hasUnpublishedEdits: boolean;
  assets: Record<string, GuestImagePair>;
  quota: Quota;
}
interface Uploaded { id: string; asset: GuestImagePair; quota: Quota }
interface UploadItem { id: string; file: File; prepared?: File; error?: string }
type Hooks = { canPrepare?: boolean; canPublish?: boolean; credential: string; back: () => void; reportDirty: (value: boolean) => void; reportPending: (value: boolean) => void };
const mib = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });
const reportIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

function validQuota(quota: Quota | undefined): quota is Quota {
  return Boolean(quota && [quota.clubBytes, quota.clubLimit, quota.albumCount, quota.albumLimit, quota.photoLimit]
    .every((value) => Number.isSafeInteger(value) && value >= 0));
}

function decodeSnapshot(snapshot: Snapshot, expectedId?: string): Snapshot {
  const id = snapshot?.report?.id;
  const draft = snapshot?.draft;
  if (typeof id !== 'string' || !reportIdPattern.test(id) || (expectedId && id !== expectedId) ||
    !draft || typeof draft !== 'object' || Array.isArray(draft) ||
    typeof snapshot.version !== 'string' || !/^[1-9][0-9]{0,18}$/.test(snapshot.version) ||
    !snapshot.assets || !validQuota(snapshot.quota) ||
    (draft.title !== undefined && typeof draft.title !== 'string') ||
    (draft.eventDate !== undefined && typeof draft.eventDate !== 'string') ||
    (draft.photos !== undefined && (!Array.isArray(draft.photos) ||
      draft.photos.some((photo) => typeof photo !== 'string' || !reportIdPattern.test(photo)))) ||
    (draft.cover != null && !draft.photos?.includes(draft.cover))) {
    throw new OnboardingError(502, 'invalid_response');
  }
  // Kotlin serialization omits properties at their defaults, including {} for a new draft.
  return { ...snapshot, draft: {
    title: draft.title ?? '', eventDate: draft.eventDate ?? '',
    photos: draft.photos ?? [], cover: draft.cover ?? null,
  } };
}

function QuotaText({ quota }: { quota: Quota }) {
  const bytes = 1024 ** 2;
  return <p className="po-muted">Хранилище клуба · {mib.format(quota.clubBytes / bytes)} из {mib.format(quota.clubLimit / bytes)} МиБ · {quota.albumCount} из {quota.albumLimit} альбомов</p>;
}

function photoError(error: unknown) {
  if (error instanceof OnboardingError) {
    if (error.code === 'photo_report_quota_exceeded') return 'Достигнут лимит хранения фотоотчётов. Проверьте используемый объём. Можно удалить ненужный неопубликованный альбом или уменьшить число снимков.';
    if (error.code === 'version_conflict') return 'Альбом изменён в другом сеансе. Откройте актуальную версию.';
    if (error.code === 'invalid_showcase_image') return 'Не удалось прочитать фотографию. Выберите JPEG или PNG.';
    if (error.code === 'invalid_response') return 'Не удалось проверить ответ сервера. Повторите операцию.';
    return errorMessage(error);
  }
  return error instanceof Error ? error.message : 'Не удалось выполнить операцию.';
}

export default function ClubPhotoReports({ clubId, ...props }: Hooks & { clubId: string }) {
  const { credential, back, reportPending, canPrepare = true } = props;
  const root = '/api/client/clubs/' + clubId + '/photo-reports';
  const [selected, select] = useState<string>();
  const [query, search] = useState('');
  const [initial, setInitial] = useState<Snapshot>();
  const list = useRemote<Collection>(credential, selected ? null : root, undefined, {
    retainOnForeground: true,
    onSuccess(data) {
      if (!Array.isArray(data?.items) || !validQuota(data.quota)) throw new OnboardingError(502, 'invalid_response');
    },
  });
  const create = useCommand<Snapshot>(credential, { preserveUnknownOnRetryFailure: true });
  useEffect(() => {
    if (selected) return;
    reportPending(create.blocked);
    return () => reportPending(false);
  }, [create.blocked, reportPending, selected]);
  if (selected) return <AlbumEditor key={selected} {...props} initial={initial} reportId={selected} path={root + '/' + selected}
    back={() => { select(undefined); setInitial(undefined); list.refresh(); }} />;
  const albums = list.data?.items.filter(item =>
    matchesWorkSearch(query, item.title || 'Без названия', item.eventDate, photoReportDate(item.eventDate)));
  return <WorkPage title="Фотоотчёты" back={back} backDisabled={create.blocked}>
    <section className="po-card ob-card cse-section">
      <h2>Альбомы клуба</h2>
      <p className="po-muted">Для гостей открыты только опубликованные альбомы. Дата вечеринки не меняет расписание.</p>
      <RemoteState {...list} />
      {list.data && <>
        <QuotaText quota={list.data.quota} />
        {canPrepare && <button type="button" className="po-primary cse-example-trigger" disabled={create.blocked ||
          list.data.quota.albumCount >= list.data.quota.albumLimit}
          onClick={() => create.run(root + '/create', {}, (snapshot) => {
            const album = decodeSnapshot(snapshot);
            setInitial(album);
            select(album.report.id);
          })}><Images aria-hidden="true" /> Создать фотоотчёт</button>}
        {list.data.quota.albumCount >= list.data.quota.albumLimit && <p role="status">Достигнут лимит альбомов клуба.</p>}
        {(query || list.data.items.length > 4) && <WorkSearch label="Название или дата вечеринки" query={query} setQuery={search} />}
        {albums?.length === 0 && <p>{query ? 'Альбомы не найдены.' : 'Пока нет альбомов.'}</p>}
        {albums?.map((report) => <button type="button" className="gc-row cse-album"  key={report.id} disabled={create.blocked}
          onClick={() => { if (reportIdPattern.test(report.id)) select(report.id); }}>
          <strong>{report.title || 'Без названия'}</strong>
          <span>{photoReportDate(report.eventDate)} · {report.photoCount} фото</span>
          <span data-live={report.published}>{report.published ? 'Опубликован' : 'Черновик'}</span>
        </button>)}
      </>}
      {Boolean(create.error) && !create.unknown && <p role="alert">{photoError(create.error)}</p>}
      {create.blocked && <CommandState command={create} />}
    </section>
  </WorkPage>;
}

function AlbumEditor({ path, credential, back, reportDirty, reportPending, initial, reportId, canPrepare = true, canPublish = true }: Hooks & {
  path: string; initial?: Snapshot; reportId: string;
}) {
  const [state, setState] = useState(initial);
  const [draft, setDraft] = useState(initial?.draft);
  const [batch, setBatch] = useState<UploadItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState('');
  const [confirmation, confirm] = useState<'publish' | 'hide' | 'delete'>();
  const activeUpload = useRef<AbortController>();
  const uploadReady = useFileUploadReady();
  const scope = useClubRequestScope();
  useEffect(() => () => activeUpload.current?.abort(), [credential, path]);
  const remote = useRemote<Snapshot>(credential, path, undefined, {
    retainOnForeground: true,
    onSuccess: (response) => {
      const snapshot = decodeSnapshot(response, reportId);
      setState((previous) => previous ?? snapshot);
      setDraft((previous) => previous ?? snapshot.draft);
    },
  });
  const mutations = useCommand<Snapshot | { deleted: true }>(credential);
  const dirty = Boolean(state && draft && JSON.stringify(draft) !== JSON.stringify(state.draft));
  const leave = useUnsavedChanges(dirty, reportDirty);
  const blocked = uploading || mutations.blocked;
  const stale = Boolean(state && (remote.data?.version && BigInt(remote.data.version) > BigInt(state.version) ||
    mutations.error instanceof OnboardingError && mutations.error.code === 'version_conflict'));
  const denied = authorityLost(remote.error) || authorityLost(mutations.error);
  useEffect(() => {
    reportPending(blocked);
    return () => reportPending(false);
  }, [blocked, reportPending]);

  function receive(result: Snapshot | { deleted: true }) {
    if ('deleted' in result) { back(); return; }
    const snapshot = decodeSnapshot(result, reportId);
    setState(snapshot);
    setDraft(snapshot.draft);
    confirm(undefined);
  }

  async function upload(items: UploadItem[]) {
    if (!state || !draft || blocked || stale || activeUpload.current || !items.length) return;
    const available = state.quota.photoLimit - draft.photos.length;
    if (available <= 0) {
      setNotice('Достигнут лимит фотографий в альбоме.');
      return;
    }
    const url = path + '/upload';
    const controller = new AbortController();
    activeUpload.current = controller;
    const ticket = scope?.capture(credential, url);
    const current = () => !controller.signal.aborted && (!scope || scope.current(ticket));
    const untrack = scope?.track(ticket, () => controller.abort());
    confirm(undefined);
    setUploading(true);
    setNotice(items.length > available ? `Будут загружены первые ${available} фото. Остальные превышают лимит альбома.` : '');
    setBatch((previous) => previous.filter((item) => !items.some(({ id }) => id === item.id)));
    try {
      let succeeded = 0;
      const selected = items.slice(0, available);
      for (const [index, item] of selected.entries()) {
        if (!current()) break;
        let prepared = item.prepared;
        try {
          prepared ??= await prepareShowcaseImage(item.file, false);
          if (!current()) break;
          if (!uploadReady()) {
            const remaining = [{ ...item, prepared }, ...selected.slice(index + 1)];
            setBatch((previous) => [...previous, ...remaining.map((entry) => ({ ...entry, error: fileUploadPaused }))]);
            break;
          }
          const body = new FormData();
          body.set('file', prepared);
          const result = await onboardingRequest<Uploaded>(credential, url, { body, key: item.id, signal: controller.signal, isCurrent: current });
          if (!current()) break;
          if (result?.id !== item.id || !validQuota(result.quota) ||
            !validShowcaseUpload({ ...result.asset, assetId: item.id }, path)) {
            throw new OnboardingError(502, 'invalid_response');
          }
          setState((previous) => previous && ({ ...previous,
            assets: { ...previous.assets, [result.id]: result.asset }, quota: result.quota,
          }));
          setDraft((previous) => previous && !previous.photos.includes(result.id) ? ({
            ...previous, photos: [...previous.photos, result.id], cover: previous.cover ?? result.id,
          }) : previous);
          succeeded++;
        } catch (error) {
          if (!current()) break;
          scope?.reject(ticket, error, url, 'POST');
          if (!current()) break;
          setBatch((previous) => [...previous, { ...item, prepared, error: photoError(error) }]);
          if (authorityLost(error)) break;
        }
      }
      if (current() && succeeded) setNotice((previous) => [previous, `Загружено фото: ${succeeded}.`].filter(Boolean).join(' '));
    } finally {
      untrack?.();
      if (activeUpload.current === controller) {
        activeUpload.current = undefined;
        setUploading(false);
      }
    }
  }

  const change = (update: (draft: Draft) => Draft) => {
    confirm(undefined);
    setDraft((previous) => previous && update(previous));
  };
  function move(index: number, offset: number) {
    change((previous) => {
      const photos = [...previous.photos];
      [photos[index], photos[index + offset]] = [photos[index + offset], photos[index]];
      return { ...previous, photos };
    });
  }
  function remove(id: string) {
    change((previous) => {
      const photos = previous.photos.filter((item) => item !== id);
      return { ...previous, photos, cover: previous.cover === id ? photos[0] ?? null : previous.cover };
    });
  }
  return <WorkPage title="Фотоотчёт" back={() => { if (confirmation) confirm(undefined); else if (!blocked && leave()) back(); }} backDisabled={blocked}>
    <div className="cse-editor">
      <RemoteState {...remote} />
      {denied && !remote.error && <p className="po-notice" role="alert">{photoError(mutations.error)}</p>}
      {state && draft && !denied && <section className="po-card ob-card cse-section">
        <div className="cse-section-head">
          <h2>Альбом · версия {state.version}</h2>
          <span className="cm-status">{state.report.published
            ? state.hasUnpublishedEdits ? 'Сохранены неопубликованные изменения' : 'Опубликован'
            : 'Черновик'}</span>
        </div>
        <QuotaText quota={state.quota} />
        <p className="po-muted">{state.report.published
          ? state.hasUnpublishedEdits || dirty ? 'Гостям доступна предыдущая публикация.' : 'Сохранённый альбом опубликован.'
          : 'Черновик доступен только сотрудникам с правом работы с альбомом.'}</p>
        {dirty && <p className="po-muted">Есть несохранённые изменения.</p>}
        {stale && <button type="button" className="ob-button" disabled={blocked} onClick={() => {
          if (!leave()) return;
          confirm(undefined);
          setState(undefined);
          setDraft(undefined);
          mutations.reset();
          remote.refresh();
        }}>Открыть актуальную версию</button>}
        <fieldset disabled={blocked || stale}>
          {canPrepare ? <>
          <Field label="Название вечеринки">
            <input type="text" maxLength={120} value={draft.title} onChange={(event) => change((previous) => ({ ...previous, title: event.target.value }))} />
          </Field>
          <Field label="Дата вечеринки">
            <input type="date" value={draft.eventDate} onChange={(event) => change((previous) => ({ ...previous, eventDate: event.target.value }))} />
          </Field>
          <label className="cse-file">
            <Images aria-hidden="true" />
            <span>Загрузить фотографии · {draft.photos.length} из {state.quota.photoLimit}</span>
            <FilePickerInput aria-label="Загрузить фотографии" accept="image/jpeg,image/png"
              multiple disabled={draft.photos.length >= state.quota.photoLimit}
              onFiles={(files) => void upload(files.map((file) => ({ id: commandKey(), file })))} />
          </label>
          {batch.map((item) => <div key={item.id} className="po-notice">
            <p role="alert">{item.file.name} · {item.error}</p>
            <button type="button" className="ob-button" onClick={() => void upload([item])}>Повторить загрузку</button>
            <button type="button" className="ob-button" onClick={() => setBatch((previous) => previous.filter(({ id }) => id !== item.id))}>Убрать из очереди</button>
          </div>)}
          </> : <p>{[draft.title, draft.eventDate].filter(Boolean).join(' · ') || 'Черновик без названия и даты'}</p>}
          {draft.photos.map((id, index) => <div key={id} className="cse-asset">
            <ClubShowcaseImage access={{ credential, path }} reference={newShowcaseRef(id)}
              variant="preview" image={state.assets[id]?.preview} className="gs-photo" decorative />
            {canPrepare ? <>
            <label><input type="radio" name="report-cover" checked={draft.cover === id}
              onChange={() => change((previous) => ({ ...previous, cover: id }))} />Обложка · фото {index + 1}</label>
            <div className="cse-actions">
              <button type="button" className="cse-icon" aria-label={`Переместить фото ${index + 1} выше`}
                disabled={!index} onClick={() => move(index, -1)}><ArrowUp /></button>
              <button type="button" className="cse-icon" aria-label={`Переместить фото ${index + 1} ниже`}
                disabled={index + 1 === draft.photos.length} onClick={() => move(index, 1)}><ArrowDown /></button>
              <button type="button" className="cse-icon" aria-label={`Убрать фото ${index + 1}`} onClick={() => remove(id)}><Trash2 /></button>
            </div>
            </> : <span>Фото {index + 1}{draft.cover === id ? ' · Обложка' : ''}</span>}
          </div>)}
        </fieldset>
        {uploading && <p role="status">Обрабатываем и загружаем фотографии…</p>}
        {notice && <p role="status">{notice}</p>}
        {Boolean(mutations.error) && !mutations.unknown && <p role="alert">{photoError(mutations.error)}</p>}
        {mutations.blocked && <CommandState command={mutations} />}
        <div className="cse-actions">
          {canPrepare && <button type="button" className="ob-button" disabled={blocked || stale || !dirty} onClick={() =>
            mutations.run(path + '/draft', { version: state.version, draft }, (result) => { receive(result); setNotice('Черновик сохранён.'); })}>Сохранить черновик</button>}
          {canPublish && <button type="button" className="po-primary" disabled={blocked || stale || dirty || !draft.title.trim() ||
            !draft.eventDate || !draft.cover || state.report.published && !state.hasUnpublishedEdits}
            onClick={() => confirm('publish')}>Опубликовать</button>}
          {(state.report.published ? canPublish : canPrepare) && <button type="button" className="ob-button" disabled={blocked || stale || dirty}
            onClick={() => confirm(state.report.published ? 'hide' : 'delete')}>
            {state.report.published ? 'Снять с публикации' : 'Удалить альбом'}
          </button>}
        </div>
        {!stale && confirmation && (confirmation === 'delete' ? canPrepare : canPublish) && <section aria-label="Подтверждение операции">
          <h3>{confirmation === 'publish' ? 'Подтвердить публикацию' : confirmation === 'hide' ? 'Снять альбом с публикации?' : 'Удалить неопубликованный альбом?'}</h3>
          <p>{draft.title || 'Без названия'} · {photoReportDate(draft.eventDate)} · версия {state.version}</p>
          <div className="cse-actions">
            <button type="button" className="po-primary" disabled={blocked || stale || dirty} onClick={() => {
              if (confirmation === 'delete') mutations.run(path + '/delete', { version: state.version }, receive);
              else mutations.run(path + '/publication', { version: state.version, visible: confirmation === 'publish' }, receive);
            }}>Подтвердить</button>
            <button type="button" className="ob-button" onClick={() => confirm(undefined)}>Отмена</button>
          </div>
        </section>}
      </section>}
    </div>
  </WorkPage>;
}
