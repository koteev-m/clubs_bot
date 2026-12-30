import { BookingRow, entryDenied, needsAttention, waitingExpired, paymentNotice, seatCandidate } from './ManagerNight';
import MoneyInput from '../../shared/MoneyInput';
import { minorToRubles, rublesToMinor } from '../../shared/depositMoney';
import { depositExtra, depositMoney, depositTotal } from '../../shared/bookingDeposit';
import { useState } from 'react';
import { wallTimeOptions } from './calendar';
import { arrivalOptions, clubLocalTime } from '../../shared/booking-time';
import {
  dateFormat,
  formatTime,
  timeInput,
  permissions,
  permits,
  seatingAvailable,
  tableName,
} from './clubNightDesk.types';
import type {
  Booking,
  BookingAction,
  Command,
  Desk,
  Hall,
  Night,
  Table,
} from './clubNightDesk.types';

const bookingStatuses: Record<string, string> = {
  BOOKED: 'Подтверждена',
  CONFIRMED: 'Подтверждена',
  SEATED: 'Гости за столом',
  NO_SHOW: 'Не пришли',
  CANCELLED: 'Отменена',
  EXPIRED: 'Истекла',
};
function BookingStatus({ status }: { status: Booking['status'] }) {
  return (
    <span className="night-booking-status" data-status={status}>
      {bookingStatuses[status] ?? status}
    </span>
  );
}

export const entryStatuses: Record<string, string> = {
  ARRIVED: 'Вход зарегистрирован',
  LATE: 'Вход зарегистрирован с опозданием',
  DENIED: 'Вход запрещён',
};
const bookingSources: Record<string, string> = {
  CLUB: 'Клуб', PHONE: 'Телефон', WEBSITE: 'Сайт', PROMOTER: 'Промоутер', MINI_APP: 'Mini App',
};

const titles: Record<BookingAction, string> = {
  create_booking: 'Создать бронь',
  update_booking: 'Изменить бронь',
  move_booking: 'Перенести бронь',
  cancel_booking: 'Отменить бронь',
  extend_wait: 'Продлить ожидание',
  no_show: 'Отметить неявку',
  mark_arrived: 'Отметить приход',
  stop_sales: 'Остановить продажи',
  resume_sales: 'Возобновить продажи',
};

export type BookingDraft = {
  capacityConfirmed?: boolean;
  action: BookingAction;
  night: Night;
  table: Table;
  booking?: Booking;
  guestName: string;
  phone: string;
  source: string;
  promoterId: string;
  sourceEdited?: boolean;
  guests: string;
  localTime: string;
  hallName?: string;
  deposit: string;
  preferredInstant: string;
  arrivalEdited?: boolean;
  note: string;
  reason: string;
  cancelChoice: string;
  destination: string;
};
export function newBookingDraft(
  action: BookingAction,
  night: Night,
  table: Table,
  booking: Booking | undefined,
  timezone: string,
  hallName?: string,
): BookingDraft {
  const instant =
    action === 'extend_wait' ? booking?.waitUntil : booking?.arrivalBy;
  return {
    action,
    night,
    table,
    booking,
    hallName,
    deposit: booking?.bookingDepositMinor != null ? minorToRubles(booking.bookingDepositMinor) :
      action === 'create_booking' ? minorToRubles(String(rublesToMinor(table.minDeposit ?? '0') ?? 0n)) : '',
    guestName: booking?.guestName ?? '',
    phone: booking?.phone ?? '',
    source: booking?.source ?? '',
    promoterId: booking?.promoterId ?? '',
    guests: booking?.guests?.toString() ?? '',
    localTime: instant ? (action === 'extend_wait' ? clubLocalTime(instant, timezone) : clubLocalTime(instant, timezone).slice(11)) : '',
    preferredInstant: instant ?? '',
    note: booking?.note ?? '',
    reason: '',
    cancelChoice: '',
    destination: action === 'move_booking' ? table.id : '',
  };
}
export function bookingSuccess(action: BookingAction) {
  switch (action) {
    case 'create_booking':
      return 'бронь создана';
    case 'update_booking':
      return 'бронь обновлена';
    case 'move_booking':
      return 'бронь перенесена';
    case 'cancel_booking':
      return 'бронь отменена';
    case 'extend_wait':
      return 'ожидание продлено';
    case 'mark_arrived':
      return 'приход зарегистрирован';
    case 'no_show':
      return 'неявка отмечена';
    case 'stop_sales':
      return 'продажи остановлены';
    case 'resume_sales':
      return 'продажи возобновлены';
  }
}
const isActive = (booking: Booking) =>
  ['BOOKED', 'CONFIRMED'].includes(booking.status);

