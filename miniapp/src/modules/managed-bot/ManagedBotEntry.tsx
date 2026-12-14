import { useEffect, useRef, useState } from 'react';
import { Bot, ExternalLink } from 'lucide-react';
import { useTelegram } from '../../app/providers/TelegramProvider';
import { Field, Shell } from '../client/OnboardingShared';
import { OnboardingError } from '../client/onboarding.api';
import { useCommand, useRemote } from '../client/onboarding.hooks';
import type { ClubProfile } from '../client/onboarding.types';
import ClubBot from './ClubBot';
import ManagedBot from './ManagedBot';
import { PilotConnection } from './PilotConnection';
import { candidateCurrent, decodeCandidate, decodePilot, pilotPath, verifyConfirmation, type Candidate, type Pilot } from './managedBotPilot.api';

type Props = { credential: string; club: ClubProfile; back: () => void; reportPending: (pending: boolean) => void };
type Operation = 'begin' | 'candidate' | 'confirm';

export default function ManagedBotEntry(props: Props) {
  if (props.club.clubBotService === true) return <ClubBot
    key={JSON.stringify([props.credential, props.club.clientId, props.club.id, props.club.businessRole])} {...props} />;
  if (props.club.businessRole !== 'BUSINESS_OWNER')
    return <PilotConnection key={JSON.stringify([props.credential, props.club.clientId, props.club.id, props.club.businessRole])} {...props} />;
  return <OwnerPilot key={JSON.stringify([props.credential, props.club.clientId, props.club.id])} {...props} />;
}

