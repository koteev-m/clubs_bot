import { useEffect, useRef, useState } from 'react';
import { Bot, Link2, QrCode } from 'lucide-react';
import { QRCodeCanvas } from 'qrcode.react';
import { ManagerAccess } from '../client/ManagerAccess';
import { Field, Shell } from '../client/OnboardingShared';
import { useCommand, useRemote } from '../client/onboarding.hooks';
import { OnboardingError, recoverableClientRead } from '../client/onboarding.api';
import type { ClubProfile } from '../client/onboarding.types';
import { FilePickerInput } from '../../shared/ui/FilePickerInput';
import {
  botMenus, botRights, botStatuses, botUsername, decodeBotReceipt, decodeBotState, managedBotApi,
  permitsBotCommand, validAvatar, type BotAppearance, type BotCommand, type BotMenu, type BotRight, type BotState,
} from './managedBot.api';
import { botDraft, matchesSettingsReceipt, reconcileBotDraft, settingsBinding, type SettingsReceipt, type SettingsField } from './managedBot.drafts';
import './managed-bot.css';

type Props = {
  credential: string; club: ClubProfile; back: () => void; reportPending: (pending: boolean) => void;
};
type Pane = 'overview' | 'settings' | 'access';
type Run = (command: BotCommand) => void;
const savedMessage: Record<BotCommand['action'], string> = {
  REQUEST: 'Заявка на создание сохранена.',
  CONFIRM: 'Привязка подтверждена.',
  DISABLE: 'Подключение отключено.',
  APPEARANCE: 'Метка оформления сохранена.',
  WELCOME: 'Приветствие сохранено.',
  MENU: 'Меню сохранено.',
  GRANT: 'Доступы обновлены.',
};
const sections = { APPEARANCE: 'appearance', WELCOME: 'welcome', MENU: 'menu' } as const;
type Outcome = { version: string; request: BotCommand; setting?: SettingsReceipt };

function permittedPane(state: BotState, pane: Pane) {
  return pane === 'overview' || (pane === 'access'
    ? state.actor === 'OWNER' && state.recipients !== undefined
    : Object.values(sections).some(field => state[field] !== undefined));
}
function matchesOutcome(outcome: Outcome, state: BotState) {
  if (outcome.version !== state.version) return false;
  if (outcome.setting) return matchesSettingsReceipt(outcome.setting, state);
  const { request } = outcome;
  switch (request.action) {
    case 'REQUEST': return state.status === 'REQUESTED' && state.requestExpired === false && Boolean(state.requestId);
    case 'CONFIRM': return state.status === 'CONNECTED' && state.usable === true;
    case 'DISABLE': return state.status === 'DISABLED' && state.usable === false;
    case 'GRANT': {
      const recipient = state.recipients?.find(item => item.id === request.assignmentId && item.revision === request.expectedAssignmentVersion);
      return recipient !== undefined && request.changes.every(item => recipient.permissions.includes(item.permission as BotRight) === item.enabled);
    }
    default: return false;
  }
}
function connectionTitle(state: BotState) {
  if (state.requestExpired) return 'Срок заявки истёк';
  if (state.status === 'CONNECTED' && !state.usable) return 'Подключение недоступно';
  if (state.status === 'REQUESTED' && state.actor === 'OWNER' && !state.requestId) return 'Не удалось подтвердить состояние заявки';
  if (state.status === 'CANDIDATE' && !permitsBotCommand(state, { action: 'CONFIRM' })) return 'Бот создан · привязка не подтверждена';
  return state.status && botStatuses[state.status];
}
function normalizeSetting(text: string) {
  // Match Kotlin Char.isWhitespace at the field boundaries.
  const space = (character: string) => {
    const code = character.charCodeAt(0);
    return (code >= 9 && code <= 13) || (code >= 28 && code <= 31) || /\p{Z}/u.test(character);
  };
  let start = 0;
  let end = text.length;
  while (start < end && space(text[start])) start++;
  while (end > start && space(text[end - 1])) end--;
  return text.slice(start, end);
}

