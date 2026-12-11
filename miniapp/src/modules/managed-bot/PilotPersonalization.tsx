import { useEffect, useRef, useState } from 'react';
import { Field } from '../client/OnboardingShared';
import type { ClubProfile } from '../client/onboarding.types';
import { prepareShowcaseImage } from '../client/showcaseImagePreparation';
import { FilePickerInput } from '../../shared/ui/FilePickerInput';
import type { Connection, PilotField, PilotRight } from './managedBotPilot.api';

type Section = 'profile' | 'welcome' | 'menu' | 'preview';
type FieldName = Exclude<PilotField, 'AVATAR'>;
type Draft = { value: string; original?: string };
const sections = [
  { id: 'profile', label: 'Профиль', right: 'APPEARANCE' },
  { id: 'welcome', label: 'Приветствие', right: 'WELCOME' },
  { id: 'menu', label: 'Кнопка и меню', right: 'MENU' },
] as const;
const fields: Record<FieldName, { label: string; max: number; required?: boolean; multiline?: boolean }> = {
  NAME: { label: 'Название бота', max: 64, required: true },
  SHORT_DESCRIPTION: { label: 'Краткое описание', max: 120, multiline: true },
  DESCRIPTION: { label: 'Полное описание', max: 512, multiline: true },
  WELCOME: { label: 'Текст приветствия', max: 500, multiline: true },
  OPEN_BUTTON: { label: 'Название кнопки Mini App', max: 64, required: true },
  GUEST_MENU: { label: 'Показывать «Мои брони» в гостевом меню', max: 20 },
};
const clubText = (value: string, cap: number) => Array.from(value).slice(0, cap).join('');
type Props = { club: ClubProfile; username?: string; rights: readonly PilotRight[];
  receipts?: Connection['receipts']; canSave: boolean; update: (field: PilotField, value?: string) => void; uploadAvatar: (file: File) => void };
export function PilotPersonalization(props: Props) {
  // Rights shape participates in editor identity. Preserve independent sections
  // while removing the revoked section and its private draft.
  const { rights } = props;
  const available = sections.filter(item => rights.includes(item.right));
  const [section, setSection] = useState<Section>();
  const view = section === 'preview' || available.some(item => item.id === section)
    ? section : available[0]?.id;
  return <div className="ob-card mb-card">
    <h2>Оформление бота</h2>
    <p>Изменения отдельных полей сохраняются независимо от профиля заведения.</p>
    <div className="mb-pilot-tabs" role="group" aria-label="Раздел оформления">
      {[...available, { id: 'preview', label: 'Предпросмотр' } as const].map(item =>
        <button key={item.id} className="ob-button" type="button" aria-pressed={view === item.id}
          onClick={() => setSection(item.id)}>{item.label}</button>)}
    </div>
    {available.map(item => <Editor key={item.id} {...props} section={item.id} view={view} />)}
  </div>;
}

