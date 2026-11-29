import { wallTimeOptions } from '../modules/client/calendar';

export function clubLocalTime(instant: string, timeZone: string) {
  const date = new Date(instant);
  if (Number.isNaN(date.valueOf())) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const field = (type: string) =>
    parts.find((part) => part.type === type)?.value;
  return `${field('year')}-${field('month')}-${field('day')}T${field('hour')}:${field('minute')}`;
}

/** Resolve against the actual UTC interval. The business date can precede opening. */
export function arrivalOptions(night: { opensAt: string; closesAt: string }, time: string, timezone: string) {
  if (!/^\d{2}:\d{2}$/.test(time)) return [];
  const start = Date.parse(night.opensAt);
  const end = Date.parse(night.closesAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return [];
  const first = Date.parse(clubLocalTime(night.opensAt, timezone).slice(0, 10));
  const last = Date.parse(clubLocalTime(night.closesAt, timezone).slice(0, 10));
  const options: string[] = [];
  for (let day = first; day <= last; day += 86400000) {
    const date = new Date(day).toISOString().slice(0, 10);
    options.push(...wallTimeOptions(date, time, timezone).filter((candidate) => {
      const instant = Date.parse(candidate);
      return instant >= start && instant < end;
    }));
  }
  return options;
}
