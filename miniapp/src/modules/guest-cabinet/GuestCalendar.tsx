import { CalendarDays, ChevronLeft, ChevronRight, MapPin, MessageCircle, Ticket } from 'lucide-react';
import { localDay, nightHours, time } from './guest-format';
import type { Night } from './guest-api';
import { ShowcaseNightCard, ShowcasePicture, type NightShowcase } from './GuestShowcaseMedia';

const weekday = new Intl.DateTimeFormat('ru-RU', { weekday: 'long', timeZone: 'UTC' });
const month = new Intl.DateTimeFormat('ru-RU', { month: 'short', timeZone: 'UTC' });
const day = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', timeZone: 'UTC' });

function workDate(night: Night) {
  return new Date(night.businessDate + 'T00:00:00Z');
}

function NightRow({ night, open, art }: { night: Night; open: (id: string) => void; art?: NightShowcase }) {
  const date = workDate(night);
  const { startsAt, endsAt, timezone } = night;
  const hours = night.businessDate === localDay(startsAt, timezone)
    ? `${time(startsAt, timezone)} — ${time(endsAt, timezone)}`
    : nightHours(night);
  const dateTile = <span className="gc-calendar-date"><strong>{day.format(date)}</strong><span>{month.format(date)}</span></span>;
  return <li>
    <button className={art?.preview ? 'gc-calendar-row gs-next' : 'gc-calendar-row'} onClick={() => open(night.id)}>
      {art?.preview
        ? <ShowcasePicture key={art.preview.src} image={{ ...art.preview, alt: '' }} className="gs-thumb" lazy fallback={dateTile} />
        : dateTile}
      <span className="gc-calendar-info">
        <strong>{night.title || weekday.format(date)}</strong>
        <span>{art ? nightHours(night) : hours}</span>
      </span>
      <ChevronRight aria-hidden="true" />
    </button>
  </li>;
}

export function ClubNights({ nights, reserve, open, calendar, invitations, contact, hasDraft, artwork }: {
  nights: Night[];
  reserve: (id: string) => void;
  open: (id: string) => void;
  calendar: () => void;
  invitations?: () => void;
  contact: () => void;
  hasDraft: boolean;
  artwork?: Readonly<Record<string, NightShowcase>>;
}) {
  const [nearest, ...later] = nights;
  const preview = nearest && artwork?.[nearest.id]?.preview;
  return <div className="gc-club-nights">
    {nearest && artwork && <h2 className="gs-night-heading">Ближайшая ночь</h2>}
    {nearest && <ShowcaseNightCard night={nearest} title={nearest.title || weekday.format(workDate(nearest))}
      weekday={weekday.format(workDate(nearest))} enhanced={Boolean(artwork)} secondary={hasDraft}
      picture={preview && <ShowcasePicture key={preview.src} image={{ ...preview, alt: '' }} className="gs-preview" />}
      open={() => open(nearest.id)} reserve={() => reserve(nearest.id)} />}
    {later.length > 0 && <section className="gc-upcoming-nights">
      <h2>{artwork ? 'Следующая ночь' : 'Другие даты'}</h2>
      <ul className="gc-calendar-list">
        {later.slice(0, 2).map((night) => <NightRow key={night.id} night={night} open={open} art={artwork?.[night.id]} />)}
      </ul>
    </section>}
    {!nearest && <p className="gc-muted">Пока нет ночей со свободными столами.</p>}
    {nearest && <button className="gc-link gc-all-dates" onClick={calendar}>{artwork
      ? <><CalendarDays aria-hidden="true" />Смотреть календарь<ChevronRight aria-hidden="true" /></>
      : 'Все даты →'}</button>}
    <div className="gc-home-shortcuts">
      {invitations && <button className="gc-contact-home" onClick={invitations}><Ticket aria-hidden="true" />Приглашения<ChevronRight aria-hidden="true" /></button>}
      <button className="gc-secondary" onClick={contact}><MessageCircle aria-hidden="true" />Связаться с клубом</button>
    </div>
  </div>;
}

export function GuestCalendar({ nights, open, back, artwork }: {
  nights: Night[];
  open: (id: string) => void;
  back: () => void;
  artwork?: Readonly<Record<string, NightShowcase>>;
}) {
  return <section className="gc-calendar" aria-label="Рабочие ночи клуба">
    <button className="gc-back" onClick={back}><ChevronLeft aria-hidden="true" />На главную</button>
    <p className="gc-muted">Выберите ночь, чтобы посмотреть залы и свободные столы.</p>
    {nights.length > 0 ? <ul className="gc-calendar-list">
      {nights.map((night) => <NightRow key={night.id} night={night} open={open} art={artwork?.[night.id]} />)}
    </ul> : <p>Пока нет ночей со свободными столами.</p>}
  </section>;
}

export function ClubAddress({ address }: { address: string }) {
  return <a className="gc-address"
    href={'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(address)}
    target="_blank" rel="noopener noreferrer"><MapPin aria-hidden="true" />{address}</a>;
}
