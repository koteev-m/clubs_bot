import { ChevronLeft, Clock, Info } from 'lucide-react';
import { dates, distinctDate, localDay, nightHours, time } from './guest-format';
import { arrivalOptions } from '../../shared/booking-time';
import { DecisionDialog } from '../../shared/ui/DecisionDialog';
import { depositExtra, depositMoney, depositTotal, type DepositQuote, type DepositRule } from '../../shared/bookingDeposit';
import { errorStatus, guestError, type Hold, type Table } from './guest-api';
import type { GuestFloorView } from './GuestFloor';

// A separate receipt for a release the guest has already requested. It cannot
// supply a quote, confirmation key or contact details to another checkout.
interface PendingRelease extends Pick<Draft, 'nightId' | 'holdKey' | 'floorView' | 'guests' | 'time' | 'instant' | 'switched'> {
  table: Pick<Table, 'id' | 'tableNumber' | 'capacity'>;
}

export interface Draft {
  nightId: string;
  table: Pick<Table, 'id' | 'tableNumber' | 'capacity' | 'hallName' | 'recommendedCapacity'>;
  floorView?: GuestFloorView;
  holdKey: string;
  confirmKey: string;
  hold?: Hold;
  guests: number;
  time: string;
  instant: string;
  uncertain: boolean;
  releasing?: true | 'unverified';
  pendingReleases?: PendingRelease[];
  switched?: boolean;
  needsTerms?: boolean;
}

export function releaseReceipts(draft: Draft): PendingRelease[] {
  const { nightId, holdKey, floorView, guests, time, instant, switched, table: { id, tableNumber, capacity } } = draft;
  const receipt = { nightId, holdKey, floorView, guests, time, instant, switched, table: { id, tableNumber, capacity } };
  return [receipt, ...(draft.pendingReleases ?? [])];
}

export function pendingRelease(receipts: PendingRelease[] = [], index = 0): Draft | null {
  const receipt = receipts[index];
  if (!receipt) return null;
  return {
    ...receipt, releasing: 'unverified', pendingReleases: receipts.filter((_, i) => i !== index),
    uncertain: false, confirmKey: '',
  };
}

