import { useClubRequestScope } from './clubRequestScope';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CalendarNight } from './calendar';
import type { Report } from './ClubOperatingReports';
import {
  type PeriodReport,
  validAmounts,
  validShift,
} from './financialReportValues';
import {
  authorityLost,
  OnboardingError,
  readClientRequest,
} from './onboarding.api';
import type { Club, ClubProfile } from './onboarding.types';

export type Range = { period: 'range'; from: string; to: string };
export type Period =
  | { period: 'auto' | 'current' | 'previous' | 'week' | 'month' }
  | Range;
export const periodNames = {
  auto: 'По расписанию',
  current: 'Эта ночь',
  previous: 'Прошлая ночь',
  week: '7 дней',
  month: 'Этот месяц',
  range: 'Свои даты',
};
export const clubPath = (id: string) => '/api/client/clubs/' + id;
export const operationPath = (id: string) =>
  clubPath(id) + '/operations/reports';
export const financePath = (id: string) =>
  clubPath(id) + '/operations/financial-reports';
const amount = /^-?\d+$/;
export const count = (x: unknown): x is number =>
  Number.isSafeInteger(x) && Number(x) >= 0;
export const isDay = (x: unknown): x is string =>
  typeof x === 'string' &&
  /^\d{4}-\d\d-\d\d$/.test(x) &&
  Number.isFinite(Date.parse(x)) &&
  new Date(x).toISOString().startsWith(x);
export const validRange = (from: string, to: string) =>
  isDay(from) &&
  isDay(to) &&
  from <= to &&
  Date.parse(to) - Date.parse(from) <= 92 * 86400000;
export function span(from: string, to: string): Range {
  return { period: 'range', from, to };
}
export function dates(range: Range, year = false) {
  const fmt = new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'long',
    ...(year || range.from.slice(0, 4) !== range.to.slice(0, 4)
      ? { year: 'numeric' }
      : {}),
  });
  return fmt
    .formatRange(new Date(range.from), new Date(range.to))
    .replace(/\s*г\.$/, '');
}
export function stamp(at: string, zone: string) {
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: zone,
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(at));
}
export function zoneLabel(zone: string, date?: string) {
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: zone,
    timeZoneName: 'shortOffset',
  })
    .formatToParts(date ? new Date(date + 'T12:00:00Z') : undefined)
    .find((p) => p.type === 'timeZoneName')
    ?.value.replace('GMT', 'UTC');
}
export function money(value?: string | null, sign = false) {
  if (typeof value !== 'string' || !amount.test(value)) return '—';
  const raw = BigInt(value),
    n = raw < 0n ? -raw : raw;
  return (
    (raw < 0n ? '−' : sign && raw > 0n ? '+' : '') +
    (n / 100n).toLocaleString('ru-RU').replace(/\u00a0/g, ' ') +
    (n % 100n ? ',' + String(n % 100n).padStart(2, '0') : '') +
    ' ₽'
  );
}
// Absence marks a historic report. An explicit null means an automatic total is unknown.
export function figures(v: PeriodReport) {
  const t = v.totals;
  const auto = v.reports.filter((r) => Object.hasOwn(r, 'currentRevenueMinor'));
  const allAuto = auto.length > 0 && auto.length === v.reports.length;
  const adjusted = auto.length ? t.currentRevenueMinor : t.revenueMinor;
  const known =
    adjusted != null && auto.every((r) => r.currentRevenueMinor != null);
  const delta =
    auto.length > 0 && known && adjusted != null
      ? (BigInt(adjusted) - BigInt(t.revenueMinor)).toString()
      : null;
  const tables =
    t.currentReceiptsKnown === t.closedCount ? t.currentReceiptsMinor : null;
  return {
    allAuto,
    known,
    delta,
    tables,
    actual: known ? adjusted : null,
  };
}
const invalid = () => {
  throw new OnboardingError(502, 'invalid_response');
};
export function checkOperations(
  data: Report,
  id: string,
  client?: string,
  period?: Period,
) {
  const s = data.summary;
  if (
    data.clubId !== id ||
    ('clientId' in data && client && data.clientId !== client) ||
    !s ||
    !data.timezone ||
    !Array.isArray(data.comparisonClubs) ||
    data.comparisonClubs.some(
      (c) => !c || !/^[1-9]\d*$/.test(c.id) || typeof c.name !== 'string',
    ) ||
    !Array.isArray(data.nights) ||
    !count(s.nights) ||
    !count(s.verifiedNights) ||
    s.verifiedNights > s.nights ||
    ((s.nights > 0 || s.from != null || s.to != null) &&
      (!s.from || !s.to || !validRange(s.from, s.to))) ||
    (period?.period === 'range' &&
      (period.from !== s.from || period.to !== s.to))
  )
    invalid();
  zoneLabel(data.timezone);
}
export function checkFinances(
  v: PeriodReport,
  id: string,
  range: Range,
  zone: string,
) {
  if (
    v.clubId !== id ||
    v.from !== range.from ||
    v.to !== range.to ||
    !v.timezone ||
    !zoneLabel(v.timezone) ||
    v.timezone !== zone ||
    !validAmounts(v.totals) ||
    !count(v.totals.closedCount) ||
    !count(v.totals.originalReceiptsKnown) ||
    !count(v.totals.currentReceiptsKnown) ||
    v.totals.currentReceiptsKnown > v.totals.closedCount ||
    v.totals.originalReceiptsKnown > v.totals.closedCount ||
    !Array.isArray(v.reports) ||
    v.totals.closedCount !== v.reports.length ||
    !v.reports.every(
      (r) =>
        validShift(r) &&
        r.businessDate >= range.from &&
        r.businessDate <= range.to,
    ) ||
    new Set(v.reports.map((r) => r.id)).size !== v.reports.length ||
    (v.openReports !== undefined &&
      (!Array.isArray(v.openReports) ||
        !v.openReports.every(
          (r) =>
            isDay(r.date) &&
            r.date >= range.from &&
            r.date <= range.to &&
            Array.isArray(r.interimReports) &&
            r.interimReports.every(
              (i) =>
                i.timezone &&
                Number.isFinite(Date.parse(i.submittedAt)) &&
                zoneLabel(i.timezone),
            ),
        )))
  )
    invalid();
}
export type Snapshot = {
  op?: Report;
  fin?: PeriodReport;
  denied?: boolean;
  failed?: boolean;
  finFailed?: boolean;
};
export function covered(report?: Report) {
  const s = report?.summary;
  return s?.from && s.to ? span(s.from, s.to) : undefined;
}

