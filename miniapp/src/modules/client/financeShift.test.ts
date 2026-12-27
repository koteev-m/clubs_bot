import { describe, it, expect } from 'vitest';
import {
  knownDifference,
  reportAmountMinor,
  revenueView,
  shiftFields,
  type Shift,
} from './financeShift';

function shift(): Shift {
  return {
    nightId: '7',
    date: '2026-12-26',
    revision: 'a',
    editable: true,
    status: 'DRAFT',
    reportingModel: 'AUTOMATIC',
    people: { women: 0, men: 51, rejected: 0 },
    bracelets: [],
    articles: [
      {
        id: '1',
        name: 'Бар',
        amountMinor: '800000',
        reportSource: 'MANUAL',
        includeInTotal: true,
        showSeparately: false,
      },
      {
        id: '2',
        name: 'Чаевые',
        amountMinor: '120000',
        reportSource: 'REFERENCE',
        includeInTotal: false,
        showSeparately: true,
      },
      {
        id: '3',
        name: 'Комплименты',
        amountMinor: '3',
        reportSource: 'COUNT',
        includeInTotal: false,
        showSeparately: true,
      },
      {
        id: '4',
        name: 'Архив',
        amountMinor: '50000',
        reportSource: 'MANUAL',
        editable: false,
        includeInTotal: false,
        showSeparately: false,
      },
    ],
    receipts: {
      available: true,
      reliable: true,
      amountMinor: '500000',
      cashMinor: '200000',
      cardMinor: '300000',
      allocations: [],
    },
    reconciliation: {
      ready: false,
      articleId: null,
      reportedMinor: null,
      actualMinor: '500000',
      differenceMinor: null,
    },
    revenueMinor: '1300000',
    manualRevenueMinor: '800000',
  };
}
describe('Две модели смены', () => {
  it('добавляет смешанный платёж ровно один раз и исключает архив, количества и справочные суммы', () => {
    const s = shift(),
      fields = shiftFields(s);
    expect(revenueView(s, fields, true)).toEqual({
      manual: '800000',
      receipts: '500000',
      total: '1300000',
    });
    fields.articles['1'] = '7500';
    expect(revenueView(s, fields, true).total).toBe('1250000');
    expect(knownDifference('1250000', s.revenueMinor)?.replace(/\s/g, '')).toBe(
      '−500₽',
    );
    expect(knownDifference('1250000', null)).toBeNull();
  });
  it('в старой модели сверка не прибавляет ни отчёт, ни поступления к общей сумме', () => {
    const s = shift();
    delete s.reportingModel;
    s.reconciliation = {
      articleId: '2',
      ready: true,
      actualMinor: '500000',
      reportedMinor: '480000',
      differenceMinor: '20000',
    };
    s.articles[1].amountMinor = '480000';
    const fields = shiftFields(s);
    expect(revenueView(s, fields, true).total).toEqual('800000');
    s.articles[3].includeInTotal = true;
    expect(revenueView(s, fields, true).total).toEqual('850000');
  });
  it('не подменяет пропуск нулём и скрывает предварительный итог при ненадёжном журнале', () => {
    const s = shift(),
      f = shiftFields(s);
    f.articles['1'] = '';
    expect(revenueView(s, f, true).manual).toBeNull();
    f.articles['1'] = '0';
    expect(revenueView(s, f, true).manual).toEqual('0');
    s.receipts.reliable = false;
    expect(revenueView(s, f, true).total).toBeNull();
    expect(revenueView(s, f, false).total).toBeNull();
  });
  it('не округляет копейки и не показывает переполнение как выручку', () => {
    const s = shift(),
      f = shiftFields(s);
    f.articles['1'] = '92233720368547758,07';
    expect(reportAmountMinor(f.articles['1'])).toBe(9223372036854775807n);
    expect(revenueView(s, f, true).total).toBeNull();
    expect(reportAmountMinor('92233720368547758,08')).toBeNull();
    expect(reportAmountMinor('8,006')).toBeNull();
  });
});
