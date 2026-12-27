import { minorToRubles, rublesToMinor } from '../../shared/depositMoney';
import type { InterimFinanceEntry } from './InterimFinanceHistory';

export const peopleLabels = {
  women: 'Женщины',
  men: 'Мужчины',
  rejected: 'Отказы',
};
export type Person = keyof typeof peopleLabels;
export const personFields = Object.keys(peopleLabels) as Person[];
export const currency = new Intl.NumberFormat('ru-RU');
export const maxMinor = 9_223_372_036_854_775_807n;

export type Night = { id: string; date: string; status: 'DRAFT' | 'CLOSED' };
export type NightList = { nights: Night[] };
export type Receipts = {
  available: boolean;
  reliable: boolean;
  amountMinor: string | null;
  cashMinor: string | null;
  cardMinor: string | null;
  allocations: { code: string; name: string; amountMinor: string }[];
  operations?: {
    operationId: string;
    tableNumber?: string | null;
    kind: 'INITIAL' | 'TOPUP';
    amountMinor: string;
    method?: 'CASH' | 'CARD' | 'MIXED' | null;
    cashMinor?: string | null;
    cardMinor?: string | null;
  }[];
};
export type Shift = {
  nightId: string;
  date: string;
  shiftId?: string;
  receiptCorrections?: { id: string; operationId: string; reason: string }[];
  reportingModel?: 'AUTOMATIC';
  legacyReportSourcesPending?: boolean;
  manualRevenueMinor?: string | null;
  closeProblems?: ('unclassified' | 'incomplete' | 'receipts' | 'overflow')[];
  interimReports?: InterimFinanceEntry[];
  status: Night['status'];
  editable: boolean;
  revision: string;
  people: Record<Person, number | null>;
  bracelets: {
    id: string;
    name: string | null;
    count: number | null;
    editable?: boolean;
  }[];
  articles: {
    id: string;
    name: string | null;
    amountMinor: string | null;
    editable?: boolean;
    includeInTotal: boolean;
    showSeparately: boolean;
    reportSource?: 'MANUAL' | 'REFERENCE' | 'COUNT' | 'TABLE_RECEIPTS' | null;
  }[];
  receipts: Receipts;
  revenueMinor: string | null;
  reconciliation: {
    articleId: string | null;
    reportedMinor: string | null;
    actualMinor: string | null;
    differenceMinor: string | null;
    ready: boolean;
  };
  reason?: string | null;
};

export type Submission = { submission: { nightId: string; id: string } };

export type ShiftFields = {
  people: Record<Person, string>;
  bracelets: Record<string, string>;
  articles: Record<string, string>;
};
export type ShiftEdit = { revision: string; fields: ShiftFields };
export type Confirmation = {
  revision: string;
  reason: string;
  matched: boolean;
};

export function shiftFields(shift: Shift): ShiftFields {
  return {
    people: {
      women: String(shift.people.women ?? ''),
      men: String(shift.people.men ?? ''),
      rejected: String(shift.people.rejected ?? ''),
    },
    bracelets: Object.fromEntries(
      shift.bracelets.map(({ id, count }) => [id, String(count ?? '')]),
    ),
    articles: Object.fromEntries(
      shift.articles.map(({ id, amountMinor, reportSource }) => [
        id,
        amountMinor === null
          ? ''
          : reportSource === 'COUNT'
            ? amountMinor
            : reportAmountText(amountMinor),
      ]),
    ),
  };
}

export function reportAmountText(value: string) {
  if (value.length <= 12) return minorToRubles(value);
  if (!/^\d{13,19}$/.test(value)) return '';
  return value.slice(0, -2) + ',' + value.slice(-2);
}

export function reportAmountMinor(value: string) {
  const usual = rublesToMinor(value);
  if (usual !== null) return usual;
  const precise = /^(\d{11,17})(?:[.,](\d{0,2}))?$/.exec(value.trim());
  if (!precise) return null;
  const minor = BigInt(precise[1] + (precise[2] ?? '').padEnd(2, '0'));
  return minor <= maxMinor ? minor : null;
}