// An organisation can contain clubs in different zones. Freeze the first available
// operational range, then request that range verbatim for the other venues.
export async function loadNetwork(
  credential: string,
  client: string,
  ids: string[],
  period: Period,
  signal: AbortSignal,
  publish: (id: string, s: Snapshot) => void,
  scope: ReturnType<typeof useClubRequestScope> = null,
  fallback?: Range,
) {
  const remaining = [...ids];
  let range = period.period === 'range' ? period : undefined;
  async function read<T>(path: string, body: Period) {
    const ticket = scope?.capture(credential, path);
    const current = () => !signal.aborted && (!scope || scope.current(ticket));
    const local = new AbortController();
    const cancel = () => local.abort();
    const done = scope?.track(ticket, cancel);
    signal.addEventListener('abort', cancel);
    try {
      if (!current()) throw new OnboardingError(0, 'request_aborted');
      return await readClientRequest<T>(
        credential,
        path,
        local.signal,
        current,
        body,
      );
    } catch (e) {
      if (current()) scope?.reject(ticket, e, path, 'POST');
      throw e;
    } finally {
      done?.();
      signal.removeEventListener('abort', cancel);
    }
  }
  // Only the active club has a request scope. Verify a refused sibling
  // against its own profile before displaying any other block for it.
  async function stillAssigned(id: string, error: unknown, finance = false) {
    if (!authorityLost(error)) return true;
    if (
      signal.aborted ||
      (!finance && scope?.capture(credential, operationPath(id)) !== undefined)
    )
      return false;
    try {
      const profile = await readClientRequest<ClubProfile>(
        credential,
        clubPath(id) + '/profile',
        signal,
      );
      return (
        !signal.aborted &&
        profile.id === id &&
        profile.clientId === client &&
        profile.permissions.includes('client.club.read') &&
        profile.permissions.includes('client.club.reports.read')
      );
    } catch {
      return false;
    }
  }
  const pending: { id: string; op?: Report }[] = [];
  async function operations(id: string) {
    let op: Report | undefined;
    try {
      const data = await read<Report>(
        operationPath(id),
        range ?? (period.period === 'month' ? period : { period: 'week' }),
      );
      checkOperations(data, id, client, range);
      if (!covered(data)) invalid();
      range = covered(data);
      op = data;
    } catch (error) {
      if (!(await stillAssigned(id, error))) {
        if (!signal.aborted) publish(id, { denied: true });
        return;
      }
    }
    if (signal.aborted) return;
    publish(id, op ? { op } : { failed: true });
    pending.push({ id, op });
  }
  async function worker() {
    while (!signal.aborted && (pending.length || remaining.length)) {
      if (!pending.length) await operations(remaining.shift()!);
      const entry = pending.shift();
      if (!entry || signal.aborted || !range) continue;
      const { id, op } = entry;
      try {
        const fin = await read<PeriodReport>(financePath(id), range);
        checkFinances(fin, id, range, op?.timezone ?? fin.timezone);
        if (!signal.aborted) publish(id, { op, fin, failed: !op });
      } catch (error) {
        const allowed = await stillAssigned(id, error, true);
        if (!signal.aborted)
          publish(
            id,
            allowed ? { op, failed: !op, finFailed: true } : { denied: true },
          );
      }
    }
  }
  while (!signal.aborted && !range && remaining.length)
    await operations(remaining.shift()!);
  // Prefer fresh dates (including after midnight). If every operation
  // failed, request new finances only for rows that still have access.
  range ??= fallback;
  if (range) await Promise.all([worker(), worker()]);
}
export function useNetwork(
  credential: string,
  client: string,
  clubs: Club[],
  period: Period,
) {
  const scope = useClubRequestScope();
  const [epoch, refresh] = useState(0);
  const query = JSON.stringify({ ids: clubs.map((c) => c.id), period });

  // A retry may reuse dates, never amounts or permission decisions.
  const selection = useMemo(
    () => ({ credential, client, query }),
    [credential, client, query],
  );
  const key = useMemo(() => ({ ...selection, epoch }), [selection, epoch]);
  const confirmedDates = useRef<{
    selection: typeof selection;
    range?: Range;
  }>();
  const [result, set] = useState<{
    key: typeof key;
    rows: Record<string, Snapshot>;
  }>();
  useEffect(() => {
    const controller = new AbortController();
    const { ids, period } = JSON.parse(key.query);
    const fallback =
      confirmedDates.current?.selection === selection
        ? confirmedDates.current.range
        : undefined;
    void loadNetwork(
      key.credential,
      key.client,
      ids,
      period,
      controller.signal,
      (id, row) => {
        if (controller.signal.aborted) return;
        if (row.op)
          confirmedDates.current = { selection, range: covered(row.op) };
        set((prev) => ({
          key,
          rows: { ...(prev?.key === key ? prev.rows : {}), [id]: row },
        }));
      },
      scope,
      fallback,
    );
    let last = -Infinity;
    const onShow = () => {
      if (!document.hidden && performance.now() - last > 100) {
        last = performance.now();
        refresh((n) => n + 1);
      }
    };
    document.addEventListener('visibilitychange', onShow);
    window.addEventListener('pageshow', onShow);
    window.addEventListener('focus', onShow);
    window.addEventListener('client-session-resumed', onShow);
    return () => {
      controller.abort();
      document.removeEventListener('visibilitychange', onShow);
      window.removeEventListener('pageshow', onShow);
      window.removeEventListener('focus', onShow);
      window.removeEventListener('client-session-resumed', onShow);
    };
  }, [key, scope, selection]);
  const rows = result?.key === key ? result.rows : {};
  const confirmed = Object.values(rows).find((r) => r.op || r.fin);
  const range =
    period.period === 'range'
      ? period
      : confirmed?.fin
        ? span(confirmed.fin.from, confirmed.fin.to)
        : covered(confirmed?.op);
  return {
    rows,
    range,
    retry: () => refresh((n) => n + 1),
  };
}

export function scheduleText(night: CalendarNight, zone: string) {
  const start = new Date(night.opensAt),
    end = new Date(night.closesAt);
  const fmt = new Intl.DateTimeFormat('ru-RU', {
    timeZone: zone,
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  if (!(end > start)) return 'Проверьте время в календаре';
  return fmt.formatRange(start, end);
}

export function reportInterval(report?: Report, nights?: CalendarNight[]) {
  if (
    !report ||
    report.nights.length !== 1 ||
    report.summary.nights !== 1 ||
    report.summary.from !== report.summary.to
  )
    return;
  const [row] = report.nights;
  if (row.businessDate !== report.summary.from || !row.id) return;
  const found = nights?.filter(
    (n) => n.nightId === row.id && n.businessDate === row.businessDate,
  );
  if (found?.length !== 1) return;
  const [n] = found;
  if (
    (n.timezone && n.timezone !== report.timezone) ||
    !(Date.parse(n.closesAt) > Date.parse(n.opensAt))
  )
    return;
  return scheduleText(n, report.timezone);
}
