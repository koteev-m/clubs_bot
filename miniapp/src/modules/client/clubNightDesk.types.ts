export const permissions = {
  read: 'client.club.operations.read',
  booking: 'client.club.operations.booking.write',
  seat: 'client.club.operations.seat',
  release: 'client.club.operations.release',
  payments: 'client.club.operations.table_money.read',
  deposit: 'client.club.operations.deposit.record',
  topUp: 'client.club.operations.top_up.record',
} as const;

export type Method = 'CASH' | 'CARD' | 'MIXED';
export type Mode = 'DEPOSIT' | 'BILL' | 'CLUB';
export const bookingActions = [
  'create_booking',
  'update_booking',
  'move_booking',
  'cancel_booking',
  'extend_wait',
  'no_show',
  'mark_arrived',
  'stop_sales',
  'resume_sales',
] as const;
export type BookingAction = (typeof bookingActions)[number];
export type SessionAction = 'seat' | 'release' | 'top_up';
export type CorrectionAction = 'correct_seating' | 'correct_payment';
export type Action = SessionAction | BookingAction | CorrectionAction;
export function isCorrectionAction(action: Action): action is CorrectionAction {
  return action === 'correct_seating' || action === 'correct_payment';
}
export type TableStatus =
  | 'free'
  | 'reserved'
  | 'holding'
  | 'seated'
  | 'stopped'
  | 'unavailable';
export type Payment = {
  operationId: string;
  amountMinor: string;
  method?: Method | null;
  cashMinor?: string;
  cardMinor?: string;
};
import type { DepositRule } from '../../shared/bookingDeposit';

export type Table = {
  hasRecordedPayment?: boolean;
  id: string;
  number: number;
  label: string;
  capacity: number;
  recommendedCapacity?: number;
  staffCapacity?: number;
  status: TableStatus;
  sessionId: string | null;
  lastSessionId: string | null;
  bookingId: string | null;
  seatedGuests?: number;
  x?: number;
  y?: number;
  payments?: Payment[];
  salesStopped?: boolean;
  holdExpiresAt?: string;
  minDeposit?: string | null;
  depositRule?: DepositRule;
};
export type Hall = {
  id: string;
  name: string;
  tables: Table[];
  plan?: { sha256: string; layoutRevision: string };
};
export type Night = {
  id: string;
  businessDate: string;
  opensAt: string;
  closesAt: string;
};
export type Booking = {
  id: string;
  tableId: string | null;
  guestName?: string | null;
  username?: string | null;
  guestAccountLinked?: boolean;
  phone?: string | null;
  guests: number | null;
  arrivalBy?: string | null;
  status: string;
  entryStatus?: string | null;
  minDeposit?: string | null;
  bookingDepositMinor?: string | null;
  source?: string | null;
  promoterId?: string | null;
  autoSourceAvailable?: boolean;
  promoterName?: string | null;
  waitUntil?: string | null;
  note?: string | null;
  conditions?: string | null;
  updatedAt: string;
  cancellationReason?: string | null;
};
export type Category = { id: string; name: string };
export type Categories = {
  version: string;
  primary: Category;
  extras: Category[];
};
export type SourceChoice = { kind: 'AUTO' | 'CLUB' } | { kind: 'PROMOTER'; promoterId: string };
export type InitialSource = { kind: SourceChoice['kind']; promoterId: string | null };
export type SeatingDetails = { sourceKind?: 'UNKNOWN' | 'CLUB' | 'PROMOTER'; guests: number | null; note: string | null; promoterId: string | null };
export type SeatingPayment = Payment & {
  version: string;
  allocations: { code: string; name: string; amountMinor: string }[];
};
type Correction = {
  operationId: string | null;
  at: string;
  actorId: string;
  reason: string;
  previous: Partial<SeatingDetails & SeatingPayment>;
  current: Partial<SeatingDetails & SeatingPayment>;
};
export type Seating = {
  initialSource?: InitialSource;
  id: string;
  status: 'OPEN' | 'CLOSED';
  openedAt: string;
  tableId: string;
  tableNumber: number;
  capacity: number;
  recommendedCapacity?: number;
  staffCapacity?: number;
  bookingId: string | null;
  version: string;
  details: SeatingDetails;
  canEdit: boolean;
  canCorrectMoney: boolean;
  payments?: SeatingPayment[];
  corrections: Correction[];
};
export type Desk = {
  canViewSupport?: boolean;
  actorId: string;
  clubId: string;
  clientId: string;
  night: Night | null;
  upcomingNights?: Night[];
  future?: boolean;
  historical?: boolean;
  recentNights?: Night[];
  seatings?: Seating[];
  canEditSeatings?: boolean;
  canCorrectPayments?: boolean;
  closedDeposits?: { original: { amountMinor: string }; current: { amountMinor: string } };
  tableMoney?: (Payment & {
    tableId: string;
    tableNumber: number;
    recordedAt: string;
    kind: 'INITIAL' | 'TOPUP';
    allocations: { name: string; amountMinor: string }[];
  })[];
  blocked?: string;
  halls: Hall[];
  bookings: Booking[];
  seatingSourceSupported?: boolean;
  promoters?: { id: string; name: string | null; username?: string | null }[];
  categories: Categories;
  permissions: string[];
};

export type Command = {
  seatingSource?: SourceChoice;
  sourceAction?: 'CHOOSE';
  expectedBookingUpdatedAt?: string;
  capacityExceptionConfirmed?: boolean;
  action: Action;
  nightId: string;
  tableId: string;
  expectedVersion?: string;
  operationId?: string;
  confirmed?: boolean;
  expectedLastSessionId?: string | null;
  bookingId?: string;
  sessionId?: string;
  mode?: Mode;
  guests?: number | null;
  note?: string;
  amountMinor?: string;
  method?: Method;
  cashMinor?: string;
  categoryVersion?: string;
  extras?: Record<string, string>;
  guestName?: string;
  phone?: string | null;
  source?: string | null;
  promoterId?: string | null;
  arrivalBy?: string | null;
  expectedUpdatedAt?: string;
  bookingDepositMinor?: string;
  destinationTableId?: string;
  reason?: string;
  waitUntil?: string;
};
export type Receipt = {
  initialSource?: InitialSource;
  version?: string;
  action: Action;
  nightId: string;
  tableId: string;
  sessionId: string | null;
  bookingId?: string | null;
  correctionId?: string;
} & Partial<Payment>;
export type Intent = {
  key: string;
  body: Command;
  label: string;
  businessDate: string;
};

export function isBookingAction(action: Action): action is BookingAction {
  return (bookingActions as readonly Action[]).includes(action);
}

export function permits(view: Desk, permission: string) {
  return view.permissions.includes(permission);
}
export function timeInput(value: string) {
  const digits = value.replace(/\D/g, '').slice(0, 4);
  return digits.length > 2 ? digits.slice(0, 2) + ':' + digits.slice(2) : digits;
}

export function tableName(table: Table) {
  return table.label.trim() || 'Стол ' + table.number;
}
export function seatingAvailable(table: Table) {
  return (
    !table.salesStopped &&
    (table.status === 'free' ||
      (table.status === 'reserved' && Boolean(table.bookingId)))
  );
}
export const dateFormat = (date: string) => date.split('-').reverse().join('.');
export function formatTime(value: string, timeZone: string) {
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return 'Время не подтверждено';
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}
