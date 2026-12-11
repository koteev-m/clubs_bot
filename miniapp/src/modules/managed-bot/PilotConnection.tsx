import { useEffect, useMemo, useRef, useState } from 'react';
import { QRCodeCanvas } from 'qrcode.react';
import { Shell } from '../client/OnboardingShared';
import { OnboardingError, onboardingRequest } from '../client/onboarding.api';
import { useCommand, useRemote } from '../client/onboarding.hooks';
import type { ClubProfile } from '../client/onboarding.types';
import { useTelegram } from '../../app/providers/TelegramProvider';
import ManagedBot from './ManagedBot';
import { PilotPersonalization } from './PilotPersonalization';
import { activeClosedPilot, decodeConnection, parsePilotEntry, pilotPath, settingRights, type Connection, pilotRights, type PilotAction, type PilotField, type PilotRight, type PilotAssignment } from './managedBotPilot.api';

type Base = { credential: string; club: ClubProfile; back: () => void; reportPending: (pending: boolean) => void };
type Props = Base & { owner?: { intent: string; botId: string; username: string }; ownerFresh?: boolean; ownerReview?: boolean; refreshOwner?: () => void };
const titles: Record<NonNullable<Connection['status']>, string> = {
  AWAITING_PROVISIONING: 'Привязка подтверждена. Подготавливаем вашего бота',
  VERIFYING: 'Идёт закрытая проверка бота',
  CONNECTED: 'Бот подключён для закрытой проверки',
  SUSPENDED: 'Подключение приостановлено',
  DISABLED: 'Бот отключён',
  REVIEW_REQUIRED: 'Подключение требует внимания',
};
const labels: Record<PilotAction, string> = {
  START: 'Начать закрытую проверку', RESUME: 'Возобновить проверку', ROTATE: 'Повторить закрытую проверку', SUSPEND: 'Приостановить',
  FINISH: 'Завершить проверку', DISABLE: 'Отключить бота',
};

