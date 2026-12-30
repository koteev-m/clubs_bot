import { clubLocalTime } from '../../shared/booking-time';
import { entryStatuses } from './ClubNightDeskBookings';
import MoneyInput from '../../shared/MoneyInput';
import type { ClientAuthorityFailure } from './onboarding.api';
import SupportShell from '../support/pages/SupportShell';
import { Armchair, CalendarPlus, ChevronLeft } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  RemoteState,
  useTelegramClosingConfirmation,
  useUnsavedChanges,
} from './OnboardingShared';
import { useClubRequestScope } from './clubRequestScope';
import {
  authorityLost,
  errorMessage,
  OnboardingError,
  onboardingRequest,
} from './onboarding.api';
import { useRemote } from './onboarding.hooks';
import type { ClientSummary, ClubProfile } from './onboarding.types';
import {
  dateFormat,
  formatTime,
  isBookingAction,
  permissions,
  isCorrectionAction,
  permits,
  seatingAvailable,
  tableName,
} from './clubNightDesk.types';
import type {
  Action,
  Booking,
  Categories,
  Command,
  Desk,
  Hall,
  Intent,
  Method,
  Mode,
  Night,
  Payment,
  Receipt,
  SessionAction,
  Table,
  TableStatus,
} from './clubNightDesk.types';
import {
  BookingForm,
  BookingsList,
  newBookingDraft,
  bookingSuccess,
  ArrivalScope,
} from './ClubNightDeskBookings';
import type { BookingDraft } from './ClubNightDeskBookings';
import type { BookingAction } from './clubNightDesk.types';
import { ShiftOverview, WorkspaceHeader, WorkspaceMoney, WorkspaceNavigation } from './ClubNightWorkspaceViews';
import type { GuestMode, WorkspaceLocation, WorkspaceTab } from './ClubNightWorkspaceViews';
import ClubNightTableGrid, { tableStatus } from './ClubNightTableGrid';
import ClubSeatingCard from './ClubSeatingCard';
import './clubNightDesk.css';
import { SeatingOrigin, sourceValid } from './SeatingOrigin';
import type { SourceChoice } from './clubNightDesk.types';
import SeatingHistory from './SeatingHistory';
import './staffNight.css';
import { entryDenied, waitingExpired, needsAttention, ManagerHeader, ManagerShift, ShiftLinks, ReservedPicker, reservedBookings, paymentNotice, seatCandidate, type ManagerShortcuts } from './ManagerNight';

type Draft = {
  origin?: SourceChoice;
  observedBooking?:string;
  action: SessionAction;
  night: Night;
  hall: Pick<Hall, 'id' | 'name'>;
  table: Table;
  observedPaymentIds: string;
  priorPayment: boolean;
  bookingDepositMinor?: string | null;
  categories: Categories;
  mode: Mode;
  method: Method | '';
  cash?: string;
  amount: string;
  extras: Record<string, string>;
  guests: string;
  capacityConfirmed?: boolean;
  note: string;
};
type Props = {
  credential: string;
  profile: ClubProfile;
  initialTable?: { nightId: string; tableId: string };
  entryTab?: WorkspaceTab;
  initialBooking?: { nightId: string; bookingId: string };
  reportDirty?: (dirty: boolean) => void;
  reportPending?: (pending: boolean) => void;
  reportBack?: (handler?: () => boolean) => void;
  openClub?: (id: string) => void;
  openLayout?: () => void;
  openCalendar?: () => void;
  openManagement?: () => void;
  managerShortcuts?: ManagerShortcuts;
  guestMode?: GuestMode;
  menu?: { label: string; run: () => void }[];
  financialReport?: React.ReactNode;
  workspaceMemory?: Map<string, WorkspaceLocation>;
};
const modeLabels: Record<Mode, string> = {
  DEPOSIT: 'Депозит',
  BILL: 'По счёту',
  CLUB: 'За счёт клуба',
};
const methodLabels: Record<Method, string> = {
  CASH: 'Наличные',
  CARD: 'Карта',
  MIXED: 'Комбинированная',
};
const blockedReasons: Record<string, string> = {
  no_current_night: 'Сейчас нет открытой операционной ночи.',
  ambiguous_night: 'Сервер не смог однозначно определить текущую ночь.',
  working_club_preparing: 'Клуб подключается к рабочим операциям. Обновите состояние через несколько секунд.',
  working_club_review_required:
    'Рабочие операции для клуба пока недоступны. Нужна проверка происхождения клуба или существующих операций службой поддержки.',
  working_calendar_review_required:
    'Расписание содержит пересекающиеся ночи или часовой пояс отличается от профиля клуба. Проверьте расписание.',
  working_layout_review_required:
    'Рабочие операции заблокированы из-за несовместимых настроек столов. Проверьте номера и вместимость в планировке. Если предупреждение осталось, обратитесь в поддержку.',
  working_night_unprepared:
    'Рабочая ночь ещё не подготовлена. Проверьте расписание и активные столы. Если предупреждение осталось, обратитесь в поддержку.',
  working_tables_unprepared:
    'Для этой ночи пока нет доступных столов. Проверьте активные залы и столы в настройках.',
};
const moneyWhole = new Intl.NumberFormat('ru-RU');
const decimalPattern = /^\d{1,10}(?:[.,]\d{0,2})?$/;
const minorPattern = /^-?\d{1,15}$/;

function moneyInput(value: string): bigint | null {
  if (!decimalPattern.test(value)) return null;
  const [whole, fraction = ''] = value.split(/[.,]/);
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}
function amountLabel(value: string | bigint | undefined) {
  if (value === undefined || !minorPattern.test(value.toString()))
    return 'Сумма неизвестна';
  const signed = BigInt(value);
  const amount = signed < 0n ? -signed : signed;
  return (
    (signed < 0n ? '−' : '') +
    moneyWhole.format(amount / 100n) +
    ',' +
    (amount % 100n).toString().padStart(2, '0')
  );
}
function commandPermission(action: Action) {
  if (isBookingAction(action)) return permissions.booking;
  if (action === 'correct_seating') return permissions.seat;
  return action === 'top_up' || action === 'correct_payment' ? permissions.topUp : permissions[action];
}
function permitsCommand(view: Desk, action: Action, retry = false): boolean {
  // Historical views mask live seating. Only replay the unchanged, already submitted command.
  if (retry && action === 'seat' && view.canEditSeatings) return true;
  if (action === 'correct_seating') return view.canEditSeatings === true;
  if (action === 'correct_payment') return view.canCorrectPayments === true;
  return permits(view, commandPermission(action));
}
function hasRecordedPayment(table: Table) {
  if (table.hasRecordedPayment === true) return true;
  const total = (table.payments ?? []).reduce(
    (sum, payment) =>
      minorPattern.test(payment.amountMinor)
        ? sum + BigInt(payment.amountMinor)
        : sum,
    0n,
  );
  return total > 0n;
}
function needsMoney(draft: Draft) {
  return (
    draft.action === 'top_up' ||
    (draft.action === 'seat' &&
      draft.mode === 'DEPOSIT' &&
      !draft.priorPayment)
  );
}
function getAllocation(draft: Draft) {
  const amount = moneyInput(draft.amount);
  let extraTotal = 0n;
  let extraValid = true;
  const extras: Record<string, string> = {};
  for (const category of draft.categories.extras) {
    const input = draft.extras[category.id] || '';
    if (!input) continue;
    const part = moneyInput(input);
    if (part === null) {
      extraValid = false;
      continue;
    }
    if (part > 0n) extras[category.id] = part.toString();
    extraTotal += part;
  }
  const remaining =
    amount === null || !extraValid || amount < extraTotal
      ? null
      : amount - extraTotal;
  return { amount, extras, remaining, extraTotal, extraValid };
}
function splitTender(draft: Draft, total: bigint | null) {
  if (draft.method !== 'MIXED') return null;
  const cash = moneyInput(draft.cash ?? '');
  return cash !== null && total !== null && cash > 0n && cash < total
    ? { cash, card: total - cash }
    : null;
}

function tenderRemainder(total?: string, cash?: string) {
  if (!total || !cash || !minorPattern.test(total) || !minorPattern.test(cash))
    return;
  const card = BigInt(total) - BigInt(cash);
  if (BigInt(cash) > 0n && card > 0n) return card.toString();
}

function tenderLabel(
  method?: Method | null,
  cashMinor?: string,
  cardMinor?: string,
) {
  if (method === 'MIXED')
    return (
      methodLabels.MIXED +
      ' · наличными ' +
      amountLabel(cashMinor) +
      ' · картой ' +
      amountLabel(cardMinor)
    );
  return method ? methodLabels[method] : 'способ не указан';
}