export default function ManagedBot(props: Props) {
  // A changed authenticated identity or club cannot reuse pending writes or drafts.
  return <ManagedBotSession key={JSON.stringify([props.credential, props.club.clientId, props.club.id])} {...props} />;
}
function ManagedBotSession({ credential, club, back, reportPending }: Props) {
  const [pane, setPane] = useState<Pane>('overview');
  const [notice, setNotice] = useState<{ text: string; outcome?: Outcome }>();
  const [binding, setBinding] = useState<string>();
  const [disabling, setDisabling] = useState<string>();
  const [suggested, setSuggested] = useState('');
  const [receipt, setReceipt] = useState<SettingsReceipt>();
  const awaitingCheck = useRef<Outcome>();
  const checkingUnknown = useRef(false);
  const [unknownChecked, setUnknownChecked] = useState(false);
  const inFlight = useRef<{ request: BotCommand; version: string }>();
  const remote = useRemote<BotState>(credential, managedBotApi.read(club.id), undefined, {
    retainOnForeground: true,
    retainOnFailure: true,
    onSuccess(data) {
      const current = decodeBotState(data, club);
      if (checkingUnknown.current) {
        checkingUnknown.current = false;
        setUnknownChecked(true);
      }
      const outcome = awaitingCheck.current;
      if (!outcome) {
        setNotice(previous => previous?.outcome && !matchesOutcome(previous.outcome, current) ? undefined : previous);
        return;
      }
      awaitingCheck.current = undefined;
      const confirmed = matchesOutcome(outcome, current);
      setReceipt(confirmed ? outcome.setting : undefined);
      setNotice(confirmed ? { text: savedMessage[outcome.request.action], outcome } :
        { text: 'Сохранение не подтверждено текущими данными. Проверьте значения перед повторным сохранением.' });
    },
    onError(error) {
      checkingUnknown.current = false;
      setUnknownChecked(false);
      if (!recoverableClientRead(error) || (error instanceof OnboardingError && error.code === 'invalid_response')) {
        awaitingCheck.current = undefined;
        setReceipt(undefined);
        setNotice(undefined);
      }
    },
  });
  const temporary = recoverableClientRead(remote.error) &&
    !(remote.error instanceof OnboardingError && remote.error.code === 'invalid_response');
  const state = !remote.error || temporary ? remote.data : undefined;
  const ready = Boolean(state) && !remote.loading && !remote.stale && !remote.error;
  const rights = ready ? state : undefined;
  const command = useCommand<unknown>(credential, {
    preserveUnknownOnRetryFailure: true,
    canSend: body => {
      const { expectedVersion, ...requested } = body as BotCommand & { expectedVersion?: string };
      return Boolean(rights && expectedVersion === rights.version && permitsBotCommand(rights, requested));
    },
    onError(error) {
      if (!(error instanceof OnboardingError) || error.status !== 0) remote.refresh();
    },
  });
  const pending = command.saving || command.resolving;
  const denied = remote.error instanceof OnboardingError && [401, 403, 404].includes(remote.error.status);
  const unavailable = (!state || Boolean(remote.error)) && !remote.loading && !remote.retrying;
  const view = state && permittedPane(state, pane) ? pane : 'overview';
  const blocked = !ready || command.blocked;

  useEffect(() => {
    reportPending(pending);
    return () => reportPending(false);
  }, [pending, reportPending]);

  function run(request: BotCommand) {
    if (!rights || blocked || !permitsBotCommand(rights, request)) return;
    const setting = 'value' in request ? sections[request.action] : undefined;
    const editedValue = 'value' in request ? request.value : '';
    const normalized = request.action === 'APPEARANCE' || request.action === 'WELCOME'
      ? { ...request, value: normalizeSetting(request.value) } : request;
    inFlight.current = { request: normalized, version: rights.version };
    const { path, body } = managedBotApi.command(club.id, rights, normalized);
    setNotice(undefined);
    setReceipt(undefined);
    setUnknownChecked(false);
    command.run(path, body, response => {
      const version = decodeBotReceipt(response, rights.version);
      awaitingCheck.current = {
        version, request: normalized,
        setting: setting && 'value' in normalized ? { previous: rights, version, section: setting, value: normalized.value, editedValue } : undefined,
      };
      setBinding(undefined);
      setDisabling(undefined);
      remote.refresh();
      return true;
    });
  }
  const retryable = command.unknown && rights && inFlight.current &&
    inFlight.current.version === rights.version && permitsBotCommand(rights, inFlight.current.request);
  const candidate = permitsBotCommand(rights, { action: 'CONFIRM' }) ? rights?.username : undefined;
  const bindingIdentity = candidate ? JSON.stringify([rights?.version, candidate]) : undefined;
  const goBack = () => {
    if (pending) return;
    if (view !== 'overview') setPane('overview');
    else back();
  };
  return <Shell title={view === 'settings' ? 'Настройки бота' : view === 'access' ? 'Доступы к боту' : 'Отдельный бот клуба'}
    subtitle={club.name} back={goBack} backDisabled={pending}>
    <div className="mb-stack">
      {unavailable && <section className="po-card ob-card">
        <h2>{denied && (club.businessRole !== 'BUSINESS_OWNER' || (remote.error as OnboardingError).status !== 404) ?
          'Нет доступа к боту' : 'Проверка недоступна'}</h2>
        <p>Кабинет сейчас не может подтвердить доступ и состояние бота для этого клуба.</p>
        <button className="ob-button" onClick={remote.refresh}>Проверить снова</button>
      </section>}
      {remote.loading && <p role="status">Проверяем подключение…</p>}
      {!remote.loading && remote.stale && !unavailable && <p role="status">Сверяем состояние и доступы…</p>}
      {notice && ready && <p role="status">{notice.text}</p>}
      {Boolean(command.error) && !command.unknown && <p role="alert">Действие не подтверждено. Проверьте актуальные права и версию.</p>}
      {command.unknown && state && <section className="po-card ob-card" aria-label="Результат команды">
        <p role="status">Ответ не получен. Проверьте текущее состояние или повторите ту же команду.</p>
        <button className="ob-button" onClick={() => {
          checkingUnknown.current = true;
          setUnknownChecked(false);
          remote.refresh();
        }} disabled={pending}>Проверить состояние</button>
        {retryable && <button className="ob-button" onClick={command.retry}>Повторить ту же команду</button>}
        {unknownChecked && rights && <button className="ob-button" onClick={() => {
          if (!command.acknowledgeUnknown()) return;
          inFlight.current = undefined;
          setUnknownChecked(false);
          setNotice({ text: 'Актуальное состояние загружено. Результат предыдущей команды не подтверждён.' });
        }}>Продолжить с текущим состоянием</button>}
        <button className="ob-button" onClick={back}>Вернуться к карточке клуба</button>
      </section>}
      {state && view === 'overview' && <>
        {state.status && <section className="po-card ob-card mb-card">
          <h2><Bot size={21} aria-hidden="true" />{ready ? connectionTitle(state) : 'Проверяем состояние подключения'}</h2>
          {rights?.status === 'CONNECTED' && rights.username && <p>@{rights.username}</p>}
          {rights?.status === 'CONNECTED' && !rights.usable &&
            <p>Кабинет сейчас не может подтвердить работоспособность подключения.</p>}
          {rights?.requestExpired && <p>{permitsBotCommand(rights, { action: 'REQUEST' }) ?
            'Эту заявку больше нельзя подтвердить. Можно подать новую.' : 'Эту заявку больше нельзя подтвердить.'}</p>}
          {rights?.status === 'REQUESTED' && rights.requestExpired === false && rights.requestId && <>
            {suggested && <p>Предложенный username @{suggested}</p>}
            <p>Подтверждение кандидата выполняет управляющий бот тестового стенда. Незавершённая заявка истекает автоматически.</p>
          </>}
          <button className="ob-button" onClick={remote.refresh} disabled={pending}>Проверить состояние</button>
        </section>}
        {state.status === 'NOT_CONNECTED' && state.actions.includes('REQUEST') &&
          <div hidden={!ready}><CreateBot club={club} blocked={blocked}
            submit={username => { setSuggested(username); run({ action: 'REQUEST', suggestedUsername: username || undefined }); }} /></div>}
        {rights?.requestExpired && permitsBotCommand(rights, { action: 'REQUEST' }) &&
          <button className="ob-button" disabled={blocked} onClick={() => run({ action: 'REQUEST' })}>Подать новую заявку</button>}
        {candidate && <section className="po-card ob-card mb-card">
          <h2>Кандидат из Telegram</h2><p>@{candidate}</p>
          {suggested && suggested !== candidate && <p>Предложенный username был @{suggested}.</p>}
          {binding === bindingIdentity
            ? <><p>Привязать @{candidate} к клубу «{club.name}»?</p>
              <button className="ob-button ob-primary" disabled={blocked} onClick={() => run({ action: 'CONFIRM' })}>Подтвердить привязку</button>
              <button className="ob-button" disabled={pending} onClick={() => setBinding(undefined)}>Вернуться</button></>
            : <button className="ob-button ob-primary" disabled={blocked} onClick={() => setBinding(bindingIdentity)}>Проверить привязку</button>}
        </section>}
        {rights && permitsBotCommand(rights, { action: 'DISABLE' }) && <section className="po-card ob-card mb-card">
          <h2>Отключение бота</h2>
          {disabling === rights.version ? <>
            <p>Гостевая ссылка перестанет открывать данные клуба. Ожидающие сообщения будут отменены. В этом предпросмотре восстановить подключение нельзя.</p>
            <button className="ob-button" disabled={blocked} onClick={() => run({ action: 'DISABLE' })}>Подтвердить отключение</button>
            <button className="ob-button" onClick={() => setDisabling(undefined)}>Оставить подключение</button>
          </> : <button className="ob-button" disabled={blocked} onClick={() => setDisabling(rights.version)}>Отключить бота</button>}
        </section>}
        {rights && permittedPane(rights, 'settings') && <button className="ob-button" disabled={pending} onClick={() => setPane('settings')}>Настройки бота</button>}
        {rights && permittedPane(rights, 'access') && <button className="ob-button" disabled={pending} onClick={() => setPane('access')}>Доступы к боту</button>}
        {rights?.previewEntry && <BotSharing key={rights.previewEntry} path={rights.previewEntry} />}
      </>}
      {state && view === 'settings' && <div hidden={!ready}><BotSettings state={state} receipt={receipt} club={club} blocked={blocked} run={run} /></div>}
      {state?.recipients && view === 'access' && <div hidden={!ready}><BotAccess key={state.version} state={state} blocked={blocked} run={run} /></div>}
    </div>
  </Shell>;
}