function Editor({ club, username, receipts, canSave, update, uploadAvatar, section, view }: Props & {
  section: Exclude<Section, 'preview'>; view?: Section;
}) {
  const [draft, setDraft] = useState<Partial<Record<FieldName, Draft>>>({});
  useEffect(() => {
    setDraft(previous => {
      let next = previous;
      for (const [key, edit] of Object.entries(previous)) {
        const field = key as FieldName;
        const receipt = receipts?.[field];
        if (edit && receipt?.status === 'APPLIED' && receipt.appliedValue === edit.value) {
          if (next === previous) next = { ...previous };
          delete next[field];
        }
      }
      return next;
    });
  }, [receipts]);
  const [avatarFile, setAvatarFile] = useState<File>();
  const [avatarUrl, setAvatarUrl] = useState('');
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const url = avatarFile ? URL.createObjectURL(avatarFile) : '';
    setAvatarUrl(url);
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [avatarFile]);
  async function avatar(file?: File) {
    if (!file || preparing) return;
    setPreparing(true);
    setError('');
    try {
      const prepared = await prepareShowcaseImage(file, false);
      const url = URL.createObjectURL(prepared);
      try {
        const image = new Image();
        image.src = url;
        await image.decode();
      } finally { URL.revokeObjectURL(url); }
      setAvatarFile(prepared);
    } catch (failure) {
      setError(failure instanceof Error && failure.message && failure.name !== 'EncodingError'
        ? failure.message : 'Не удалось открыть изображение. Выберите JPEG или PNG.');
    } finally { setPreparing(false); }
  }
  const saved = (field: FieldName) => receipts?.[field]?.appliedValue;
  const defaults: Record<FieldName, string> = {
    NAME: clubText(club.name, 64), SHORT_DESCRIPTION: clubText(club.description ?? '', 120),
    DESCRIPTION: clubText(club.description ?? '', 512), WELCOME: '', OPEN_BUTTON: 'Открыть клуб', GUEST_MENU: 'CLUB',
  };
  // Initial club suggestions remain stable when the club profile is edited.
  const initial = useRef(defaults);
  const text = (field: FieldName) => draft[field]?.value ?? saved(field) ?? initial.current[field];
  const setText = (field: FieldName, value: string) => setDraft(previous => ({
    ...previous, [field]: { value, original: previous[field] ? previous[field]?.original : saved(field) },
  }));
  function renderField(field: FieldName) {
    const config = fields[field];
    const receipt = receipts?.[field];
    const value = text(field);
    const outline = draft[field];
    const applied = receipt?.status === 'APPLIED' && receipt.appliedValue === value;
    const conflict = outline && !applied && outline.original !== saved(field);
    const verify = receipt?.status === 'UNKNOWN';
    return <div className="mb-card">
      <Field label={config.label}>{field === 'GUEST_MENU'
        ? <input type="checkbox" checked={value === 'CLUB_AND_BOOKINGS'}
          onChange={event => setText(field, event.target.checked ? 'CLUB_AND_BOOKINGS' : 'CLUB')} />
        : config.multiline
          ? <textarea value={value} onChange={event => setText(field, clubText(event.target.value, config.max))} />
          : <input value={value} onChange={event => setText(field, clubText(event.target.value, config.max))} />}
      </Field>
      <p>{verify ? 'Результат применения не подтверждён.' : conflict
        ? 'Сохранённое значение изменилось. Сверьте его с черновиком.' : applied
          ? field === 'WELCOME' || field === 'GUEST_MENU' ? 'Сохранено в настройках бота.' : 'Применено в Telegram.'
          : receipt?.status === 'STALE' ? 'Настройку нужно применить заново после переподключения.' :
            receipt?.status === 'FAILED' ? 'Telegram не применил настройку.' : 'Значение пока не сохранено.'}</p>
      {conflict && !verify && <>
        <p>Сохранённое значение: {field === 'GUEST_MENU' ? saved(field) === 'CLUB' ? 'Только клуб' : 'Клуб и мои брони' : saved(field) || 'Пусто'}</p>
        <button className="ob-button" onClick={() => setDraft(previous => ({ ...previous, [field]: undefined }))}>Взять сохранённое значение</button>
        <button className="ob-button" onClick={() => setDraft(previous => ({
          ...previous, [field]: { value, original: saved(field) },
        }))}>Оставить мой черновик</button>
      </>}
      {verify ? <button className="ob-button" disabled={!canSave} onClick={() => update(field)}>Проверить применение · {config.label}</button>
        : <button className="ob-button" disabled={!canSave || applied || Boolean(conflict) || Boolean(config.required && !value.trim())}
          onClick={() => update(field, value)}>Сохранить · {config.label}</button>}
    </div>;
  }
  return <div hidden={view !== section && view !== 'preview'}>
    <div className="mb-card" hidden={view === 'preview'}>
      {!canSave && <p>Можно подготовить локальный черновик. Сохранение сейчас недоступно.</p>}
      {section === 'profile' && <>
        <button className="ob-button" onClick={() => {
          setText('NAME', defaults.NAME); setText('SHORT_DESCRIPTION', defaults.SHORT_DESCRIPTION); setText('DESCRIPTION', defaults.DESCRIPTION);
        }}>Подставить данные заведения</button>
        {renderField('NAME')}
        <Field label="Аватар · JPEG или PNG"><FilePickerInput accept="image/jpeg,image/png" disabled={preparing}
          onFiles={files => void avatar(files[0])} /></Field>
        <p>{receipts?.AVATAR?.status === 'UNKNOWN' ? 'Результат применения аватара не подтверждён.' :
          receipts?.AVATAR?.status === 'APPLIED' ? avatarFile ? 'Предыдущий аватар подтверждён. Выбранный файл пока в черновике.' : 'Аватар подтверждён при проверке транспорта.' :
            receipts?.AVATAR?.status === 'FAILED' ? 'Транспорт отклонил аватар.' : 'Изображение в черновике служит для примерки.'}</p>
        {receipts?.AVATAR?.status === 'UNKNOWN'
          ? <button className="ob-button" disabled={!canSave} onClick={() => update('AVATAR')}>Проверить применение аватара</button>
          : <button className="ob-button" disabled={!canSave || !avatarFile || preparing}
            onClick={() => { if (avatarFile) uploadAvatar(avatarFile); }}>Сохранить аватар</button>}
        {preparing && <p role="status">Готовим изображение…</p>}
        {error && <p role="alert">{error}</p>}
        {avatarUrl && <><img className="mb-avatar" src={avatarUrl} alt="Аватар из черновика" />
          <button className="ob-button" disabled={preparing} onClick={() => setAvatarFile(undefined)}>Убрать аватар</button></>}
        {renderField('SHORT_DESCRIPTION')}
        {renderField('DESCRIPTION')}
      </>}
      {section === 'welcome' && renderField('WELCOME')}
      {section === 'menu' && <>
        {renderField('OPEN_BUTTON')}
        <p>Кнопка открывает гостевую страницу этого заведения.</p>
        {renderField('GUEST_MENU')}
      </>}
    </div>
    {view === 'preview' && <div className="mb-card mb-preview">
      {section === 'profile' && <>
        {avatarUrl && <img className="mb-avatar" src={avatarUrl} alt="Аватар из черновика" />}
        <p><strong>{text('NAME') || club.name}</strong>{username && <><br />@{username}</>}</p>
        {text('SHORT_DESCRIPTION') && text('SHORT_DESCRIPTION') !== text('DESCRIPTION') && <p>{text('SHORT_DESCRIPTION')}</p>}
        {text('DESCRIPTION') && <p>{text('DESCRIPTION')}</p>}
      </>}
      {section === 'welcome' && text('WELCOME') && <p className="mb-message">{text('WELCOME')}</p>}
      {section === 'menu' && <ul><li>{text('OPEN_BUTTON') || 'Открыть клуб'}</li>
        {text('GUEST_MENU') === 'CLUB_AND_BOOKINGS' && <li>Мои брони</li>}</ul>}
    </div>}
  </div>;
}