function validDesk(view: Desk, profile: ClubProfile) {
  return (
    view?.clubId === profile.id &&
    view.clientId === profile.clientId &&
    /^\d+$/.test(view.actorId) &&
    Array.isArray(view.permissions) &&
    permits(view, permissions.read) &&
    Array.isArray(view.halls) &&
    view.halls.every(({ tables }) => Array.isArray(tables)) &&
    Array.isArray(view.bookings) &&
    view.categories?.primary &&
    Array.isArray(view.categories.extras) &&
    (view.night === null ||
      (typeof view.night?.id === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(view.night.businessDate) &&
        Number.isFinite(Date.parse(view.night.opensAt)) &&
        Number.isFinite(Date.parse(view.night.closesAt))))
  );
}
function recorded(receipt: Receipt, body: Command) {
  const card = tenderRemainder(body.amountMinor, body.cashMinor);
  return (
    receipt?.action === body.action &&
    receipt.nightId === body.nightId &&
    receipt.tableId === body.tableId &&
    (!body.seatingSource || (receipt.initialSource?.kind===body.seatingSource.kind &&
      (body.seatingSource.kind!=='PROMOTER' || body.seatingSource.promoterId===receipt.initialSource.promoterId) &&
      (body.seatingSource.kind!=='CLUB' || receipt.initialSource.promoterId===null))) &&
    (isBookingAction(body.action)
      ? receipt.sessionId === null &&
        (body.action === 'stop_sales' ||
          body.action === 'resume_sales' ||
          (typeof receipt.bookingId === 'string' &&
            (!body.bookingId || body.bookingId === receipt.bookingId)))
      : typeof receipt.sessionId === 'string' &&
        (!body.sessionId || receipt.sessionId === body.sessionId)) &&
    (isCorrectionAction(body.action) ? Boolean(receipt.correctionId) : !body.amountMinor ||
      (receipt.amountMinor === body.amountMinor &&
        receipt.method === body.method &&
        (body.method !== 'MIXED' ||
          (receipt.cashMinor === body.cashMinor &&
            card !== undefined &&
            receipt.cardMinor === card))))
  );
}
function readIntent(key: string): Intent | undefined {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return;
    const intent = JSON.parse(raw) as Intent;
    if (
      /^[a-zA-Z0-9._:-]{8,128}$/.test(intent.key) &&
      typeof intent.label === 'string' &&
      typeof intent.businessDate === 'string' &&
      typeof intent.body?.nightId === 'string' &&
      typeof intent.body.tableId === 'string' &&
      (['seat', 'release', 'top_up'].includes(intent.body.action) || isCorrectionAction(intent.body.action) ||
        isBookingAction(intent.body.action))
    )
      return intent;
    sessionStorage.removeItem(key);
  } catch {
    // The active request remains recoverable in memory if browser storage is unavailable.
  }
}
// Keep only a verification flag if the WebView refuses browser storage.
const unverifiedSeats = new Set<string>();
function saveStored<T>(key: string, data?: T) {
  try {
    if (data) sessionStorage.setItem(key, JSON.stringify(data));
    else sessionStorage.removeItem(key);
  } catch {
    // Telegram WebViews can forbid storage. In-memory recovery stays available.
  }
}
function paymentIds(table: Table) {
  if (table.hasRecordedPayment === true) return 'paid';
  return (table.payments ?? [])
    .map(({ operationId }) => operationId)
    .sort()
    .join(',');
}

function readDraft(key: string, view: Desk): Draft | undefined {
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return;
    const draft = JSON.parse(raw) as Draft;
    if (
      !['seat', 'release', 'top_up'].includes(draft.action) ||
      !permits(view, commandPermission(draft.action)) ||
      (needsMoney(draft) && !permits(view, permissions.payments)) ||
      typeof draft.hall?.id !== 'string' ||
      typeof draft.table?.id !== 'string' ||
      typeof draft.night?.id !== 'string' ||
      !Array.isArray(draft.categories?.extras)
    ) {
      saveStored(key);
      return;
    }
    const active =
      view.night?.id === draft.night.id
        ? view.halls
            .find(({ id }) => id === draft.hall.id)
            ?.tables.find(({ id }) => id === draft.table.id)
        : undefined;
    if (
      active &&
      paymentIds(active) === draft.observedPaymentIds &&
      permits(view, permissions.payments)
    )
      draft.table.payments = active.payments;
    return draft;
  } catch {
    saveStored(key);
  }
}

export default function ClubNightDesk(props: Props) {
  const { profile, credential } = props;
  return (
    <NightDesk
      key={profile.clientId + ':' + profile.id + ':' + credential}
      {...props}
    />
  );
}