function CreateBot({ club, blocked, submit }: { club: ClubProfile; blocked: boolean; submit: (username: string) => void }) {
  const [username, setUsername] = useState('');
  const normalized = username.trim().replace(/^@/, '');
  const valid = !normalized || botUsername.test(normalized);
  return <form className="po-card ob-card mb-card" onSubmit={event => {
    event.preventDefault();
    if (!blocked && valid) submit(normalized);
  }}>
    <h2>Создать подключение для клуба «{club.name}»</h2>
    <Field label="Предлагаемый username"><input value={username} maxLength={33} disabled={blocked} autoCapitalize="none" autoCorrect="off"
      spellCheck={false} onChange={e => setUsername(e.target.value)} /></Field>
    <p>Имя служит подсказкой для тестового сценария. Кабинет покажет фактический username после подтверждения тестовым Telegram.</p>
    <button className="ob-button ob-primary" disabled={blocked || !valid}>Подготовить создание</button>
  </form>;
}

function BotSettings({ state, receipt, club, blocked, run }: {
  state: BotState; receipt?: SettingsReceipt; club: ClubProfile; blocked: boolean; run: Run;
}) {
  const [draft, setDraft] = useState(() => botDraft(state));
  if (draft.snapshot !== state) setDraft(reconcileBotDraft(draft, state, receipt));
  const { appearance, welcome, menu } = draft.fields;
  const setField = <K extends SettingsField>(section: K, value: typeof draft.fields[K]) =>
    setDraft(previous => previous.fields[section] === undefined ? previous :
      ({ ...previous, fields: { ...previous.fields, [section]: value }, replaced: previous.replaced.filter(item => item !== section) }));
  const [preview, setPreview] = useState(false);
  return <>
    <p>Эти настройки сохраняются для закрытого предпросмотра. Они не меняют профиль клуба и оформление в Telegram.</p>
    {draft.replaced.length > 0 && <p role="status">Серверные настройки изменились. Проверьте локальные правки перед сохранением.</p>}
    {appearance !== undefined && <>
      <section className="po-card ob-card mb-card"><h2>Оформление предпросмотра</h2>
        <Field label="Метка оформления"><input value={appearance} maxLength={100} disabled={blocked}
          onChange={event => setField('appearance', event.target.value)} /></Field>
        <button className="ob-button ob-primary" disabled={blocked || normalizeSetting(appearance) === state.appearance}
          onClick={() => run({ action: 'APPEARANCE', value: appearance })}>Сохранить метку</button>
      </section>
      <FutureAppearance key={settingsBinding(state)} club={club} blocked={blocked} />
    </>}
    {welcome !== undefined && <section className="po-card ob-card mb-card"><h2>Приветствие</h2>
      <Field label="Текст приветствия"><textarea value={welcome} maxLength={500} disabled={blocked} onChange={e => setField('welcome', e.target.value)} /></Field>
      <button className="ob-button ob-primary" disabled={blocked || normalizeSetting(welcome) === state.welcome}
        onClick={() => run({ action: 'WELCOME', value: welcome })}>Сохранить приветствие</button>
    </section>}
    {menu !== undefined && <section className="po-card ob-card mb-card"><h2>Гостевое меню</h2>
      <Field label="Разделы клуба"><select value={menu} disabled={blocked} onChange={event => setField('menu', event.target.value as BotMenu)}>
        {(Object.keys(botMenus) as BotMenu[]).map(key => <option key={key} value={key}>{botMenus[key]}</option>)}
      </select></Field>
      <button className="ob-button ob-primary" disabled={blocked || menu === state.menu}
        onClick={() => run({ action: 'MENU', value: menu })}>Сохранить меню</button>
    </section>}
    <button className="ob-button" disabled={blocked} onClick={() => setPreview(!preview)} aria-expanded={preview}>Предпросмотр бота</button>
    {preview && !blocked && <section className="po-card ob-card mb-card mb-preview" aria-label="Предпросмотр бота">
      <h2>Предпросмотр</h2>
      <strong>{club.name}</strong>
      {appearance && <p>{appearance}</p>}
      {welcome && <p className="mb-message">{welcome}</p>}
      {menu && <p>{botMenus[menu]}</p>}
    </section>}
  </>;
}

