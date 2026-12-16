import { commandKey } from '../../shared/api/commandKey';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Check, ChevronRight, AlertCircle, Send, Settings2, ShieldCheck, Users } from 'lucide-react';
import { QRCodeCanvas } from 'qrcode.react';
import { useTelegram } from '../../app/providers/TelegramProvider';
import { Field, Shell, useUnsavedChanges } from '../client/OnboardingShared';
import { useClubRequestScope } from '../client/clubRequestScope';
import { onboardingRequest, OnboardingError } from '../client/onboarding.api';
import type { ClubProfile } from '../client/onboarding.types';
import { prepareShowcaseImage } from '../client/showcaseImagePreparation';
import './club-bot.css';

const titles = {
  EMPTY: 'Свой бот для гостей', REQUEST: 'Завершите создание в Telegram', EXPIRED: 'Время заявки истекло',
  PREPARING: 'Подключаем бота', CHECK: 'Готов к проверке', PUBLIC: 'Бот опубликован',
  PUBLISHING: 'Открываем доступ гостям', PAUSED: 'Доступ приостановлен',
  RECOVERY: 'У клуба изменился владелец', ROTATING: 'Обновляем защиту', DISABLED: 'Бот отключён',
};
const grants = { STATE: 'Статус подключения', APPEARANCE: 'Оформление', WELCOME: 'Приветствие', MENU: 'Меню', LINK: 'Ссылка и QR' };
const fields = {
  NAME: ['Название', 64], SHORT_DESCRIPTION: ['Краткое описание', 120], DESCRIPTION: ['Описание', 512],
  WELCOME: ['Приветствие', 500], OPEN_BUTTON: ['Текст кнопки', 64], GUEST_MENU: ['Гостевое меню', 20],
} as const;
type Right = keyof typeof grants;
type Key = keyof typeof fields;
type Settings = Partial<Record<Key | 'AVATAR', string>>;
type Person = { id: string; role: string; name?: string; version: string; permissions: Right[] };
type State = { editorScope: string; mode: string; version: string; manager: string; owner: boolean; status?: keyof typeof titles;
  permissions: Right[]; username?: string; suggestion?: string; settings: Settings; team?: Person[];
  candidates?: { key: string; username: string }[]; link?: string; preview?: string; issue?: string;
  recovery?: string; publicationApproved?: boolean; continuous?: boolean; proofUntil?: number;
  retryAt?: number; applied: string[]; visited?: boolean; started?: boolean; ready?: boolean; available?: boolean; pending?: string };
type Props = { credential: string; club: ClubProfile; back: () => void; reportPending: (pending: boolean) => void };
const handle = /^[a-z][a-z0-9_]{1,28}bot$/i;
const sensitive = {
  RELEASE: ['Завершить прежнее подключение', 'История сохранится. Прежний бот и права сотрудников не перейдут к вам. Для своего бота потребуется новая проверка.'],
  PAUSE: ['Приостановить бота', 'Вход гостей и отправка сообщений остановятся. Права сотрудникам нужно будет выдать снова.'],
  ROTATE: ['Обновить защиту', 'Прежнее подключение перестанет работать. Потребуется снова проверить бота и выдать доступы.'],
  DISCONNECT: ['Отключить бота', 'Вход и права сотрудников закроются. Сам бот останется у вас в Telegram, данные клуба сохранятся.'],
  CANCEL: ['Отменить заявку', 'Если вы уже создали бота, он останется у вас. Его можно будет выбрать при следующем подключении.'],
};
type Critical = keyof typeof sensitive;
const initial = ['EMPTY', 'DISABLED', 'EXPIRED'];

export function creationLink(manager: string, username: string, name: string) {
  if (!handle.test(manager) || !handle.test(username) || !name.trim()) throw Error();
  return 'https://t.me/newbot/' + manager + '/' + username + '?name=' + encodeURIComponent(name.trim());
}