export function holdTime(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

function availableArrivals(hold: Hold, time: string, now: number) {
  const { night } = hold;
  return arrivalOptions({ opensAt: night.startsAt, closesAt: night.endsAt }, time, night.timezone)
    .filter(entry => Date.parse(entry) > now);
}

// Only input may cross a table change. In particular, never copy quotes, holds or command keys.
export function tableSelection({ nightId, guests, time, instant, hold }: Draft, now: number) {
  const arrivals = hold ? availableArrivals(hold, time, now) : [];
  return { nightId, guests, time, instant: instant || (arrivals.length === 1 ? arrivals[0] : '') };
}

export function ChangeTable({ draft, onCancel, onRelease }: {
  draft: Draft; onCancel: () => void; onRelease: () => void;
}) {
  return <DecisionDialog title={`Освободить стол № ${draft.table.tableNumber}?`} onBack={onCancel}>
    <div className="gc-switch-copy">
      <p>Стол смогут выбрать другие гости. Вернуться к нему получится, только если он будет свободен.</p>
      <p>Для нового стола заново рассчитаем депозит.</p>
    </div>
    <div className="nc-decision-actions">
      <button type="button" className="nc-keep" onClick={onCancel}>Продолжить оформление</button>
      <button type="button" className="nc-remove" onClick={onRelease}>Освободить и выбрать другой</button>
    </div>
  </DecisionDialog>;
}

export function WaitingNotice({ minutes, until, arrival, nightEnd, reference, zone, extended, expired, contact }: {
  minutes: number;
  until?: string | null;
  arrival?: string | null;
  nightEnd: string;
  reference: string;
  zone: string;
  extended?: boolean;
  expired?: boolean;
  contact: () => void;
}) {
  const date = until && (distinctDate(until, arrival ?? reference, zone) || distinctDate(until, reference, zone));
  const deadline = until && `${time(until, zone)}${date ? ` (${date})` : ''}`;
  const closesFirst = until && arrival && Date.parse(until) === Date.parse(nightEnd) &&
    Date.parse(until) < Date.parse(arrival) + minutes * 60000;
  let copy = `Клуб ждёт до ${minutes} мин. после указанного приезда, в пределах ночи.`;
  if (deadline) {
    if (expired) copy = `Срок ожидания истёк в ${deadline}.`;
    else if (extended) copy = `Бронь продлена до ${deadline}.`;
    else if (closesFirst) copy = `Бронь держится до закрытия клуба — ${deadline}.`;
    else copy = `Бронь держится ${minutes} мин. после указанного приезда — до ${deadline}.`;
  }
  return <p className="gc-wait">{copy}{' '}
    {expired ? 'Уточните статус брони и стола. ' : 'Опаздываете? '}
    <button type="button" className="gc-inline" onClick={contact}>Напишите клубу</button><span>.</span>
  </p>;
}

export type CheckoutDetails = { phone: string };

const dayMonth = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' });

export function DepositCondition({ rule }: { rule: DepositRule }) {
  return rule.includedGuests == null
    ? <>{depositMoney(rule.baseMinor).replace(' ₽', '\u00a0₽')} за стол</>
    : <>До {rule.includedGuests} гостей · {depositMoney(rule.baseMinor).replace(' ₽', '\u00a0₽')}<br />
      Далее +{depositMoney(rule.extraMinor).replace(' ₽', '\u00a0₽')} за гостя</>;
}

function DepositSummary({ rule, guests }: { rule: DepositQuote; guests?: number }) {
  const extra = depositExtra(rule, guests);
  return <div className="gc-deposit">
    <h2>Минимальный депозит</h2>
    {rule.special && <small className="gc-special">Особое условие этой ночи</small>}
    <p><DepositCondition rule={rule} /></p>
    {guests != null && rule.includedGuests != null && <>
      {extra > 0 && <div className="gc-deposit-line">
        <span>Доплата · {extra} × {depositMoney(rule.extraMinor)}</span>
        <span>{depositMoney(BigInt(extra) * BigInt(rule.extraMinor))}</span>
      </div>}
      <div className="gc-deposit-total"><strong>Депозит</strong>
        <strong>{depositMoney(depositTotal(rule, guests))}</strong></div>
    </>}
  </div>;
}

export function Checkout({
  draft, save, details, setDetails, busy, now, onHold, onConfirm, onRecover, onChangeTable, retryRelease, contact, clubName, openEvent,
}: {
  draft: Draft;
  save: (draft: Draft) => void;
  details: CheckoutDetails;
  setDetails: (details: CheckoutDetails) => void;
  busy: boolean;
  now: number;
  onHold: () => void;
  onConfirm: (arrival: string, phone: string) => void;
  onRecover: () => void;
  onChangeTable: () => void;
  retryRelease: () => void;
  contact: () => void;
  clubName: string;
  openEvent?: () => void;
}) {
  const { phone } = details;
  const hold = draft.hold;
  if (draft.uncertain) return (
    <section className="gc-card">
      <h2>Проверим результат бронирования</h2>
      <p>Ответ мог потеряться. Проверка найдёт уже созданную бронь.</p>
      <button className="gc-primary" disabled={busy} onClick={onRecover}>Проверить результат</button>
    </section>
  );
  if (draft.releasing) return (
    <section className="gc-card">
      <h2>Стол № {draft.table.tableNumber}</h2>
      <p role="status">{busy ? 'Освобождаем стол…' :
        'Освобождение пока не подтверждено. Повторите запрос для этого стола, чтобы перейти к выбору другого.'}</p>
      {!busy && <button type="button" className="gc-primary" onClick={retryRelease}>Повторить освобождение</button>}
    </section>
  );
  const tableChoice = <div className="gc-table-choice">
    <h2>Стол № {draft.table.tableNumber}</h2>
    <button type="button" className="gc-inline" disabled={busy} onClick={onChangeTable}>Выбрать другой стол</button>
  </div>;
  if (!hold) return (
    <section className="gc-card">
      {tableChoice}
      <p>Проверим, можно ли удержать стол для оформления.</p>
      <button className="gc-primary" disabled={busy} onClick={onHold}>Продолжить оформление</button>
    </section>
  );
  const night = hold.night;
  const remaining = Math.max(0, Math.ceil((Date.parse(hold.expiresAt) - now) / 1000));
  const choices = availableArrivals(hold, draft.time, now);
  const instant = draft.instant ? choices.find(entry => entry === draft.instant) : choices.length === 1 ? choices[0] : undefined;
  const wait = instant && new Date(Math.min(Date.parse(night.endsAt), Date.parse(instant) + hold.retentionMinutes * 60000)).toISOString();
  const capacity = hold.capacity ?? draft.table.capacity;
  const recommended = hold.recommendedCapacity ?? draft.table.recommendedCapacity ?? capacity;
  const aboveMaximum = draft.guests > capacity;
  const guests = Number.isInteger(draft.guests) && draft.guests >= 1 && draft.guests <= capacity ? draft.guests : undefined;
  return (
    <section className="gc-checkout">
      <div className="gc-checkout-top">
        {openEvent && <button type="button" className="gc-back" disabled={busy} onClick={openEvent}><ChevronLeft aria-hidden="true" />К событию</button>}
        <h1>Оформление</h1>
      </div>
      <div className="gc-checkout-table">
        {tableChoice}
        <p>{[clubName, night.title, draft.table.hallName].filter(Boolean).join(' · ')} · до {capacity} гостей</p>
        {night.businessDate !== localDay(night.startsAt, night.timezone) && <p>Рабочая ночь · {dayMonth.format(new Date(night.businessDate + 'T00:00:00Z'))}</p>}
        <p>{nightHours(night)}</p>
      </div>
      <p className="gc-timer" role="status" aria-live={remaining > 0 ? 'off' : 'polite'}>{remaining > 0
        ? <><Clock aria-hidden="true" />На оформление осталось <strong>{holdTime(remaining)}</strong></>
        : 'Время оформления истекло.'}</p>
      {remaining > 0 && <form onSubmit={(event) => {
        event.preventDefault();
        if (instant && guests && !busy && !draft.needsTerms && hold.depositRule && Date.parse(hold.expiresAt) > Date.now()) onConfirm(instant, phone);
      }}>
        <div className="gc-checkout-fields">
          <label>Гостей
            <input type="number" inputMode="numeric" disabled={busy} required min={1} max={capacity} value={draft.guests || ''} onChange={(event) => save({ ...draft, guests: Number(event.target.value) })} />
          </label>
          <label>Время приезда
            <input type="text" disabled={busy} required inputMode="numeric" autoComplete="off" placeholder="ЧЧ:ММ" maxLength={5}
              pattern="(?:[01][0-9]|2[0-3]):[0-5][0-9]" value={draft.time} onChange={(event) => {
                const digits = event.target.value.replace(/[^0-9]/g, '').slice(0, 4);
                const formatted = digits.length > 2 ? digits.slice(0, 2) + ':' + digits.slice(2) : digits;
                save({ ...draft, time: formatted, instant: '' });
              }} />
            {instant && <span className="gc-muted gc-arrival-date">{dayMonth.format(new Date(localDay(instant, night.timezone) + 'T00:00:00Z'))}</span>}
          </label>
        </div>
        {aboveMaximum && <div className="gc-individual" role="status">
          <p>За этим столом можно самостоятельно забронировать до {capacity} мест. Уточните число гостей или выберите другой стол.</p>
          <button type="button" className="gc-inline" onClick={contact}>Связаться с клубом</button>
        </div>}
        {!!guests && guests > recommended && <p className="gc-muted" role="status">
          Для комфортной посадки рекомендуем до {recommended} гостей. Вы можете забронировать стол на {guests}.
        </p>}
        {(choices.length > 1 || (choices.length === 1 && !instant)) && <label>Уточните дату и время приезда
          <select disabled={busy} value={instant ?? ''} onChange={(event) => save({ ...draft, instant: event.target.value })}>
            <option value="">Выберите один вариант</option>
            {choices.map((choice) => <option value={choice} key={choice}>
              {dates(choice, night.timezone)} ({new Intl.DateTimeFormat('ru-RU', { timeZone: night.timezone, timeZoneName: 'shortOffset' }).format(new Date(choice))})
            </option>)}
          </select>
        </label>}
        {draft.time.length === 5 && choices.length === 0 && <p role="status">Это время недоступно в выбранную ночь. Укажите другое время приезда.</p>}
        {hold.depositRule && !draft.needsTerms
          ? <DepositSummary rule={hold.depositRule} guests={guests} />
          : <button type="button" className="gc-secondary" disabled={busy} onClick={onHold}>Загрузить условия депозита</button>}
        <label className="gc-phone"><span>Телефон <span className="gc-muted gc-optional">по желанию</span></span>
          <input type="tel" autoComplete="off" placeholder="+7 ___ ___-__-__" pattern="\+[1-9][0-9]{6,14}" value={phone} onChange={(event) => setDetails({ phone: event.target.value })} />
        </label>
        <div className="gc-checkout-wait"><Info aria-hidden="true" />
          <WaitingNotice minutes={hold.retentionMinutes} until={wait} arrival={instant} nightEnd={night.endsAt}
            reference={night.startsAt} zone={night.timezone} contact={contact} />
        </div>
        <button type="button" className="gc-inline gc-terms-contact" onClick={contact}>Обсудить особые условия с клубом</button>
        <p className="gc-muted gc-no-payment">При бронировании деньги не списываются.</p>
        <button className="gc-primary" disabled={busy || !instant || !guests || !hold.depositRule || draft.needsTerms}>
          Подтвердить бронь{draft.switched && guests && !draft.needsTerms && hold.depositRule &&
            ` · ${depositMoney(depositTotal(hold.depositRule, guests))}`}
        </button>
      </form>}
    </section>
  );
}

export function loadDraft(key: string): Draft | null {
  try {
    const item = sessionStorage.getItem(key);
    if (!item) return null;
    const draft = JSON.parse(item) as Draft;
    // A tab can outlive a client update. Earlier recovery entries only saved
    // the command identity. Fill absent fields from this night, never another.
    if (draft.pendingReleases?.length) {
      draft.pendingReleases = draft.pendingReleases.map(receipt => {
        const input = receipt.nightId === draft.nightId ? draft : undefined;
        return {
          ...receipt,
          guests: receipt.guests ?? input?.guests ?? 0,
          time: receipt.time ?? input?.time ?? '',
          instant: receipt.instant ?? (receipt.time == null ? input?.instant : undefined) ?? '',
          switched: receipt.switched ?? input?.switched,
        };
      });
    }
    return draft;
  } catch {
    return null;
  }
}

export function saveDraft(key: string, draft: Draft | null) {
  try {
    if (draft) sessionStorage.setItem(key, JSON.stringify(draft));
    else sessionStorage.removeItem(key);
  } catch {
    // An open screen can still complete the booking when storage is unavailable.
  }
}

export function commandError(error: unknown) {
  const status = errorStatus(error);
  return status === undefined || status >= 500
    ? 'Результат пока неизвестен. Проверьте его перед новым бронированием.'
    : guestError(error);
}
