import { WorkPage } from './WorkPage';
import { useEffect, useRef, useState } from 'react';
import { CalendarDays, Eye } from 'lucide-react';
import { CommandState, Field, useTelegramClosingConfirmation, useUnsavedChanges } from './OnboardingShared';
import { authorityLost, errorMessage, OnboardingError } from './onboarding.api';
import { PromoPanel, ScheduleLine } from './PromoPanel';
import { type Desk, promoPath } from './promo';
import { useCommand, useRemote } from './onboarding.hooks';
import { dateLabel, nightTitle, validCalendarView, type CalendarView } from './calendar';
import ClubShowcaseAsset, { ShowcaseUploadField } from './ClubShowcaseAssets';
import ClubShowcasePreview, { showcaseNightInterval } from './ClubShowcasePreview';
import ClubShowcaseExample from './ClubShowcaseExample';
import {
  canonicalDraft, checkShowcaseSnapshot, maxShowcasePhotos, newShowcaseRef,
  showcaseErrorMessage,
  type ShowcaseAsset, type ShowcaseDraft, type ShowcaseRef, type ShowcaseSnapshot,
} from './clubShowcase.types';
import { useFileUploadReady } from '../../shared/ui/FilePickerInput';
import { pendingShowcaseUpload, useShowcaseUploads, type UploadTarget } from './useShowcaseUploads';
import './club-showcase-editor.css';

interface Props {
  credential: string;
  clubId: string;
  initialNightId?: string;
  initialNightDate?: string;
  canEditNights?: boolean;
  postersOnly?: boolean;
  back: () => void;
  reportDirty?: (dirty: boolean) => void;
  reportPending?: (pending: boolean) => void;
}

export default function ClubShowcaseEditor(props: Props) {
  return <ShowcaseWorkspace key={props.clubId + ':' + (props.initialNightId ?? '') + ':' + props.credential} {...props} />;
}

function ShowcaseWorkspace(props: Props) {
  const [picked, setPicked] = useState<{ id: string; date: string }>();
  const nightId = props.initialNightId ?? (props.canEditNights ? picked?.id : undefined);
  if (props.postersOnly && !nightId) return <WorkPage title="Афиши вечеринок" back={props.back}>
    <ShowcaseNightPicker clubId={props.clubId} credential={props.credential} disabled={false} expandedInitially
      choose={(id, date) => setPicked({ id, date })} />
  </WorkPage>;
  return <Editor key={nightId ?? 'club'} {...props} nightId={nightId} businessDate={props.initialNightDate ?? picked?.date}
    back={picked?.id === nightId && picked ? () => setPicked(undefined) : props.back}
    openNight={!nightId && props.canEditNights ? (id, date) => setPicked({ id, date }) : undefined} />;
}

type EditorState = { base: ShowcaseSnapshot; current: ShowcaseSnapshot; draft: ShowcaseDraft };

function hasLocalChanges(state: EditorState, night: boolean): boolean {
  return JSON.stringify(canonicalDraft(state.base.draft, night)) !== JSON.stringify(canonicalDraft(state.draft, night));
}

function isOlderSnapshot(snapshot: ShowcaseSnapshot, latest: ShowcaseSnapshot) {
  return BigInt(snapshot.version) < BigInt(latest.version) ||
    BigInt(snapshot.publishedVersion ?? 0) < BigInt(latest.publishedVersion ?? 0);
}

