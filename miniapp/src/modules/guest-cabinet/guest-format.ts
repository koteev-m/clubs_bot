import { clubLocalTime } from '../../shared/booking-time';

export const time = (value: string, timeZone: string) => clubLocalTime(value, timeZone).slice(11);
export const localDay = (value: string, timeZone: string) => clubLocalTime(value, timeZone).slice(0, 10);
export const shortDate = (value: string, timeZone: string) =>
  new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', timeZone }).format(new Date(value));
export const dates = (value: string, timeZone: string) =>
  new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23', timeZone }).format(new Date(value));
export const businessDate = (value: string) =>
  new Intl.DateTimeFormat('ru-RU', { weekday: 'short', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(value));
export const money = (value: string, minor = false) =>
  new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', minimumFractionDigits: 0, maximumFractionDigits: 2 })
    .format(Number(value) / (minor ? 100 : 1));
export const minimum = (value: string) => Number(value) === 0 ? 'Без минимального депозита' : `Минимум за стол · ${money(value)}`;

export function nightHours(night: { startsAt: string; endsAt: string; timezone: string }) {
  const { startsAt, endsAt, timezone } = night;
  const start = `${shortDate(startsAt, timezone)}, ${time(startsAt, timezone)}`;
  const end = distinctDate(endsAt, startsAt, timezone);
  return `${start} — ${end ? end + ', ' : ''}${time(endsAt, timezone)}`;
}

export function distinctDate(value: string, reference: string, zone: string) {
  return localDay(value, zone) !== localDay(reference, zone) ? shortDate(value, zone) : '';
}