export function matchesReceipt(before: string, receipt: { version: string; replay: boolean }, after: State, body: Record<string, unknown>) {
  if (receipt.replay || after.version !== receipt.version || BigInt(receipt.version) !== BigInt(before) + 1n) return false;
  if (body.action === 'PUBLISH') return after.owner && after.status === 'PUBLISHING' && !after.link;
  if (body.action === 'SAVE') {
    const key = body.field as Key;
    return typeof body.value === 'string' && after.settings[key] === body.value.trim();
  }
  if (body.action === 'GRANT') {
    const person = after.team?.find(item => item.id === body.assignment && item.version === body.assignmentVersion);
    const wanted = body.permissions as Right[];
    return person?.permissions.length === wanted.length && wanted.every(item => person.permissions.includes(item));
  }
  return true;
}

function check(data: State) {
  if (data.mode !== 'self-service' || !/^[a-f0-9]{64}$/.test(data.editorScope ?? '') || !/^\d+$/.test(data.version) || !Array.isArray(data.permissions) ||
    !Array.isArray(data.applied) || !data.settings || typeof data.owner !== 'boolean' ||
    (data.status && !Object.hasOwn(titles, data.status)) || (data.owner && !data.status) ||
    (data.continuous !== undefined && (data.continuous !== true || !data.owner || data.status !== 'PUBLIC' || data.proofUntil !== undefined)) ||
    (data.preview && (!data.owner || data.status !== 'CHECK' || !/^https:\/\/t\.me\/\w+\?start=[\w-]{43}$/.test(data.preview))) ||
    (data.link && (!data.permissions.includes('LINK') || !/^https:\/\/t\.me\/\w+\?start=club_[0-9a-f]{20}$/.test(data.link)))) throw Error();
  return data;
}

