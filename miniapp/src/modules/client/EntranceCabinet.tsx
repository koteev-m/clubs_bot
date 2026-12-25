import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, CalendarDays, Check, ClipboardList, ScanLine, Search, Ticket } from 'lucide-react';
import { useTelegram } from '../../app/providers/TelegramProvider';
import { guestInvitationRoot, type GuestInvitationCard, type GuestInvitationNight } from '../guest-cabinet/GuestInvitations';
import { when } from './promo';
import { businessDate, nightHours, shortDate, time } from '../guest-cabinet/guest-format';
import { CommandState, RemoteState, Shell } from './OnboardingShared';
import { authorityLost, endWorkingSession, OnboardingError } from './onboarding.api';
import { useCommand, useRemote } from './onboarding.hooks';
import type { ClubProfile } from './onboarding.types';
import './entrance-cabinet.css';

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
  const [sessionError, setSessionError] = useState(false);
  const night = overview.data?.night;
  const trackPending = useCallback((value: boolean) => {
    setPending(value);
    reportPending(value);
  }, [reportPending]);

  return <Shell compact title="Кабинет входа" back={leave}
    backLabel={backLabel} backDisabled={pending}>
    <div className="entrance-workspace">
      <button className="po-back" type="button" disabled={pending} onClick={leave}>
        <ArrowLeft size={18} aria-hidden /> {backLabel}
      </button>
      <header className="entrance-heading">
        <h1>Кабинет входа</h1>
        <p>{profile.name}</p>
      </header>
      <RemoteState {...overview} />
      {overview.data && !night && <section className="ob-card entrance-context">
        <CalendarDays aria-hidden size={20} />
        <div><h2>Текущая ночь недоступна</h2>
          <p>Вход можно отмечать во время действующей операционной ночи клуба.</p>
        </div>
        <button type="button" className="ob-button" onClick={overview.refresh}>Обновить</button>
      </section>}
      {night && <EntranceNight key={night.id} credential={credential} path={path} night={night}
        unavailable={overview.stale || overview.loading} refreshNight={overview.refresh}
        reportPending={trackPending} />}
      {!pending && otherWorkspaces}
      <button className="ob-button entrance-session" type="button" disabled={pending} onClick={() => {
        if (window.confirm('Завершить рабочую сессию?'))
          void endWorkingSession(credential).catch(() => setSessionError(true));
      }}>Завершить рабочую сессию</button>
      {sessionError && <p role="alert">Не удалось завершить сессию. Повторите попытку.</p>}
    </div>
  </Shell>;
}

