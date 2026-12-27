import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Armchair, ArrowLeft, CalendarDays, Check, ChevronRight, ClipboardList, ScanLine, Search, Ticket } from 'lucide-react';
import { useTelegram } from '../../app/providers/TelegramProvider';
import { guestInvitationRoot, type GuestInvitationCard, type GuestInvitationNight } from '../guest-cabinet/GuestInvitations';
import { when } from './promo';
import { businessDate, nightHours, shortDate, time } from '../guest-cabinet/guest-format';
import { CommandState, RemoteState, Shell } from './OnboardingShared';
import { authorityLost, endWorkingSession, OnboardingError } from './onboarding.api';
import { useCommand, useRemote } from './onboarding.hooks';
import type { ClubProfile } from './onboarding.types';
import './entrance-cabinet.css';
import './staffNight.css';

interface Booking {
  id: string;
  name: string | null;
  table: string;
  hall: string | null;
  promoter: string | null;
  arrivedAt?: string | null;
  updatedAt: string;
  attendanceVersion: string | null;
  arrived: boolean;
  canAdmit: boolean;
}

type Invitation = GuestInvitationCard & {
  updatedAt: string; attendanceVersion: string | null; arrived: boolean;
  arrivedAt?: string | null; issuedAt: string; issuer?: string | null;
  promoter?: string | null; list?: string | null;
};
type ScanReceipt = { already: boolean; invitation: Invitation };
type Guest = Omit<Booking, 'table' | 'hall'> & {
  list: string; until?: string; invitationUpdatedAt: string | null; conditions: string | null;
};
type Entry = Booking | Invitation | Guest;
type Target = { resource: 'bookings' | 'invitations' | 'guests'; record: Entry };
type SearchResults = { bookings: Booking[]; invitations: Invitation[]; guests?: Guest[] };
type Overview = { club: string; night?: GuestInvitationNight };
const filters = [
  ['all', 'Все'], ['guests', 'Списки'], ['invitations', 'Приглашения'], ['bookings', 'Брони'],
] as const;

const inviteStatuses = {
  USED: 'Уже пришёл', ACCEPTED: 'Приход не отмечен', ISSUED: 'Приглашение выдано',
  EXPIRED: 'Срок истёк', REVOKED: 'Отозвано', CORRECTED: 'Отметка отменена',
};

export function EntranceCabinet({ credential, profile, leave, backLabel, reportPending, otherWorkspaces }: {
  credential: string;
  profile: ClubProfile;
  leave: () => void;
  backLabel: string;
  reportPending: (pending: boolean) => void;
  otherWorkspaces?: ReactNode;
}) {
  const path = guestInvitationRoot + '/staff/clubs/' + profile.id + '/entrance';
  const overview = useRemote<Overview>(credential, path, undefined, {
    retainOnFailure: true, retainOnForeground: true,
  });
  const [pending, setPending] = useState(false);
  const [inDetails, setInDetails] = useState(false);
  const [sessionError, setSessionError] = useState(false);
  const night = overview.data?.night;
  const trackPending = useCallback((value: boolean) => {
    setPending(value);
    reportPending(value);
  }, [reportPending]);

  const innerBack=useRef<()=>boolean>();
  function back(){ if (!pending && !innerBack.current?.()) leave(); }
  return <Shell compact minimal title="Кабинет входа" back={back}
    backLabel={backLabel} backDisabled={pending}>
    <div className="entrance-workspace">
      <header className="entrance-heading">
        <button className="po-back" type="button" disabled={pending} onClick={back}>
          <ArrowLeft size={18} aria-hidden /> {inDetails && night ? 'К поиску' : backLabel}
        </button>
        <p>{profile.name}</p>
      </header>
      <h1>Кабинет входа</h1>
      <RemoteState {...overview} />
      {overview.data && !night && <section className="ob-card entrance-context">
        <CalendarDays aria-hidden size={20} />
        <div><h2>Текущая ночь недоступна</h2>
          <p>Вход можно отмечать во время действующей операционной ночи клуба.</p>
        </div>
        <button type="button" className="ob-button" onClick={overview.refresh}>Обновить</button>
      </section>}
      {night && <EntranceNight innerBack={innerBack} key={night.id} credential={credential} path={path} night={night}
        unavailable={overview.stale || overview.loading} refreshNight={overview.refresh}
        reportPending={trackPending} reportDetails={setInDetails} />}
      {!pending && otherWorkspaces}
      <button className="ob-button entrance-session" type="button" disabled={pending} onClick={() => {
        if (window.confirm('Завершить рабочую сессию?'))
          void endWorkingSession(credential).catch(() => setSessionError(true));
      }}>Завершить рабочую сессию</button>
      {sessionError && <p role="alert">Не удалось завершить сессию. Повторите попытку.</p>}
    </div>
  </Shell>;
}