export function BookingsList({
  manager, paid, view, back, movedBooking,
  timezone,
  disabled,
  selected,
  select,
  open,
  seat,
  search, setSearch, filter, setFilter,
}: {
  view: Desk;
  manager?: boolean;
  movedBooking?: string;
  back?:()=>void;
  paid?: (table:Table)=>boolean;
  search: string; setSearch: (value: string) => void;
  filter: string; setFilter: (value: string) => void;
  timezone: string;
  disabled: boolean;
  selected?: string;
  select: (id?: string) => void;
  open: (action: BookingAction, table: Table, booking?: Booking) => void;
  seat: (hall: Hall, table: Table) => void;
}) {
  const tables = view.halls.flatMap(({ tables }) => tables);
  const selectedBooking = view.bookings.find(({ id }) => id === selected);
  const term = search.trim().toLocaleLowerCase('ru');
  const shownBookings = view.bookings.filter((booking) => {
    const table = tables.find(({ id }) => id === booking.tableId);
    return (
      (!filter || filter === booking.status || (manager && filter==='attention' && needsAttention(booking))) &&
      (filter==='attention' || !term ||
        [
          booking.guestName,
          booking.username,
          booking.phone,
          table && tableName(table),
          table?.number,
        ].some((value) =>
          value?.toString().toLocaleLowerCase('ru').includes(term),
        ))
    );
  });
  return (
    <section className="night-desk-bookings" aria-label="Бронирования">
      {manager && filter==='attention' && !selectedBooking && <div className="mn-line mn-filter">
        <button type="button" onClick={back??(()=>{setFilter('');setSearch('')})}>← {back?'Назад':'Все брони'}</button>
        <strong>Внимание · {view.bookings.filter(needsAttention).length}</strong>
      </div>}
      <div className="night-work-booking-controls" hidden={Boolean(selectedBooking) || Boolean(manager && filter==='attention')}>
        <label className="ob-field">
          <span className="sr-only">Поиск брони</span>
          <input
            type="search"
            value={search}
            placeholder="Имя, тел., стол"
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <label className="ob-field">
          <span className="sr-only">Статус</span>
          <select
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
          >
            <option value="">Все статусы</option>
            {manager && <option value="attention">Внимание</option>}
            {Array.from(new Set(view.bookings.map(({ status }) => status))).map(
              (status) => (
                <option key={status} value={status}>
                  {bookingStatuses[status] ?? status}
                </option>
              ),
            )}
          </select>
        </label>
      </div>
      {selectedBooking && (
        <BookingCard
          manager={manager} paid={paid}
          booking={selectedBooking}
          moved={selectedBooking.id===movedBooking}
          view={view}
          timezone={timezone}
          close={() => select(undefined)}
          seat={seat}
          open={open}
          disabled={disabled}
        />
      )}
      {!selectedBooking && shownBookings.length === 0 && <p>{manager && view.bookings.length===0?'Броней пока нет.':'По этим условиям брони не найдены.'}</p>}
      {manager ? !selectedBooking && shownBookings.length>0 && <>
        <ul className="mn-list">{shownBookings.map(b=><BookingRow key={b.id} booking={b} table={tables.find(t=>t.id===b.tableId)}
          timezone={timezone} businessDate={view.night?.businessDate} status={bookingStatuses[b.status]} onClick={()=>select(b.id)}/>)}</ul>
        {filter==='attention' && <p className="mn-hint">Проверьте текущий статус брони и стола. По одному сроку ожидания нельзя определить, свободен ли стол.</p>}
      </> : <ul className="night-desk-booking-list" hidden={Boolean(selectedBooking)}>
        {shownBookings.map((booking) => (
          <li key={booking.id}>
            <button
              type="button"
              className="ob-button"
              onClick={() => select(booking.id)}
            >
              <strong>{booking.arrivalBy && formatTime(booking.arrivalBy, timezone) + ' · '}
                {booking.guestName ?? 'Гость без имени'}
                {tables.find((table) => table.id === booking.tableId)?.label && ' · ' + tableName(tables.find((table) => table.id === booking.tableId)!)}
              </strong>
              <span>
                <BookingStatus status={booking.status} />
                {booking.guests != null && ` · гостей: ${booking.guests}`}
              </span>
            </button>
          </li>
        ))}
      </ul>}
    </section>
  );
}

