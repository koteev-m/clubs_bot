import { useEffect, useRef, useState } from 'react';
import { CalendarDays, Eye } from 'lucide-react';
import { CommandState, Field, Shell, useUnsavedChanges } from './OnboardingShared';
import { authorityLost, errorMessage, OnboardingError } from './onboarding.api';
import { useCommand, useRemote } from './onboarding.hooks';
import { dateLabel, nightTitle, validCalendarView, type CalendarView } from './calendar';
import ClubShowcaseAsset, { ShowcaseUploadField } from './ClubShowcaseAssets';
import ClubShowcasePreview, { showcaseNightInterval } from './ClubShowcasePreview';
import ClubShowcaseExample from './ClubShowcaseExample';
import {
  canonicalDraft, checkShowcaseSnapshot, maxShowcasePhotos, newShowcaseRef,
  showcaseErrorMessage, validShowcaseUpload,
  type ShowcaseAsset, type ShowcaseDraft, type ShowcaseRef, type ShowcaseSnapshot, type ShowcaseUpload,
} from './clubShowcase.types';
import { prepareShowcaseImage } from './showcaseImagePreparation';
import { fileUploadPaused, useFileUploadReady } from '../../shared/ui/FilePickerInput';
import { useClubRequestScope } from './clubRequestScope';
import './club-showcase-editor.css';

interface Props {
  credential: string;
  clubId: string;
  initialNightId?: string;
  initialNightDate?: string;
  canEditNights?: boolean;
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
  return <Editor key={nightId ?? 'club'} {...props} nightId={nightId} businessDate={props.initialNightDate ?? picked?.date}
    back={picked?.id === nightId && picked ? () => setPicked(undefined) : props.back}
    openNight={!nightId && props.canEditNights ? (id, date) => setPicked({ id, date }) : undefined} />;
}

type EditorState = { base: ShowcaseSnapshot; current: ShowcaseSnapshot; draft: ShowcaseDraft };

function hasLocalChanges(state: EditorState, night: boolean): boolean {
  return JSON.stringify(canonicalDraft(state.base.draft, night)) !== JSON.stringify(canonicalDraft(state.draft, night));
}