export function PilotConnection({ credential, club, back, reportPending, owner, ownerFresh, ownerReview, refreshOwner }: Props) {
  const path = pilotPath(club.id) + '/connection';
  const [pane, setPane] = useState<'overview' | 'settings' | 'access'>('overview');
  const [legacy, setLegacy] = useState(false);
  const seen = useRef(false);
  const [serviceMissing, setServiceMissing] = useState(false);
  const checked = useRef(false);
  const [reviewed, setReviewed] = useState(false);
  const [critical, setCritical] = useState<{ action: PilotAction; version: string }>();
  const [grant, setGrant] = useState<{ assignment: string; version: string; assignmentVersion: string; right: PilotRight; enabled: boolean }>();
  const telegram = useTelegram();
  const showLegacy = !owner && legacy && club.managedBotAccess === true;
  const remote = useRemote<unknown>(credential, showLegacy ? null : path, undefined, {
    retainOnFailure: true,
    retainOnForeground: true,
    onSuccess(payload) {
      decodeConnection(payload, owner?.botId);
      seen.current = true;
      setServiceMissing(false);
      setReviewed(checked.current);
      checked.current = false;
    },
    onError(error) {
      setReviewed(false);
      if (!seen.current && error instanceof OnboardingError && error.status === 404) {
        if (owner) setServiceMissing(true);
        else if (club.managedBotAccess) setLegacy(true);
      } else if (error instanceof OnboardingError && [401, 403, 404].includes(error.status)) setServiceMissing(false);
    },
  });
  const decoded = useMemo(() => remote.data ? decodeConnection(remote.data, owner?.botId) : undefined, [remote.data, owner?.botId]);
  const retained = decoded;
  const state = !remote.loading && !remote.stale && !remote.error &&
    (!owner || (ownerFresh && (!ownerReview || retained?.status === 'REVIEW_REQUIRED'))) ? retained : undefined;
  const ready = activeClosedPilot(state);
  const inWindow = Boolean(state?.verifiedUntil && state.verifiedUntil > Date.now());
  const verifiedUntil = state?.verifiedUntil ?? state?.linkExpiresAt;
  const recheckConnection = remote.refresh;
  useEffect(() => {
    if (!verifiedUntil || verifiedUntil <= Date.now()) return;
    const timer = window.setTimeout(recheckConnection, Math.min(2_147_483_647, verifiedUntil - Date.now() + 1));
    return () => window.clearTimeout(timer);
  }, [verifiedUntil, recheckConnection]);

  const command = useCommand<unknown>(credential, {
    onError() {
      checked.current = true;
      setReviewed(false);
      remote.refresh();
    },
  });
  useEffect(() => {
    reportPending(command.saving);
    return () => reportPending(false);
  }, [command.saving, reportPending]);

  function refresh() {
    refreshOwner?.();
    remote.refresh();
  }
  function run(route: string, body: object) {
    if (!state || command.blocked) return;
    setCritical(undefined);
    setReviewed(false);
    command.run(path + route, body, () => {
      if (route === '/command') refresh();
      else remote.refresh();
    });
  }
  function lifecycle(action: PilotAction) {
    if (!state || !actions.includes(action) || !owner) return;
    run('/command', { action, version: state.version, confirmed: true });
  }
  function update(field: PilotField, value?: string) {
    if (!state || !state.rights.includes(settingRights[field]) || (owner && !inWindow)) return;
    if (value === undefined) run('/settings/' + field + '/readback', {});
    else run('/settings/' + field, { version: state.version, value, confirmed: true });
  }

  if (showLegacy) return <ManagedBot credential={credential} club={club} back={back} reportPending={reportPending} />;
  const missing = remote.error instanceof OnboardingError && remote.error.status === 404 && serviceMissing;
  const editors = retained?.rights ?? (owner && serviceMissing ? ['APPEARANCE', 'WELCOME', 'MENU'] as const : []);
  const editable = editors.some(right => ['APPEARANCE', 'WELCOME', 'MENU'].includes(right));
  const leaseExpired = (state?.status === 'CONNECTED' || state?.status === 'VERIFYING') && !inWindow;
  const actions = state?.actions.filter(action => !leaseExpired || action === 'DISABLE') ?? [];
  const usableSettings = !leaseExpired && (!owner || (inWindow && (state?.status === 'VERIFYING' || ready)));
  const currentCritical = critical && state?.version === critical.version && actions.includes(critical.action) ? critical : undefined;
  const goBack = () => pane !== 'overview' ? setPane('overview') : back();
  const currentGrant = grant && state?.assignments?.find(row => row.id === grant.assignment && row.version === grant.assignmentVersion && state.version === grant.version);
  function applyGrant() {
    if (!grant || !currentGrant || !owner) return;
    setGrant(undefined);
    run('/grants', { version: grant.version, assignmentId: grant.assignment, assignmentVersion: grant.assignmentVersion,
      permission: grant.right, enabled: grant.enabled, confirmed: true });
  }
  function uploadAvatar(file: File) {
    if (!state?.rights.includes('APPEARANCE')) return;
    const body = new FormData();
    body.append('file', file, 'avatar');
    run('/avatar/' + state.version, body);
  }
  const link = parsePilotEntry(state?.guestEntry);
  const expires = state?.linkExpiresAt ?? state?.verifiedUntil ?? 0;
  const guestUrl = link && state?.guestEntry && expires > Date.now() && (!owner || (ready && owner.intent === link.entry))
    ? state.nativeLaunch ?? new URL(state.guestEntry, window.location.origin).href : undefined;
  return <Shell title="Telegram-бот заведения" subtitle={club.name} back={goBack} backDisabled={command.saving}>
    <div className="mb-stack">
      {pane === 'overview' && <div className="ob-card mb-card">
        <h2>{state ? state.status ? leaseExpired || (state.status === 'CONNECTED' && !ready) ? titles.REVIEW_REQUIRED : titles[state.status]
          : 'Доступные настройки бота' : missing && owner ? titles.AWAITING_PROVISIONING
          : ownerReview ? titles.REVIEW_REQUIRED
            : remote.error || (owner && !ownerFresh && !remote.loading) ? 'Не удалось проверить подключение' : 'Проверяем подключение'}</h2>
        {owner && <p>@{owner.username}<br />ID {owner.botId}</p>}
        {missing && owner && <p>Проверка готовности пока недоступна. Вы можете подготовить оформление на этом экране.</p>}
        {state?.status === 'VERIFYING' && !leaseExpired && <>
          <p>Это закрытая проверка для владельца и допущенных участников. Гостевая ссылка станет доступна после завершения проверки.</p>
          <ul>
            <li>{state.webhookReady ? 'Бот готов отвечать' : 'Подготовка ответа бота'}</li>
            <li>{state.signedEntry ? 'Пробный вход подтверждён' : 'Ожидаем пробный вход'}</li>
            <li>{state.replyProven ? 'Пробный ответ подтверждён' : 'Ожидаем пробный ответ'}</li>
          </ul>
          {owner && !state.webhookReady && inWindow && <button className="ob-button" disabled={command.blocked}
            onClick={() => run('/webhook', {})}>Подготовить пробный вход</button>}
          {owner && state.webhookReady && inWindow && <button className="ob-button" disabled={command.blocked}
            onClick={() => telegram.openTelegramLink('https://t.me/' + owner.username)}>Открыть бота для проверки</button>}
        </>}
        {state && actions.map(action => <button key={action} className="ob-button" disabled={command.blocked}
          onClick={() => action === 'DISABLE' || action === 'SUSPEND' || action === 'ROTATE'
            ? setCritical({ action, version: state.version }) : lifecycle(action)}>{labels[action]}</button>)}
        {currentCritical && <div className="mb-card">
          <p>{labels[currentCritical.action]} для «{club.name}»? Гостевой вход через этого бота станет недоступен.</p>
          <button className="ob-button po-primary" disabled={command.blocked}
            onClick={() => lifecycle(currentCritical.action)}>Подтвердить действие</button>
          <button className="ob-button" onClick={() => setCritical(undefined)}>Отмена</button>
        </div>}
        {guestUrl && <ClosedLink key={guestUrl} url={guestUrl} native={Boolean(state?.nativeLaunch)} verify={async () => {
          try {
            const latest = decodeConnection(await onboardingRequest<unknown>(credential, path), owner?.botId);
            const deadline = latest.linkExpiresAt ?? latest.verifiedUntil ?? 0;
            const allowed = latest.guestEntry && latest.guestEntry === state?.guestEntry &&
              latest.nativeLaunch === state?.nativeLaunch && deadline > Date.now();
            const sameScope = allowed && !document.hidden;
            if (!sameScope) refresh();
            return Boolean(sameScope);
          } catch (error) {
            if (error instanceof OnboardingError && [401, 403, 404].includes(error.status)) refresh();
            return false;
          }
        }} />}
        {owner && state?.assignments && <button className="ob-button" onClick={() => setPane('access')}>Доступы сотрудников</button>}
        <button className="ob-button" disabled={remote.loading || remote.revalidating || command.saving}
          onClick={() => { setCritical(undefined); if (command.unknown) checked.current = true; refresh(); }}>Проверить состояние</button>
        {editable && (state || missing) && <button className="ob-button" onClick={() => setPane('settings')}>Оформление и меню</button>}
      </div>}
      {command.unknown && <div className="ob-card mb-card" role="status">
        <p>Ответ на действие не получен. Проверьте актуальное состояние перед продолжением.</p>
        {reviewed && state
          ? <button className="ob-button" onClick={command.acknowledgeUnknown}>Продолжить с текущим состоянием</button>
          : <button className="ob-button" disabled={remote.loading || remote.revalidating} onClick={() => {
            checked.current = true; remote.refresh();
          }}>Проверить результат</button>}
      </div>}
      {!command.unknown && Boolean(command.error) && <p role="alert">
        {command.error instanceof OnboardingError && command.error.status === 409 ? 'Состояние изменилось. Проверьте актуальные настройки.' :
          'Действие не выполнено. Проверьте состояние подключения.'}
      </p>}
      {command.saving && <p role="status">Выполняем действие…</p>}
      {pane === 'access' && <div className="ob-card mb-card">
        <h2>Доступы сотрудников</h2>
        {!state?.assignments ? <p>Проверяем действующие доступы.</p> : state.assignments.map(row => <section className="mb-card" key={row.id}>
          <h3>{assignmentLabel(row)}</h3>
          {pilotRights.map(right => <button key={right} className="ob-button" disabled={command.blocked}
            onClick={() => setGrant({ assignment: row.id, version: state.version, assignmentVersion: row.version, right, enabled: !row.rights.includes(right) })}>
            {row.rights.includes(right) ? 'Отозвать' : 'Выдать'} · {rightLabels[right]}
          </button>)}
        </section>)}
        {grant && currentGrant && <div className="mb-card">
          <p>Подтвердите изменение права «{rightLabels[grant.right]}» для «{assignmentLabel(currentGrant)}».</p>
          <button className="ob-button" disabled={command.blocked} onClick={applyGrant}>Подтвердить право</button>
        </div>}
        <button className="ob-button" disabled={command.saving} onClick={refresh}>Обновить доступы</button>
      </div>}
      {pane === 'settings' && !state && !missing && <div className="ob-card mb-card">
        <p role="status">{remote.error || (owner && !ownerFresh) ? 'Настройки недоступны.' : 'Проверяем доступ к настройкам…'}</p>
        {Boolean(remote.error || (owner && !ownerFresh)) && <button className="ob-button" disabled={remote.retrying || command.saving}
          onClick={refresh}>Проверить состояние</button>}
      </div>}
      {editable && <div hidden={pane !== 'settings' || (!state && !missing)}>
        <PilotPersonalization club={club} username={owner?.username} rights={editors} receipts={retained?.receipts}
          canSave={Boolean(state && usableSettings && !command.blocked)} update={update} uploadAvatar={uploadAvatar} />
      </div>}
    </div>
  </Shell>;
}

