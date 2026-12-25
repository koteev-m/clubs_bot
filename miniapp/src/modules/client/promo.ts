import type { Night } from '../guest-cabinet/guest-api';

export type PromoNight = {
  id: string;
  date: string;
  start: string;
  end: string;
  timezone: string;
  title: string;
  cutoff: string;
  until: string;
  conditions: string;
  rule: 'OPEN' | 'CLOSED' | 'INHERIT';
  enabled: boolean;
  open: boolean;
};
export type Report = {
  manual: number;
  named: number;
  electronic: number;
  arrivals: number;
  bookings?: Record<string, number>;
};
export type Member = {
  id: string;
  name: string;
  lead: boolean;
  ended: boolean;
  join?: string;
  report?: Report;
  personalBooking?: boolean;
  booking?: 'unassigned' | 'independent' | 'on' | 'off';
};
export type Team = {
  id: string;
  name: string;
  member?: string;
  lead: boolean;
  edit: boolean;
  sales: string;
  showcase?: boolean;
  open?: boolean;
  until?: string;
  cutoff?: string;
  conditions?: string;
  quota?: string;
  used: number;
  enabled: boolean;
  people?: Member[];
  report?: Report;
  common?: Report;
  mine?: Report;
};
export type Editor = { name: string; id: string; enabled: boolean; version: string; teams: string[] };
export type Desk = {
  clubId: string;
  club: string;
  bot: string;
  boss: boolean;
  edit: boolean;
  personal: boolean;
  revision: string;
  roster?: string;
  days?: string;
  nights: PromoNight[];
  focus?: PromoNight;
  teams: Team[];
  editors?: Editor[];
  links?: { list: string; linkId: string; name: string; member?: string; shared: boolean; named: boolean }[];
};
export type Saved = {
  kind: string;
  linkId?: string;
  list?: string;
  joinLink?: string;
  link?: string;
  author?: string;
  named?: boolean;
  title?: string;
  conditions?: string;
  until?: string;
  cutoff?: string;
  poster?: Night['poster'];
  prepared?: string;
};
export type Run = (body: object, success?: (result: Saved) => void) => void;
export const promoPath = (club: string) => '/api/client/clubs/' + club + '/promo';

export function localValue(utc: string, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(utc))
      .map((p) => [p.type, p.value]),
  );
  return parts.year + '-' + parts.month + '-' + parts.day + 'T' + parts.hour + ':' + parts.minute;
}
export function instantValue(local: string, zone: string) {
  const target = Date.parse(local + ':00Z');
  if (!Number.isFinite(target)) return undefined;
  let instant = target;
  for (let i = 0; i < 3; i++) {
    const point = new Date(instant).toISOString();
    const actual = localValue(point, zone);
    if (local === actual) return point;
    instant += target - Date.parse(actual + ':00Z');
  }
  return undefined;
}
export function when(utc: string, timeZone: string) {
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  })
    .format(new Date(utc))
    .replace(/\s*г\.[,\s]*(?:в\s*)?/u, ' · ');
}
export function selectedIds(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
}