function Editor({ credential, clubId, nightId, businessDate, back, openNight, reportDirty, reportPending }: Props & {
  nightId?: string;
  businessDate?: string;
  openNight?: (nightId: string, date: string) => void;
}) {
  const path = '/api/client/clubs/' + clubId + '/showcase' + (nightId ? '/nights/' + nightId : '');
  const night = Boolean(nightId);
  const [editor, setEditor] = useState<EditorState>();
  const [uploaded, setUploaded] = useState<Record<string, ShowcaseAsset>>({});
  const [preparing, setPreparing] = useState(false);
  const preparation = useRef<AbortController>();
  useEffect(() => () => preparation.current?.abort(), []);
  const [uploadError, setUploadError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [preview, setPreview] = useState(false);
  const [example, showExample] = useState(false);
  const [notice, setNotice] = useState('');
  const confirmationHeading = useRef<HTMLHeadingElement>(null);
  const uploadReady = useFileUploadReady();
  const scope = useClubRequestScope();
  const command = useCommand<ShowcaseSnapshot | ShowcaseUpload>(credential, {
    canSend: (body) => !(body instanceof FormData) || uploadReady(),
  });

  function receive(snapshot: ShowcaseSnapshot, replaceDraft: boolean) {
    checkShowcaseSnapshot(snapshot, nightId);
    setEditor((state) => {
      if (state && (BigInt(snapshot.version) < BigInt(state.current.version) ||
        BigInt(snapshot.publishedVersion ?? 0) < BigInt(state.current.publishedVersion ?? 0))) return state;
      if (state && !replaceDraft && hasLocalChanges(state, night)) {
        return { ...state, current: snapshot };
      }
      return { base: snapshot, current: snapshot, draft: canonicalDraft(snapshot.draft, night) };
    });
  }

  const remote = useRemote<ShowcaseSnapshot>(credential, path, undefined, {
    retainOnForeground: true,
    onSuccess: (snapshot) => receive(snapshot, false),
    onError: (error) => {
      if (!authorityLost(error)) return;
      preparation.current?.abort();
      setPreparing(false);
      setEditor(undefined);
      setUploaded({});
      setPreview(false);
    },
  });

  const locallyDirty = editor ? hasLocalChanges(editor, night) : false;
  const blocked = command.blocked || preparing;
  const leave = useUnsavedChanges(locallyDirty || blocked, reportDirty);
  useEffect(() => {
    reportPending?.(blocked);
    return () => reportPending?.(false);
  }, [blocked, reportPending]);
  useEffect(() => {
    if (confirming) confirmationHeading.current?.focus();
  }, [confirming]);

  const denied = authorityLost(command.error) || authorityLost(remote.error);
  const stale = Boolean(editor && editor.current.version !== editor.base.version);
  // iOS can focus the page before it delivers the file. Keep the native
  // inputs enabled while the background GET revalidates this same editor.
  const disabled = blocked || denied;
  const commandDisabled = disabled || remote.loading || remote.revalidating || Boolean(remote.error);
  const title = night ? 'Оформление ночи' : 'Оформление клуба';
  const error = remote.error || (!command.unknown && command.error) || undefined;
  const backToPrevious = () => {
    if (blocked) return;
    if (confirming) setConfirming(false);
    else if (leave()) back();
  };

  function update(change: (draft: ShowcaseDraft) => ShowcaseDraft) {
    setUploadError('');
    setNotice('');
    setConfirming(false);
    setEditor((state) => state && ({ ...state, draft: change(state.draft) }));
  }

  async function upload(file: File, place: (draft: ShowcaseDraft, reference: ShowcaseRef) => ShowcaseDraft) {
    if (disabled || stale || preparation.current) return;
    const controller = new AbortController();
    const uploadPath = path + '/upload';
    const ticket = scope?.capture(credential, uploadPath);
    const untrack = scope?.track(ticket, () => controller.abort());
    preparation.current = controller;
    setPreparing(true);
    setUploadError('');
    setNotice('');
    try {
      const prepared = await prepareShowcaseImage(file, night);
      if (controller.signal.aborted) return;
      if (!uploadReady()) throw new Error(fileUploadPaused);
      const body = new FormData();
      body.set('file', prepared);
      command.run(uploadPath, body, (response) => {
        const asset = response as ShowcaseUpload;
        if (!validShowcaseUpload(asset, path)) throw new OnboardingError(502, 'invalid_response');
        setUploaded((previous) => ({ ...previous, [asset.assetId]: asset }));
        update((draft) => place(draft, newShowcaseRef(asset.assetId)));
        if (prepared !== file) setNotice('Изображение подготовлено и загружено');
      });
    } catch (error) {
      if (!controller.signal.aborted) {
        setUploadError(error instanceof Error ? error.message : 'Не удалось подготовить изображение. Выберите другой файл.');
      }
    } finally {
      untrack?.();
      if (preparation.current === controller) {
        preparation.current = undefined;
        setPreparing(false);
      }
    }
  }

  function save() {
    if (!editor || commandDisabled || stale || !locallyDirty) return;
    setNotice('');
    command.run(path + '/draft', {
      expectedVersion: editor.base.version,
      draft: canonicalDraft(editor.draft, night),
    }, (response) => {
      receive(response as ShowcaseSnapshot, true);
      setUploaded({});
      setNotice('Черновик сохранён');
    });
  }

  function publish() {
    if (!editor || commandDisabled || stale || locallyDirty || !confirming) return;
    setConfirming(false);
    setNotice('');
    command.run(path + '/publish', { expectedVersion: editor.base.version }, (response) => {
      receive(response as ShowcaseSnapshot, true);
      setNotice('Оформление опубликовано');
    });
  }

  function resetToCurrent() {
    if (!editor || (locallyDirty && !window.confirm('Открыть актуальный черновик и отказаться от несохранённых правок?'))) return;
    receive(editor.current, true);
    setUploaded({});
    setConfirming(false);
    setNotice('');
    command.reset();
  }

  return <Shell title={title} subtitle={editor?.current.club.name} back={backToPrevious} backDisabled={blocked}>
    <div className="cse-editor">
      {remote.loading && <p role="status" aria-busy="true">Загружаем черновик…</p>}
      {error && <div className="po-notice" role="alert">
        <p>{showcaseErrorMessage(error) ?? errorMessage(error)}</p>
        {!command.blocked && <button type="button" className="ob-button" onClick={remote.refresh}>Обновить данные</button>}
      </div>}
      {preparing && <p role="status" aria-busy="true">Подготавливаем изображение…</p>}
      {uploadError && <p className="po-notice" role="alert">{uploadError}</p>}
      {(command.saving || command.unknown) && <CommandState command={command} />}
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
          upload: (file: File) => upload(file, (state, reference) => ({ ...state, [key]: reference })),
          remove: () => update((state) => ({ ...state, [key]: null })),
        });
        const swap = (from: number, to: number) => update((state) => {
          const photos = [...state.photos];
          [photos[from], photos[to]] = [photos[to], photos[from]];
          return { ...state, photos };
        });
        return <>
          <section className="po-card ob-card cse-section" aria-label="Черновик">
            <div className="cse-section-head">
              <h2>Черновик</h2>
              <span className="cm-status">{current.version === current.publishedVersion ? 'Опубликован' :
                current.publishedVersion === null && current.version === '1' ? 'Не опубликован' :
                  'Сохранены неопубликованные изменения'}</span>
            </div>
            {locallyDirty && <p className="po-muted">Есть несохранённые изменения.</p>}
            {current.night && <p className="po-muted">{showcaseNightInterval(current.night)}</p>}
            <p className="po-muted">JPEG или PNG. Крупные файлы подготавливаются на устройстве. На сервер отправляется до 1,75 МиБ и 16 Мп.</p>
            {night
              ? <p className="po-muted">Афиша анонсирует конкретную ночь. Гость может открыть её целиком из карточки события.</p>
              : <button type="button" className="ob-button cse-example-trigger" onClick={() => showExample(true)}>Посмотреть пример</button>}
            {stale && <div className="po-notice" role="alert">
              <p>Черновик изменён в другом сеансе.</p>
              <button className="ob-button" type="button" disabled={disabled} onClick={resetToCurrent}>Открыть актуальную версию</button>
            </div>}
            <fieldset disabled={disabled || stale}>
              {night ? <>
                <Field label="Название ночи">
                  <input type="text" maxLength={120} value={draft.title ?? ''}
                    placeholder={current.night?.title || 'Клубная ночь'}
                    onChange={(e) => update((state) => ({ ...state, title: e.target.value }))} />
                </Field>
                <Field label="Описание ночи">
                  <textarea rows={3} maxLength={1000} value={draft.description ?? ''}
                    onChange={(e) => update((state) => ({ ...state, description: e.target.value }))} />
                </Field>
                <ClubShowcaseAsset label="Афиша" imageClass="gs-preview" crop {...references('poster')} />
              </> : <>
                <div className="cse-gallery">
                  <ClubShowcaseAsset label="Логотип" imageClass={draft.logoPresentation === 'WORDMARK' ? 'gs-wordmark' : 'gs-logo'}
                    {...references('logo')} />
                  <Field label="Отображение логотипа">
                    <select value={draft.logoPresentation ?? 'MARK_AND_NAME'} onChange={(event) => {
                      const mode = event.currentTarget.value === 'WORDMARK' ? 'WORDMARK' : 'MARK_AND_NAME';
                      update((state) => ({ ...state, logoPresentation: mode }));
                    }}>
                      <option value="MARK_AND_NAME">Знак + название</option>
                      <option value="WORDMARK">Логотип с названием</option>
                    </select>
                  </Field>
                  <p className="po-muted">{draft.logoPresentation === 'WORDMARK'
                    ? 'Широкий логотип отображается целиком. Если он не загрузится, гость увидит название клуба.'
                    : 'Знак рядом с названием клуба. Проверьте читаемость в обеих темах.'}</p>
                </div>
                <div className="cse-gallery">
                  <ClubShowcaseAsset label="Обложка" imageClass="gs-cover" crop {...references('cover')} />
                  <p className="po-muted">Главное фото клуба. Выберите кадр с выразительной деталью и проверьте обрезку.</p>
                </div>
                <section className="cse-gallery" aria-label="Фотографии клуба">
                  <h3>Фотографии клуба <span className="po-muted">{draft.photos.length}/{maxShowcasePhotos}</span></h3>
                  <p className="po-muted">Постоянная подборка фотографий интерьера и атмосферы. Снимки отдельной вечеринки относятся к фотоотчёту.</p>
                  {draft.photos.map((photo, index) => <ClubShowcaseAsset key={photo.assetId + '-' + index}
                    label={'Фото ' + (index + 1)} imageClass="gs-photo" crop reference={photo} asset={assets[photo.assetId]}
                    access={access} update={(reference) => update((state) => ({
                      ...state, photos: state.photos.map((item, i) => i === index ? reference : item),
                    }))}
                    up={index > 0 ? () => swap(index, index - 1) : undefined}
                    down={index < draft.photos.length - 1 ? () => swap(index, index + 1) : undefined}
                    remove={() => update((state) => ({ ...state, photos: state.photos.filter((_, i) => i !== index) }))} />)}
                  {draft.photos.length < maxShowcasePhotos && <ShowcaseUploadField label="Добавить фотографию"
                    choose={(file) => upload(file, (state, reference) => ({ ...state, photos: [...state.photos, reference] }))} />}
                </section>
              </>}
            </fieldset>
            <div className="cse-actions">
              <button type="button" className="ob-button" onClick={() => setPreview(true)} disabled={disabled}>
                <Eye aria-hidden="true" size={17} /> Предпросмотр
              </button>
              <button type="button" className="po-primary" disabled={commandDisabled || stale || !locallyDirty} onClick={save}>Сохранить черновик</button>
            </div>
          </section>
          <section className="po-card ob-card cse-section" aria-label="Публикация">
            {confirming ? <>
              <h2 ref={confirmationHeading} tabIndex={-1}>Подтвердить публикацию</h2>
              <p>{night ? 'Сохранённые материалы будут показаны гостям, которым доступна эта ночь.' :
                'Гости увидят сохранённые материалы, когда им будет доступна витрина клуба.'}</p>
              <div className="cse-actions">
                <button type="button" className="po-primary" disabled={commandDisabled || stale || locallyDirty} onClick={publish}>Подтвердить</button>
                <button type="button" className="ob-button" onClick={() => setConfirming(false)}>Отмена</button>
              </div>
            </> : <>
              <h2>Публикация</h2>
              {locallyDirty && <p className="po-muted">Сохраните черновик, чтобы опубликовать изменения.</p>}
              <button type="button" className="po-primary" onClick={() => setConfirming(true)}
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
    </div>
  </Shell>;
}

function ShowcaseNightPicker({ credential, clubId, choose, disabled }: {
  credential: string;
  clubId: string;
  choose: (nightId: string, date: string) => void;
  disabled: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const upcoming = useRemote<CalendarView>(credential, expanded ? '/api/client/clubs/' + clubId + '/calendar' : null,
    undefined, { onSuccess(view) {
      if (!validCalendarView(view, clubId)) throw new OnboardingError(502, 'invalid_response');
    } });
  const archive = useRemote<{ nights: { id: string; date: string; title?: string }[] }>(
    credential, expanded ? '/api/client/clubs/' + clubId + '/showcase/archive' : null,
  );
  const nights = upcoming.data?.canWrite ? upcoming.data.nights
    .filter((night) => night.nightId && Date.parse(night.closesAt) > Date.now()) : undefined;
  return <details className="po-card ob-card cse-section cse-night-picker"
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
