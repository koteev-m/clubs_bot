import { expect, it, vi } from 'vitest';
import {
  reportInterval,
  checkFinances,
  checkOperations,
  figures,
  loadNetwork,
  money,
  span,
  stamp,
  validRange,
  type Snapshot,
} from './leaderData';
import type { PeriodReport } from './FinancialPeriodReports';
import type { Report } from './ClubOperatingReports';

const range = span('2026-11-30', '2026-12-01');
const amount = {
  people: 41,
  revenueMinor: '30000',
  originalReceiptsMinor: '7000',
  currentReceiptsMinor: '8000',
};
const automatic = {
  ...amount,
  currentRevenueMinor: '31000',
  id: '71',
  businessDate: range.from,
  closedAt: '2026-12-01T01:45:00Z',
};
const historic = {
  ...amount,
  id: '72',
  businessDate: range.to,
  closedAt: '2026-12-02T01:45:00Z',
};
const sample: PeriodReport = {
  ...range,
  timezone: 'Asia/Yekaterinburg',
  clubId: '42',
  reports: [automatic],
  totals: {
    ...amount,
    currentRevenueMinor: '31000',
    closedCount: 1,
    currentReceiptsKnown: 1,
    originalReceiptsKnown: 1,
  },
};
it('matches both inclusive edges of the server range and keeps the business date after midnight', () => {
  expect(validRange('2026-09-24', '2026-12-25')).toBe(true);
  expect(validRange('2026-09-23', '2026-12-25')).toBe(false);
  expect(validRange('2026-02-29', '2026-03-01')).toBe(false);
  expect(validRange('2026-03-02', '2026-03-01')).toBe(false);
  expect(stamp('2026-11-30T22:20:00Z', sample.timezone)).toContain('03:20');
  expect(() =>
    checkFinances(sample, '42', range, sample.timezone),
  ).not.toThrow();
  for (const other of [
    { clubId: '43' },
    { timezone: 'Europe/Moscow' },
    { from: range.to },
    { reports: [{ ...automatic, businessDate: '2026-12-02' }] },
  ]) {
    expect(() =>
      checkFinances({ ...sample, ...other }, '42', range, sample.timezone),
    ).toThrow();
  }
});
it('keeps amounts exact, counts table receipts once and never rebases a legacy report', () => {
  expect(money('900719925474099123').replace(/\s/g, '')).toBe(
    '9007199254740991,23₽',
  );
  expect(money('-37', true)).toBe('−0,37 ₽');
  expect(figures(sample)).toMatchObject({
    actual: '31000',
    delta: '1000',
    tables: '8000',
    allAuto: true,
  });
  expect(
    figures({
      ...sample,
      reports: [historic],
      totals: { ...sample.totals, currentRevenueMinor: undefined },
    }),
  ).toMatchObject({ actual: '30000', allAuto: false });
  const mixed = {
    ...sample,
    reports: [automatic, historic],
    totals: {
      ...sample.totals,
      closedCount: 2,
      revenueMinor: '60000',
      currentRevenueMinor: '61000',
      currentReceiptsMinor: null,
    },
  };
  expect(figures(mixed)).toMatchObject({
    actual: '61000',
    delta: '1000',
    tables: null,
    allAuto: false,
  });
  expect(
    figures({
      ...mixed,
      totals: { ...mixed.totals, currentRevenueMinor: null },
    }),
  ).toMatchObject({ actual: null, delta: null, known: false });
});
it('rejects crossed report identities, mismatched periods and impossible coverage', () => {
  const op = {
    clubId: '42',
    timezone: sample.timezone,
    summary: { ...range, nights: 1, verifiedNights: 1 },
    nights: [],
    comparisonClubs: [],
  } as unknown as Report;
  expect(() => checkOperations(op, '43', '7', range)).toThrow();
  expect(() =>
    checkOperations(op, '42', '7', span(range.to, range.to)),
  ).toThrow();
  expect(() =>
    checkOperations(
      { ...op, summary: { ...op.summary, verifiedNights: 2 } },
      '42',
      '7',
      range,
    ),
  ).toThrow();
});
it('limits concurrent reads, keeps other clubs available and does not read shifts or staff history', async () => {
  const controller = new AbortController();
  const results = new Map<string, Snapshot>();
  let peak = 0,
    active = 0;
  const read = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (path) => {
      const url = String(path);
      const id = url.split('/')[4];
      active++;
      peak = Math.max(peak, active);
      await new Promise((done) => setTimeout(done, 3));
      active--;
      const json = url.endsWith('/financial-reports')
        ? { ...sample, clubId: id }
        : {
            clubId: id,
            timezone: sample.timezone,
            summary: { ...range, nights: 0, verifiedNights: 0 },
            nights: [],
            comparisonClubs: [],
          };
      return new Response(JSON.stringify(json), {
        status: id === '43' ? 400 : 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
  try {
    await loadNetwork(
      'synthetic',
      '7',
      ['42', '43', '44', '45'],
      range,
      controller.signal,
      (id, r) => results.set(id, r),
    );
    expect(peak).toBe(2);
    expect(read.mock.calls).toHaveLength(8);
    expect(
      read.mock.calls.every(([path]) =>
        /operations\/(financial-)?reports$/.test(String(path)),
      ),
    ).toBe(true);
    expect(results.get('43')?.failed).toBe(true);
    expect(results.get('45')?.fin?.clubId).toBe('45');
  } finally {
    read.mockRestore();
  }
});

it('uses both local calendar dates only for the exact scheduled night, including the month boundary', () => {
  const report = {
    timezone: 'Europe/Moscow',
    nights: [{ id: '87', businessDate: range.from }],
    summary: { from: range.from, to: range.from, nights: 1 },
  } as Report;
  const night = {
    businessDate: range.from,
    nightId: '87',
    opensAt: '2026-11-30T19:00:00Z',
    closesAt: '2026-12-01T03:00:00Z',
    source: 'EXCEPTION' as const,
  };
  expect(reportInterval(report, [night])).toMatch(
    /30 ноя.*22:00.*1 дек.*06:00/,
  );
  for (const other of [
    { nightId: '88' },
    { businessDate: range.to },
    { timezone: 'Asia/Tokyo' },
    { closesAt: night.opensAt },
  ]) {
    expect(reportInterval(report, [{ ...night, ...other }])).toBeUndefined();
  }
  expect(reportInterval(report, [night, night])).toBeUndefined();
  expect(
    reportInterval(
      { ...report, summary: { ...report.summary, to: range.to } },
      [night],
    ),
  ).toBeUndefined();
});
