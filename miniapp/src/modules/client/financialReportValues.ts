import type { InterimFinanceEntry } from './InterimFinanceHistory';

export type Amounts = {
  people: number;
  revenueMinor: string;
  currentRevenueMinor?: string | null;
  originalReceiptsMinor: string | null;
  currentReceiptsMinor: string | null;
};
export type Shift = Amounts & {
  id: string;
  businessDate: string;
  closedAt: string;
};
export type PeriodReport = {
  exportVersion?: string;
  clubId: string;
  from: string;
  to: string;
  timezone: string;
  totals: Amounts & {
    closedCount: number;
    originalReceiptsKnown: number;
    currentReceiptsKnown: number;
  };
  reports: Shift[];
  openReports?: {
    id: string;
    date: string;
    interimReports: InterimFinanceEntry[];
  }[];
};
export type ShiftDetail = {
  exportVersion?: string;
  clubId: string;
  report: Shift;
  interimReports?: InterimFinanceEntry[];
  people: { women: number; men: number; rejected: number };
  articles: {
    id: string;
    name: string;
    amountMinor: string;
    reportSource?: string;
    includeInTotal: boolean;
    showSeparately: boolean;
  }[];
  bracelets: { id: string; name: string | null; count: number }[];
};

export const count = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
export const minor = (value: unknown): value is string =>
  typeof value === 'string' && /^\d+$/.test(value);
export const date = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
const shiftId = (value: unknown) =>
  typeof value === 'string' && /^[1-9]\d*$/.test(value);
export function validAmounts(value: Amounts) {
  return Boolean(
    value &&
      count(value.people) &&
      minor(value.revenueMinor) &&
      (value.currentRevenueMinor == null || minor(value.currentRevenueMinor)) &&
      (value.originalReceiptsMinor === null ||
        minor(value.originalReceiptsMinor)) &&
      (value.currentReceiptsMinor === null ||
        minor(value.currentReceiptsMinor)),
  );
}

export function validShift(report: Shift) {
  return (
    validAmounts(report) &&
    shiftId(report.id) &&
    date(report.businessDate) &&
    Number.isFinite(Date.parse(report.closedAt))
  );
}
