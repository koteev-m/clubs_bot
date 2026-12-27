import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Eye,
  ChevronUp,
  LayoutGrid,
  MoreHorizontal,
  X,
} from 'lucide-react';
import { useState } from 'react';
import {
  dateFormat,
  formatTime,
  tableName,
  seatingAvailable,
  type Booking,
  type Desk,
  type Table,
  type TableStatus,
} from './clubNightDesk.types';
import type { GuestMode } from './ClubNightWorkspaceViews';
import ManagerHallSummary from './ManagerHallSummary';
import { countLabel } from './countLabel';
import './managerNight.css';

export const paymentNotice =
  'Платёж по брони зарегистрирован. При посадке деньги повторно не записываются.';
export const liveBooking = (b: Booking) => b.status === 'BOOKED' || b.status === 'CONFIRMED';
export const entryDenied = (b: Booking) => b.entryStatus === 'DENIED';
export const waitingExpired = (b: Booking) =>
  Boolean(liveBooking(b) && !b.entryStatus && b.waitUntil && Date.parse(b.waitUntil) <= Date.now());
export const needsAttention = (b: Booking) => liveBooking(b) && (entryDenied(b) || waitingExpired(b));
export function seatCandidate(view: Desk, table: Table) {
  if (!seatingAvailable(table) || view.blocked || view.future || view.historical || !view.night)
    return false;
  return (
    table.status === 'free' ||
    view.bookings.some(
      (b) => b.id === table.bookingId && b.tableId === table.id && liveBooking(b) && !entryDenied(b),
    )
  );
}

