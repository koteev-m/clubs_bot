import { ChevronLeft, ChevronRight, MapPin, MessageCircle, Ticket } from 'lucide-react';
import { localDay, nightHours, time } from './guest-format';
import type { Night } from './guest-api';

const weekday = new Intl.DateTimeFormat('ru-RU', { weekday: 'long', timeZone: 'UTC' });
const month = new Intl.DateTimeFormat('ru-RU', { month: 'short', timeZone: 'UTC' });
const day = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', timeZone: 'UTC' });

function workDate(night: Night) {
  return new Date(night.businessDate + 'T00:00:00Z');
}

function NightRow({ night, open }: { night: Night; open: (id: string) => void }) {
  const date = workDate(night);
  const { startsAt, endsAt, timezone } = night;
  const hours = night.businessDate === localDay(startsAt, timezone)
    ? `${time(startsAt, timezone)} — ${time(endsAt, timezone)}`
    : nightHours(night);
  return <li>
    <button className="gc-calendar-row" onClick={() => open(night.id)}>
      <span className="gc-calendar-date"><strong>{day.format(date)}</strong><span>{month.format(date)}</span></span>
      <span className="gc-calendar-info">
        <strong>{night.title || weekday.format(date)}</strong>
        <span>{hours}</span>
      </span>
      <ChevronRight aria-hidden="true" />
    </button>
  </li>;
}

export function ClubNights({ nights, reserve, calendar, invitations, contact, hasDraft }: {
  nights: Night[];
  reserve: (id: string) => void;
  calendar: () => void;
  invitations?: () => void;
  contact: () => void;
  hasDraft: boolean;
}) {
  const [nearest, ...later] = nights;
  return <div className="gc-club-nights">
    {nearest && <section className="gc-card gc-night-hero">
      <h2>Ближайшая ночь</h2>
      <p className="gc-hero-title">{nearest.title || weekday.format(workDate(nearest))}</p>
      <p className="gc-muted">{nightHours(nearest)}</p>
      <button className={hasDraft ? 'gc-secondary' : 'gc-primary'} onClick={() => reserve(nearest.id)}>Выбрать стол</button>
    </section>}
    {later.length > 0 && <section className="gc-upcoming-nights">
      <h2>Другие даты</h2>
      <ul className="gc-calendar-list">
        {later.slice(0, 2).map((night) => <NightRow key={night.id} night={night} open={reserve} />)}
      </ul>
    </section>}
    {!nearest && <p className="gc-muted">Пока нет ночей со свободными столами.</p>}
    {nearest && <button className="gc-link gc-all-dates" onClick={calendar}>Все даты →</button>}
    <div className="gc-home-shortcuts">
      {invitations && <button className="gc-contact-home" onClick={invitations}><Ticket aria-hidden="true" />Приглашения<ChevronRight aria-hidden="true" /></button>}
      <button className="gc-secondary" onClick={contact}><MessageCircle aria-hidden="true" />Связаться с клубом</button>
    </div>
  </div>;
}

export function GuestCalendar({ nights, open, back }: {
  nights: Night[];
  open: (id: string) => void;
  back: () => void;
}) {
  return <section className="gc-calendar" aria-label="Рабочие ночи клуба">
    <button className="gc-back" onClick={back}><ChevronLeft aria-hidden="true" />На главную</button>
    <p className="gc-muted">Выберите ночь, чтобы посмотреть залы и свободные столы.</p>
    {nights.length > 0 ? <ul className="gc-calendar-list">
      {nights.map((night) => <NightRow key={night.id} night={night} open={open} />)}
    </ul> : <p>Пока нет ночей со свободными столами.</p>}
  </section>;
}

export function ClubAddress({ address }: { address: string }) {
  return <a className="gc-address"
    href={'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(address)}
    target="_blank" rel="noopener noreferrer"><MapPin aria-hidden="true" />{address}</a>;
}