function EntranceNight({ innerBack, credential, path, night, unavailable, refreshNight, reportPending, reportDetails }: {
  innerBack:React.MutableRefObject<(()=>boolean)|undefined>;
  credential: string; path: string; night: GuestInvitationNight; unavailable: boolean;
  refreshNight: () => void; reportPending: (pending: boolean) => void;
  reportDetails: (active: boolean) => void;
}) {
  const webApp = useTelegram();
  const closeScanner = useRef<() => void>();
  const authorityEpoch = useRef(0);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [selection, setSelection] = useState<Target>();
  const [filter, setFilter] = useState<'all' | Target['resource']>('all');
  const context = useRef<HTMLElement>(null);
  const returnScroll = useRef<number>();
  const input=useRef<HTMLInputElement>(null);
  const [verified, verify] = useState(false);
  const [notice, setNotice] = useState('');
  const [receipt, setReceipt] = useState<{ record: Entry; already: boolean }>();
  const command = useCommand<Entry | ScanReceipt>(credential, {
    onError: (error) => {
      if (authorityLost(error)) clearAccess();
      else if (selection && error instanceof OnboardingError && error.status === 409) {
        verify(false);
        setSelection(undefined);
        setFilter('all');
        returnScroll.current = 0;
        setNotice('Данные изменились. Сверьте основание заново.');
        results.refresh();
      }
    },
  });
  function clearAccess() {
    authorityEpoch.current++;
    if (closeScanner.current) {
      closeScanner.current();
      webApp.closeScanQrPopup();
    }
    setQuery('');
    setSearch('');
    setFilter('all');
    returnScroll.current = undefined;
    setSelection(undefined);
    setReceipt(undefined);
    setNotice('');
    refreshNight();
  }
  const results = useRemote<SearchResults>(credential, search ? path + '/search' : null,
    { nightId: night.id, query: search }, {
      retainOnFailure: true, retainOnForeground: true,
      onError: (error) => { if (authorityLost(error)) clearAccess(); },
    });
  const target = selection && currentSelection(selection, results.data);
  const blocked = command.blocked || unavailable;
  const all=entries(results.data);
  const ambiguous=all.length>1 || Boolean(target && 'status' in target.record && target.record.readmitVersion);
  const chosen=selection && all.find(c=>sameRecord(c,selection));
  // Filtering only changes the queue. Verification always considers the whole response.
  const visible = all.filter((item) => selection
    ? !sameRecord(item, selection)
    : filter === 'all' || item.resource === filter);
  const canVerify=target && !results.loading && !results.stale && !blocked;
  const otherMatches = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => reportDetails(Boolean(selection || receipt)), [reportDetails, selection, receipt]);
  useEffect(()=>{if(!target || results.stale || unavailable)verify(false)},[target,results.stale,unavailable]);
  useLayoutEffect(()=>{
    innerBack.current=()=>{
      if(command.blocked) return true;
      if(selection || receipt){resetSelection();return true}
      return false
    };
    return ()=>{innerBack.current=undefined};
  });
  useLayoutEffect(()=>{
    const scroller = context.current?.closest('.entrance-workspace');
    if (selection || receipt) scroller?.scrollTo?.(0, 0);
    else if (returnScroll.current !== undefined) {
      scroller?.scrollTo?.(0, returnScroll.current);
      returnScroll.current = undefined;
    }
  },[selection,receipt]);

  useEffect(() => {
    reportPending(command.blocked);
    return () => reportPending(false);
  }, [command.blocked, reportPending]);
  useEffect(() => () => closeScanner.current?.(), []);

  function resetSelection() {
    verify(false);
    setReceipt(undefined);
    setSelection(undefined);
    setNotice('');
    command.reset();
  }

  function scan() {
    closeScanner.current?.();
    resetSelection();
    const epoch = authorityEpoch.current;
    function close() {
      webApp.offEvent('qrTextReceived', receive);
      webApp.offEvent('scanQrPopupClosed', close);
      closeScanner.current = undefined;
    }
    function receive(event: { data: string }) {
      close();
      webApp.closeScanQrPopup();
      if (epoch !== authorityEpoch.current) return;
      if (typeof event.data !== 'string' || !/^gc-invite:[a-f0-9-]{36}$/i.test(event.data)) {
        setNotice('Это не QR персонального приглашения.');
        return;
      }
      command.run(path + '/scan', { nightId: night.id, token: event.data }, (result) => {
        if (epoch !== authorityEpoch.current || !('invitation' in result) || !result.invitation.arrived) return false;
        setReceipt({ record: result.invitation, already: result.already });
        results.refresh();
      });
    }
    closeScanner.current = close;
    webApp.onEvent('qrTextReceived', receive);
    webApp.onEvent('scanQrPopupClosed', close);
    try {
      webApp.showScanQrPopup({});
    } catch {
      close();
      setNotice('Сканер недоступен. Найдите гостя по имени.');
    }
  }

  function confirmArrival(item: Target) {
    const epoch = authorityEpoch.current;
    const { resource, record } = item;
    const details = {
      expectedUpdatedAt: record.updatedAt, expectedAttendanceVersion: record.attendanceVersion,
      expectedVersion: 'status' in record ? record.readmitVersion : undefined,
      expectedInvitationUpdatedAt: 'invitationUpdatedAt' in record ? record.invitationUpdatedAt : undefined,
    };
    command.run(path + '/' + resource + '/' + record.id + '/arrive', { nightId: night.id, ...details }, (result) => {
      if (epoch !== authorityEpoch.current || 'invitation' in result) return false;
      if (result.id!==record.id) return false;
      if (result.arrived) setReceipt({ record: result, already: false });
      else setNotice('Отметка не сохранена. Проверьте состояние записи.');
      setSelection(undefined);
      results.refresh();
    });
  }

  const refresh = () => { refreshNight(); results.refresh(); };
  const qrRejected = command.error instanceof OnboardingError && command.error.code === 'entrance_qr_unavailable';
  const canScan = typeof webApp.showScanQrPopup === 'function' &&
    (typeof webApp.isVersionAtLeast !== 'function' || webApp.isVersionAtLeast('6.4'));
  return <>
    <section ref={context} className="ob-card entrance-context" aria-label="Операционная ночь">
      <CalendarDays aria-hidden size={20} />
      <div><h2 className="sr-only">Операционная ночь · {businessDate(night.date)}</h2><p>{nightHours(night)}</p></div>
    </section>
    {!selection && <section className="entrance-search">
      <form className="ob-fields" onSubmit={(event) => {
        event.preventDefault();
        resetSelection();
        input.current?.blur();
        setSearch(query.trim());
        results.refresh();
      }}>
        <label className="ob-field"><span className="sr-only">Найти гостя</span>
          <input ref={input} value={query} onChange={(event) => {
            if (receipt) resetSelection();
            setFilter('all');
            setQuery(event.target.value);
            if (search) setSearch('');
          }} maxLength={160}
            placeholder="Имя, фамилия или стол" enterKeyHint="search" disabled={command.blocked} required />
        </label>
        <div className="entrance-actions">
          <button className="ob-button" type="submit" disabled={blocked || !query.trim()}>
            <Search size={18} aria-hidden /> Найти
          </button>
        </div>
      </form>
    </section>}
    {notice && <p className="po-notice" role="status">{notice}</p>}
    {receipt && <section className="po-card entrance-confirm" role="status">
      <h2>{receipt.already ? 'Уже пришёл' : 'Приход отмечен'}</h2>
      <p><strong>{receipt.record.name || 'Бронирование'}</strong></p>
      <p>{sourceLabel(receipt.record)} · №{receipt.record.id.slice(-8).toUpperCase()}</p>
      <button type="button" className="ob-button entrance-primary" disabled={command.blocked} onClick={()=>{
        returnScroll.current = 0;
        setFilter('all');resetSelection();setSearch('');setQuery('');requestAnimationFrame(()=>input.current?.focus());
      }}>Следующий гость</button>
      {receipt.record.arrivedAt && <p>Время прихода · {time(receipt.record.arrivedAt, night.timezone)}</p>}
    </section>}
    {selection && !target && results.data && !command.blocked && (selection.record.canAdmit || ('status' in selection.record && !!selection.record.readmitVersion)) && <p className="po-notice" role="status">
      Запись изменилась. Выберите её заново в результатах поиска.
    </p>}
    {qrRejected
      ? <p className="po-notice" role="alert">QR недействителен для этой ночи. Проверьте приглашение по имени.</p>
      : <CommandState command={{ ...command, success: false }} refresh={refresh} />}
    {search && <section className="entrance-results" aria-label="Результаты поиска">
      {chosen && <article className="ob-card staff-basis">
        <h2>{chosen.record.name||'Бронирование'}</h2>
        <strong>{basis(chosen,all)}</strong>
        <p>{sourceLabel(chosen.record)}</p>
        {'conditions' in chosen.record && chosen.record.conditions && <p>{chosen.record.conditions}</p>}
        {'expiresAt' in chosen.record && chosen.record.expiresAt && <p>Действует до {when(chosen.record.expiresAt,night.timezone)}</p>}
        {'issuedAt' in chosen.record && chosen.record.issuedAt && <p className="po-muted">Выдано {when(chosen.record.issuedAt,night.timezone)}</p>}
        {'until' in chosen.record && chosen.record.until && <p>Вход по списку до {when(chosen.record.until,night.timezone)}</p>}
        {chosen.record.arrived ? <p>Уже пришёл{chosen.record.arrivedAt && ' · '+time(chosen.record.arrivedAt,night.timezone)}</p> :
          !target ? <p>Отметка недоступна. Уточните основание или найдите другую запись. При сомнениях вернитесь к поиску.</p> :
          <><p>{'status' in chosen.record && chosen.record.readmitVersion?'Предыдущая отметка отменена. Сверьте повторный приход.':'Приход не отмечен'}</p>
          {ambiguous && <><p>Попросите назвать основание и условия или показать карточку. Имя может совпадать.</p>
          <label className="ob-check"><input type="checkbox" disabled={!canVerify} checked={verified} onChange={e=>verify(e.target.checked)}/>Сверено · {basis(chosen,all)}</label></>}</>}
      </article>}
      {target && <button className="ob-button entrance-primary staff-confirm" type="button" disabled={!canVerify || (ambiguous && !verified)}
        onClick={() => { if (canVerify && (!ambiguous || verified)) confirmArrival(target); }}>
        <Check size={18} aria-hidden /> Гость пришёл · {basis(target,all)}
      </button>}
      {selection && <div className="entrance-return">
        <button type="button" className="ob-button" disabled={command.blocked} onClick={resetSelection}>К поиску без отметки</button>
        {visible.length > 0 && <button type="button" className="ob-button" disabled={command.blocked}
          onClick={() => {
            otherMatches.current?.querySelector('button')?.focus({ preventScroll: true });
            otherMatches.current?.scrollIntoView({ block: 'start' });
          }}>Другие · {visible.length} ↓</button>}
      </div>}
      <h2 className="sr-only">{selection?'Другие результаты':'Результаты поиска'}</h2>
      {!selection && results.data && <div role="group" aria-label="Вид основания" className="entrance-filters">
        {filters.map(([value, label]) => <button type="button" key={value}
          disabled={command.blocked} aria-pressed={filter === value}
          onClick={() => setFilter(value)}>
          {label}{value === 'all' && ' · ' + all.length}
        </button>)}
      </div>}
      <RemoteState {...results} />
      {results.data && !visible.length && <p className="po-muted">
        {selection ? 'Других совпадений нет.' : filter === 'all'
          ? 'Гости, приглашения и брони для этой ночи не найдены.'
          : 'Нет совпадений в этой категории. Выберите «Все» для общей выдачи.'}
      </p>}
      {visible.length > 0 && <div className="entrance-queue" ref={otherMatches}>{visible.map((choice) => {
        const { record, resource } = choice;
        const invite = 'status' in record ? record : undefined;
        const limit = invite?.expiresAt || ('until' in record && record.until);
        const Icon = invite ? Ticket : resource === 'guests' ? ClipboardList : Armchair;
        const identity = reference(choice,all);
        const description = 'entry-' + resource + '-' + record.id;
        const status = record.arrived ? 'Уже пришёл' : invite ? inviteStatuses[invite.status] :
          record.canAdmit ? 'Приход не отмечен' : 'Отметка недоступна';
        return <article className="entrance-result" key={resource + ':' + record.id}>
          <Icon aria-hidden size={18} />
          <div id={description}>
            <div className="entrance-result-title">
              <h3>{record.name || 'Бронирование'}</h3>
              {limit && <p className="entrance-limit">до {shortDate(limit, night.timezone)}, {time(limit, night.timezone)}</p>}
            </div>
            <div>
              <p>{compactSource(record)}</p>
              <p>№{identity} · <span className={record.arrived ? 'entrance-arrived' : undefined}>
                {status}{record.arrivedAt && ' · ' + time(record.arrivedAt, night.timezone)}
              </span></p>
            </div>
          </div>
          <button type="button" aria-label={`Выбрать ${record.name ?? 'бронь'}, № ${identity}`}
            aria-describedby={description} disabled={blocked || results.stale || results.loading}
            onClick={() => {
              if (!selection) returnScroll.current = context.current?.closest('.entrance-workspace')?.scrollTop;
              resetSelection();
              setSelection(choice);
            }}><ChevronRight size={18} aria-hidden /></button>
        </article>;
      })}</div>}
    </section>}
    {!selection && <div className="entrance-dock">
      {canScan && <button className="ob-button entrance-primary entrance-scan" type="button" disabled={blocked} onClick={scan}>
        <ScanLine size={20} aria-hidden /> Сканировать QR
      </button>}
      <p className="po-muted">{canScan ? 'Только после допуска. QR сразу отмечает приход.' : 'Отмечайте приход только после допуска.'}</p>
    </div>}
  </>;
}