function OwnerPilot({ credential, club, back, reportPending }: Props) {
  const telegram = useTelegram();
  const path = pilotPath(club.id);
  const pilotSeen = useRef(false);
  const [legacyPreview, setLegacyPreview] = useState(false);
  const showLegacy = legacyPreview && club.managedBotAccess === true;
  const checked = useRef(false);
  const [freshAfterFailure, setFreshAfterFailure] = useState(false);
  const [cancelIntent, setCancelIntent] = useState<string>();
  const [candidate, setCandidate] = useState<Candidate>();
  const [name, setName] = useState(() => Array.from(club.name).slice(0, 64).join(''));
  const [username, setUsername] = useState(() => 'club_' + club.id + '_bot');
  const [copyNotice, setCopyNotice] = useState('');
  const [linkError, setLinkError] = useState(false);
  const [, setExpiryCheck] = useState(0);

  const remote = useRemote<Pilot>(credential, showLegacy ? null : path, undefined, {
    retainOnFailure: true,
    retainOnForeground: true,
    onSuccess(payload) {
      const state = decodePilot(payload);
      pilotSeen.current = true;
      setCancelIntent(undefined);
      setCandidate(previous => previous && candidateCurrent(previous, state) ? previous : undefined);
      setFreshAfterFailure(checked.current);
      checked.current = false;
    },
    onError(error) {
      setFreshAfterFailure(false);
      if (error instanceof OnboardingError && error.status === 404 &&
          !pilotSeen.current && club.managedBotAccess === true) setLegacyPreview(true);
    },
  });
  const retained = remote.data && !denied(remote.error) ? decodePilot(remote.data) : undefined;
  const state = !remote.loading && !remote.stale && !remote.error ? retained : undefined;
  const currentCandidate = candidate && candidateCurrent(candidate, state) ? candidate : undefined;
  const expires = state && ['AWAITING_START', 'ARMED'].includes(state.status) && 'expiresAt' in state
    ? Date.parse(state.expiresAt) : undefined;
  const expired = expires !== undefined && expires <= Date.now();
  useEffect(() => {
    if (expires === undefined || expires <= Date.now()) return;
    const timer = window.setTimeout(() => setExpiryCheck(tick => tick + 1), expires - Date.now() + 1);
    return () => window.clearTimeout(timer);
  }, [expires]);

  const command = useCommand<unknown>(credential, {
    onError() {
      checked.current = true;
      setFreshAfterFailure(false);
      setCandidate(undefined);
      remote.refresh();
    },
  });
  useEffect(() => {
    reportPending(command.saving);
    return () => reportPending(false);
  }, [reportPending, command.saving]);

  function send(action: Operation, selected?: Omit<Candidate, 'username'>) {
    if (command.blocked || !state || expired) return;
    const reviewed = currentCandidate;
    if ((action === 'begin' && state.status !== 'NOT_REQUESTED') ||
        (action !== 'begin' && (!selected || !candidateCurrent(selected, state))) ||
        (action === 'confirm' && (!reviewed || reviewed.botId !== selected?.botId))) return;
    const body = action === 'confirm' ? { ...reviewed, confirmed: true } : selected ?? {};
    setCandidate(undefined);
    setFreshAfterFailure(false);
    command.run(path + '/' + action, body, payload => {
      if (action === 'candidate' && selected) {
        setCandidate(decodeCandidate(payload, selected));
      } else {
        if (action === 'confirm' && reviewed) verifyConfirmation(payload, reviewed);
        else decodePilot(payload);
        remote.refresh();
      }
      return true;
    });
  }
  function cancel() {
    if (!state || (state.status !== 'AWAITING_START' && state.status !== 'ARMED') || expired ||
        cancelIntent !== state.intent + ':' + state.version || command.blocked) return;
    setCandidate(undefined);
    setCancelIntent(undefined);
    command.run(path + '/cancel', { intent: state.intent, version: state.version, confirmed: true }, payload => {
      const result = decodePilot(payload);
      if (result.status !== 'CANCELLED' || result.intent !== state.intent || BigInt(result.version) <= BigInt(state.version))
        throw new OnboardingError(502, 'invalid_response');
      remote.refresh();
    });
  }
  async function copy(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopyNotice(label + ' скопировано.');
    } catch { setCopyNotice('Не удалось скопировать. Выделите и скопируйте текст из поля.'); }
  }

  const absent = remote.error instanceof OnboardingError && remote.error.status === 404;
  if (showLegacy)
    return <ManagedBot credential={credential} club={club} back={back} reportPending={reportPending} />;

  const suggestions = <>
          <Field label="Предлагаемое название"><input maxLength={64} value={name} onChange={event => setName(event.target.value)} /></Field>
          <button className="ob-button" onClick={() => void copy(name, 'Название')}>Скопировать название</button>
          <Field label="Предлагаемый username"><input autoCapitalize="none" spellCheck={false} maxLength={32}
            value={username} onChange={event => setUsername(event.target.value)} /></Field>
          <button className="ob-button" onClick={() => void copy(username, 'Имя бота')}>Скопировать username</button>
          {copyNotice && <p role="status">{copyNotice}</p>}
  </>;
  if ((retained?.status === 'AWAITING_PROVISIONING' || retained?.status === 'REVIEW_REQUIRED') && retained.username && retained.botId)
    return <PilotConnection key={retained.intent + ':' + retained.botId + ':' + retained.version}
      credential={credential} club={club} back={back} reportPending={reportPending}
      owner={{ intent: retained.intent, botId: retained.botId, username: retained.username }} ownerFresh={Boolean(state)}
      ownerReview={state?.status === 'REVIEW_REQUIRED'} refreshOwner={remote.refresh} />;
  return <Shell title="Telegram-бот заведения" subtitle={club.name} back={back} backDisabled={command.saving}>
    <div className="mb-stack">
      {(!state || remote.stale) && <div className="ob-card mb-card">
        <h2>{remote.error ? absent && !pilotSeen.current ? 'Подключение пока недоступно' :
          denied(remote.error) ? 'Доступ к подключению недоступен' : 'Не удалось проверить состояние' : 'Проверяем состояние'}</h2>
        {Boolean(remote.error) && <button className="ob-button" disabled={remote.retrying || command.saving}
          onClick={remote.refresh}>Проверить состояние</button>}
      </div>}
      {command.unknown && <div className="ob-card mb-card" role="status">
        <p>Результат действия не подтверждён. Сначала проверьте состояние заявки.</p>
        {freshAfterFailure && state
          ? <button className="ob-button" onClick={command.acknowledgeUnknown}>Продолжить с текущим состоянием</button>
          : <button className="ob-button" disabled={remote.revalidating || remote.loading} onClick={() => {
            checked.current = true;
            remote.refresh();
          }}>Проверить результат</button>}
      </div>}
      {!command.unknown && Boolean(command.error) && <p role="alert">
        {command.error instanceof OnboardingError && command.error.status === 409
          ? 'Заявка изменилась. Проверьте актуальные данные перед следующим действием.'
          : 'Действие не удалось выполнить. Проверьте актуальное состояние заявки.'}
      </p>}
      {command.saving && <p role="status">Подтверждаем действие…</p>}
      {state && <div className="ob-card mb-card">
        <h2><Bot size={20} aria-hidden="true" />{expired ? 'Срок заявки истёк' : state.status === 'ARMED' && state.candidates.length ? 'Бот создан в Telegram' : titles[state.status]}</h2>
        {state.status === 'NOT_REQUESTED' && <>
          <p>Индивидуальный бот открывает гостевую страницу «{club.name}» сразу из Telegram.</p>
          <p>Подготовьте название и username, чтобы использовать их при создании в Telegram.</p>
          {suggestions}
          <button className="ob-button po-primary" disabled={command.blocked} onClick={() => send('begin')}>Начать подключение</button>
        </>}
        {state.status === 'AWAITING_START' && !expired && <>
          <p>Откройте личный чат по кнопке ниже и нажмите «Запустить». Затем выберите «Создать тестового бота» и вернитесь сюда.</p>
          <button className="ob-button po-primary" disabled={command.blocked} onClick={() => {
            if (!state.managerStartUrl || Date.parse(state.expiresAt) <= Date.now()) return;
            try { telegram.openTelegramLink(state.managerStartUrl); setLinkError(false); }
            catch { setLinkError(true); }
          }}><ExternalLink size={16} aria-hidden="true" /> Перейти к созданию в Telegram</button>
          {linkError && <p role="alert">Не удалось открыть Telegram. Повторите переход или проверьте состояние.</p>}
          <details className="mb-card"><summary>Подготовленные название и username</summary>{suggestions}</details>
        </>}
        {state.status === 'ARMED' && !expired && <>
          {state.candidates.length === 0 && state.managerStartUrl && <button className="ob-button"
            onClick={() => {
              if (!state.managerStartUrl || Date.parse(state.expiresAt) <= Date.now()) return;
              try { telegram.openTelegramLink(state.managerStartUrl); setLinkError(false); }
              catch { setLinkError(true); }
            }}>Получить кнопку создания снова</button>}
          {state.candidates.length === 0 && linkError && <p role="alert">Не удалось открыть Telegram.</p>}
          {state.candidates.length === 0
            ? <p>Закончите создание в личном чате Telegram. После возвращения проверьте состояние заявки.</p>
            : <p>{state.candidates.length > 1 ? 'Telegram вернул несколько вариантов. Сверьте ID и username нужного бота.' :
              'Проверьте бота, созданного в Telegram, перед привязкой к заведению.'}</p>}
          {state.candidates.map(botId => <button className="ob-button" key={botId} disabled={command.blocked}
            onClick={() => send('candidate', { intent: state.intent, version: state.version, botId })}>Проверить бота {botId}</button>)}
          {currentCandidate && <div className="mb-card mb-preview">
            <p><strong>{club.name}</strong><br />@{currentCandidate.username}<br />ID {currentCandidate.botId}</p>
            <p>Подтвердите привязку только если это бот для указанного заведения.</p>
            <button className="ob-button po-primary" disabled={command.blocked}
              onClick={() => send('confirm', currentCandidate)}>Подтвердить привязку</button>
          </div>}
        </>}
        {(state.status === 'AWAITING_START' || state.status === 'ARMED') && !expired &&
          (cancelIntent === state.intent + ':' + state.version ? <div className="mb-card">
            <p>Отменить заявку для «{club.name}»? Продолжить по этой заявке будет нельзя.</p>
            <button className="ob-button" disabled={command.blocked} onClick={cancel}>Подтвердить отмену заявки</button>
            <button className="ob-button" onClick={() => setCancelIntent(undefined)}>Вернуться к заявке</button>
          </div> : <button className="ob-button" disabled={command.blocked}
            onClick={() => setCancelIntent(state.intent + ':' + state.version)}>Отменить заявку</button>)}
        {state.status === 'CANCELLED' && <p>Создание по этой заявке отменено. Если бот уже создан, обратитесь в поддержку.</p>}
        {(expired || state.status === 'EXPIRED') && <p>Продолжить по этой заявке нельзя. Если бот уже создан, обратитесь в поддержку.</p>}
        {state.status === 'REVIEW_REQUIRED' && <p>Не удалось однозначно подтвердить подключение. Обратитесь в поддержку.</p>}
        {(state.status === 'AWAITING_PROVISIONING' || state.status === 'REVIEW_REQUIRED') && state.username && <>
          <p>@{state.username}<br />ID {state.botId}</p>
          <p>Гостевая ссылка пока недоступна. Закрытая проверка подключения не открывает бота для гостей.</p>
        </>}
        {state.status !== 'NOT_REQUESTED' && <button className="ob-button" disabled={command.saving}
          onClick={() => { if (command.unknown) checked.current = true; remote.refresh(); }}>Проверить состояние</button>}
      </div>}
    </div>
  </Shell>;
}
function denied(error: unknown) {
  return error instanceof OnboardingError && [401, 403, 404].includes(error.status);
}
const titles: Record<Pilot['status'], string> = {
  NOT_REQUESTED: 'Бот ещё не подключён',
  AWAITING_START: 'Продолжите в Telegram',
  ARMED: 'Ожидаем создание бота',
  EXPIRED: 'Срок заявки истёк',
  CANCELLED: 'Заявка отменена',
  AWAITING_PROVISIONING: 'Привязка подтверждена. Подготавливаем вашего бота',
  REVIEW_REQUIRED: 'Подключение требует внимания',
};