function assignmentLabel(row: PilotAssignment) {
  const role = row.role === 'CLUB_MANAGER' ? 'Управляющий' : 'Менеджер';
  return [row.name, role, row.id.slice(-8)].filter(Boolean).join(' · ');
}

const rightLabels: Record<PilotRight, string> = {
  STATE: 'Статус подключения', APPEARANCE: 'Оформление', WELCOME: 'Приветствие', MENU: 'Кнопка и меню', LINK: 'Ссылка и QR',
};

function ClosedLink({ url, native, verify }: { url: string; native: boolean; verify: () => Promise<boolean> }) {
  const telegram = useTelegram();
  const canvas = useRef<HTMLDivElement>(null);
  const [notice, setNotice] = useState('');
  const valid = useRef(true);
  useEffect(() => { valid.current = true; return () => { valid.current = false; }; }, []);
  async function withCurrent(action: () => void | Promise<void>) {
    try {
      if (await verify() && valid.current) await action();
      else if (valid.current) setNotice('Ссылка больше недоступна.');
    } catch { if (valid.current) setNotice('Не удалось перепроверить доступ к ссылке.'); }
  }
  return <div className="mb-card">
    <p>{native ? 'Ссылка откроет чат индивидуального бота. Нажмите кнопку гостевого кабинета в его ответе.' :
      'Техническая ссылка закрытой проверки. Для входа нужна действующая подпись индивидуального бота.'}</p>
    {native && <button className="ob-button" onClick={() => void withCurrent(() => telegram.openTelegramLink(url))}>Открыть бота</button>}
    <button className="ob-button" onClick={() => void withCurrent(async () => {
      try { await navigator.clipboard.writeText(url); setNotice('Ссылка скопирована.'); }
      catch { setNotice('Выделите и скопируйте ссылку из поля.'); }
    })}>Скопировать ссылку</button>
    <input aria-label="Ссылка закрытой проверки" readOnly value={url} />
    <div className="mb-qr" ref={canvas}><QRCodeCanvas value={url} size={144} includeMargin /></div>
    <button className="ob-button" onClick={() => void withCurrent(() => {
      const image = canvas.current?.querySelector('canvas');
      if (!image) return;
      const link = document.createElement('a');
      link.href = image.toDataURL('image/png');
      link.download = 'telegram-bot-qr.png';
      link.click();
    })}>Скачать QR-код</button>
    {notice && <p role="status">{notice}</p>}
  </div>;
}