function BookingCard({
  manager,paid,booking,moved,
  view,
  timezone,
  close,
  seat,
  open,
  disabled,
}: {
  manager?:boolean;
  moved:boolean;
  paid?:(table:Table)=>boolean;
  booking: Booking;
  view: Desk;
  timezone: string;
  close: () => void;
  seat: (hall: Hall, table: Table) => void;
  open: (action: BookingAction, table: Table, booking: Booking) => void;
  disabled: boolean;
}) {
  const hall = view.halls.find(({ tables }) =>
    tables.some(({ id }) => id === booking.tableId),
  );
  const table = hall?.tables.find(({ id }) => id === booking.tableId);
  const canSeat =
    hall &&
    table &&
    isActive(booking) &&
    (manager?seatCandidate(view,table):seatingAvailable(table)) &&
    table.bookingId === booking.id &&
    permits(view, permissions.seat) &&
    entryStatuses[booking.entryStatus ?? ''] !== entryStatuses.DENIED;
  const canChange =
    table && isActive(booking) && permits(view, permissions.booking);
  const user = booking.username?.replace(/^@/, '');
  const entry = booking.entryStatus;
  const occupiedByBooking = table?.status === 'seated' && table.bookingId === booking.id;
  const canCheckIn = table && (isActive(booking) || (booking.status === 'SEATED' && occupiedByBooking)) &&
    permits(view, permissions.booking) && !entry && !view.future && !view.historical;
  const canExtend = Boolean(booking.arrivalBy) && !entry && !view.future && !view.historical &&
    (booking.waitUntil == null || Date.parse(booking.waitUntil) > Date.now());
  const waiting = isActive(booking) && !entry && booking.waitUntil;
  const displayTime = (instant: string) => {
    const [day, time] = clubLocalTime(instant, timezone).split('T');
    return day === view.night?.businessDate ? time : dateFormat(day) + ', ' + time;
  };
  const details: Array<[string, string | number]> = [
    ...(booking.guests == null ? [] : [['Гостей', booking.guests] as [string, number]]),
    ['Приезд', booking.arrivalBy ? displayTime(booking.arrivalBy) : 'Не указан'],
    ...(waiting ? [['Ожидание до', displayTime(waiting)] as [string, string]] : []),
    ...(booking.bookingDepositMinor === undefined ? [] : [
      ['Депозит по брони', booking.bookingDepositMinor === null ? 'Не согласован' :
        formatBookingDeposit(booking.bookingDepositMinor)] as [string, string],
    ]),
  ];
  const secondary: Array<[string, string | number]> = [];
  if (user) secondary.push(['Telegram', '@' + user]);
  if (booking.phone) secondary.push(['Телефон', booking.phone]);
  if (booking.minDeposit != null) secondary.push(['Минимум за стол', manager?Number(booking.minDeposit).toLocaleString('ru-RU')+' ₽':booking.minDeposit]);
  if (table?.bookingId === booking.id && table.seatedGuests !== undefined)
    secondary.push(['Фактически сели', table.seatedGuests]);
  if (booking.conditions) secondary.push(['Условия брони', booking.conditions]);
  if (booking.note) secondary.push(['Пожелания', booking.note]);
  if (booking.cancellationReason) secondary.push(['Причина отмены', booking.cancellationReason]);
  const fields = (values: Array<[string, string | number]>, className: string) =>
    <dl className={className}>
      {values.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>;
  const arrivalActions=<>
    {canCheckIn && <button type="button" className="ob-button"
      onClick={() => open('mark_arrived', table, booking)} disabled={disabled}>Отметить приход</button>}
    {canSeat && <button type="button" className="ob-button po-primary" onClick={() => seat(hall, table)}
      disabled={disabled}>Посадить по брони{moved && ' · №' + table.number}</button>}
  </>;
  return (
    <section className="night-desk-form night-work-booking-card" aria-label="Карточка брони">
      <button type="button" className="po-back" onClick={close}>Назад</button>
      <div className="night-work-form-heading night-work-booking-title">
        <h3>{booking.guestName ?? 'Гость без имени'}</h3>
        <BookingStatus status={booking.status} />
      </div>
      <p className="night-work-booking-location">
        {table ? [hall?.name, tableName(table)].filter(Boolean).join(' · ') : 'Стол не найден'}
        {entry && entryStatuses[entry] && !(manager && entryDenied(booking)) ? ' · ' + entryStatuses[entry] : manager && !entry ? ' · Приход не отмечен' : ''}
      </p>
      {((booking.source && bookingSources[booking.source]) || booking.promoterName) && <p className="night-work-booking-location">
        {manager && 'Источник · '}{[booking.source && bookingSources[booking.source], booking.promoterName].filter(Boolean).join(' · ')}
      </p>}
      {manager && entryDenied(booking) && <p className="mn-denied">Вход запрещён. Посадка недоступна.</p>}
      {manager && booking.status==='NO_SHOW' && <p className="mn-hint">Неявка по данным клуба. {table?.status==='free' && !table.salesStopped?'Сейчас стол свободен.':'Проверьте текущий статус брони и стола.'}</p>}
      {fields(details, 'night-work-booking-summary')}
      {canCheckIn && <ArrivalScope booking={booking} />}
      {manager && isActive(booking) && (waitingExpired(booking)||table?.bookingId===booking.id && paid?.(table)) &&
        <p className="mn-hint">{waitingExpired(booking) && 'Срок ожидания истёк. Бронь пока действует. '}
          {table?.bookingId===booking.id && paid?.(table) && paymentNotice}</p>}
      <div className="night-work-booking-actions">
        {canChange && (['move_booking','cancel_booking'] as const).map((action) => (
          <button key={action} type="button"
            className={action === 'cancel_booking' ? 'ob-button ob-danger' : 'ob-button'}
            onClick={() => open(action, table, booking)} disabled={disabled}
            aria-label={titles[action]}>{action === 'move_booking' ? 'Перенести' : titles[action]}</button>
        ))}
        {!manager && arrivalActions}
      </div>
      {canChange && <div className="night-work-booking-actions">
        <button type="button" className="ob-button" onClick={() => open('update_booking', table, booking)}
          disabled={disabled}>{titles.update_booking}</button>
        {canExtend && <button type="button" className="ob-button" onClick={() => open('extend_wait', table, booking)}
          disabled={disabled}>{titles.extend_wait}</button>}
      </div>}
      {secondary.length > 0 && <details open={manager || undefined} className="night-work-booking-more">
        <summary>Детали брони</summary>
        {fields(secondary, 'po-details')}
      </details>}
      {manager && (canCheckIn||canSeat) && <div className="mn-arrival">{arrivalActions}</div>}
    </section>
  );
}

export function ArrivalScope({ booking, result = false }: { booking?: Booking; result?: boolean }) {
  if (booking?.guestAccountLinked == null)
    return <p className="mn-hint">По брони · связь с аккаунтом не подтверждена. {result ? 'Сверьте историю входа.' : 'Не отмечайте приход за всю компанию.'}</p>;
  if (!booking.guestAccountLinked)
    return <p className="mn-hint">Только отметка по брони. Нет связанного аккаунта — личный визит не создаётся.</p>;
  const account = booking.username?.trim().replace(/^@/, '');
  return (
    <p className="mn-hint" style={{ overflowWrap: 'anywhere' }}>
      <strong>Личный вход · {account ? '@' + account : 'владелец связанного аккаунта (нет @имени)'}</strong>
      {result ? ' · только этот аккаунт.'
        : ' · не вся компания. Сверьте владельца, имя в брони может отличаться. Если пришли только друзья, не отмечайте приход.'}
    </p>
  );
}

export function BookingForm({
  clubName,
  draft,
  view,
  timezone,
  fresh,
  blocked,
  problem,
  set,
  execute,
  close,
}: {
  clubName: string;
  draft: BookingDraft;
  view?: Desk;
  timezone: string;
  fresh: boolean;
  blocked: boolean;
  problem: string;
  set: (draft: BookingDraft) => void;
  execute: (body: Command, table: Table, night: Night) => void;
  close: () => void;
}) {
  const { action, table, night, booking } = draft;
  const [validation, setValidation] = useState('');
  const current = view?.halls
    .flatMap(({ tables }) => tables)
    .find(({ id }) => id === table.id);
  const latestBooking =
    booking && view?.bookings.find(({ id }) => id === booking.id);
  const scopeChanged = Boolean(
    view &&
      (view.night?.id !== night.id ||
        (booking
          ? latestBooking?.updatedAt !== booking.updatedAt
          : !current ||
            current.status !== table.status ||
            current.salesStopped !== table.salesStopped)),
  );
  const disabled =
    !fresh ||
    blocked ||
    scopeChanged ||
    !view ||
    !permits(view, permissions.booking);
  const optionalTime =
    action === 'create_booking' || action === 'update_booking';
  const moving = action === 'move_booking';
  const asksTime = optionalTime || action === 'extend_wait' || moving;
  const extending = action === 'extend_wait';
  const [date, time] = draft.localTime.split('T');
  const times = extending
    ? time && /^\d{4}-\d{2}-\d{2}$/.test(date) ? wallTimeOptions(date, time, timezone) : []
    : arrivalOptions(night, draft.localTime, timezone);
  const preferred = times.find((candidate) => Date.parse(candidate) === Date.parse(draft.preferredInstant));
  const original = !extending && !draft.arrivalEdited && booking?.arrivalBy;
  const arrival = original || (times.length === 1 ? times[0] : preferred);
  const liveTable = current ?? table;
  const depositRule = liveTable.depositRule;
  const plannedChanged = draft.guests !== String(booking?.guests ?? '');
  const staffMaximum = liveTable.staffCapacity ?? liveTable.capacity;
  const depositChanged = String(rublesToMinor(draft.deposit)) !== booking?.bookingDepositMinor;
  const usesGuestCount = action === 'create_booking' ||
    (Number(draft.guests) > liveTable.capacity && (plannedChanged || depositChanged));
  const count = Number(draft.guests);
  const currentMinimum = usesGuestCount && depositRule
    ? depositTotal(depositRule, count > 0 && Number.isInteger(count) ? count : undefined)
    : rublesToMinor(current?.minDeposit ?? table.minDeposit ?? '0') ?? 0n;
  const savedMinimum = rublesToMinor(booking?.minDeposit ?? '0') ?? 0n;
  const minimum = currentMinimum > savedMinimum ? currentMinimum : savedMinimum;
  const moveOptions =
    view?.halls.flatMap((hall) =>
      hall.tables
        .filter(
          (option) =>
            option.status === 'free' &&
            !option.salesStopped &&
            option.id !== table.id &&
            (option.staffCapacity ?? option.capacity) >= (booking?.guests ?? 0),
        )
        .map((option) => ({
          option,
          label: hall.name + ' · ' + tableName(option),
        })),
    ) ?? [];
  const destination = moveOptions.find(({ option }) => option.id === draft.destination)?.option;
  const movingException = moving && !!destination && (booking?.guests ?? 0) > destination.capacity;
  const aboveGuestMaximum = optionalTime
    ? count > liveTable.capacity && (plannedChanged || depositChanged)
    : movingException;
  const destinationMinimum = destination && (destination.depositRule || destination.minDeposit != null)
    ? destination.depositRule
      ? depositTotal(destination.depositRule, booking?.guests ?? undefined)
      : rublesToMinor(destination.minDeposit ?? '0') ?? 0n
    : null;
  const savedAgreement = booking?.bookingDepositMinor ?? '';
  const agreementKnown = /^\d{1,15}$/.test(savedAgreement);
  const gap = agreementKnown && destinationMinimum != null ? destinationMinimum - BigInt(savedAgreement) : null;
  const moveDepositInsufficient = movingException && destinationMinimum != null &&
    (!/^\d{1,12}$/.test(savedAgreement) || BigInt(savedAgreement) < destinationMinimum);
  const update = (values: Partial<BookingDraft>) => {
    setValidation('');
    const reviewAgain = 'guests' in values || 'deposit' in values || 'destination' in values;
    set({ ...draft, ...(reviewAgain ? { capacityConfirmed: false } : {}), ...values });
  };

  function submit() {
    if (disabled) return;
    const body: Command = { action, nightId: night.id, tableId: table.id };
    if (booking) {
      body.bookingId = booking.id;
      body.expectedUpdatedAt = booking.updatedAt;
    }
    if (moveDepositInsufficient && destinationMinimum != null) {
      setValidation('Для переноса согласуйте депозит от ' + formatBookingDeposit(String(destinationMinimum)) + '.');
      return;
    }
    if (aboveGuestMaximum) {
      if (!draft.capacityConfirmed) {
        setValidation('Подтвердите индивидуальную договорённость.');
        return;
      }
      body.capacityExceptionConfirmed = true;
    }
    if (optionalTime) {
      if (aboveGuestMaximum && count > staffMaximum) {
        setValidation('Для индивидуальной договорённости разрешено до ' + staffMaximum + ' гостей.');
        return;
      }
      if (plannedChanged && draft.guests !== '') {
        const guests = /^\d{1,2}$/.test(draft.guests) ? Number(draft.guests) : 0;
        if (guests < 1 || guests > Math.min(staffMaximum, 50)) {
          setValidation('Проверьте число гостей с учётом мест за столом.');
          return;
        }
        body.guests = guests;
      } else if (plannedChanged && booking?.guests != null) body.guests = null;
      if (!draft.localTime && draft.arrivalEdited) body.arrivalBy = null;
    }
    if (asksTime && (!moving || draft.arrivalEdited) && (draft.localTime || action === 'extend_wait')) {
      const instant = arrival;
      if (!instant) {
        setValidation(
          'Укажите существующее местное время и выберите смещение, если время повторяется.',
        );
        return;
      }
      if (action === 'extend_wait')
        body.waitUntil = new Date(instant).toISOString();
      else body.arrivalBy = new Date(instant).toISOString();
    }
    if (optionalTime) {
      const deposit = rublesToMinor(draft.deposit);
      if (deposit === null || (deposit < minimum && (usesGuestCount || depositChanged))) {
        setValidation('Укажите депозит не ниже ' + formatBookingDeposit(String(minimum)) + '.');
        return;
      }
      body.bookingDepositMinor = String(deposit);
    }
    if (optionalTime) {
      if (!draft.guestName.trim()) {
        setValidation('Укажите имя для брони.');
        return;
      }
      body.guestName = draft.guestName.trim();
      if (draft.phone !== (booking?.phone ?? '')) {
        const phone = draft.phone.trim().replace(/[ ()-]/g, '');
        if (phone && !/^\+[1-9]\d{6,14}$/.test(phone)) {
          setValidation('Укажите телефон в международном формате с + или оставьте поле пустым.');
          return;
        }
        body.phone = phone || null;
      }
      if (draft.note !== (booking?.note ?? '')) body.note = draft.note.trim();
      if (draft.sourceEdited) {
        if (draft.source === 'PROMOTER' && !view?.promoters?.some(({ id }) => id === draft.promoterId)) {
          setValidation('Выберите действующего промоутера клуба.');
          return;
        }
        body.source = draft.source || null;
        body.promoterId = draft.source === 'PROMOTER' ? draft.promoterId : null;
      }
    }
    if (action === 'move_booking') {
      if (draft.destination !== table.id && !moveOptions.some(({ option }) => option.id === draft.destination)) {
        setValidation('Выберите доступный стол.');
        return;
      }
      if (draft.destination !== table.id) body.destinationTableId = draft.destination;
      if (body.arrivalBy && Date.parse(body.arrivalBy) === Date.parse(booking?.arrivalBy ?? '')) delete body.arrivalBy;
      if (!body.destinationTableId && !body.arrivalBy) {
        setValidation('Измените стол или время прибытия.');
        return;
      }
    }
    if (action === 'cancel_booking') {
      if (!draft.cancelChoice || (draft.cancelChoice === 'Другое' && !draft.reason.trim())) {
        setValidation('Укажите причину отмены.');
        return;
      }
      body.reason = draft.cancelChoice === 'Другое' ? draft.reason.trim() : draft.cancelChoice;
    }
    execute(body, table, night);
  }

  const notice = (validation || problem) && <p className="po-notice" role="alert">{validation || problem}</p>;
  return (
    <form
      aria-label={titles[action]}
      className={optionalTime ? 'night-desk-form night-work-booking-form' : moving ? 'night-desk-form staff-move' : 'night-desk-form'}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {optionalTime || moving ? (
        <div className="night-work-form-heading">
          <h3>{titles[action]}</h3>
          <button type="button" className="ob-button" aria-label="Закрыть форму" disabled={blocked} onClick={close}>
            Закрыть
          </button>
        </div>
      ) : <h3>{titles[action]}</h3>}
      {moving ? (
        <div className="staff-move-current">
          <strong>{booking?.guestName || 'Гость'} · {booking?.guests ?? '—'} чел.</strong>
          <div>{draft.hallName && draft.hallName + ' · '}{tableName(table)} · {booking?.arrivalBy ? arrivalLabel(booking.arrivalBy, timezone) : 'Без времени'}</div>
          {booking?.waitUntil && <div>Сейчас ждём до {arrivalLabel(booking.waitUntil, timezone)}</div>}
        </div>
      ) : optionalTime ? (
        <p className="night-booking-context">
          <span>{clubName} · Ночь {dateFormat(night.businessDate)}</span>
          <strong>{draft.hallName ? draft.hallName + ' · ' : ''}{tableName(table)}</strong>
          <span>До {liveTable.capacity} гостей самостоятельно</span>
        </p>
      ) : (
        <p>Ночь {dateFormat(night.businessDate)} · <strong>{draft.hallName ? draft.hallName + ' · ' : ''}{tableName(table)}</strong>
          {booking?.guestName && (action === 'mark_arrived' ? ' · В брони — ' : ' · ') + booking.guestName}</p>
      )}
      {action === 'mark_arrived' && <ArrivalScope booking={booking} />}
      {scopeChanged && (
        <p className="po-notice" role="alert">
          Исходные данные изменились. Ввод сохранён для сверки. Закройте форму
          перед новой операцией.
        </p>
      )}
      <fieldset disabled={blocked}>
        {optionalTime && <>
          <label className="ob-field">
            Имя гостя
            <input value={draft.guestName} maxLength={120} required
              onChange={(event) => update({ guestName: event.target.value })} />
          </label>
          <label className="ob-field">
            Депозит по брони, ₽
            <MoneyInput inputMode="decimal" value={draft.deposit} required
              onChange={(event) => update({ deposit: event.target.value })} />
            <small>{action === 'create_booking' && depositRule?.includedGuests != null
              ? `База ${depositMoney(depositRule.baseMinor)} до ${depositRule.includedGuests} гостей, +${depositMoney(depositRule.extraMinor)} за следующего. `
              : ''}{action === 'create_booking' && !count ? 'Базовый минимум' : 'Минимум'}: {formatBookingDeposit(String(minimum))}. Внесение денег оформляется отдельно.</small>
          </label>
          <label className="ob-field">
            Плановое число гостей
            <input type="number" inputMode="numeric" value={draft.guests}
              onChange={(event) => update({ guests: event.target.value })} />
          </label>
        </>}
        {asksTime && (
          <label className={moving?'ob-field staff-move-time':'ob-field'}>
            {moving ? <span>Ожидаемый приход<br />{arrival ? clubLocalTime(arrival, timezone).split('T')[0].split('-').reverse().join('.') : 'Время клуба'}</span> : (extending ? 'Ожидать до' : 'Ожидаемый приход') + ' · время клуба'}
            <input
              type={extending ? 'datetime-local' : 'text'}
              inputMode={extending ? undefined : 'numeric'}
              placeholder={extending ? undefined : 'ЧЧ:ММ'}
              maxLength={extending ? undefined : 5}
              value={draft.localTime}
              required={action === 'extend_wait' || (moving && Boolean(booking?.arrivalBy))}
              onChange={(event) =>
                update({ localTime: extending ? event.target.value : timeInput(event.target.value), preferredInstant: '', arrivalEdited: true })
              }
            />
          </label>
        )}
        {asksTime && !extending && draft.localTime && !(moving && arrival) && (
          <small className="po-muted">{arrival ? 'Приход: ' + arrivalLabel(arrival, timezone) :
            times.length ? 'Выберите точное время прихода.' : 'Время вне интервала ночи или не существует в часовом поясе клуба.'}</small>
        )}
        {times.length > 1 && !original && (!moving || draft.arrivalEdited) && (
          <label className="ob-field">
            Какое время используется
            <select
              value={
                times.find(
                  (candidate) =>
                    Date.parse(candidate) ===
                    Date.parse(draft.preferredInstant),
                ) ?? ''
              }
              required
              onChange={(event) =>
                update({ preferredInstant: event.target.value, arrivalEdited: true })
              }
            >
              <option value="">Выберите смещение</option>
              {times.map((instant) => (
                <option key={instant} value={instant}>
                  {arrivalLabel(instant, timezone)} · UTC{instant.slice(19)}
                </option>
              ))}
            </select>
          </label>
        )}
        {moving && (
          <>
            <label className="ob-field">
              Новый стол
              <select value={draft.destination} onChange={(event) => update({ destination: event.target.value })}>
                <option value={table.id}>{tableName(table)} · текущий</option>
                {moveOptions.map(({ option, label }) => (
                  <option key={option.id} value={option.id}>{label} · свободен</option>
                ))}
              </select>
            </label>
            <div className="staff-review">
            {destination && <p>Комфорт · {destination.recommendedCapacity ?? destination.capacity}, самостоятельно до {destination.capacity}, по договорённости до {destination.staffCapacity ?? destination.capacity}</p>}
            {booking?.bookingDepositMinor !== undefined && <>
              <p>Согласовано · {agreementKnown ? depositMoney(savedAgreement) : 'Нет суммы'}</p>
              {destinationMinimum != null && <p>Минимум · {depositMoney(destinationMinimum)}
                {destination?.depositRule?.includedGuests != null && <><br />Включено · {depositMoney(destination.depositRule.baseMinor)} + {depositExtra(destination.depositRule,booking.guests??undefined)} × {depositMoney(destination.depositRule.extraMinor)}</>}</p>}
              {gap != null && gap>0n && <p className="mn-hint">Ниже минимума на {depositMoney(gap)}. {movingException ? 'Сначала согласуйте депозит.' : 'В лимите гостей. Перенос разрешён.'}</p>}
              {!moveDepositInsufficient && agreementKnown && <b>Сохранится {depositMoney(savedAgreement)}</b>}
            </>}
            </div>
          </>
        )}
        {optionalTime && draft.source !== 'MINI_APP' && <>
          <label className="ob-field">
            Источник бронирования
            <select value={draft.source} onChange={(event) => update({
              source: event.target.value, promoterId: '', sourceEdited: true,
            })}>
              <option value="">Не указан</option>
              {['CLUB', 'PHONE', 'WEBSITE', 'PROMOTER'].map((source) =>
                <option key={source} value={source}>{bookingSources[source]}</option>)}
            </select>
          </label>
          {draft.source === 'PROMOTER' && <label className="ob-field">
            Промоутер
            <select value={draft.promoterId} required onChange={(event) => update({
              promoterId: event.target.value, sourceEdited: true,
            })}>
              <option value="">Выберите промоутера</option>
              {booking?.promoterId === draft.promoterId &&
                !view?.promoters?.some(({ id }) => id === draft.promoterId) &&
                <option value={draft.promoterId}>{booking.promoterName ?? 'Сохранённый промоутер'}</option>}
              {view?.promoters?.map(({ id, name }) =>
                <option key={id} value={id}>{name ?? `Промоутер № ${id}`}</option>)}
            </select>
            {!view?.promoters?.length && <small>Действующих промоутеров клуба нет.</small>}
          </label>}
        </>}
        {optionalTime && (
          <details>
            <summary>Телефон и комментарий (по желанию)</summary>
            <label className="ob-field">
              Телефон для брони (по желанию)
              <input
                type="tel"
                value={draft.phone}
                maxLength={30}
                onChange={(event) => update({ phone: event.target.value })}
              />
            </label>
            <label className="ob-field">
              Комментарий (по желанию)
              <textarea
                value={draft.note}
                maxLength={500}
                onChange={(event) => update({ note: event.target.value })}
              />
            </label>
          </details>
        )}
        {action === 'cancel_booking' && (
          <>
            <label className="ob-field">
              Причина отмены
              <select value={draft.cancelChoice} required onChange={(event) => update({ cancelChoice: event.target.value })}>
                <option value="">Выберите причину</option>
                {['Гость отменил', 'Не придёт', 'Другое'].map((reason) => <option key={reason}>{reason}</option>)}
              </select>
            </label>
            {draft.cancelChoice === 'Другое' && (
              <label className="ob-field">
                Объяснение
                <textarea value={draft.reason} required maxLength={500}
                  onChange={(event) => update({ reason: event.target.value })} />
              </label>
            )}
          </>
        )}
        {aboveGuestMaximum && !moveDepositInsufficient && <label className="ob-check">
          <input type="checkbox" checked={Boolean(draft.capacityConfirmed)}
            onChange={(event) => update({ capacityConfirmed: event.target.checked })} />
          Подтверждаю индивидуальное размещение сверх гостевого максимума
          {' (до ' + (destination?.staffCapacity ?? staffMaximum) + ' гостей).'}
        </label>}
        {moveDepositInsufficient && gap == null && destinationMinimum != null && <p className="po-muted">
          Для этого стола согласуйте депозит от {formatBookingDeposit(String(destinationMinimum))}.
        </p>}
      </fieldset>
      {notice}
      <div className="night-desk-actions">
        <button
          type="submit"
          className="ob-button po-primary"
          disabled={disabled || moveDepositInsufficient}
        >
          {moveDepositInsufficient ? "Перенос недоступен" : titles[action]}
        </button>
        {!optionalTime && !moving && (
          <button
            type="button"
            className="ob-button"
            disabled={blocked}
            onClick={close}
          >
            Закрыть форму
          </button>
        )}
      </div>
    </form>
  );
}
function formatBookingDeposit(value: string) {
  if (!/^\d{1,12}$/.test(value)) return 'Сумма не подтверждена';
  const [whole, fraction] = minorToRubles(value).split(',');
  return new Intl.NumberFormat('ru-RU').format(BigInt(whole)) + ',' + fraction + ' ₽';
}

function arrivalLabel(instant: string, timezone: string) {
  const [day, time] = clubLocalTime(instant, timezone).split('T');
  return dateFormat(day) + ', ' + time;
}

export { arrivalOptions } from '../../shared/booking-time';