function entries(data?: SearchResults): Target[] {
  if (!data) return [];
  return [
    ...(data.guests ?? []).map((record): Target => ({ resource: 'guests', record })),
    ...data.invitations.map((record): Target => ({ resource: 'invitations', record })),
    ...data.bookings.map((record): Target => ({ resource: 'bookings', record })),
  ];
}

const sameRecord=(a:Target,b:Target)=>a.resource===b.resource && a.record.id===b.record.id;
function reference(t:Target, all:Target[]){
  const tail=t.record.id.slice(-8).toUpperCase();
  return all.some(c=>c.resource===t.resource && c.record.id!==t.record.id && c.record.id.slice(-8).toUpperCase()===tail)?t.record.id:tail;
}
function basis(t:Target,all:Target[]){
  return ({bookings:'Бронь',guests:'Список',invitations:'Приглашение'})[t.resource]+' №'+reference(t,all);
}

function currentSelection(selection: Target, data?: SearchResults): Target | undefined {
  const current = entries(data).find(({ resource, record }) =>
    resource === selection.resource && record.id === selection.record.id);
  if (!current) return;
  const { record } = current;
  const previous = selection.record;
  if ('status' in record && (!('status' in previous) || record.readmitVersion!==previous.readmitVersion)) return;
  if ('invitationUpdatedAt' in record &&
      (!('invitationUpdatedAt' in previous) || record.invitationUpdatedAt !== previous.invitationUpdatedAt)) return;
  if (record.updatedAt === previous.updatedAt && record.attendanceVersion === previous.attendanceVersion &&
      !record.arrived && (record.canAdmit || ('status' in record && record.readmitVersion))) return current;
}

function compactSource(record: Entry) {
  if ('status' in record) return ['Приглашение', record.list, record.issuer || record.promoter].filter(Boolean).join(' · ');
  if ('table' in record) return ['Бронь', record.hall, 'стол ' + record.table].filter(Boolean).join(' · ');
  return ['Список', record.list, record.promoter].filter(Boolean).join(' · ');
}

function sourceLabel(record: Entry) {
  const promoter = record.promoter && 'Промоутер: ' + record.promoter;
  if ('status' in record) return [
    'Персональное приглашение', record.list,
    record.issuer && record.issuer !== record.promoter && 'Пригласил: ' + record.issuer, promoter,
  ].filter(Boolean).join(' · ');
  if ('table' in record) return ['Бронь', record.hall, 'стол ' + record.table, promoter].filter(Boolean).join(' · ');
  return ['Гостевой список', record.list, promoter].filter(Boolean).join(' · ');
}