export function formatMoney(value: string | null) {
  if (value === null || !/^-?\d+$/.test(value)) return 'Нет данных';
  const amount = BigInt(value);
  const absolute = amount < 0n ? -amount : amount;
  const cents = absolute % 100n;
  return (
    (amount < 0n ? '−' : '') +
    currency.format(absolute / 100n) +
    (cents ? ',' + String(cents).padStart(2, '0') : '') +
    '\u00a0₽'
  );
}

export function describeDifference({
  reportedMinor,
  actualMinor,
  differenceMinor,
}: Shift['reconciliation']) {
  if (
    reportedMinor === null ||
    actualMinor === null ||
    differenceMinor === null ||
    !/^\d+$/.test(reportedMinor) ||
    !/^\d+$/.test(actualMinor)
  )
    return 'Нет данных';
  const difference = BigInt(reportedMinor) - BigInt(actualMinor);
  if (difference === 0n) return 'Суммы совпадают';
  const amount = formatMoney(
    String(difference < 0n ? -difference : difference),
  );
  return `По отчёту на ${amount} ${difference < 0n ? 'меньше' : 'больше'}`;
}

export function displayDate(date: string) {
  return date.split('-').reverse().join('.');
}

export function countValid(value: string) {
  return /^\d{1,10}$/.test(value) && Number(value) <= 2_147_483_647;
}

export function editableEntries(
  rows: { id: string; editable?: boolean }[],
  values: Record<string, string>,
) {
  return rows
    .filter((row) => row.editable !== false)
    .map(({ id }) => [id, values[id]] as const);
}

export type Article = Shift['articles'][number];

export function reportStamp(report: InterimFinanceEntry) {
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: report.timezone,
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
    .format(new Date(report.submittedAt))
    .replace(', ', ' · ');
}

export function knownDifference(
  current: string | null,
  previous: string | null,
) {
  if (
    current == null ||
    previous == null ||
    ![current, previous].every((x) => /^-?\d+$/.test(x))
  )
    return null;
  const result = BigInt(current) - BigInt(previous);
  return (result > 0n ? '+' : '') + formatMoney(String(result));
}

export function displayInput(raw: string) {
  const parsed = reportAmountMinor(raw);
  return parsed === null
    ? raw
    : formatMoney(String(parsed)).replace(/\s₽$/u, '');
}

export function articleValid(article: Article, value: string) {
  return article.reportSource === 'COUNT'
    ? countValid(value)
    : reportAmountMinor(value) !== null;
}

export function journalKnown(shift: Shift) {
  return (
    shift.receipts.available &&
    shift.receipts.reliable &&
    shift.receipts.amountMinor != null
  );
}

// The sealed and submitted totals always come from the server. A draft is an
// estimate only. Never combine a legacy reconciliation line with the journal.
export function revenueView(shift: Shift, fields: ShiftFields, dirty: boolean) {
  const automatic = shift.reportingModel === 'AUTOMATIC';
  const receipts = journalKnown(shift) ? shift.receipts.amountMinor : null;
  if (!dirty || shift.status === 'CLOSED')
    return {
      manual: automatic
        ? (shift.manualRevenueMinor ?? null)
        : shift.revenueMinor,
      receipts,
      total:
        automatic && !journalKnown(shift) && shift.status !== 'CLOSED'
          ? null
          : shift.revenueMinor,
    };
  let manual = 0n;
  const unknown = { manual: null, total: null, receipts };
  if (automatic && shift.closeProblems?.includes('unclassified'))
    return unknown;
  for (const row of shift.articles) {
    if (
      !row.includeInTotal ||
      (automatic && (row.editable === false || row.reportSource !== 'MANUAL'))
    )
      continue;
    const amount = reportAmountMinor(fields.articles[row.id] ?? '');
    if (amount == null || (manual += amount) > maxMinor) return unknown;
  }
  const result = automatic
    ? receipts === null
      ? null
      : manual + BigInt(receipts)
    : manual;
  return {
    manual: String(manual),
    receipts,
    total:
      result !== null && result >= 0n && result <= maxMinor
        ? String(result)
        : null,
  };
}

export const closeMessages = {
  unclassified: 'В шаблоне есть статьи без указанного источника.',
  incomplete:
    'Заполните обязательные показатели и отправьте их. Введите 0, если показатель подтверждён.',
  receipts:
    'Журнал поступлений неполон или недоступен. Закрытие заблокировано.',
  overflow: 'Итог превышает допустимый размер суммы.',
};