function EntranceNight({ credential, path, night, unavailable, refreshNight, reportPending }: {
  credential: string; path: string; night: GuestInvitationNight; unavailable: boolean;
  refreshNight: () => void; reportPending: (pending: boolean) => void;
}) {
  const webApp = useTelegram();
  const closeScanner = useRef<() => void>();
  const authorityEpoch = useRef(0);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [selection, setSelection] = useState<Target>();
  const [notice, setNotice] = useState('');
  const [receipt, setReceipt] = useState<{ record: Entry; already: boolean }>();
  const command = useCommand<Entry | ScanReceipt>(credential, {
    onError: (error) => { if (authorityLost(error)) clearAccess(); },
  });
  function clearAccess() {
    authorityEpoch.current++;
    if (closeScanner.current) {
      closeScanner.current();
      webApp.closeScanQrPopup();
    }
    setQuery('');
    setSearch('');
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

  useEffect(() => {
    reportPending(command.blocked);
    return () => reportPending(false);
  }, [command.blocked, reportPending]);
  useEffect(() => () => closeScanner.current?.(), []);

  function resetSelection() {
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
    <section className="ob-card entrance-context" aria-label="Операционная ночь">
      <CalendarDays aria-hidden size={20} />
      <div><h2>Операционная ночь · {businessDate(night.date)}</h2><p>{nightHours(night)}</p></div>
    </section>
    <section className="po-card entrance-search">
      <form className="ob-fields" onSubmit={(event) => {
        event.preventDefault();
        resetSelection();
        setSearch(query.trim());
        results.refresh();
      }}>
        <label className="ob-field">Найти гостя
          <input value={query} onChange={(event) => setQuery(event.target.value)} maxLength={160}
            placeholder="Найти гостя по имени или фамилии" enterKeyHint="search" disabled={command.blocked} required />
        </label>
        <div className="entrance-actions">
          <button className="ob-button" type="submit" disabled={blocked || !query.trim()}>
            <Search size={18} aria-hidden /> Найти
          </button>
        </div>
      </form>
      {canScan && <button className="ob-button entrance-primary entrance-scan" type="button" disabled={blocked} onClick={scan}>
        <ScanLine size={20} aria-hidden /> Сканировать QR
      </button>}
    </section>
    {notice && <p className="po-notice" role="status">{notice}</p>}
    {receipt && <section className="po-card entrance-confirm" role="status">
      <h2>{receipt.already ? 'Уже пришёл' : 'Приход отмечен'}</h2>
      <p><strong>{receipt.record.name || 'Бронирование'}</strong></p>
      <p>{sourceLabel(receipt.record)}</p>
      {receipt.record.arrivedAt && <p>Время прихода · {time(receipt.record.arrivedAt, night.timezone)}</p>}
    </section>}
    {selection && !target && results.data && !command.blocked && <p className="po-notice" role="status">
      Запись изменилась. Выберите её заново в результатах поиска.
    </p>}
    {qrRejected
      ? <p className="po-notice" role="alert">QR недействителен для этой ночи. Проверьте приглашение по имени.</p>
      : <CommandState command={{ ...command, success: false }} refresh={refresh} />}
    {search && <section className="entrance-results" aria-label="Результаты поиска">
      <h2>Результаты поиска</h2>
      <RemoteState {...results} />
      {results.data && entries(results.data).length === 0 &&
        <p className="po-muted">Гости, приглашения и брони для этой ночи не найдены.</p>}
      {entries(results.data).map((choice) => {
        const { record, resource } = choice;
        const invite = 'status' in record ? record : undefined;
        const selected = target?.record.id === record.id && target.resource === resource;
        const identity = record.id.slice(-8).toUpperCase();
        const status = record.arrived ? 'Уже пришёл' : invite ? inviteStatuses[invite.status] :
          record.canAdmit ? 'Приход не отмечен' : 'Отметка недоступна';
        return <article className="ob-card entrance-result" key={resource + ':' + record.id}>
          {invite ? <Ticket aria-hidden size={20} /> : <ClipboardList aria-hidden size={20} />}
          <div>
            <h3>{record.name || 'Бронирование'}</h3>
            <p>{sourceLabel(record)}</p>
            <p className="entrance-reference">{invite ? 'Приглашение' : resource === 'guests' ? 'Запись списка' : 'Бронь'} № {identity}
              {invite?.issuedAt && ' · ' + shortDate(invite.issuedAt, night.timezone) + ', ' + time(invite.issuedAt, night.timezone)}
            </p>
            <p className={record.arrived ? 'entrance-arrived' : undefined}>
              {status}{record.arrivedAt && ' · ' + time(record.arrivedAt, night.timezone)}
            </p>
            {'conditions' in record && record.conditions && <p>{record.conditions}</p>}
            {'until' in record && record.until && <p>Вход по списку до {when(record.until, night.timezone)}</p>}
          </div>
          {!record.arrived && (record.canAdmit || invite?.readmitVersion) &&
            (selected
              ? <button className="ob-button entrance-primary" type="button" disabled={blocked || results.stale}
                  onClick={() => { if (target) confirmArrival(target); }}>
                  <Check size={18} aria-hidden /> Гость пришёл
                </button>
              : <button className="ob-button" type="button" aria-label={`Выбрать ${record.name ?? 'бронь'}, № ${identity}`}
                  disabled={blocked || results.stale} onClick={() => { resetSelection(); setSelection(choice); }}>
                  Выбрать
                </button>)}
        </article>;
      })}
    </section>}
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

function currentSelection(selection: Target, data?: SearchResults): Target | undefined {
  const current = entries(data).find(({ resource, record }) =>
    resource === selection.resource && record.id === selection.record.id);
  if (!current) return;
  const { record } = current;
  const previous = selection.record;
  if ('invitationUpdatedAt' in record &&
      (!('invitationUpdatedAt' in previous) || record.invitationUpdatedAt !== previous.invitationUpdatedAt)) return;
  if (record.updatedAt === previous.updatedAt && record.attendanceVersion === previous.attendanceVersion &&
      !record.arrived && (record.canAdmit || ('status' in record && record.readmitVersion))) return current;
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