function Editor({ credential, clubId, nightId, businessDate, back, openNight, reportDirty, reportPending }: Props & {
  nightId?: string;
  businessDate?: string;
  openNight?: (nightId: string, date: string) => void;
}) {
  const path = '/api/client/clubs/' + clubId + '/showcase' + (nightId ? '/nights/' + nightId : '');
  const night = Boolean(nightId);
  const [lists,setLists] = useState(false);
  const policy = useRemote<Desk>(credential, nightId && !lists ? promoPath(clubId)+'?night='+nightId : null);
  const [editor, setEditor] = useState<EditorState>();
  const [uploaded, setUploaded] = useState<Record<string, ShowcaseAsset>>({});
  const [publishVersion, setPublishVersion] = useState<string>();
  const confirming = Boolean(publishVersion && publishVersion === editor?.current.version &&
    publishVersion !== editor?.current.publishedVersion);
  const [preview, setPreview] = useState(false);
  const [example, showExample] = useState(false);
  const [notice, setNotice] = useState('');
  const confirmationHeading = useRef<HTMLHeadingElement>(null);
  const editorSurface = useRef<HTMLDivElement>(null);
  const latestSnapshot = useRef<ShowcaseSnapshot>();
  const pendingDraft = useRef<{ version: string; draft: ShowcaseDraft }>();
  const uploadReady = useFileUploadReady();
  const command = useCommand<ShowcaseSnapshot>(credential, {
    canSend: uploadReady,
    preserveUnknownOnRetryFailure: true,
  });
  const uploads = useShowcaseUploads(credential, path, command.blocked, (target, asset) => {
    setUploaded((previous) => ({ ...previous, [asset.assetId]: asset }));
    const reference = newShowcaseRef(asset.assetId);
    update((draft) => target === 'photos'
      ? { ...draft, photos: [...draft.photos, reference] }
      : { ...draft, [target]: reference });
  });

  function receive(snapshot: ShowcaseSnapshot, replaceDraft: boolean) {
    checkShowcaseSnapshot(snapshot, nightId);
    if (latestSnapshot.current && isOlderSnapshot(snapshot, latestSnapshot.current)) return false;
    latestSnapshot.current = snapshot;
    // The queue has already reserved slots against this local draft.
    const keepQueuedDraft = !replaceDraft && uploads.hasPending();
    setEditor((state) => {
      if (state && !replaceDraft && (keepQueuedDraft || hasLocalChanges(state, night))) {
        return { ...state, current: snapshot };
      }
      return { base: snapshot, current: snapshot, draft: canonicalDraft(snapshot.draft, night) };
    });
    return true;
  }

  const remote = useRemote<ShowcaseSnapshot>(credential, path, undefined, {
    retainOnForeground: true,
    retainOnFailure: true,
    onSuccess: (snapshot) => receive(snapshot, false),
    onError: (error) => {
      if (!authorityLost(error)) return;
      latestSnapshot.current = undefined;
      setEditor(undefined);
      setUploaded({});
      setPreview(false);
    },
  });

  const locallyDirty = editor ? hasLocalChanges(editor, night) : false;
  const denied = authorityLost(command.error) || authorityLost(remote.error);
  const blocked = !denied && (command.blocked || uploads.blocked);
  const keepOpen = !denied && (locallyDirty || blocked);
  const leave = useUnsavedChanges(keepOpen, reportDirty);
  useTelegramClosingConfirmation(keepOpen);
  useEffect(() => {
    reportPending?.(blocked);
    return () => reportPending?.(false);
  }, [blocked, reportPending]);
  useEffect(() => {
    if (confirming) confirmationHeading.current?.focus();
  }, [confirming]);

  const stale = Boolean(editor && editor.current.version !== editor.base.version);
  // iOS can focus the page before it delivers the file. Keep the native
  // inputs enabled while the background GET revalidates this same editor.
  const disabled = blocked || denied;
  const commandDisabled = disabled || remote.loading || remote.revalidating || Boolean(remote.error);
  const title = night ? 'Оформление ночи' : 'Оформление клуба';
  const error = remote.error ?? (denied ? command.error : undefined);
  const backToPrevious = () => {
    if (blocked) return;
    if (preview) setPreview(false);
    else if (example) showExample(false);
    else if (confirming) setPublishVersion(undefined);
    else if (leave()) back();
  };

  function update(change: (draft: ShowcaseDraft) => ShowcaseDraft) {
    setNotice('');
    setPublishVersion(undefined);
    setEditor((state) => state && ({ ...state, draft: change(state.draft) }));
  }

  function save() {
    if (!editor || commandDisabled || stale || !locallyDirty || !uploadReady()) return;
    setNotice('');
    const intent = { version: editor.base.version, draft: canonicalDraft(editor.draft, night) };
    pendingDraft.current = intent;
    command.run(path + '/draft', {
      expectedVersion: intent.version,
      draft: intent.draft,
    }, (response) => {
      const accepted = receive(response, true);
      pendingDraft.current = undefined;
      if (!accepted) {
        setNotice('Черновик изменился в другом сеансе. Проверьте актуальную версию.');
        return;
      }
      setUploaded({});
      setNotice('Черновик сохранён');
    });
  }

  function publish() {
    if (!editor || commandDisabled || stale || locallyDirty || !confirming ||
        editor.base.version !== publishVersion || !uploadReady()) return;
    setPublishVersion(undefined);
    setNotice('');
    pendingDraft.current = undefined;
    command.run(path + '/publish', { expectedVersion: editor.base.version }, (response) => {
      receive(response, true);
      setNotice('Оформление опубликовано');
    });
  }

  function checkDraft() {
    const intent = pendingDraft.current;
    if (!intent) return;
    void command.resolve<ShowcaseSnapshot>(path, (response) => {
      checkShowcaseSnapshot(response, nightId);
      const latest = latestSnapshot.current;
      const snapshot = latest && isOlderSnapshot(response, latest) ? latest : response;
      if (BigInt(snapshot.version) <= BigInt(intent.version)) {
        setNotice('Черновик на сервере пока не изменился. Можно повторить ту же операцию.');
        return false;
      }
      pendingDraft.current = undefined;
      if (JSON.stringify(canonicalDraft(snapshot.draft, night)) !== JSON.stringify(intent.draft)) {
        receive(snapshot, false);
        setNotice('Черновик изменился в другом сеансе. Проверьте актуальную версию.');
        return 'obsolete';
      }
      receive(snapshot, true);
      setUploaded({});
      setNotice('Черновик сохранён');
      return true;
    }, 'GET');
  }

  function feedback(target: UploadTarget) {
    const results = uploads.items.filter((item) => item.target === target);
    if (!results.length) return null;
    const uploadedCount = results.filter((item) => item.status === 'success').length;
    const finishedCount = results.filter((item) => !pendingShowcaseUpload(item.status)).length;
    const labels = {
      queued: 'В очереди', preparing: 'Подготавливаем изображение…', uploading: 'Загружаем файл…',
      waiting: 'Ожидаем повторной отправки',
      paused: 'Загрузка приостановлена', unknown: 'Ответ сервера не получен. Результат загрузки пока неизвестен.',
      error: 'Не удалось загрузить', success: 'Файл загружен', skipped: 'Не отправлен: нет свободного места в галерее',
    };
    return <>
      {target === 'photos' && <div className="cse-upload-progress">
        <progress aria-label="Обработано файлов" value={finishedCount} max={results.length} />
        <p role="status">Обработано {finishedCount} из {results.length}. Загружено {uploadedCount}.</p>
      </div>}
      <ul className="cse-upload-results" aria-label="Результаты загрузки">
      {results.map((item) => <li key={item.id} tabIndex={-1}
        data-recovery={['preparing', 'uploading', 'waiting', 'paused', 'unknown'].includes(item.status) || undefined}>
        <p role={item.status === 'error' || item.status === 'unknown' ? 'alert' : 'status'}>
          <strong>{item.name}</strong> · {item.status === 'skipped' && item.detail ? item.detail : labels[item.status]}
          {item.status !== 'skipped' && item.detail && <>. {item.detail}</>}
        </p>
        {item.status === 'unknown' && <button type="button" className="ob-button" disabled={uploads.active}
          onClick={() => void uploads.resume(true)}>Повторить ту же загрузку</button>}
        {item.status === 'uploading' && <button type="button" className="ob-button"
          onClick={() => uploads.stopWaiting(item.id)}>Остановить ожидание ответа</button>}
        {item.status === 'paused' && <div className="cse-actions">
          <button type="button" className="ob-button" disabled={uploads.active || command.blocked}
            onClick={() => void uploads.resume()}>Продолжить загрузку</button>
          <button type="button" className="ob-button" onClick={uploads.cancelWaiting}>Отменить неотправленные файлы</button>
        </div>}
      </li>)}
      </ul>
    </>;
  }

  function resetToCurrent() {
    if (!editor || (locallyDirty && !window.confirm('Открыть актуальный черновик и отказаться от несохранённых правок?'))) return;
    receive(editor.current, true);
    setUploaded({});
    setPublishVersion(undefined);
    setNotice('');
    command.reset();
  }

  if (lists && nightId) return <PromoPanel club={clubId} credential={credential} night={nightId} initial="date" back={()=>setLists(false)}/>;
  return <WorkPage title={title} subtitle={editor?.current.club.name} back={backToPrevious} backDisabled={blocked}>
    <div className="cse-editor" ref={editorSurface}>
      {!blocked && policy.data?.edit && policy.data.focus && <ScheduleLine night={policy.data.focus} open={()=>setLists(true)}/>}
      {remote.loading && <p role="status" aria-busy="true">Загружаем черновик…</p>}
      {Boolean(error) && <div className="po-notice" role="alert">
        <p>{showcaseErrorMessage(error) ?? errorMessage(error)}</p>
        {remote.stale && <p>Открыта последняя доступная версия. Несохранённые правки остаются в редакторе.</p>}
        {!denied && !command.blocked && <button type="button" className="ob-button" onClick={remote.refresh}>Обновить данные</button>}
      </div>}
      {notice && <p className="po-notice" role="status">{notice}</p>}
      {editor && !denied && (() => {
        const { draft, current } = editor;
        const assets = { ...editor.base.assets, ...current.assets, ...uploaded };
        const access = { credential, path };
        const references = (key: 'logo' | 'cover' | 'poster') => ({
          reference: draft[key],
          asset: draft[key] ? assets[draft[key].assetId] : undefined,
          access,
          update: (reference: ShowcaseRef) => update((state) => ({ ...state, [key]: reference })),
          upload: (files: File[]) => uploads.enqueue(key, files, 1),
          remove: () => update((state) => ({ ...state, [key]: null })),
          disabled: disabled || stale,
          feedback: feedback(key),
        });
        const swap = (from: number, to: number) => update((state) => {
          const photos = [...state.photos];
          [photos[from], photos[to]] = [photos[to], photos[from]];
          return { ...state, photos };
        });
        return <>
          <section className="po-card ob-card cse-section" aria-label="Черновик">
            <div className="cse-version">
              <div className="cse-section-head">
                <h2>Черновик · версия {editor.base.version}</h2>
                {current.night && <span>{showcaseNightInterval(current.night)}</span>}
              </div>
              <p>{current.publishedVersion == null ? 'Пока не опубликовано' :
                'Для гостей опубликована версия ' + current.publishedVersion}</p>
              {locallyDirty ? <strong>Есть несохранённые изменения.</strong>
                : current.version !== current.publishedVersion && current.version !== '1' &&
                  <strong>Сохранены неопубликованные изменения</strong>}
            </div>
            <div className="cse-guide">
              <details>
                <summary>JPEG, PNG или статический WebP · до 32 МиБ и 32 Мп</summary>
                <p className="po-muted">Ограничение на один файл. Перед загрузкой автоматически уменьшим до 1,75 МиБ и 16 Мп, если нужно.</p>
              </details>
              {!night && <button type="button" className="ob-button cse-example-trigger"
                onClick={() => showExample(true)}>Посмотреть пример</button>}
            </div>
            {stale && <div className="po-notice" role="alert">
              <p>Черновик изменён в другом сеансе.</p>
              <button className="ob-button" type="button" disabled={disabled} onClick={resetToCurrent}>Открыть актуальную версию</button>
            </div>}
            <fieldset>
              {night ? <>
                <Field label="Название ночи">
                  <input type="text" disabled={disabled || stale} maxLength={120} value={draft.title ?? ''}
                    placeholder={current.night?.title || 'Клубная ночь'}
                    onChange={(e) => update((state) => ({ ...state, title: e.target.value }))} />
                </Field>
                <Field label="Описание ночи">
                  <textarea disabled={disabled || stale} rows={3} maxLength={1000} value={draft.description ?? ''}
                    onChange={(e) => update((state) => ({ ...state, description: e.target.value }))} />
                </Field>
                <ClubShowcaseAsset label="Афиша" imageClass="gs-poster" full crop
                  tip="Рекомендуем 1080 × 1350 (4:5). Можно выбрать другие пропорции. В карточке и подробностях видна вся афиша."
                  {...references('poster')} />
              </> : <>
                <div className="cse-gallery">
                  <ClubShowcaseAsset label="Логотип" imageClass={draft.logoPresentation === 'WORDMARK' ? 'gs-wordmark' : 'gs-logo'}
                    tip="Для знака рекомендуем 512 × 512 (1:1), для широкого логотипа — 1200 × 400 (3:1). Прозрачный фон сохраняют PNG и WebP."
                    {...references('logo')} />
                  <Field label="Отображение логотипа">
                    <select disabled={disabled || stale} value={draft.logoPresentation ?? 'MARK_AND_NAME'} onChange={(event) => {
                      const mode = event.currentTarget.value === 'WORDMARK' ? 'WORDMARK' : 'MARK_AND_NAME';
                      update((state) => ({ ...state, logoPresentation: mode }));
                    }}>
                      <option value="MARK_AND_NAME">Название рядом с логотипом</option>
                      <option value="WORDMARK">Название уже есть в логотипе</option>
                    </select>
                  </Field>
                  <p className="po-muted">{draft.logoPresentation === 'WORDMARK'
                    ? 'Широкий логотип отображается целиком. Если он не загрузится, гость увидит название клуба.'
                    : 'На обложке название появится под знаком, без обложки — рядом. Проверьте обе темы.'}</p>
                </div>
                <div className="cse-gallery">
                  <ClubShowcaseAsset label="Обложка" imageClass="gs-cover" crop
                    tip="Рекомендуем 1536 × 864 (16:9). Оставьте в центре спокойный фон для логотипа. Проверьте результат в предпросмотре."
                    {...references('cover')} />
                </div>
                <section className="cse-gallery" aria-label="Фотографии клуба">
                  <h3>Фотографии клуба <span className="po-muted">{draft.photos.length}/{maxShowcasePhotos}</span></h3>
                  <p className="po-muted">Интерьер и атмосфера клуба · рекомендуем 1600 × 1200 (4:3). Миниатюра обрезается, по нажатию видно всё фото.</p>
                  <ShowcaseUploadField label="Добавить фотографии" multiple
                    disabled={disabled || stale || draft.photos.length >= maxShowcasePhotos}
                    choose={(files) => uploads.enqueue('photos', files, maxShowcasePhotos - draft.photos.length)} />
                  {feedback('photos')}
                  {draft.photos.map((photo, index) => <ClubShowcaseAsset key={photo.assetId + '-' + index}
                    label={'Фото ' + (index + 1)} imageClass="gs-photo" crop reference={photo} asset={assets[photo.assetId]}
                    access={access} disabled={disabled || stale} update={(reference) => update((state) => ({
                      ...state, photos: state.photos.map((item, i) => i === index ? reference : item),
                    }))}
                    up={index > 0 ? () => swap(index, index - 1) : undefined}
                    down={index < draft.photos.length - 1 ? () => swap(index, index + 1) : undefined}
                    remove={() => update((state) => ({ ...state, photos: state.photos.filter((_, i) => i !== index) }))} />)}
                  <p role="status" className="po-muted">{locallyDirty
                    ? 'Изменения оформления ещё не сохранены. Нажмите «Сохранить черновик».'
                    : 'Галерея соответствует сохранённому черновику.'}</p>
                </section>
              </>}
            </fieldset>
            <div className="cse-actions cse-draft-tools">
              <button type="button" className="ob-button" onClick={() => setPreview(true)} disabled={disabled}>
                <Eye aria-hidden="true" size={17} /> Предпросмотр
              </button>
              <button type="button" className="po-primary" disabled={commandDisabled || stale || !locallyDirty} onClick={save}>Сохранить черновик</button>
            </div>
            {(command.blocked || Boolean(command.error)) && <div data-recovery={command.blocked || undefined} tabIndex={-1}>
              {command.resolving ? <p role="status" aria-busy="true">Проверяем сохранённый черновик…</p>
                : <CommandState command={command} refresh={command.unknown && pendingDraft.current ? checkDraft : undefined} />}
            </div>}
          </section>
          <section className="po-card ob-card cse-section" aria-label="Публикация">
            {confirming ? <>
              <h2 ref={confirmationHeading} tabIndex={-1}>Подтвердить публикацию</h2>
              <strong>{current.night ? draft.title || current.night.title : current.club.name} · версия {publishVersion}</strong>
              <p>{night ? 'Сохранённые материалы будут показаны гостям, которым доступна эта ночь.' :
                'Гости увидят сохранённые материалы, когда им будет доступна витрина клуба.'}</p>
              <div className="cse-actions">
                <button type="button" className="po-primary" disabled={commandDisabled || stale || locallyDirty} onClick={publish}>Подтвердить</button>
                <button type="button" className="ob-button" onClick={() => setPublishVersion(undefined)}>Отмена</button>
              </div>
            </> : <>
              <h2>Публикация</h2>
              {publishVersion && <p role="status">Версия изменилась. Проверьте черновик перед публикацией.</p>}
              {locallyDirty && <p className="po-muted">Сохраните черновик, чтобы опубликовать изменения.</p>}
              <button type="button" className="po-primary" onClick={() => setPublishVersion(current.version)}
                disabled={commandDisabled || stale || locallyDirty || current.publishedVersion === current.version}>Опубликовать</button>
            </>}
          </section>
          {preview && <ClubShowcasePreview access={access} snapshot={current} draft={draft} assets={assets} businessDate={businessDate}
            close={() => setPreview(false)} />}
          {example && <ClubShowcaseExample close={() => showExample(false)} />}
          {openNight && <ShowcaseNightPicker credential={credential} clubId={clubId} choose={(id, date) => {
            if (!disabled && leave()) openNight(id, date);
          }} disabled={disabled} />}
        </>;
      })()}
      {blocked && !denied && <div className="cse-recovery-bar">
        <button type="button" className="ob-button" onClick={() => {
          const status = editorSurface.current?.querySelector<HTMLElement>('[data-recovery]');
          status?.focus();
          status?.scrollIntoView({ block: 'center' });
        }}>{uploads.blocked ? 'К состоянию загрузки' : 'К состоянию операции'}</button>
      </div>}
    </div>
  </WorkPage>;
}