function NightDesk({
  credential, profile, reportDirty, reportPending, reportBack, openClub, openLayout, openCalendar, openManagement, guestMode,
  managerShortcuts, menu = [], financialReport, workspaceMemory, initialTable, initialBooking, entryTab,
}: Props) {
  const path = '/api/client/clubs/' + profile.id + '/operations';
  const scope = useClubRequestScope();
  const location = workspaceMemory?.get(profile.id);
  const supervisor = profile.businessRole === 'CLUB_MANAGER';
  const staff = !supervisor && (profile.businessRole === 'FLOOR_MANAGER' || !!entryTab);
  const manager = supervisor || staff;
  const savedLocation = (entryTab && entryTab!==location?.tab) || initialTable || initialBooking ? undefined : location;
  const [history, showHistory] = useState(false);
  const [attentionOrigin, setAttentionOrigin] = useState<{tab:WorkspaceTab;search:string;filter:string}>();
  const [menuOpen,setMenuOpen] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [summaryHallId, setSummaryHallId] = useState(savedLocation?.summaryHallId);
  const [reserved,setReserved] = useState(true);
  const scrolls = useRef(savedLocation?.scrolls ?? {});
  const lastNight = useRef(savedLocation?.actualNight);
  const lastActor = useRef(savedLocation?.actorId);
  const [selectedNight, setSelectedNight] = useState(() => {
    if (manager && savedLocation?.historical && savedLocation.tab!=='finance') return '';
    if (initialTable) return initialTable.nightId;
    if (initialBooking) return initialBooking.nightId;
    if (entryTab && location) return location.nights[entryTab] ?? '';
    const query = new URLSearchParams(window.location.search);
    const night = query.get('night');
    return query.get('screen') === 'club' && query.get('resource') === profile.id &&
      night && /^[1-9][0-9]{0,18}$/.test(night) ? night : savedLocation?.night ?? '';
  });
  const readPath = selectedNight ? path + '/nights/' + selectedNight : path;
  const [intent, setIntent] = useState<Intent>();
  const [busy, setBusy] = useState(false);
  const [reconcile, setReconcile] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  const [historySeatingId, setHistorySeatingId] = useState('');
  const [editingSeating, setEditingSeating] = useState(false);
  const [outcome, setOutcome] = useState<{
    receipt: Receipt;
    intent: Intent;
  }>();
  const [problem, setProblem] = useState('');
  const [draft, setDraft] = useState<Draft>();
  const [bookingDraft, setBookingDraft] = useState<BookingDraft>();
  const [findingTable, setFindingTable] = useState<'seat' | 'booking'>();
  const [pickerHall,setPickerHall]=useState('');
  const pickerOrigin = useRef<WorkspaceTab>('shift');
  const [tab, setTab] = useState<WorkspaceTab>(initialBooking ? 'bookings' : initialTable ? 'tables' : entryTab ?? savedLocation?.tab ?? 'shift');
  const [statusFilter, setStatusFilter] = useState<TableStatus | undefined>(savedLocation?.status);
  const [tableId, setTableId] = useState(initialTable?.tableId ?? savedLocation?.tableId);
  const [tableMap, setTableMap] = useState(savedLocation?.tableMap ?? false);
  const [hallId, setHallId] = useState(savedLocation?.hallId ?? '');
  const tableScroll = useRef(0);
  const [formVisible, setFormVisible] = useState(true);
  const [bookingSearch, setBookingSearch] = useState(savedLocation?.search ?? '');
  const [bookingFilter, setBookingFilter] = useState(savedLocation?.filter ?? '');
  const nightChoices = useRef<Partial<Record<WorkspaceTab, string>>>({ ...location?.nights });
  const content = useRef<HTMLDivElement>(null);
  const context = useRemote<{ clients: ClientSummary[] }>(credential, openClub ? '/api/client/context' : null);
  const clubs = context.data?.clients.flatMap((client) => client.clubs ?? []) ?? [];
  const [bookingId, setBookingId] = useState(initialBooking?.bookingId ?? savedLocation?.bookingId);
  const storageKey = useRef<string>();
  const actor = useRef<string>();
  const running = useRef<AbortController>();
  const recovering = useRef<Receipt>();
  const awaitingSeat = useRef<string>();
  const requireVerification = useCallback((required: boolean) => {
    const key = storageKey.current;
    if (key) {
      if (required) unverifiedSeats.add(key);
      else unverifiedSeats.delete(key);
      saveStored(key + ':verify', required || undefined);
    }
    setReconcile(required);
  }, []);
  const anchor = useRef<HTMLElement>(null);
  const formAnchor = useRef<HTMLHeadingElement>(null);
  const clearDraft = useCallback(() => {
    if (storageKey.current) saveStored(storageKey.current + ':draft');
    setDraft(undefined);
  }, []);
  const clearPrivateState = useCallback((preservePending = false) => {
    workspaceMemory?.delete(profile.id);
    setActionsOpen(false);
    setSummaryHallId(undefined);
    setAttentionOrigin(undefined);
    setBookingSearch("");
    setHistorySeatingId("");
    showHistory(false);
    running.current?.abort();
    running.current = undefined;
    recovering.current = undefined;
    if (storageKey.current) {
      const saved = readIntent(storageKey.current);
      const canRecover = preservePending && saved?.body.action === 'seat' &&
        (!awaitingSeat.current || saved.key === awaitingSeat.current);
      if (!canRecover && (awaitingSeat.current || saved?.body.action === 'seat')) requireVerification(true);
      if (!preservePending || (awaitingSeat.current && !canRecover)) saveStored(storageKey.current);
    }
    awaitingSeat.current = undefined;
    setIntent(undefined);
    setOutcome(undefined);
    clearDraft();
    setBookingId(undefined);
    setTableId(undefined);
    setBookingDraft(undefined);
    setProblem('');
    setFindingTable(undefined);
    setBusy(false);
  }, [clearDraft, profile.id, workspaceMemory, requireVerification]);
  const remote = useRemote<Desk>(credential, readPath, undefined, {
    retainOnForeground: true,
    onSuccess(view) {
      if (
        !validDesk(view, profile) ||
        (actor.current && actor.current !== view.actorId)
      )
        throw new OnboardingError(503, 'invalid_response');
      const replay = recovering.current;
      const recovered = replay && replay.nightId === view.night?.id;
      if (manager && (lastNight.current !== view.night?.id || lastActor.current !== view.actorId)) {
        if (lastActor.current) {
          setTableId(undefined);
          setBookingId(undefined);
          setBookingFilter('');
          setBookingSearch('');
          setHallId('');
          setSummaryHallId(undefined);
          setActionsOpen(false);
          setStatusFilter(undefined);
          setTableMap(false);
          setHistorySeatingId('');
          if (view.night?.id!==selectedNight || lastActor.current!==view.actorId) setFindingTable(undefined);
          setPickerHall('');
          if (!recovered) setOutcome(undefined);
          scrolls.current = {};
        }
        lastNight.current = view.night?.id;
        lastActor.current = view.actorId;
      }
      if (manager) setHallId(id=>view.halls.some(h=>h.id===id)?id:'');
      if (recovered) {
        setTab('tables');
        setHistorySeatingId(replay.sessionId ?? '');
        showHistory(true);
        recovering.current = undefined;
      } else if (manager && view.historical && !history) {
        if (!permits(view, permissions.payments) && view.canEditSeatings) {setTab('tables');showHistory(true)}
        else setTab('finance');
      }
      actor.current = view.actorId;
      setBookingId((previous) =>
        previous && view.bookings.some(({ id }) => id === previous) ? previous : undefined,
      );
      setTableId((previous) => previous && view.night &&
        view.halls.some(({ tables }) => tables.some(({ id }) => id === previous)) ? previous : undefined);

    },
    onError(error) {
      if (selectedNight && error instanceof OnboardingError && error.status === 404) {
        if (recovering.current) {
          recovering.current = undefined;
          setOutcome(undefined);
          setHistorySeatingId('');
        }
        delete nightChoices.current[tab];
        setSelectedNight('');
        setTableId(undefined);
        setBookingId(undefined);
        return;
      }
      if (authorityLost(error)) clearPrivateState(error instanceof OnboardingError && error.status === 401);
    },
  });
  const view = remote.data;
  const initialized = useRef(false);
  const blocking = busy || Boolean(intent);
  const canNavigate = Boolean(view && !remote.loading && !remote.error);
  const fresh = canNavigate && !remote.revalidating;
  const dirty = Boolean(draft || bookingDraft || blocking || editingSeating);
  const accessLost=authorityLost(remote.error);
  const tableMoney = !accessLost && (view ? permits(view, permissions.payments) : profile.permissions.includes(permissions.payments));
  const canSeeReports = Boolean(!accessLost && financialReport && (view ? permits(view, 'client.club.operations.financial_reports.read') : true));
  useEffect(() => {
    if (manager || !view || view.night || dirty || selectedNight) return;
    const next = tab === 'bookings' ? view.upcomingNights?.[0]?.id
      : tab === 'finance' ? view.recentNights?.[0]?.id : undefined;
    if (next) {
      nightChoices.current[tab] = next;
      setSelectedNight(next);
    }
  }, [tab, view, dirty, selectedNight, manager]);
  useLayoutEffect(() => {
    if (!view || remote.error) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get('screen') === 'club' && url.searchParams.get('resource') === profile.id) {
      if (selectedNight && view.night?.id === selectedNight) url.searchParams.set('night', selectedNight);
      else url.searchParams.delete('night');
      if (url.href !== window.location.href) window.history.replaceState(window.history.state, '', url);
    }
    workspaceMemory?.set(profile.id, {
      actorId: view.actorId, actualNight:view.night?.id, businessDate:view.night?.businessDate,
      scrolls:scrolls.current,finance:tableMoney||canSeeReports,historical:view.historical,
      tab, night: selectedNight, nights: { ...nightChoices.current },
      search: bookingSearch, filter: bookingFilter, tableId, bookingId, status: statusFilter, tableMap, hallId, summaryHallId,
    });
  }, [view, remote.error, workspaceMemory, profile.id, tab, selectedNight, bookingSearch, bookingFilter,
    tableId, bookingId, statusFilter, tableMap, hallId,summaryHallId,tableMoney,canSeeReports]);
  useEffect(() => {
    if (view && tab === 'finance' && !tableMoney && !canSeeReports) {
      setTab('shift');
      setSelectedNight('');
    }
  }, [view, tab, tableMoney, canSeeReports]);
  useUnsavedChanges(dirty, reportDirty);
  useTelegramClosingConfirmation(dirty);
  useLayoutEffect(() => {
    reportPending?.(blocking);
    return () => reportPending?.(false);
  }, [blocking, reportPending]);
  useLayoutEffect(() => {
    if (!view || initialized.current) return;
    initialized.current = true;
    storageKey.current = [
      'clubs.floor.pending',
      view.actorId,
      view.clientId,
      view.clubId,
    ].join(':');
    const stored = readIntent(storageKey.current);
    let verify = unverifiedSeats.has(storageKey.current);
    try { verify ||= Boolean(sessionStorage.getItem(storageKey.current + ':verify')); } catch { /* memory only */ }
    setReconcile(verify);
    if (stored && permitsCommand(view, stored.body.action, true)) {
      awaitingSeat.current = stored.body.action === 'seat' ? stored.key : undefined;
      setIntent(stored);
    } else if (stored) {
      if (stored.body.action === 'seat') requireVerification(true);
      saveStored(storageKey.current);
    }
    const restored = readDraft(storageKey.current + ':draft', view);
    if (restored) setDraft(restored);
  }, [view, requireVerification]);
  useLayoutEffect(() => {
    if (!storageKey.current || !draft) return;
    // Only the actor's input and its original context are retained across a WebView reload.
    // Existing bookings and payment history come from a fresh server response.
    saveStored(storageKey.current + ':draft', {
      ...draft,
      table: { ...draft.table, payments: undefined },
    });
  }, [draft]);
  useEffect(() => {
    const onDenied = (event: Event) => {
      const failure = (event as CustomEvent<ClientAuthorityFailure>).detail;
      if (failure.credential === credential)
        clearPrivateState(failure.error.status === 401);
    };
    window.addEventListener('client-authority-lost', onDenied);
    return () => {
      window.removeEventListener('client-authority-lost', onDenied);
      running.current?.abort();
    };
  }, [clearPrivateState, credential]);
  const formKey = draft
    ? [draft.night.id, draft.table.id, draft.action].join(':')
    : '';
  useEffect(() => {
    if (formKey) formAnchor.current?.focus();
  }, [formKey, formVisible]);
  const { revalidate } = remote;
  useEffect(() => {
    if (!view?.night || view.historical) return;
    const holdDeadlines = view.halls.flatMap(({ tables }) =>
      tables.flatMap(({ holdExpiresAt }) => holdExpiresAt ? [holdExpiresAt] : []),
    );
    const deadlines = [view.night.closesAt, ...holdDeadlines, ...view.bookings
      .filter((booking) => ['BOOKED','CONFIRMED'].includes(booking.status) && !booking.entryStatus && booking.waitUntil)
      .map((booking) => booking.waitUntil!)];
    const now = Date.now();
    const remaining = deadlines.map(Date.parse).filter(Number.isFinite);
    if (!remaining.length) return;
    const until = Math.min(...remaining) - now;
    // If the device reaches a deadline first, ask again at the next maintenance interval.
    const delay = until <= 0 ? 15_000 : Math.min(until, holdDeadlines.length ? 15_000 : 2_147_483_647);
    const timer = window.setTimeout(() => {
      if (!document.hidden) revalidate();
    }, delay);
    return () => window.clearTimeout(timer);
  }, [view, revalidate]);

  function recordCorrection(body: Command) {
    if (!view?.night) return;
    void send({
      key: crypto.randomUUID(), body, label: 'Посадка', businessDate: view.night.businessDate,
    });
  }

  async function send(next: Intent) {
    if (
      !fresh ||
      !view ||
      !permitsCommand(view, next.body.action, next === intent) ||
      running.current
    )
      return;
    const controller = new AbortController();
    const ticket = scope?.capture(credential, path);
    const current = () =>
      running.current === controller &&
      !controller.signal.aborted &&
      (!scope || scope.current(ticket));
    running.current = controller;
    const untrack = scope?.track(ticket, () => controller.abort());
    if (!current()) {
      untrack?.();
      running.current = undefined;
      return;
    }
    setBusy(true);
    setProblem('');
    awaitingSeat.current = next.body.action === 'seat' ? next.key : undefined;
    setIntent(next);
    if (storageKey.current) saveStored(storageKey.current, next);
    try {
      const receipt = await onboardingRequest<Receipt>(credential, path, {
        body: next.body,
        key: next.key,
        signal: controller.signal,
        isCurrent: current,
      });
      if (!current()) return;
      if (!recorded(receipt, next.body))
        throw new OnboardingError(0, 'invalid_receipt');
      if (storageKey.current) saveStored(storageKey.current);
      awaitingSeat.current = undefined;
      setIntent(undefined);
      clearDraft();
      setBookingDraft(undefined);
      setOutcome({ receipt, intent: next });
      setFindingTable(undefined);
      if (receipt.action === 'seat' || receipt.action === 'top_up') {
        if (receipt.action === 'seat') requireVerification(false);
        setTab('tables');
        setBookingId(undefined);
        if (next === intent && receipt.action === 'seat') {
          recovering.current = receipt;
          setTableId(undefined);
          setHistorySeatingId(receipt.sessionId ?? '');
          showHistory(true);
        } else setTableId(receipt.tableId);
        if (view.night?.id !== receipt.nightId) setSelectedNight(receipt.nightId);
        content.current?.scrollTo?.(0, 0);
      } else if (!isCorrectionAction(next.body.action)) {
        setTableId(undefined);
        if(receipt.action==='move_booking')content.current?.scrollTo?.(0,0);
      }
      remote.refresh();
    } catch (error) {
      if (!current()) return;
      if (authorityLost(error)) {
        clearPrivateState(error instanceof OnboardingError && error.status === 401);
        scope?.reject(ticket, error, path, 'POST');
        remote.refresh();
        return;
      }
      const uncertain =
        !(error instanceof OnboardingError) ||
        error.status === 0 ||
        error.status >= 500;
      if (uncertain) {
        setProblem('Сервер пока не подтвердил результат исходной записи.');
      } else {
        if (storageKey.current) saveStored(storageKey.current);
        awaitingSeat.current = undefined;
        setIntent(undefined);
        setProblem(commandProblem(error));
        if (error.status === 409) remote.refresh();
      }
    } finally {
      untrack?.();
      if (running.current === controller) {
        running.current = undefined;
        if (!controller.signal.aborted) setBusy(false);
      }
    }
  }

  function start(action: SessionAction, hall: Hall, table: Table) {
    if (
      !view?.night ||
      !canNavigate ||
      view.blocked ||
      blocking ||
      (action==='seat' && reconcile) ||
      (action==='seat' && manager && !seatCandidate(view,table)) ||
      !permits(view, commandPermission(action))
    )
      return;
    if (
      (draft || bookingDraft) &&
      !window.confirm('Закрыть текущую форму без сохранения?')
    )
      return;
    setBookingDraft(undefined);
    setFormVisible(true);
    setDraft({
      action,
      ...(action==='seat' && view.seatingSourceSupported ? {origin:{kind:'AUTO' as const},
        observedBooking:view.bookings.find(b=>b.id===table.bookingId)?.updatedAt}:{}),
      night: view.night,
      hall: { id: hall.id, name: hall.name },
      table,
      observedPaymentIds: paymentIds(table),
      priorPayment: hasRecordedPayment(table),
      bookingDepositMinor: view.bookings.find((booking) => booking.id === table.bookingId)?.bookingDepositMinor,
      categories: view.categories,
      mode:
        permits(view, permissions.deposit) || hasRecordedPayment(table)
          ? 'DEPOSIT'
          : 'BILL',
      method: '',
      cash: '',
      amount: '',
      extras: {},
      guests: '',
      note: '',
    });
    setProblem('');
    setOutcome(undefined);
  }

  function set<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((current) => current && { ...current, ...(key === 'guests' ? { capacityConfirmed: false } : {}), [key]: value });
  }
  const latestTable = view?.halls
    .find(({ id }) => id === draft?.hall.id)
    ?.tables.find(({ id }) => id === draft?.table.id);
  const sameTable = Boolean(
    draft &&
      latestTable &&
      latestTable.lastSessionId === draft.table.lastSessionId &&
      latestTable.sessionId === draft.table.sessionId &&
      latestTable.bookingId === draft.table.bookingId &&
      latestTable.status === draft.table.status &&
      paymentIds(latestTable) === draft.observedPaymentIds,
  );
  const sameNight = Boolean(draft && view?.night?.id === draft.night.id);
  const reviewedBooking = view?.bookings.find((booking) => booking.id === draft?.table.bookingId);
  const currentBookingDeposit = fresh && sameNight && sameTable && reviewedBooking
    ? reviewedBooking.bookingDepositMinor
    : undefined;
  const bookingDepositChanged = fresh && sameTable && sameNight && (draft?.bookingDepositMinor ?? null) !== (currentBookingDeposit ?? null);
  const categoryChanged = Boolean(
    draft &&
      view &&
      needsMoney(draft) &&
      draft.categories.version !== view.categories.version,
  );
  const sourceChanged = draft?.action==='seat' && !!view &&
    (Boolean(draft.origin)!==Boolean(view.seatingSourceSupported) ||
      !!draft.origin && (draft.observedBooking!==reviewedBooking?.updatedAt || (!!draft.table.bookingId && !reviewedBooking)));
  const sourceMissing = draft?.action==='seat' && !!view && !sourceValid(view,draft.origin,reviewedBooking);
  const draftAllowed = Boolean(
    draft &&
      view &&
      permits(view, commandPermission(draft.action)) &&
      (draft.action !== 'seat' || !manager || (latestTable && seatCandidate(view,latestTable))) &&
      (!needsMoney(draft) ||
        draft.action !== 'seat' ||
        permits(view, permissions.deposit)) &&
      (!draft.priorPayment || permits(view, permissions.payments) ||
        (draft.action === 'seat' && latestTable?.hasRecordedPayment === true)),
  );
  const frozen =
    blocking ||
    !fresh ||
    !sameNight ||
    !sameTable ||
    categoryChanged ||
    !draftAllowed ||
    Boolean(view?.blocked);

  function submit() {
    if (!draft || !view || frozen || sourceChanged || sourceMissing || (reconcile && draft.action==='seat')) return;
    const { action, night, table, mode } = draft;
    const body: Command = {
      action,
      nightId: night.id,
      tableId: table.id,
      expectedLastSessionId: table.lastSessionId,
    };
    if (table.sessionId) body.sessionId = table.sessionId;
    if (action === 'seat') {
      body.mode = mode;
      if(draft.origin){
        body.seatingSource=draft.origin;
        if (draft.observedBooking) body.expectedBookingUpdatedAt=draft.observedBooking;
      }
      if (table.bookingId) body.bookingId = table.bookingId;
      if (draft.guests) {
        if (
          !/^\d{1,3}$/.test(draft.guests) ||
          Number(draft.guests) < 1 ||
          Number(draft.guests) > (latestTable?.staffCapacity ?? latestTable?.capacity ?? table.capacity)
        ) {
          setProblem(
            'Укажите фактическое число гостей или оставьте поле пустым.',
          );
          return;
        }
        body.guests = Number(draft.guests);
        if (body.guests > (latestTable?.capacity ?? table.capacity)) {
          if (!draft.capacityConfirmed) {
            setProblem('Подтвердите размещение сверх гостевого максимума.');
            return;
          }
          body.capacityExceptionConfirmed = true;
        }
      }
      if (draft.note.trim()) body.note = draft.note.trim();
    }
    if (needsMoney(draft)) {
      const { amount, remaining, extras } = getAllocation(draft);
      if (
        amount === null ||
        amount <= 0n ||
        remaining === null ||
        !draft.method
      ) {
        setProblem(
          'Укажите положительную полученную сумму, способ оплаты и проверьте распределение.',
        );
        return;
      }
      body.amountMinor = amount.toString();
      body.method = draft.method;
      if (draft.method === 'MIXED') {
        const split = splitTender(draft, amount);
        if (!split) {
          setProblem('Обе части комбинированной оплаты должны быть больше нуля.');
          return;
        }
        body.cashMinor = split.cash.toString();
      }
      body.categoryVersion = draft.categories.version;
      body.extras = extras;
    }
    void send({
      key: crypto.randomUUID(),
      body,
      label: tableName(table),
      businessDate: night.businessDate,
    });
  }

  function refreshCategories() {
    if (!view || !draft) return;
    const kept = Object.fromEntries(
      view.categories.extras.map(({ id }) => [id, draft.extras[id] || '']),
    );
    if (
      Object.entries(draft.extras).some(([id, value]) => value && !(id in kept))
    ) {
      setProblem(
        'Одна из заполненных категорий отключена. Очистите её сумму в исходной форме, прежде чем обновить справочник.',
      );
      return;
    }
    setDraft({ ...draft, categories: view.categories, extras: kept });
    setProblem('');
  }
  const chooseTab = useCallback((next: WorkspaceTab) => {
    if (editingSeating || blocking) return;
    recovering.current = undefined;
    setTab(next);
    setAttentionOrigin(undefined);
    showHistory(false);
    setHistorySeatingId('');
    setOutcome(undefined);
    setBookingId(undefined);
    setTableId(undefined);
    setFindingTable(undefined);
    setFormVisible(false);
    setMenuOpen(false);
    setActionsOpen(false);
    if (!dirty && !manager) setSelectedNight(nightChoices.current[next] ?? '');
    if (!dirty && manager && view?.historical && next!=='finance') setSelectedNight('');
    if (!manager) content.current?.scrollTo?.(0, 0);
  }, [dirty, manager, view?.historical, editingSeating, blocking]);

  const backHistory = useCallback(()=>{
    if (editingSeating || blocking) return;
    if(historySeatingId) {setHistorySeatingId('');setOutcome(undefined)}
    else chooseTab('tables');
  },[editingSeating,blocking,historySeatingId,chooseTab]);
  function openAttention(){
    chooseTab('bookings');
    setAttentionOrigin({tab,search:bookingSearch,filter:bookingFilter});
    setBookingFilter('attention');
    setBookingSearch('');
  }
  const closeAttention=useCallback(()=>{
    chooseTab(attentionOrigin?.tab??'bookings');
    setBookingFilter(attentionOrigin?.filter??'');
    setBookingSearch(attentionOrigin?.search??'');
  },[attentionOrigin,chooseTab]);
  function selectNight(id:string, historical:boolean) {
    if(dirty) return;
    if (history && (historical || !id)) {
      setSelectedNight(id);setHistorySeatingId('');setOutcome(undefined);return;
    }
    chooseTab(historical?'finance':view?.historical||tab==='finance'?'shift':tab);
    setSelectedNight(id);
    setProblem('');
  }

  const closeTable = useCallback(() => {
    setOutcome(undefined);
    setTableId(undefined);
    if (!manager) window.requestAnimationFrame(() => content.current?.scrollTo?.(0, tableScroll.current));
  }, [manager]);

  useLayoutEffect(() => {
    reportBack?.(() => {
      const dialog=document.querySelector<HTMLDialogElement>('.staff-source-dialog[open]');
      if(dialog){dialog.close();return true;}
      if (supportOpen) {setSupportOpen(false);return true;}
      if (actionsOpen) { setActionsOpen(false); return true; }
      if (menuOpen) { setMenuOpen(false); return true; }
      if (blocking) return true;
      if (formVisible && (draft || bookingDraft)) {
        setFormVisible(false);
        return true;
      }
      if(editingSeating) {
        const cancel=content.current?.querySelector<HTMLButtonElement>('.night-seating-submit button[type=button]');
        if(cancel && window.confirm('Закрыть правку без сохранения?')) cancel.click();
        return true;
      }
      if (history) {backHistory();return true;}
      if (bookingId || tableId) {
        if (bookingId) setBookingId(undefined);
        else closeTable();
        return true;
      }
      if (findingTable) {
        chooseTab(pickerOrigin.current);
        return true;
      }
      if (tab==='bookings' && bookingFilter==='attention') {closeAttention();return true;}
      if (!entryTab && tab !== 'shift') {
        chooseTab('shift');
        return true;
      }
      return false;
    });
    return () => reportBack?.();
  }, [reportBack, history, backHistory, editingSeating, bookingFilter, closeAttention, actionsOpen, menuOpen, supportOpen, closeTable, entryTab, blocking, formVisible, draft, bookingDraft, bookingId, tableId, tab, dirty, findingTable, chooseTab]);

  const readyBookings = manager && view && (findingTable === 'seat' || tab === 'shift' || tab === 'tables') ? reservedBookings(view) : [];

  function returnToTables(kind: 'seat' | 'booking' = 'seat') {
    if (dirty) return;
    const bookingNight = view?.night && !view.blocked && !view.historical
      ? selectedNight
      : view?.upcomingNights?.[0]?.id ?? '';
    const night = kind === 'seat' ? (manager ? selectedNight : '') : bookingNight;
    setReserved(readyBookings.length > 0);
    pickerOrigin.current = tab;
    chooseTab('tables');
    setSelectedNight(night);
    if (!manager) {setStatusFilter(undefined);setHallId('');}
    setPickerHall('');
    setFindingTable(kind);
    if(!manager) window.requestAnimationFrame(() =>
      anchor.current?.scrollIntoView?.({ block: 'start' }),
    );
  }


  function pickable(table: Table) {
    if (!findingTable) return true;
    return findingTable === 'booking' ? table.status === 'free' && !table.salesStopped : manager ? table.status==='free' && !!view && seatCandidate(view,table) : seatingAvailable(table);
  }

  function chooseTable(hall: Hall, table: Table) {
    if (!findingTable) {
      setOutcome(undefined);
      tableScroll.current = content.current?.scrollTop ?? 0;
      setTableId(table.id);
      content.current?.scrollTo?.(0, 0);
    } else if (canNavigate && !blocking && !view?.blocked && pickable(table)) {
      if (findingTable === 'booking') openBooking('create_booking', table);
      else start('seat', hall, table);
    }
  }

  function openBooking(action: BookingAction, table: Table, booking?: Booking) {
    if (
      !view?.night ||
      !canNavigate ||
      blocking ||
      view.blocked ||
      !permits(view, permissions.booking)
    )
      return;
    if (
      (draft || bookingDraft) &&
      !window.confirm('Закрыть текущую форму без сохранения?')
    )
      return;
    clearDraft();
    setFormVisible(true);
    setBookingDraft(
      newBookingDraft(action, view.night, table, booking, profile.timezone,
        view.halls.find((item) => item.tables.some(({ id }) => id === table.id))?.name),
    );
    setProblem('');
    setOutcome(undefined);
    content.current?.scrollTo?.(0, 0);
  }
  function runBooking(body: Command, table: Table, night: Night) {
    const destination = body.action==='move_booking' && body.destinationTableId
      ? view?.halls.flatMap(h=>h.tables).find(t=>t.id===body.destinationTableId) : undefined;
    void send({
      key: crypto.randomUUID(),
      body,
      label: destination ? 'Стол №'+table.number+' → №'+destination.number : tableName(table),
      businessDate: night.businessDate,
    });
  }
  const unavailable = blocking || !canNavigate || Boolean(view?.blocked);

  const releasedTable = (outcome?.receipt.action === 'cancel_booking' ||
    (outcome?.receipt.action === 'move_booking' && outcome.intent.body.destinationTableId)) &&
    view?.night?.id === outcome.receipt.nightId && !view?.future && !view?.historical
    ? view?.halls.flatMap((hall) => hall.tables.map((table) => ({ hall, table })))
      .find(({ table }) => table.id === outcome.receipt.tableId && table.status === 'free' && !table.salesStopped)
    : undefined;
  const showingForm = formVisible && Boolean(draft || bookingDraft);
  const compactBooking = formVisible && ((draft?.action==='seat' && Boolean(draft.origin)) || bookingDraft?.action==='move_booking' || bookingDraft?.action === 'create_booking' || bookingDraft?.action === 'update_booking');
  useEffect(() => {
    const scroll = content.current;
    if ((!compactBooking && !manager) || !scroll) return;
    let frame = 0;
    const revealField = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const field = document.activeElement;
        if (!(field instanceof HTMLElement) || !field.matches('input, select, textarea') || !scroll.contains(field)) return;
        const viewport = scroll.getBoundingClientRect();
        const bounds = field.getBoundingClientRect();
        const offsetTop = window.visualViewport?.offsetTop ?? 0;
        const top = Math.max(viewport.top, offsetTop);
        if (field.closest('dialog[open]')) return;
        const submit = field.closest('form')?.querySelector('.night-work-form-submit, .staff-edit-actions');
        const bottom = Math.min(viewport.bottom, submit?.getBoundingClientRect().top ?? Infinity,
          offsetTop + (window.visualViewport?.height ?? window.innerHeight));
        if (bounds.bottom > bottom - 12) scroll.scrollTop += bounds.bottom - bottom + 12;
        else if (bounds.top < top + 12) scroll.scrollTop -= top + 12 - bounds.top;
      });
    };
    scroll.addEventListener('focusin', revealField);
    window.addEventListener('resize', revealField);
    window.visualViewport?.addEventListener('resize', revealField);
    window.visualViewport?.addEventListener('scroll', revealField);
    return () => {
      cancelAnimationFrame(frame);
      scroll.removeEventListener('focusin', revealField);
      window.removeEventListener('resize', revealField);
      window.visualViewport?.removeEventListener('resize', revealField);
      window.visualViewport?.removeEventListener('scroll', revealField);
    };
  }, [compactBooking, manager, supportOpen]);
  const scrollKey = JSON.stringify([
    tab, history, historySeatingId,
    bookingId,
    tableId,
    findingTable,
    findingTable && reserved,
    showingForm,
    pickerHall && findingTable ? pickerHall : undefined,
    tab === 'bookings' && [bookingFilter, bookingSearch],
    tab === 'tables' && [hallId, statusFilter, tableMap],
  ]);
  const loadedNight = view && !supportOpen && !remote.error ? (view.night?.id ?? 'none') : undefined;
  useLayoutEffect(() => {
    if (!manager || !loadedNight || !content.current) return;
    content.current.scrollTop = scrolls.current[scrollKey] ?? 0;
  }, [manager, loadedNight, scrollKey]);

  const nightOptions = tab === 'finance' ? view?.recentNights ?? [] : view?.upcomingNights ?? [];
  const canPick = Boolean(view?.night && !view.blocked && (!manager || (!view.future && !view.historical)) && permits(view, permissions.seat));
  const showQuickSeat = (tab === 'shift' || (staff && tab==='tables' && !tableId && !history && !findingTable)) && canPick && !showingForm && !bookingId;
  const showQuickBooking = Boolean(view && permits(view, permissions.booking) &&
    (tab === 'shift' || tab === 'bookings') && !showingForm && !bookingId &&
    (!manager || (bookingFilter!=='attention'||tab==='shift')) && (view.night && !view.blocked && !view.historical || view.upcomingNights?.length));
  useEffect(() => {
    if ((!showQuickBooking && !showQuickSeat) || accessLost) setActionsOpen(false);
  }, [showQuickBooking, showQuickSeat, accessLost]);

  const showingNightChoices = tab === 'bookings' || tab === 'finance' || (tab === 'tables' && findingTable === 'booking');
  const hall = view?.halls.find((hall) => hall.tables.some(({ id }) => id === tableId));
  const sessionReceipt = outcome?.receipt.action === 'seat' || outcome?.receipt.action === 'top_up'
    ? outcome.receipt : undefined;
  const table = hall?.tables.find((candidate) =>
    candidate.id === tableId &&
    (!sessionReceipt || (view?.night?.id === sessionReceipt.nightId && candidate.sessionId === sessionReceipt.sessionId)),
  );
  const tableWarning = staff && table?.status === 'reserved' && table.bookingId
    ? view?.bookings.find(item => item.id === table.bookingId && item.tableId === table.id && needsAttention(item))
    : undefined;
  if (supportOpen && canNavigate && view?.canViewSupport) return (
    <section lang="ru" className="night-desk">
      <SupportShell credential={credential} clubId={profile.id} onExit={() => setSupportOpen(false)} />
    </section>
  );
  const quickActions = (showQuickBooking || showQuickSeat) && <div className="night-work-quick-actions">
          {showQuickBooking && <button type="button" className={manager && !showQuickSeat?'ob-button po-primary':'ob-button'} onClick={() => returnToTables('booking')}
            disabled={!canNavigate || dirty}><CalendarPlus size={18} aria-hidden="true" /> Новая бронь</button>}
          {showQuickSeat && <button type="button" className="ob-button po-primary"
            onClick={() => returnToTables('seat')} disabled={unavailable || dirty}>
            <Armchair size={18} aria-hidden="true" /> Посадить гостей
          </button>}
        </div>;
  const attentionCount=view?.bookings.filter(needsAttention).length ?? 0;
  const actions=[...menu, ...(fresh && view?.canViewSupport && !dirty ? [{ label: 'Обращения гостей', run: () => setSupportOpen(true) }] : []), { label: 'Обновить', run: remote.refresh }];
  return (
    <section className={'night-desk night-workspace' + (manager?' mn-desk':'') + (staff?' staff-night':'') + (compactBooking ? ' night-workspace-booking' : '')} aria-label="Рабочая ночь"
      onKeyDown={e => {if (e.key === 'Escape' && actionsOpen) setActionsOpen(false)}}
      onClick={e => {
        if (actionsOpen && !(e.target as Element).closest('.mn-actions')) setActionsOpen(false);
      }}>
      {!compactBooking && manager && <ManagerHeader sections={staff ? openManagement:undefined} failed={Boolean(remote.error)} name={profile.name} clubId={profile.id} clubs={clubs} chooseClub={openClub}
        guestMode={accessLost?undefined:guestMode} menu={accessLost?[{label:'Обновить',run:remote.refresh}]:actions} view={view} timezone={profile.timezone} selectedNight={selectedNight}
        selectNight={selectNight} locked={dirty} expanded={menuOpen} expand={setMenuOpen} finance={tableMoney || (history && !!view?.canEditSeatings)}/>}
      {!compactBooking && !manager && <WorkspaceHeader guestMode={guestMode} name={profile.name} title={profile.positionTitle} view={view} timezone={profile.timezone}
        menu={actions} clubs={clubs} chooseClub={openClub} manage={openManagement} employee={Boolean(entryTab)} />}
      <div className="night-work-content" ref={content} onScroll={manager && loadedNight ? (event)=>{
        scrolls.current[scrollKey]=event.currentTarget.scrollTop;
      }:undefined} onClick={()=>setMenuOpen(false)}>
      <RemoteState {...remote} />

      {reconcile && view && <section className="po-notice" role="alert">
        <p>Результат предыдущей посадки не подтверждён. Перед новой посадкой сверьте историю и оплату с ответственным сотрудником.</p>
        <button type="button" className="ob-button" disabled={!fresh} onClick={()=>{
          requireVerification(false);
        }}>Результат проверен</button>
      </section>}
      {remote.revalidating && (
        <p role="status">Проверяем доступ и состояние столов. Подтверждение будет доступно после проверки.</p>
      )}
      {intent && !busy && (
        <div className="po-notice" role="alert">
          <p>
            Неизвестно, сохранена ли исходная запись. {intent.label} ·{' '}
            {dateFormat(intent.businessDate)}.
          </p>
          {intent.body.amountMinor && view && permits(view,permissions.payments) && (
            <p>
              {amountLabel(intent.body.amountMinor)} ·{' '}
              {tenderLabel(
                intent.body.method,
                intent.body.cashMinor,
                tenderRemainder(intent.body.amountMinor, intent.body.cashMinor),
              )}
            </p>
          )}
          <button
            type="button"
            className="ob-button"
            disabled={!fresh}
            onClick={() => void send(intent)}
          >
            Проверить исходную запись
          </button>
        </div>
      )}
      {busy && <p role="status">Сохраняем исходную операцию…</p>}
      {problem && !draft && !bookingDraft && (
        <p className="po-notice" role="alert">
          {problem}
        </p>
      )}
      {outcome && (
        <div className="po-notice night-operation-outcome" role="status"
          style={outcome.receipt.action === 'mark_arrived' ? { display: 'block' } : undefined}>
          <strong>
            {outcome.intent.label} ·{' '}
            {isCorrectionAction(outcome.receipt.action)
              ? 'исправление записано'
              : isBookingAction(outcome.receipt.action)
              ? outcome.receipt.action==='move_booking' && !outcome.intent.body.destinationTableId
                ? 'время приезда изменено' : bookingSuccess(outcome.receipt.action)
              : outcome.receipt.action === 'release'
                ? 'стол освобождён'
                : outcome.receipt.action === 'top_up'
                  ? 'доплата записана'
                  : 'гости посажены'}
          </strong>
          {outcome.receipt.action === 'mark_arrived' && outcome.receipt.nightId === view?.night?.id &&
            <ArrivalScope result booking={view?.bookings.find((b) => b.id === outcome.receipt.bookingId)} />}
          {history && outcome.receipt.action === 'seat' && !outcome.receipt.initialSource &&
            <p>Посадка №{outcome.receipt.sessionId} · первоначальный источник неизвестен</p>}
          {outcome.receipt.initialSource && <p>Посадка №{outcome.receipt.sessionId} · при создании {outcome.receipt.initialSource.promoterId?'промоутер №'+outcome.receipt.initialSource.promoterId:'клуб'}</p>}
          {view &&
            permits(view, permissions.payments) &&
            outcome.receipt.amountMinor &&
            outcome.receipt.method && (
              <p>
                Записано {amountLabel(outcome.receipt.amountMinor)} ₽ ·{' '}
                {tenderLabel(
                  outcome.receipt.method,
                  outcome.receipt.cashMinor,
                  outcome.receipt.cardMinor,
                )}
              </p>
            )}
          {releasedTable && view && fresh && permits(view, permissions.seat) && (
            <button type="button" className="ob-button" disabled={unavailable}
              onClick={() => start('seat', releasedTable.hall, releasedTable.table)}>
              Посадить других гостей{outcome.receipt.action === 'move_booking' && ' · №' + releasedTable.table.number}
            </button>
          )}
          {sessionReceipt && !history && !table && !remote.loading && (
            <>
              <p>Эта посадка больше не занимает стол.</p>
              <button type="button" className="ob-button" onClick={closeTable}>К столам</button>
            </>
          )}
        </div>
      )}
      {formVisible && draft && (
        <DeskForm
          draft={draft}
          latestTable={latestTable}
          clubName={profile.name} view={fresh?view:undefined}
          sourceMissing={sourceMissing} sourceChanged={sourceChanged}
          set={set}
          heading={formAnchor}
          canRecordDeposit={Boolean(view && permits(view, permissions.deposit))}
          canReadPayments={Boolean(view && permits(view, permissions.payments))}
          frozen={frozen}
          blocking={blocking}
          problem={problem}
          sameNight={sameNight}
          sameTable={sameTable}
          categoryChanged={categoryChanged}
          booking={sameNight && sameTable && fresh ? reviewedBooking : undefined}
          timezone={profile.timezone}
          manager={manager}
          currentBookingDeposit={currentBookingDeposit}
          bookingDepositChanged={bookingDepositChanged}
          submit={submit}
          refreshCategories={refreshCategories}
          close={() => {
            clearDraft();
            setProblem('');
          }}
        />
      )}
      {formVisible && bookingDraft && (
        <BookingForm
          clubName={profile.name}
          draft={bookingDraft}
          view={view}
          timezone={profile.timezone}
          fresh={fresh && !view?.blocked}
          blocked={blocking}
          problem={problem}
          set={setBookingDraft}
          execute={runBooking}
          close={() => {
            setBookingDraft(undefined);
            setProblem('');
          }}
        />
      )}
      {(draft || bookingDraft) && !showingForm && !blocking && (
        <button type="button" className="ob-button" onClick={() => setFormVisible(true)}>Вернуться к форме</button>
      )}
      {!manager && !showingForm && !bookingId && showingNightChoices &&
        (nightOptions.length > 0 || selectedNight) && (tab !== 'finance' || tableMoney) && (
        <label className="night-work-select night-work-night-select"><span>Операционная ночь</span>
          <select value={selectedNight} disabled={dirty} onChange={(event) => {
            nightChoices.current[tab === 'tables' ? 'bookings' : tab] = event.target.value;
            setSelectedNight(event.target.value);
            setProblem('');
          }}>
            <option value="">Текущая ночь</option>
            {selectedNight && !nightOptions.some((night) => night.id === selectedNight) &&
              <option value={selectedNight}>{view?.night ? dateFormat(view.night.businessDate) : 'Выбранная ночь'}</option>}
            {nightOptions.map((night) => <option value={night.id} key={night.id}>{dateFormat(night.businessDate)}</option>)}
          </select>
        </label>
      )}
      {!showingForm && view?.blocked && (tab !== 'finance' || !view.tableMoney) && (
        <section className="po-notice" aria-label="Готовность рабочих операций">
          {(!manager || view.blocked!=='no_current_night') && <p>{blockedReasons[view.blocked] ?? 'Операции этой ночи пока недоступны.'}</p>}
          {view.blocked === 'working_club_preparing' &&
            <button type="button" className="ob-button" onClick={remote.refresh}>Обновить состояние</button>}
          {openCalendar && ['no_current_night', 'working_night_unprepared', 'working_calendar_review_required', 'ambiguous_night'].includes(view.blocked) &&
            <button type="button" className="ob-button" onClick={openCalendar}>Открыть расписание</button>}
          {openLayout && ['working_layout_review_required', 'working_tables_unprepared', 'working_night_unprepared'].includes(view.blocked) &&
            <button type="button" className="ob-button" onClick={openLayout}>Открыть залы и столы</button>}
        </section>
      )}
      {!showingForm && tab === 'shift' && view && !bookingId && (
        supervisor ? <ManagerShift view={view} timezone={profile.timezone} firstHall={summaryHallId} setFirstHall={setSummaryHallId}
          showTables={(status, room)=>{chooseTab('tables');setHallId(room ?? '');setStatusFilter(status);setTableMap(false)}}
          showBookings={attention=>{chooseTab('bookings');setBookingFilter(attention?'attention':'');setBookingSearch('')}}
          openBooking={setBookingId} openNight={id=>{chooseTab('bookings');setSelectedNight(id)}}/> :
        <ShiftOverview view={view} timezone={profile.timezone}
          showTables={(status) => { chooseTab('tables'); setHallId(''); setStatusFilter(status); }}
          openBooking={setBookingId} showBookings={attention=>attention ? openAttention():chooseTab('bookings')} />
      )}
      {!showingForm && tab === 'finance' && <>
        {view && tableMoney && (!view.blocked || view.tableMoney) && <WorkspaceMoney view={view} timezone={profile.timezone} amount={amountLabel} />}
        {view?.night && Boolean(view.seatings?.length) && <section aria-label="История посадок">
          <label className="ob-field">Посадка
            <select disabled={editingSeating || blocking} value={historySeatingId}
              onChange={(event) => setHistorySeatingId(event.target.value)}>
              <option value="">Выберите посадку</option>
              {view.seatings?.map((seat) => <option key={seat.id} value={seat.id}>
                Стол №{seat.tableNumber} · {formatTime(seat.openedAt, profile.timezone)} · {seat.status === 'OPEN' ? 'за столом' : 'завершена'}
              </option>)}
            </select>
          </label>
          {view.seatings?.filter((seat) => seat.id === historySeatingId).map((seat) =>
            <ClubSeatingCard timezone={profile.timezone} key={seat.id} seating={seat} view={view} disabled={blocking || !fresh}
              onEditing={setEditingSeating} record={recordCorrection} />)}
        </section>}
        {canSeeReports && financialReport}
      </>}
      {!showingForm && view && history && tab==='tables' && <SeatingHistory
        view={view} timezone={profile.timezone} locked={editingSeating || blocking}
        selected={historySeatingId} select={setHistorySeatingId} back={backHistory}
        selectNight={id=>selectNight(id,!!id)}
        card={seat=><ClubSeatingCard key={seat.id} timezone={profile.timezone} seating={seat} view={view}
          disabled={blocking || !fresh} onEditing={setEditingSeating} record={recordCorrection}/>}/>}
      {!showingForm && view && !history && !view.historical && (
        <>
          {staff && !bookingId && !tableId && !findingTable && (tab==='tables' || (tab==='bookings' && bookingFilter!=='attention')) &&
            <div className="mn-line staff-title"><h3>{tab==='tables'?'Столы':'Брони'} <small>{tab==='tables'?view.halls.reduce((n,h)=>n+h.tables.length,0):view.bookings.length}</small></h3>
              {attentionCount>0 && <button className="staff-attention" type="button" onClick={openAttention}>Внимание · {attentionCount} ›</button>}
            </div>}
          {tab === 'tables' && !bookingId && (
            <section ref={anchor} aria-label="Залы и столы">
              {findingTable && !(manager && findingTable==='seat') && <p className="night-grid-prompt" role="status">
                {findingTable === 'booking' ? 'Новая бронь · выберите свободный стол' : 'Посадка · выберите стол'}
              </p>}
              {manager && findingTable==='seat' && <>
                <div className="mn-line"><button className="po-back" type="button" onClick={()=>chooseTab(pickerOrigin.current)}>Назад</button><h3>Посадить гостей</h3></div>
                <div className="mn-switch">{['По брони','Без брони'].map((label,i)=><button type="button" key={label} aria-pressed={reserved===(i===0)}
                  onClick={()=>{setReserved(i===0);setPickerHall('')}}>{label} · {i===0 ? readyBookings.length : view.halls.flatMap(h => h.tables).filter(pickable).length}</button>)}</div>
              </>}
              {manager && findingTable==='seat' && reserved ?
                <ReservedPicker bookings={readyBookings} businessDate={view.night?.businessDate} timezone={profile.timezone} choose={candidate=>{
                  const room = view.halls.find(h=>h.tables.includes(candidate));
                  if(room)start('seat',room,candidate);
                }}/> :
              !table && <ClubNightTableGrid manager={manager} staff={staff}
                history={!dirty && !findingTable && (view.canEditSeatings || tableMoney) ? ()=>{showHistory(true);setHistorySeatingId('');setOutcome(undefined)}:undefined}
                reservation={id=>{const b=view.bookings.find(item=>item.id===id);return b && {time:b.arrivalBy ? formatTime(b.arrivalBy,profile.timezone):'',alert:needsAttention(b)}}} halls={view.halls} hallId={manager&&findingTable?pickerHall:hallId} setHallId={manager&&findingTable?setPickerHall:setHallId}
                status={statusFilter} setStatus={setStatusFilter} map={tableMap} setMap={setTableMap}
                picking={Boolean(findingTable)} eligible={pickable} choose={chooseTable}
                credential={credential} clubId={profile.id} fresh={canNavigate} refresh={remote.refresh} />}
              {hall && table && (
                <section className="night-desk-table night-work-table-card" aria-label="Карточка стола">
                  <button type="button" className="po-back" onClick={closeTable}>
                    <ChevronLeft size={18} aria-hidden="true" /> К столам
                  </button>
                  <div className="night-desk-table-heading">
                    <h3>{tableName(table)}</h3>
                    <span data-status={table.status}>{tableStatus[table.status]}</span>
                  </div>
                  <p className="po-muted">{hall.name}</p>
                  <p className="po-muted">Мест: {table.capacity}
                    {staff && table.status==='free' && <> · Комфорт {table.recommendedCapacity??table.capacity} · По договорённости до {table.staffCapacity??table.capacity}</>}
                    {table.seatedGuests !== undefined && ' · Фактически сели: ' + table.seatedGuests}</p>
                  {tableWarning && <p className="staff-table-warning">
                    {entryDenied(tableWarning) ? 'Вход запрещён' :
                      'Срок ожидания истёк в ' + formatTime(tableWarning.waitUntil!, profile.timezone) + ' · бронь действует'}
                  </p>}
                  {table.minDeposit != null && <p className="po-muted">
                    Минимальный депозит за стол: {Number(table.minDeposit).toLocaleString('ru-RU')} ₽
                  </p>}
                  {view.seatings?.filter((seat) => seat.id === table.sessionId).map((seat) =>
                    <ClubSeatingCard timezone={profile.timezone} key={seat.id} seating={seat} view={view}
                      disabled={blocking || !fresh} onEditing={setEditingSeating} record={recordCorrection} />)}
                  {permits(view, permissions.payments) && (
                    <PaymentHistory payments={table.payments} />
                  )}
                  <div className="night-desk-actions">
                    {table.status === 'free' &&
                      !table.salesStopped &&
                      permits(view, permissions.booking) && (
                        <button
                          type="button"
                          className="ob-button"
                          aria-label={
                            'Забронировать · ' + tableName(table)
                          }
                          onClick={() =>
                            openBooking('create_booking', table)
                          }
                          disabled={unavailable}
                        >
                          Забронировать
                        </button>
                      )}
                    {table.status !== 'unavailable' &&
                      permits(view, permissions.booking) && (
                        <button
                          type="button"
                          className="ob-button"
                          onClick={() =>
                            openBooking(
                              table.salesStopped ||
                                table.status === 'stopped'
                                ? 'resume_sales'
                                : 'stop_sales',
                              table,
                            )
                          }
                          disabled={unavailable}
                        >
                          {table.salesStopped ||
                          table.status === 'stopped'
                            ? 'Возобновить продажи'
                            : 'Остановить продажи'}
                        </button>
                      )}
                    {(manager ? seatCandidate(view,table) : seatingAvailable(table)) &&
                      permits(view, permissions.seat) && (
                        <button
                          type="button"
                          className="ob-button"
                          aria-label={'Посадить · ' + tableName(table)}
                          onClick={() => start('seat', hall, table)}
                          disabled={unavailable}
                        >
                          Посадить
                        </button>
                      )}
                    {table.sessionId &&
                      permits(view, permissions.release) && (
                        <button
                          type="button"
                          className="ob-button"
                          aria-label={'Освободить · ' + tableName(table)}
                          onClick={() => start('release', hall, table)}
                          disabled={unavailable}
                        >
                          Освободить
                        </button>
                      )}
                    {table.sessionId &&
                      permits(view, permissions.topUp) && (
                        <button
                          type="button"
                          className="ob-button"
                          aria-label={'Внести доплату · ' + tableName(table)}
                          onClick={() => start('top_up', hall, table)}
                          disabled={unavailable}
                        >
                          Внести доплату
                        </button>
                      )}
                    {table.bookingId && (
                      <button
                        type="button"
                        className="ob-button"
                        aria-label={'Бронь · ' + tableName(table)}
                        onClick={() => {
                          setBookingId(table.bookingId ?? undefined);
                        }}
                      >
                        Бронь
                      </button>
                    )}
                  </div>
                </section>
              )}
            </section>
          )}
          {initialBooking && bookingId === initialBooking.bookingId && !view.bookings.some(({ id }) => id === bookingId) &&
            <p role="status">Бронь недоступна в этой операционной ночи.</p>}
          {((tab === 'bookings' && !view.blocked) || bookingId) && (
            <BookingsList manager={manager} back={attentionOrigin ? closeAttention:undefined} paid={hasRecordedPayment}
              movedBooking={outcome?.receipt.action==='move_booking' && outcome.intent.body.destinationTableId &&
                outcome.receipt.nightId===view.night?.id ? outcome.receipt.bookingId ?? undefined : undefined}
              view={view}
              search={bookingSearch} setSearch={setBookingSearch} filter={bookingFilter} setFilter={setBookingFilter}
              timezone={profile.timezone}
              disabled={unavailable}
              selected={bookingId}
              select={setBookingId}
              open={openBooking}
              seat={(hall, table) => start('seat', hall, table)}
            />
          )}
        </>
      )}
      </div>
      {!compactBooking && <footer className="night-work-footer">
        {supervisor && tab === 'shift' && !accessLost && !bookingId && !showingForm ?
          <ShiftLinks shortcuts={managerShortcuts ?? {}} night={view?.night?.id}
            expanded={actionsOpen} toggle={() => {setMenuOpen(false);setActionsOpen(open => !open)}}>
            {quickActions}
          </ShiftLinks> : quickActions}
        <WorkspaceNavigation staff={staff} manage={supervisor && !accessLost ? openManagement : undefined} tab={tab} finance={tableMoney || canSeeReports} select={chooseTab} />
      </footer>}
    </section>
  );
}