type Shortcut = { label: string; run: () => void };
export type ManagerShortcuts = { lists?: (night?: string) => void; tasks?: () => void; due?: number };
export function ManagerHeader({
  name,
  clubId,
  clubs,
  chooseClub,
  sections,
  guestMode,
  menu,
  view,
  timezone,
  selectedNight,
  selectNight,
  locked,
  expanded,
  expand,
  finance,
  failed,
}: {
  name: string;
  clubId: string;
  clubs: { id: string; name: string }[];
  chooseClub?: (id: string) => void;
  sections?:()=>void;
  guestMode?: GuestMode;
  menu: Shortcut[];
  view?: Desk;
  timezone: string;
  selectedNight: string;
  selectNight: (id: string, history: boolean) => void;
  failed?: boolean;
  locked: boolean;
  expanded: boolean;
  expand: (open: boolean) => void;
  finance: boolean;
}) {
  const night = view?.night;
  const future = view?.upcomingNights ?? [];
  const past = finance ? (view?.recentNights ?? []) : [];
  const switchable = clubs.length > 1 && chooseClub && clubs.some((c) => c.id === clubId);
  const label = night
    ? new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC' })
        .format(new Date(night.businessDate + 'T12:00:00Z'))
        .replace(/\.$/, '')
    : '';
  const state = view?.historical
    ? 'Завершена'
    : view?.blocked
      ? 'Недоступна'
      : view?.future
        ? 'По плану'
        : 'Открыта';
  return (
    <header className="night-work-header mn-header">
      <div className="mn-line">
        <div className="mn-brand" data-long={name.length > 12}>
          <b aria-hidden="true">
            <span>n</span>c
          </b>
          <h2>{name}</h2>
          {switchable && (
            <>
              <ChevronDown size={17} />
              <select
                aria-label="Клуб"
                value={clubId}
                disabled={locked}
                onChange={(e) => chooseClub(e.target.value)}
              >
                {clubs.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </>
          )}
        </div>
        {sections && <button type="button" aria-label="К разделам" className="mn-menu" disabled={locked} onClick={sections}><LayoutGrid size={20}/></button>}
        {guestMode && (
          <button
            className="mn-guest"
            aria-label="Как гость"
            type="button"
            disabled={guestMode.disabled || locked}
            onClick={guestMode.open}
          >
            <Eye size={17} /> Как гость
          </button>
        )}
        <button
          type="button"
          className="mn-menu"
          aria-label="Меню кабинета"
          aria-expanded={expanded}
          onClick={() => expand(!expanded)}
        >
          {expanded ? <X /> : <MoreHorizontal />}
        </button>
      </div>
      <div className="mn-line mn-date">
        <div className="mn-choice">
          {night
            ? label +
              ' · ' +
              formatTime(night.opensAt, timezone) +
              '–' +
              formatTime(night.closesAt, timezone)
            : view
              ? 'Нет открытой ночи'
              : failed
                ? 'Данные ночи недоступны'
                : 'Загружаем ночь'}
          {Boolean(future.length || past.length || selectedNight) && (
            <>
              <ChevronDown size={17} />
              <select
                aria-label="Операционная ночь"
                value={selectedNight}
                disabled={locked}
                onChange={(e) =>
                  selectNight(
                    e.target.value,
                    past.some((n) => n.id === e.target.value),
                  )
                }
              >
                <option value="">Текущая ночь</option>
                {selectedNight && ![...future, ...past].some((n) => n.id === selectedNight) && (
                  <option value={selectedNight}>
                    {night ? dateFormat(night.businessDate) : 'Выбранная ночь'}
                  </option>
                )}
                {future.map((n) => (
                  <option key={n.id} value={n.id}>
                    {dateFormat(n.businessDate)} · Брони
                  </option>
                ))}
                {past.map((n) => (
                  <option key={n.id} value={n.id}>
                    {dateFormat(n.businessDate)} · Финансы
                  </option>
                ))}
              </select>
            </>
          )}
        </div>
        {night && (
          <span className="mn-state" data-open={state === 'Открыта'}>
            {state}
          </span>
        )}
      </div>
      {expanded && (
        <div className="mn-pop">
          {menu.map((a) => (
            <button
              key={a.label}
              type="button"
              disabled={locked}
              onClick={() => {
                expand(false);
                a.run();
              }}
            >
              {a.label}
              <ChevronRight size={17} />
            </button>
          ))}
        </div>
      )}
    </header>
  );
}

export function BookingRow({
  booking: b,
  table,
  timezone,
  businessDate,
  onClick,
  status,
}: {
  booking: Booking;
  table?: Table;
  timezone: string;
  businessDate?: string;
  onClick: () => void;
  status?: string;
}) {
  const time = (s: string) => formatTime(s, timezone);
  const date =
    b.arrivalBy &&
    Number.isFinite(Date.parse(b.arrivalBy)) &&
    new Intl.DateTimeFormat('sv-SE', { timeZone: timezone }).format(new Date(b.arrivalBy));
  const why = entryDenied(b)
    ? 'Вход запрещён'
    : waitingExpired(b) && b.waitUntil
      ? 'Срок ожидания истёк в ' + time(b.waitUntil) + ' · бронь действует'
      : liveBooking(b) && ['ARRIVED', 'LATE'].includes(b.entryStatus ?? '')
        ? 'Вход отмечен'
        : liveBooking(b) && b.waitUntil ? 'Ждём до '+time(b.waitUntil) : (status ?? 'Ожидаем');
  return (
    <li>
      <button type="button" className="mn-row" data-alert={needsAttention(b)} onClick={onClick}>
        <span>
          {b.arrivalBy ? time(b.arrivalBy) : '—'}
          {date && date !== businessDate && (
            <small>
              {date.slice(8)}.{date.slice(5, 7)}
            </small>
          )}
        </span>
        <span>
          {b.guestName || 'Гость без имени'}
          <small>{status && (why === status || why.startsWith('Ждём до ')) ? (
            <><span className="night-booking-status" data-status={b.status}>{status}</span>
            {why !== status && ' · ' + why}</>
          ) : why}</small>
        </span>
        <span>
          {table ? tableName(table) : 'Без стола'}
          {b.guests != null && <small>{b.guests} чел.</small>}
        </span>
        <ChevronRight aria-hidden size={16} />
      </button>
    </li>
  );
}

const byArrival = (a: Booking, b: Booking) => (a.arrivalBy ?? 'z').localeCompare(b.arrivalBy ?? 'z');
export function ManagerShift({
  view,
  timezone,
  firstHall,
  setFirstHall,
  showTables,
  showBookings,
  openBooking,
  openNight,
}: {
  view: Desk;
  timezone: string;
  firstHall?: string;
  setFirstHall: (id: string) => void;
  showTables: (s?: TableStatus, hall?: string) => void;
  showBookings: (attention: boolean) => void;
  openBooking: (id: string) => void;
  openNight: (id: string) => void;
}) {
  const tables = view.halls.flatMap((h) => h.tables);
  const active = view.bookings.filter(liveBooking).sort(byArrival);
  const attention = active.filter(needsAttention);
  const next = view.upcomingNights?.[0];
  return (
    <section aria-label="Смена" className="mn-shift">
      {view.night && !view.blocked && !view.historical && (
        <>
          {attention.length > 0 && (
            <button
              type="button"
              className="mn-alert"
              aria-label={'Требуют внимания · ' + attention.length}
              onClick={() => showBookings(true)}
            >
              <AlertCircle size={21} aria-hidden />
              <span>
                <strong>
                  {countLabel(attention.length, 'бронь требует', 'брони требуют', 'броней требуют')}{' '}
                  внимания
                </strong>
                {attention.slice(0, 2).map((booking) => {
                  const table = tables.find((t) => t.id === booking.tableId);
                  return (
                    <small key={booking.id}>
                      <span>{table ? tableName(table) : booking.guestName || 'Без стола'}</span> ·{' '}
                      {entryDenied(booking) ? 'вход запрещён' : 'срок ожидания истёк'}
                    </small>
                  );
                })}
              </span>
              <ChevronRight size={17} aria-hidden />
            </button>
          )}
          <ManagerHallSummary
            halls={view.halls}
            showTables={showTables}
            firstHall={firstHall}
            setFirstHall={setFirstHall}
          />
          <div className="mn-line mn-near">
            <h3>{view.future ? 'Брони' : 'Ближайшие гости'}</h3>
            <button type="button" onClick={() => showBookings(false)}>
              Все {view.bookings.length}
              <ChevronRight size={15} />
            </button>
          </div>
          {active.length ? (
            <ul className="mn-list">
              {active.slice(0, 4).map((b) => (
                <BookingRow
                  key={b.id}
                  booking={b}
                  table={tables.find((t) => t.id === b.tableId)}
                  timezone={timezone}
                  businessDate={view.night?.businessDate}
                  onClick={() => openBooking(b.id)}
                />
              ))}
            </ul>
          ) : (
            <p className="mn-blank">
              {view.bookings.length ? 'Нет ожидаемых гостей.' : 'Броней пока нет.'}
            </p>
          )}
        </>
      )}
      {!view.night && next && (
        <div className="mn-hero">
          <strong>Ближайшая ночь · {dateFormat(next.businessDate)}</strong>
          <p>
            {formatTime(next.opensAt, timezone)}–{formatTime(next.closesAt, timezone)}
          </p>
          <button type="button" onClick={() => openNight(next.id)}>
            К броням
            <ChevronRight size={16} />
          </button>
        </div>
      )}
    </section>
  );
}
export function ShiftLinks({
  shortcuts,
  night,
  expanded,
  toggle,
  children,
}: {
  shortcuts: ManagerShortcuts;
  night?: string;
  expanded: boolean;
  toggle: () => void;
  children?: React.ReactNode;
}) {
  if (!shortcuts.lists && !shortcuts.tasks && !children) return null;
  return (
    <div className="mn-shortcuts">
      {shortcuts.lists && (
        <button type="button" aria-label="Списки гостей" onClick={() => shortcuts.lists?.(night)}>
          <ClipboardList size={16} />
          Списки
        </button>
      )}
      {shortcuts.tasks && (
        <button type="button" onClick={shortcuts.tasks}>
          Поручения{Boolean(shortcuts.due) && <b>{shortcuts.due}</b>}
        </button>
      )}
      {children && (
        <>
          <button type="button" className="mn-actions" aria-expanded={expanded} onClick={toggle}>
            Действия <ChevronUp size={16} />
          </button>
          {expanded && (
            <div className="mn-actions-panel" role="group" aria-label="Действия смены">
              {children}
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function reservedBookings(view: Desk) {
  const tables = view.halls.flatMap((h) => h.tables);
  return view.bookings
    .filter(liveBooking)
    .sort(byArrival)
    .flatMap((b) => {
      const table = tables.find(
        (t) => t.id === b.tableId && t.bookingId === b.id && t.status === 'reserved',
      );
      return table && seatCandidate(view, table) ? [{ b, table }] : [];
    });
}

export function ReservedPicker({
  bookings,
  businessDate,
  timezone,
  choose,
}: {
  bookings: ReturnType<typeof reservedBookings>;
  businessDate?: string;
  timezone: string;
  choose: (table: Table) => void;
}) {
  const [term, setTerm] = useState('');
  const eligible = bookings.filter(({ b, table }) =>
    [b.guestName, tableName(table), table.number].some((value) =>
      String(value ?? '')
        .toLowerCase()
        .includes(term.trim().toLowerCase()),
    ),
  );
  return (
    <>
      <input
        className="mn-search"
        type="search"
        aria-label="Поиск для посадки"
        placeholder="Гость или стол"
        value={term}
        onChange={(e) => setTerm(e.target.value)}
      />
      {eligible.length ? (
        <ul className="mn-list">
          {eligible.map(({ b, table }) => (
            <BookingRow
              key={b.id}
              booking={b}
              table={table}
              businessDate={businessDate}
              timezone={timezone}
              onClick={() => choose(table)}
            />
          ))}
        </ul>
      ) : (
        <p className="mn-blank">Нет подходящих броней.</p>
      )}
    </>
  );
}