export default function ClubBot({ credential, club, back, reportPending }: Props) {
  const telegram = useTelegram();
  const scope = useClubRequestScope();
  const path = '/api/client/clubs/' + club.id + '/telegram-bot';
  const [state, set] = useState<State>();
  const [busy, setBusy] = useState(false);
  const [notice, notify] = useState('');
  const [pane, go] = useState<'home' | 'settings' | 'team'>('home');
  const [confirm, setConfirm] = useState<{ action: Critical; version: string }>();
  const critical = confirm?.version === state?.version ? confirm?.action : undefined;
  const ask = (action?: Critical) => setConfirm(action && state ? { action, version: state.version } : undefined);
  const [draft, edit] = useState<Settings>({});
  const [login, choose] = useState<string>();
  const originals = useRef<Settings>({});
  // Keep the identity through temporary read failures. The previous state may be hidden on retry.
  const editorScope = useRef<string>();
  const fileSequence = useRef({ value: 0 });
  const [file, select] = useState<File>();
  const [preparing, setPreparing] = useState(false);
  const [preview, show] = useState('');
  const [person, pick] = useState<Person>();
  const [selection, grant] = useState<Right[]>([]);
  const [base, pin] = useState<string>();
  const [waiting, setTime] = useState(0);
  const lock = useRef(false);
  const sequence = useRef({ value: 0 });
  const dirty = !!file || Object.keys(draft).length > 0 || !!person || login !== undefined;
  const leave = useUnsavedChanges(dirty, reportPending);
  const clear = () => { fileSequence.current.value++; setPreparing(false); originals.current = {}; edit({}); select(undefined); show(''); choose(undefined); pick(undefined); grant([]); pin(undefined); setConfirm(undefined); };
  const exit = () => {
    if (critical) { ask(undefined); return; }
    if (!leave()) return;
    clear();
    if (pane === 'home') back(); else go('home');
  };
  const open = (url: string) => {
    try { telegram.openTelegramLink(url); } catch { notify('Не получилось открыть Telegram. Попробуйте ещё раз с телефона.'); }
  };
  const run = useCallback(async (operation?: Record<string, unknown>, avatar?: File, manualRefresh = false) => {
    if (lock.current) return;
    const request = ++sequence.current.value;
    const controller = new AbortController();
    const ticket = scope?.capture(credential, path);
    const untrack = scope?.track(ticket, () => controller.abort());
    const current = () => request === sequence.current.value && (!scope || scope.current(ticket)) && !controller.signal.aborted;
    const opts = { signal: controller.signal, isCurrent: current };
    let endpoint = path;
    const read = async () => {
      endpoint = path;
      const result = check(await onboardingRequest<State>(credential, path, opts));
      if (current()) {
        if (editorScope.current && editorScope.current !== result.editorScope) {
          clear(); go('home');
          if (pane !== 'home' || dirty) notify('Подключение изменилось. Прежний черновик закрыт.');
        }
        editorScope.current = result.editorScope;
      }
      return result;
    };
    lock.current = true; setBusy(true); notify('');
    try {
      let next: State;
      if (operation && state) {
        const commandId = commandKey();
        const form = new FormData();
        if (avatar) form.append('file', avatar, 'avatar');
        endpoint = path + (avatar ? '/avatar/' + state.version : '/commands');
        const receipt = await onboardingRequest<{ version: string; replay: boolean; avatar?: string }>(credential, endpoint,
          { ...opts, key: commandId, body: avatar ? form : { ...operation, version: state.version, commandId } });
        if (!current()) return;
        next = await read();
        if (!current()) return;
        const matches = avatar ? !receipt.replay && receipt.version === next.version &&
          BigInt(receipt.version) === BigInt(state.version) + 1n && !!receipt.avatar && receipt.avatar === next.settings.AVATAR :
          matchesReceipt(state.version, receipt, next, operation);
        if (!matches) { set(next); notify('Запись не подтверждена. Сверьте данные перед повтором.'); return; }
        if (operation.action === 'SAVE') {
          const field = operation.field as keyof Settings;
          delete originals.current[field];
          edit(previous => { const updated = { ...previous }; delete updated[field]; return updated; });
          if (field === 'AVATAR') select(undefined);
        } else clear();
        set(next);
        if (operation.action === 'REQUEST' && !operation.existing && next.status === 'REQUEST' && next.username && next.settings.NAME) {
          const url = creationLink(next.manager, next.username, next.settings.NAME);
          try { telegram.openTelegramLink(url); } catch { notify('Откройте Telegram по кнопке ниже.'); }
        }
      } else next = await read();
      if (!current()) return;
      if (state && state.version !== next.version) setConfirm(undefined);
      if (state && next.status !== state.status && ['RECOVERY','PAUSED','DISABLED'].includes(next.status ?? '')) {
        clear(); go('home');
      }
      if (state && state.permissions.join() !== next.permissions.join()) {
        clear(); go('home'); notify('Доступы изменились. Проверьте доступные настройки.');
      }
      const continuing = next.owner && !next.issue && (
        ['PREPARING', 'PUBLISHING', 'ROTATING'].includes(next.status ?? '') ||
        (next.started && !next.ready && ['CHECK', 'PUBLIC'].includes(next.status ?? ''))
      );
      // A passive focus event must not retry an unresolved operation.
      const checkMenu = manualRefresh && next.owner && next.started && state?.editorScope === next.editorScope &&
        (next.status === 'CHECK' || next.status === 'PUBLIC') && next.issue && next.pending === 'OPEN_BUTTON' &&
        (next.retryAt ?? 0) <= Math.floor(Date.now() / 1000);
      if (continuing || checkMenu || (operation?.action === 'SAVE' && (avatar || !next.applied.includes(String(operation.field)))) ||
          operation?.action === 'RETRY') {
        set(next);
        endpoint = path + '/sync';
        await onboardingRequest(credential, endpoint, { ...opts, body: { version: next.version }, timeoutMs: 45000 });
        if (!current()) return;
        next = await read();
      }
      if (!current()) return;
      if (operation && operation.action === 'SAVE') pin(next.version);
      set(next);
      setTime(Math.max(0, (next.retryAt ?? 0) - Math.floor(Date.now() / 1000)));
    } catch (failure) {
      if (!current()) return;
      scope?.reject(ticket, failure, endpoint, endpoint === path ? 'GET' : 'POST');
      const status = failure instanceof OnboardingError ? failure.status : 0;
      if ([401, 403, 404].includes(status)) {
        clear(); set(undefined); go('home'); notify('Доступ изменился. Вернитесь в кабинет и проверьте права.');
      } else {
        set(undefined);
        notify(status === 409 ? 'Данные изменились. Обновите состояние и сравните изменения.' :
          status === 429 && avatar ? 'Достигнут лимит фотографий. Попробуйте загрузить фото через сутки.' :
          status === 400 ? 'Проверьте заполненные поля и выбранную фотографию.' :
          'Нет подтверждения от сервера. Обновите состояние перед продолжением.');
      }
    } finally {
      untrack?.();
      if (request === sequence.current.value) { lock.current = false; setBusy(false); }
    }
  }, [credential, path, scope, state, telegram, dirty, pane]);
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    const lifetime = sequence.current;
    const files = fileSequence.current;
    const refresh = () => { if (!document.hidden) void latest.current(); };
    refresh();
    window.addEventListener('focus', refresh);
    window.addEventListener('client-session-resumed', refresh);
    window.addEventListener('pageshow', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      lifetime.value++; files.value++; lock.current = false;
      window.removeEventListener('focus', refresh);
      window.removeEventListener('client-session-resumed', refresh);
      window.removeEventListener('pageshow', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [path, credential]);
  useEffect(() => {
    if (!file) { show(''); return; }
    const url = URL.createObjectURL(file); show(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  useEffect(() => {
    if (!waiting) return;
    const id = window.setTimeout(() => setTime(waiting - 1), 1000);
    return () => window.clearTimeout(id);
  }, [waiting]);
  useEffect(() => {
    if (!state?.proofUntil) return;
    const id = window.setTimeout(() => { if (!lock.current) void latest.current(); },
      Math.max(1000, state.proofUntil * 1000 - Date.now() + 250));
    return () => clearTimeout(id);
  }, [state?.proofUntil]);
  const phase = state?.status;
  const resume = state?.publicationApproved === true
    ? 'После проверки опубликуйте бота, чтобы открыть доступ гостям.'
    : 'Пройдите закрытую проверку заново. Публикация пока недоступна.';
  const creating = !!phase && initial.includes(phase);
  const active = (phase === 'CHECK' && state?.started) || phase === 'PUBLIC' || state && !state.owner;
  const changed = dirty && base !== state?.version && pane !== 'settings';
  const conflicts = (key: keyof Settings) => Object.hasOwn(originals.current, key) &&
    originals.current[key] !== state?.settings[key];
  const remember = (key: keyof Settings) => {
    if (!Object.hasOwn(originals.current, key)) originals.current[key] = state?.settings[key];
  };
  const resolveConflict = (key: keyof Settings) => conflicts(key) && <div role="alert" className="cb-note">
    <p>Это поле изменилось. {key === 'AVATAR' ? 'Сохранено другое фото.' : 'Сейчас сохранено: ' + (state?.settings[key] || 'пусто')}</p>
    <button className="cb-text" onClick={() => {
      delete originals.current[key];
      if (key === 'AVATAR') select(undefined);
      else edit(old => { const next = { ...old }; delete next[key]; return next; });
    }}>Взять сохранённое</button>
    <button className="cb-text" onClick={() => {
      originals.current[key] = state?.settings[key]; edit(old => ({ ...old }));
    }}>Оставить мою правку</button>
  </div>;
  const name = login ?? state?.suggestion ?? '';
  const values = { ...state?.settings, ...draft };
  const heading = pane === 'settings' ? 'Настройки бота' : pane === 'team' ? 'Доступ сотрудников' : 'Бот заведения';
  const send = (action: string, data: Record<string, unknown> = {}) => void run({ action, ...data });
  const input = (key: Key) => {
    const [label, max] = fields[key];
    const value = values[key] ?? '';
    const update = (text: string) => { remember(key); pin(base ?? state?.version); edit({ ...draft, [key]: text }); };
    return <div key={key} className="cb-editor">
      <Field label={label}>
        {key === 'GUEST_MENU' ? <select value={value} onChange={e => update(e.target.value)}>
          <option value="CLUB_AND_BOOKINGS">Клуб и мои брони</option><option value="CLUB">Без кнопки «Мои брони»</option>
        </select> : max > 64 ? <textarea maxLength={max} rows={3} value={value} onChange={e => update(e.target.value)} /> :
          <input maxLength={max} value={value} onChange={e => update(e.target.value)} />}
      </Field>
      {!creating && resolveConflict(key)}
      {!creating && (draft[key] !== undefined ? <button className="ob-button" disabled={changed || conflicts(key) ||
        (['OPEN_BUTTON', 'NAME'].includes(key) && !value.trim())} onClick={() => send('SAVE', { field: key, value })}>Сохранить</button> :
        <small>{state?.applied.includes(key) ? 'Применено' : 'Применение ещё не подтверждено'}</small>)}
    </div>;
  };
  return <Shell title={heading} subtitle={club.name} back={exit} backDisabled={busy}>
    <div className="cb-stack">
      {notice && <div className="ob-card cb-note" role="alert"><AlertCircle size={18} /> {notice}</div>}
      {busy && <p role="status" className="cb-progress">{state ? 'Проверяем изменения…' : 'Открываем кабинет…'}</p>}
      {changed && <div className="ob-card cb-stack" role="alert">Состояние изменилось. Сравните правки с сохранёнными данными.
        <button className="ob-button" onClick={() => { if (leave()) clear(); }}>Загрузить сохранённое</button></div>}
      {state && <fieldset className="cb-stack" disabled={busy}>
        {pane === 'home' && <section className="ob-card cb-stack">
          <div className="cb-heading"><span className="cb-logo"><Send size={24}/></span>
            <div><h2>{phase ? titles[phase] : 'Управление ботом'}</h2>
              {state.username && !creating && <small>@{state.username}</small>}</div></div>
          {phase === 'RECOVERY' && <>
            <p>Полномочия изменились. Завершите старое подключение, чтобы подключить своего бота.</p>
            <button className="ob-button po-primary" onClick={() => ask('RELEASE')}>Завершить прежнее подключение</button>
          </>}
          {creating && <>
            <p>Гости смогут открыть клуб, выбрать событие и забронировать столик прямо в Telegram.</p>
            {input('NAME')}
            <Field label="Адрес в Telegram"><input value={name} autoCapitalize="none" autoCorrect="off" maxLength={32}
              onChange={e => { pin(base ?? state.version); choose(e.target.value.replace(/^@/, '')); }} /></Field>
            {!handle.test(name) && <small>Начните с латинской буквы и закончите на bot. Подойдут цифры и знак _.</small>}
            <details><summary>Описание и приветствие</summary>
              {input('SHORT_DESCRIPTION')}{input('DESCRIPTION')}{input('WELCOME')}
              {values.AVATAR && <p>Возьмём логотип клуба. Позже его можно заменить.</p>}
            </details>
            <button className="ob-button po-primary" disabled={!handle.test(name) || !values.NAME?.trim() || changed}
              onClick={() => send('REQUEST', { username: name, settings: draft })}>Создать бота <ArrowUpRight size={18}/></button>
            {!!state.candidates?.length && <button className="ob-button" onClick={() =>
              send('REQUEST', { username: name, settings: draft, existing: true })}>Выбрать ранее созданного бота</button>}
            <small>Гостевой кабинет сначала откроется только вам. Публикация — отдельно.</small>
          </>}
          {phase === 'REQUEST' && <>
            {state.candidates?.length ? <><p>Выберите своего бота для «{club.name}». На время проверки закроем доступ для гостей.</p>
              {state.candidates.map(c => <button className="ob-button po-primary" key={c.key}
                onClick={() => send('BIND', { candidate: c.key })}>Подключить @{c.username}</button>)}</> :
              <p>Подтвердите создание в Telegram и вернитесь сюда. Если адрес занят, измените его в Telegram. Если достигнут лимит ботов, вернитесь позже или выберите своего ранее созданного бота.</p>}
            <button className="ob-button" onClick={() => open(creationLink(state.manager, name, values.NAME ?? ''))}>
              {state.candidates?.length ? 'Создать другого бота' : 'Продолжить в Telegram'}</button>
            <button className="cb-text" onClick={() => ask('CANCEL')}>Отменить заявку</button>
          </>}
          {phase === 'PREPARING' && <p>Настраиваем защищённый вход. Оформление применим после вашей проверки.</p>}
          {phase === 'PAUSED' && <>
            {state.issue === 'PROOF_EXPIRED' && <p>Срок проверки закончился.</p>}
            {state.issue === 'MONITOR_GAP' && <p>Не удалось вовремя проверить связь с Telegram.</p>}
            {state.issue === 'CONTROL_CHANGED' && <p>Настройки или права управления ботом изменились.</p>}
            <p>Вход гостей и отправка сообщений остановлены. Убедитесь, что бот по-прежнему ваш. {resume}</p>
            <button className="ob-button po-primary" onClick={() => send('RECHECK')}>Проверить подключение</button></>}
          {phase === 'CHECK' && state.owner && <>
            {!state.available ? <p>Сначала откройте гостевой доступ к самому заведению в кабинете.</p> :
              <><p>{!state.publicationApproved ? (state.visited ? 'Кабинет проверен.' : 'Откройте бота, нажмите «Запустить» и откройте клуб. Доступ пока только у вас.') :
                state.visited ? 'Кабинет проверен. После публикации любой гость сможет открыть его через бота.' :
                'Откройте бота, нажмите «Запустить» и откройте клуб. Затем вернитесь сюда для публикации.'}</p>
              {state.visited && !state.publicationApproved && <p>Публикация пока недоступна.</p>}
              {state.publicationApproved && state.visited && state.ready && !state.issue && <button className="ob-button po-primary" onClick={() => send('PUBLISH')}>Опубликовать бота</button>}
              {state.preview && <button className={'ob-button' + (!state.visited ? ' po-primary' : '')}
                onClick={() => open(state.preview!)}>Открыть своего бота <ArrowUpRight size={18}/></button>}</>}
          </>}
          {state.continuous && <p>Гостевой кабинет открыт. Продлевать доступ не нужно.</p>}
          {state.owner && state.proofUntil && <small>Закрытая проверка действует до {new Date(state.proofUntil * 1000).toLocaleString('ru-RU')}.</small>}
          {state.link && <BotLink url={state.link} open={open} />}
          {!phase && !state.link && state.permissions.length === 1 && state.permissions[0] === 'LINK' &&
            <p>Ссылка появится после публикации.</p>}
        </section>}
        {state.issue && phase !== 'PAUSED' && <section className="ob-card cb-stack" role="alert">
          <h2>Требуется проверка</h2>
          <p>{state.issue === 'WAIT' ? 'Telegram попросил немного подождать.' : state.pending === 'AVATAR' ?
            'Фотография может отличаться после обработки Telegram. Применение не подтверждено.' :
            'Не удалось подтвердить результат в Telegram. Сначала обновите состояние.'}</p>
          {state.owner && state.pending === 'OPEN_BUTTON' && <details>
            <summary>Если кнопка не появилась</summary>
            <p>Сначала обновите состояние. Если настройки кнопки по-прежнему не совпадают, приостановите бота и проверьте подключение заново. Права сотрудникам придётся выдать снова.</p>
          </details>}
          {state.owner && state.pending === 'AVATAR' &&
            <button className="ob-button" onClick={() => send('SKIP_AVATAR')}>Оставить текущее фото в Telegram</button>}
          {state.owner && <button className="ob-button" disabled={waiting > 0}
            onClick={() => send('RETRY')}>{waiting ? 'Повтор через ' + waiting + ' с' : state.pending === 'OPEN' ? 'Проверить публикацию' : 'Повторить настройку'}</button>}
        </section>}
        {active && pane === 'home' && <div className="ob-card cb-stack">
          {Object.keys(state.settings).length > 0 && <button className="cb-row" onClick={() => go('settings')}>
            <Settings2 />Оформление и меню<ChevronRight /></button>}
          {state.owner && <button className="cb-row" onClick={() => go('team')}><Users />Доступы<ChevronRight /></button>}
        </div>}
        {active && pane === 'settings' && <section className="ob-card cb-stack">
          {state.permissions.includes('APPEARANCE') && <>
            <small>Фото в JPEG или PNG. После выбора покажем примерку.</small>
            <label className="ob-button cb-photo">
              {preparing ? 'Готовим примерку…' : file ? 'Выбрать другое фото' : 'Выбрать фото бота'}
              <input type="file" accept="image/png,image/jpeg" onChange={async e => {
              const chosen = e.target.files?.[0]; e.target.value = ''; if (!chosen) return;
              const token = ++fileSequence.current.value;
              setPreparing(true);
              notify('');
              try {
                const ready = await prepareShowcaseImage(chosen, false);
                if (token !== fileSequence.current.value) return;
                remember('AVATAR'); select(ready); pin(base ?? state.version);
              }
              catch { if (token === fileSequence.current.value) notify('Не удалось открыть фото. Выберите JPEG или PNG.'); }
              finally { if (token === fileSequence.current.value) setPreparing(false); }
            }} /></label>
            {preview && <img src={preview} alt="Примерка фото" className="mb-avatar"/>}
            {resolveConflict('AVATAR')}
            {file ? <button className="ob-button" disabled={preparing || changed || conflicts('AVATAR')} onClick={() => void run({ action: 'SAVE', field: 'AVATAR' }, file)}>Сохранить фото</button> :
              state.applied.includes('AVATAR') && <small>Фото подтверждено</small>}
          </>}
          {(Object.keys(fields) as Key[]).filter(key => state.settings[key] !== undefined).map(input)}
        </section>}
        {active && pane === 'team' && <section className="ob-card cb-stack">
          <h2><ShieldCheck size={18}/> Управление ботом</h2>
          <p>Сотрудник получает только выбранные возможности. Владельцем остаётесь вы.</p>
          {!state.team?.length && <small>Пока нет управляющих или менеджеров клуба.</small>}
          {state.team?.map(item => <button className="cb-row" key={item.id} onClick={() => {
            if (person && !leave()) return;
            pick(item); grant(item.permissions); pin(state.version);
          }}><span>{item.name || 'Сотрудник'}<small>{item.role === 'CLUB_MANAGER' ? 'Управляющий' : 'Менеджер'} · {item.permissions.length} из 5</small></span><ChevronRight /></button>)}
          {person && <div className="cb-stack"><h2>{person.name}</h2>
            {(Object.keys(grants) as Right[]).map(right => <label key={right} className="cb-toggle">
              <input type="checkbox" checked={selection.includes(right)} onChange={e => grant(e.target.checked ?
                [...selection, right] : selection.filter(r => r !== right))} />{grants[right]}</label>)}
            <button className="ob-button po-primary" disabled={changed} onClick={() => send('GRANT', { assignment: person.id,
              assignmentVersion: person.version, permissions: selection })}>Подтвердить доступы · {selection.length}</button></div>}
        </section>}
        {state.owner && pane === 'home' && !creating && phase !== 'REQUEST' && phase !== 'RECOVERY' && <details className="ob-card">
          <summary>Безопасность и отключение</summary>
          {(active || phase === 'PUBLISHING') && <button className="cb-text" onClick={() => ask('PAUSE')}>Приостановить</button>}
          {active && !state.continuous && <button className="cb-text" onClick={() => ask('ROTATE')}>Обновить защиту</button>}
          <button className="cb-text" onClick={() => ask('DISCONNECT')}>Отключить бота</button>
        </details>}
        {critical && <section className="ob-card cb-stack" role="alert"><h2>{sensitive[critical][0]}?</h2><p>{sensitive[critical][1]}</p>
          {critical === 'PAUSE' && <p>{resume}</p>}
          <button className="ob-button" onClick={() => send(critical, critical === 'RELEASE' ? { recovery: state.recovery } : {})}>{sensitive[critical][0]}</button>
          <button className="cb-text" onClick={() => ask(undefined)}>Оставить как есть</button></section>}
      </fieldset>}
      <button className="cb-text" disabled={busy} onClick={() => void run(undefined, undefined, true)}>Обновить состояние</button>
    </div>
  </Shell>;
}

function BotLink({ url, open }: { url: string; open: (url: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [copied, mark] = useState(false);
  return <>
    <button className="ob-button po-primary" onClick={() => open(url)}>Открыть бота <ArrowUpRight size={18}/></button>
    <div ref={box} className="mb-qr"><QRCodeCanvas value={url} size={160} includeMargin /></div>
    <textarea readOnly rows={3} className="cb-link" aria-label="Гостевая ссылка" value={url} onFocus={e => e.target.select()} />
    <button className="ob-button" onClick={() => void navigator.clipboard?.writeText(url).then(() => mark(true)).catch(() => mark(false))}>
      {copied && <Check size={16}/>}{copied ? 'Скопировано' : 'Скопировать ссылку'}</button>
    <button className="cb-text" onClick={() => {
      const canvas = box.current?.querySelector('canvas'); if (!canvas) return;
      const link = document.createElement('a'); link.href = canvas.toDataURL(); link.download = 'guest-bot.png'; link.click();
    }}>Скачать QR</button>
  </>;
}