function DeskForm({
  clubName, view, sourceMissing,sourceChanged,
  booking,
  manager,
  timezone,
  draft,
  latestTable,
  canRecordDeposit,
  canReadPayments,
  frozen,
  blocking,
  problem,
  sameNight,
  sameTable,
  categoryChanged,
  currentBookingDeposit,
  bookingDepositChanged,
  heading,
  set,
  submit,
  refreshCategories,
  close,
}: {
  draft: Draft;
  view?:Desk;
  clubName:string;
  sourceChanged:boolean;
  sourceMissing:boolean;
  booking?: Booking;
  manager: boolean;
  timezone: string;
  latestTable?: Table;
  canRecordDeposit: boolean;
  canReadPayments: boolean;
  frozen: boolean;
  blocking: boolean;
  problem: string;
  sameNight: boolean;
  sameTable: boolean;
  categoryChanged: boolean;
  currentBookingDeposit?: string | null;
  bookingDepositChanged: boolean;
  heading: React.RefObject<HTMLHeadingElement>;
  set: <K extends keyof Draft>(key: K, value: Draft[K]) => void;
  submit: () => void;
  refreshCategories: () => void;
  close: () => void;
}) {
  const money = needsMoney(draft);
  const capacityTable = sameNight && sameTable && latestTable ? latestTable : draft.table;
  const arrival = booking?.arrivalBy ? clubLocalTime(booking.arrivalBy, timezone) : '';
  const [date, time] = arrival.split('T');
  const { amount, remaining, extraTotal, extraValid } = getAllocation(draft);
  const split = splitTender(draft, amount);
  const allocationError =
    !extraValid || (amount !== null && extraTotal > amount);
  const modeOptions =
    canRecordDeposit || draft.priorPayment
      ? (['DEPOSIT', 'BILL', 'CLUB'] as const)
      : (['BILL', 'CLUB'] as const);
  const title =
    draft.action === 'release'
      ? 'Освобождение стола'
      : draft.action === 'top_up'
        ? 'Доплата по посадке'
        : 'Посадка гостей';
  const submitLabel =
    draft.action === 'release'
      ? 'Освободить стол'
      : draft.action === 'top_up'
        ? 'Записать доплату'
        : money
          ? 'Посадить и записать оплату'
          : 'Посадить гостей';
  return (
    <form
      className="night-desk-form night-work-seat-form"
      aria-label={title}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="night-work-form-heading">
        <h3 tabIndex={-1} ref={heading}>{title}</h3>
        <button type="button" className="ob-button" aria-label="Закрыть форму"
          disabled={blocking} onClick={close}>Закрыть</button>
      </div>
      <p>
        <strong>
          {view?.clubId && draft.origin && clubName+' · '}{draft.hall.name} · {tableName(draft.table)}
        </strong>{' '}
        · {dateFormat(draft.night.businessDate)}
      </p>
      {draft.action==='seat' && <p>{draft.table.bookingId?'По брони'+(booking?.guestName?' · '+booking.guestName:''):'Без брони'}</p>}
      {manager && draft.action === 'seat' && (
        <div className="mn-seat-info">
          {booking && <>
            <div>Приезд <b>{date ? dateFormat(date) + ' · ' + time : 'Время не указано'}</b></div>
            <div>По плану <b>{booking.guests == null ? 'Не указано' : booking.guests + ' чел.'}</b></div>
            <div>Вход <b>{booking.entryStatus ? entryStatuses[booking.entryStatus] || 'Нет подтверждения' : 'Приход не отмечен'}</b></div>
          </>}
          <div className="mn-capacity">
            <span>Комфорт<b>{capacityTable.recommendedCapacity ?? capacityTable.capacity}</b></span>
            <span>Самостоятельно<b>до {capacityTable.capacity}</b></span>
            <span>По договорённости<b>до {capacityTable.staffCapacity ?? capacityTable.capacity}</b></span>
          </div>
        </div>
      )}
      {draft.action==='seat' && booking && waitingExpired(booking) && <p className="mn-hint">
        Срок ожидания истёк{booking.waitUntil && ' в '+formatTime(booking.waitUntil,timezone)}. Бронь пока действует.</p>}
      {draft.origin && view && <SeatingOrigin view={view} table={draft.table.number}
        automatic={draft.origin.kind==='AUTO'}
        current={draft.origin.kind==='PROMOTER' ? draft.origin.promoterId : draft.origin.kind==='AUTO' && !sourceMissing ? booking?.promoterId : null}
        unknown={sourceMissing} disabled={frozen||sourceChanged}
        select={id=>set('origin',id ? {kind:'PROMOTER',promoterId:id}:{kind:'CLUB'})}/>}
      {sourceChanged ? <p role="alert">Бронь или доступ изменились. Откройте форму заново.</p> :
        sourceMissing && <p role="alert">Источник не подтверждён. Выберите клуб или действующего промоутера.</p>}
      {draft.action==='seat' && <p className="po-muted">{manager ? 'Приход отмечается отдельно.' : 'Посадка не отмечает приход. Вход регистрируют отдельно.'}</p>}
      {draft.action === 'seat' && draft.priorPayment && sameTable && sameNight && <p className="po-muted">{paymentNotice}</p>}
      {draft.action === 'seat' && draft.table.bookingId && currentBookingDeposit !== undefined &&
        <p className="po-muted">Депозит по брони: {currentBookingDeposit == null
          ? 'нет согласованной суммы' : amountLabel(currentBookingDeposit) + ' ₽'}</p>}
      {draft.action === 'seat' && bookingDepositChanged &&
        <p className="po-notice" role="status">Сумма по брони обновилась. Сверьте её с полученной оплатой.</p>}
      {blocking && (
        <p className="po-muted">
          Исходная операция ожидает подтверждения сервера.
        </p>
      )}
      {!sameNight && !blocking && (
        <p className="po-notice" role="alert">
          Открыта другая ночь. Ввод сохранён для сверки с исходным столом.
        </p>
      )}
      {sameNight && !sameTable && !blocking && (
        <p className="po-notice" role="alert">
          Состояние исходного стола изменилось. Сверьте операцию со списком
          столов. Ввод сохранён.
        </p>
      )}
      {categoryChanged && !blocking && (
        <div className="po-notice" role="alert">
          <p>Категории изменились. Сверьте суммы перед продолжением.</p>
          <button
            type="button"
            className="ob-button"
            onClick={refreshCategories}
          >
            Загрузить актуальные категории
          </button>
        </div>
      )}
      {draft.action === 'release' && (
        <p>
          Стол станет свободным. Посадка и записанные поступления останутся в
          истории.
        </p>
      )}
      {canReadPayments && draft.action !== 'release' && (
        <PaymentHistory payments={draft.table.payments} />
      )}
      <fieldset disabled={blocking}>
        {draft.action === 'seat' && (
          <>
            <label className="ob-field mn-mode">
              Режим посадки
              <select
                value={draft.mode}
                onChange={(event) => {
                  set('mode', event.target.value as Mode);
                  set('method', '');
                  set('cash', '');
                }}
              >
                {modeOptions.map((mode) => (
                  <option value={mode} key={mode}>
                    {modeLabels[mode]}
                  </option>
                ))}
              </select>
            </label>

          </>
        )}
        {money && (
          <>
            <label className="ob-field">
              <span>Фактически получено <span aria-hidden="true">· ₽</span></span>
              <MoneyInput
                aria-label="Фактически получено"
                inputMode="decimal"
                value={draft.amount}
                onChange={(event) => set('amount', event.target.value)}
                placeholder="0,00"
                maxLength={13}
                required
              />
            </label>
            <fieldset className="night-desk-radio">
              <legend>Способ оплаты</legend>
              {(['CASH', 'CARD', 'MIXED'] as const).map((method) => (
                <label key={method}>
                  <input
                    type="radio"
                    aria-label={methodLabels[method]}
                    name="floor-payment-method"
                    value={method}
                    required
                    checked={draft.method === method}
                    onChange={() => {
                      set('method', method);
                      set('cash', '');
                    }}
                  />{' '}
                  {method === 'MIXED' ? 'Наличные + карта' : methodLabels[method]}
                </label>
              ))}
            </fieldset>
            {draft.method === 'MIXED' && (
              <div className="night-desk-allocation night-work-tender-split">
                <label className="ob-field">
                  Наличными
                  <MoneyInput
                    inputMode="decimal"
                    value={draft.cash ?? ''}
                    onChange={(event) => set('cash', event.target.value)}
                    placeholder="0,00"
                    maxLength={13}
                    required
                  />
                </label>
                <p><span>Картой</span><strong>{split ? amountLabel(split.card) + ' ₽' : '—'}</strong></p>
                {!split && draft.cash && amount !== null && (
                  <p className="po-muted">
                    Укажите положительную сумму наличными меньше общей суммы.
                  </p>
                )}
              </div>
            )}
            <div className="night-desk-allocation">
              {draft.categories.extras.length > 0 && (
                <details open={Object.values(draft.extras).some(Boolean) || undefined}>
                  <summary>Распределить депозит</summary>
                  {draft.categories.extras.map((category) => (
                <label className="ob-field" key={category.id}>
                  {category.name}
                  <MoneyInput
                    inputMode="decimal"
                    value={draft.extras[category.id] || ''}
                    placeholder="0,00"
                    maxLength={13}
                    onChange={(event) =>
                      set('extras', {
                        ...draft.extras,
                        [category.id]: event.target.value,
                      })
                    }
                  />
                </label>
                  ))}
                </details>
              )}
              <dl className="po-details">
                <div>
                  <dt>{draft.categories.primary.name}</dt>
                  <dd>{remaining === null ? '—' : amountLabel(remaining)}</dd>
                </div>
                <div>
                  <dt>Итого</dt>
                  <dd>{amount === null ? '—' : amountLabel(amount)}</dd>
                </div>
              </dl>
              {allocationError && (
                <p role="alert">
                  Вводите неотрицательные суммы. Распределение не может
                  превышать полученную сумму.
                </p>
              )}
            </div>
          </>
        )}
        {draft.action === 'seat' && (
          <details open={Boolean(draft.origin) || undefined}>
            <summary>{manager ? 'Гости и комментарий' : 'Число гостей и комментарий (по желанию)'}</summary>
            <label className="ob-field">
              Фактически сели
              <input
                type="number"
                min={1}
                inputMode="numeric"
                max={capacityTable.staffCapacity ?? capacityTable.capacity}
                value={draft.guests}
                onChange={(event) => set('guests', event.target.value)}
              />
            </label>
            {Number(draft.guests) > capacityTable.capacity && <label className="ob-check">
              <input type="checkbox" checked={Boolean(draft.capacityConfirmed)}
                onChange={(event) => set('capacityConfirmed', event.target.checked)} />
              {draft.origin ? 'Подтверждаю договорённость на ' + draft.guests + ' чел.' : 'Подтверждаю размещение сверх гостевого максимума'}
            </label>}
            <label className="ob-field">
              Комментарий
              <textarea
                value={draft.note}
                maxLength={500}
                onChange={(event) => set('note', event.target.value)}
              />
            </label>
          </details>
        )}
      </fieldset>
      {problem && (
        <p className="po-notice" role="alert">
          {problem}
        </p>
      )}
      <div className="night-work-form-submit">
        <button
          type="submit"
          className="ob-button po-primary"
          disabled={
            frozen || sourceChanged || sourceMissing ||
            (money &&
              (remaining === null ||
                amount === 0n ||
                !draft.method ||
                (draft.method === 'MIXED' && !split)))
          }
        >
          {submitLabel}
        </button>
      </div>
    </form>
  );
}

