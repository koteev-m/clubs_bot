import { ChevronLeft } from 'lucide-react';
import { dates, distinctDate, minimum, nightHours, time } from './guest-format';
import { arrivalOptions } from '../../shared/booking-time';
import { errorStatus, guestError, type Hold, type Table } from './guest-api';

export interface Draft {
  nightId: string;
  table: Table;
  holdKey: string;
  confirmKey: string;
  hold?: Hold;
  guests: number;
  time: string;
  instant: string;
  uncertain: boolean;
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
  const date = until && distinctDate(until, arrival ?? reference, zone);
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
    {expired ? 'Уточните, свободен ли стол. ' : 'Опаздываете? '}
    <button type="button" className="gc-inline" onClick={contact}>Напишите клубу</button><span>.</span>
  </p>;
}

export type CheckoutDetails = { phone: string; accepted: boolean };

export function Checkout({
  draft, save, details, setDetails, busy, now, onHold, onConfirm, onRecover, onRelease, contact,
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
  onRelease: () => void;
  contact: () => void;
}) {
  const { phone, accepted } = details;
  const hold = draft.hold;
  if (draft.uncertain) return (
    <section className="gc-card">
      <h2>Проверим результат бронирования</h2>
      <p>Ответ мог потеряться. Проверка найдёт уже созданную бронь.</p>
      <button className="gc-primary" disabled={busy} onClick={onRecover}>Проверить результат</button>
    </section>
  );
  if (!hold) return (
    <section className="gc-card">
      <h2>{draft.table.label}</h2>
      <p>Проверим, можно ли удержать стол для оформления.</p>
      <button className="gc-primary" disabled={busy} onClick={onHold}>Продолжить оформление</button>
      <button className="gc-link" disabled={busy} onClick={onRelease}>Вернуться к столам</button>
    </section>
  );
  const night = hold.night;
  const remaining = Math.max(0, Math.ceil((Date.parse(hold.expiresAt) - now) / 1000));
  const choices = arrivalOptions({ opensAt: night.startsAt, closesAt: night.endsAt }, draft.time, night.timezone)
    .filter((entry) => Date.parse(entry) > now);
  const instant = choices.length === 1 ? choices[0] : choices.find((entry) => entry === draft.instant);
  const wait = instant && new Date(Math.min(Date.parse(night.endsAt), Date.parse(instant) + hold.retentionMinutes * 60000)).toISOString();
  return (
    <section className="gc-card gc-checkout">
      <div className="gc-section-heading">
        <h2>Стол № {draft.table.tableNumber}{draft.table.label && ` · ${draft.table.label}`}</h2>
        <p className="gc-muted gc-night-hours">{nightHours(night)}</p>
        <p>{minimum(hold.minDeposit)}</p>
      </div>
      <p className="gc-timer" role="status" aria-live={remaining > 0 ? 'off' : 'polite'}>{remaining > 0
        ? <>На оформление осталось <strong>{Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}</strong></>
        : 'Время оформления истекло.'}</p>
      {remaining > 0 && <form onSubmit={(event) => {
        event.preventDefault();
        if (instant && accepted && !busy) onConfirm(instant, phone);
      }}>
        <div className="gc-checkout-fields">
          <label>Гостей
            <input type="number" required min={1} max={Math.min(50, draft.table.capacity)} value={draft.guests || ''} onChange={(event) => save({ ...draft, guests: Number(event.target.value) })} />
          </label>
          <label>Время приезда
            <input type="text" required inputMode="numeric" autoComplete="off" placeholder="ЧЧ:ММ" maxLength={5}
              pattern="(?:[01][0-9]|2[0-3]):[0-5][0-9]" value={draft.time} onChange={(event) => {
                const digits = event.target.value.replace(/[^0-9]/g, '').slice(0, 4);
                const formatted = digits.length > 2 ? digits.slice(0, 2) + ':' + digits.slice(2) : digits;
                save({ ...draft, time: formatted, instant: '' });
              }} />
          </label>
        </div>
        {choices.length > 1 && <label>Уточните дату и время приезда
          <select value={draft.instant} onChange={(event) => save({ ...draft, instant: event.target.value })}>
            <option value="">Выберите один вариант</option>
            {choices.map((choice) => <option value={choice} key={choice}>
              {dates(choice, night.timezone)} ({new Intl.DateTimeFormat('ru-RU', { timeZone: night.timezone, timeZoneName: 'shortOffset' }).format(new Date(choice))})
            </option>)}
          </select>
        </label>}
        {draft.time.length === 5 && choices.length === 0 && <p role="status">Это время недоступно в выбранную ночь.</p>}
        {instant && distinctDate(instant, night.startsAt, night.timezone) &&
          <p className="gc-muted gc-arrival-date">Приезд после полуночи, {distinctDate(instant, night.startsAt, night.timezone)}</p>}
        <WaitingNotice minutes={hold.retentionMinutes} until={wait} arrival={instant} nightEnd={night.endsAt}
          reference={night.startsAt} zone={night.timezone} contact={contact} />
        <label className="gc-phone"><span>Телефон <span className="gc-muted gc-optional">по желанию</span></span>
          <input type="tel" autoComplete="tel" placeholder="+79991234567" pattern="\+[1-9][0-9]{6,14}" value={phone} onChange={(event) => setDetails({ phone: event.target.value, accepted })} />
        </label>
        <label className="gc-consent">
          <input type="checkbox" required checked={accepted} onChange={(event) => setDetails({ phone, accepted: event.target.checked })} />
          <span>Принимаю условия бронирования{Number(hold.minDeposit) !== 0 ? ', включая минимум за стол' : ''}.</span>
        </label>
        <p className="gc-muted gc-no-payment">Онлайн-оплата не требуется.</p>
        <button className="gc-primary" disabled={busy || !instant || !accepted}>Подтвердить бронь</button>
      </form>}
      <button className="gc-back" disabled={busy} onClick={onRelease}><ChevronLeft aria-hidden="true" />К столам</button>
    </section>
  );
}

export function loadDraft(key: string): Draft | null {
  try {
    const item = sessionStorage.getItem(key);
    return item ? JSON.parse(item) as Draft : null;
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