function BotAccess({ state, blocked, run }: { state: BotState; blocked: boolean; run: Run }) {
  const [assignment, setAssignment] = useState('');
  const selected = state.recipients?.find(item => item.id === assignment);
  return <section className="po-card ob-card mb-card">
    <h2>Доступы к боту</h2>
    <p>Выдайте возможности конкретному сотруднику этого клуба. Владение ботом остаётся у владельца бизнеса.</p>
    <Field label="Сотрудник"><select disabled={blocked} value={assignment} onChange={event => setAssignment(event.target.value)}>
      <option value="">Выберите сотрудника</option>
      {state.recipients?.map(item => <option key={item.id} value={item.id}>{item.name} · {item.role === 'CLUB_MANAGER' ? 'Управляющий' : 'Менеджер'}</option>)}
    </select></Field>
    {selected && <ManagerAccess key={selected.id + ':' + selected.revision} disabled={blocked}
      options={(Object.keys(botRights) as BotRight[]).map(permission => ({ permission, enabled: selected.permissions.includes(permission) }))}
      label={permission => botRights[permission as BotRight]}
      apply={changes => run({ action: 'GRANT', assignmentId: selected.id, expectedAssignmentVersion: selected.revision, changes })} />}
  </section>;
}

function FutureAppearance({ club, blocked }: { club: ClubProfile; blocked: boolean }) {
  const [draft, setDraft] = useState<BotAppearance>({ name: '', description: '', avatar: null });
  const [error, setError] = useState('');
  const generation = useRef(0);
  useEffect(() => () => { generation.current++; }, []);
  async function chooseAvatar(file?: File) {
    const read = ++generation.current;
    if (!file) return;
    if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 256 * 1024) {
      setError('Выберите PNG или JPEG до 256 КиБ.');
      return;
    }
    setError('');
    try {
      const avatar = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = reject;
        reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error());
        reader.readAsDataURL(file);
      });
      if (read !== generation.current) return;
      if (!validAvatar(avatar)) setError('Изображение не удалось прочитать.');
      else setDraft(old => ({ ...old, avatar }));
    } catch {
      if (read === generation.current) setError('Изображение не удалось прочитать.');
    }
  }
  return <details className="po-card ob-card mb-card">
    <summary>Название, описание и аватар</summary>
    <p>Эти поля доступны в локальном макете. Текущий сервер их пока не сохраняет.</p>
    <button type="button" className="ob-button" disabled={blocked} onClick={() => setDraft(old => ({
      ...old, name: club.name.trim().slice(0, 64), description: (club.description ?? '').trim().slice(0, 512),
    }))}>Подставить название и описание клуба</button>
    <Field label="Название бота"><input value={draft.name} disabled={blocked} maxLength={64} onChange={e => setDraft(old => ({ ...old, name: e.target.value }))} /></Field>
    <Field label="Описание бота"><textarea value={draft.description} disabled={blocked} maxLength={512} onChange={e => setDraft(old => ({ ...old, description: e.target.value }))} /></Field>
    {draft.avatar && <img className="mb-avatar" src={draft.avatar} alt="Аватар бота" />}
    <label className="ob-field"><span>Аватар PNG или JPEG</span><FilePickerInput accept="image/png,image/jpeg"
      disabled={blocked} onFiles={files => void chooseAvatar(files[0])} /></label>
    {draft.avatar && <button type="button" className="ob-button" disabled={blocked} onClick={() => { generation.current++; setDraft(old => ({ ...old, avatar: null })); }}>
      Убрать аватар
    </button>}
    {error && <p role="alert">{error}</p>}
  </details>;
}