function PaymentHistory({ payments }: { payments?: Payment[] }) {
  if (!payments?.length) return null;
  return (
    <div className="night-desk-payments">
      <p className="po-muted">Ранее записано</p>
      <ul>
        {payments.map((payment) => (
          <li key={payment.operationId}>
            {amountLabel(payment.amountMinor)} ₽ ·{' '}
            {tenderLabel(payment.method, payment.cashMinor, payment.cardMinor)}
          </li>
        ))}
      </ul>
    </div>
  );
}

function commandProblem(error: OnboardingError) {
  const messages: Record<string, string> = {
    version_conflict:
      'Данные изменились. Форма сохранена для сверки с исходным столом.',
    invalid_transition:
      'Текущее состояние стола или брони не позволяет выполнить действие. Проверьте исходные данные.',
    operations_table_not_enabled:
      'Для этого стола операционное управление пока недоступно.',
    booking_cutoff_passed: 'Время бронирования этой ночи истекло. Выберите другую ночь.',
    shift_not_open: 'Смена ещё не подготовлена. Обновите экран или обратитесь к управляющему.',
    shift_report_closed: 'Смена закрыта. Денежную запись изменить нельзя.',
    entry_denied: 'Для гостя действует запрет входа. Посадка недоступна.',
    table_occupied: 'Этот стол уже занят. Проверьте занятость.',
  };
  return messages[error.code] ?? errorMessage(error);
}