function ShowcaseNightPicker({ credential, clubId, choose, disabled, expandedInitially = false }: {
  expandedInitially?: boolean;
  credential: string;
  clubId: string;
  choose: (nightId: string, date: string) => void;
  disabled: boolean;
}) {
  const [expanded, setExpanded] = useState(expandedInitially);
  const upcoming = useRemote<CalendarView>(credential, expanded ? '/api/client/clubs/' + clubId + '/calendar' : null,
    undefined, { onSuccess(view) {
      if (!validCalendarView(view, clubId)) throw new OnboardingError(502, 'invalid_response');
    } });
  const archive = useRemote<{ nights: { id: string; date: string; title?: string }[] }>(
    credential, expanded ? '/api/client/clubs/' + clubId + '/showcase/archive' : null,
  );
  const nights = upcoming.data ? upcoming.data.nights
    .filter((night) => night.nightId && Date.parse(night.closesAt) > Date.now()) : undefined;
  return <details open={expanded} className="po-card ob-card cse-section cse-night-picker"
    onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary><CalendarDays aria-hidden="true" size={18} /> Оформление ночей</summary>
    {upcoming.loading && <p role="status">Загружаем сформированные ночи…</p>}
    {Boolean(upcoming.error) && <p className="po-muted">{errorMessage(upcoming.error)}</p>}
    {nights && nights.length === 0 && <p className="po-muted">Нет предстоящих сформированных ночей.</p>}
    {nights?.map((day) => <button key={day.nightId} type="button" className="ob-button" disabled={disabled}
      onClick={() => { if (day.nightId) choose(day.nightId, day.businessDate); }}>
      {nightTitle(day.businessDate)} · {dateLabel(day.businessDate)}
    </button>)}
    {archive.loading && <p role="status">Загружаем архив афиш…</p>}
    {Boolean(archive.error) && <p className="po-muted">{errorMessage(archive.error)}</p>}
    {Boolean(archive.data?.nights.length) && <h3>Архив афиш</h3>}
    {archive.data?.nights.map((night) => <button key={'archive-' + night.id} type="button" className="ob-button"
      disabled={disabled} onClick={() => choose(night.id, night.date)}>
      {night.title || nightTitle(night.date)} · {dateLabel(night.date)}
    </button>)}
  </details>;
}