function BotSharing({ path }: { path: string }) {
  const url = new URL(path, window.location.origin).href;
  const holder = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState('');
  function download() {
    const canvas = holder.current?.querySelector('canvas');
    if (!canvas) return;
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = 'guest-preview-qr.png';
    a.click();
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setNotice('Ссылка скопирована.');
    } catch {
      input.current?.focus();
      input.current?.select();
      setNotice('Скопируйте выделенную ссылку.');
    }
  }
  return <section className="po-card ob-card mb-card">
    <h2><Link2 size={20} aria-hidden="true" />Гостевая ссылка предпросмотра</h2>
    <p>Ссылка действует только на локальном стенде.</p>
    <Field label="Ссылка на гостевой предпросмотр"><input readOnly ref={input} value={url} /></Field>
    <a className="ob-button" href={url} target="_blank" rel="noreferrer">Открыть гостевой предпросмотр</a>
    <button className="ob-button" onClick={() => void copy()}>Скопировать ссылку</button>
    {notice && <p role="status">{notice}</p>}
    <div className="mb-qr" ref={holder}><QRCodeCanvas value={url} size={172} includeMargin title="QR-код бота" /></div>
    <button className="ob-button" onClick={download}><QrCode aria-hidden="true" size={18} />Скачать QR-код</button>
  </section>;
}
