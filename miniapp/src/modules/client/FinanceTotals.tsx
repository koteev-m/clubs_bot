import { ChevronRight, ClipboardCheck } from 'lucide-react';
import {
  closeMessages,
  describeDifference,
  formatMoney,
  journalKnown,
  knownDifference,
  reportStamp,
  revenueView,
  type Shift,
  type ShiftFields,
} from './financeShift';

export function FinanceTotals({
  shift,
  fields,
  dirty,
  pending,
  jump,
}: {
  shift: Shift;
  fields: ShiftFields;
  dirty: boolean;
  pending?: 'sending' | 'unknown';
  jump: (id: string) => void;
}) {
  const automatic = shift.reportingModel === 'AUTOMATIC';
  const report = shift.interimReports?.at(-1);
  const { manual, receipts, total } = revenueView(shift, fields, dirty);
  const fraction =
    total && receipts && BigInt(total) > 0n
      ? Number((10000n * BigInt(receipts)) / BigInt(total)) / 100
      : null;
  const { reportedMinor, actualMinor } = shift.reconciliation;
  const closed = shift.status === 'CLOSED';
  const compare =
    automatic &&
    !closed &&
    !dirty &&
    !pending &&
    report &&
    report.revenueMinor !== total;
  const caption =
    pending === 'unknown'
      ? 'Нет ответа'
      : pending
        ? 'Отправка…'
        : dirty
          ? 'Не отправлено'
          : closed
            ? 'Закрыта'
            : automatic
              ? !report
                ? 'Без отчёта'
                : compare
                  ? 'Сейчас'
                  : 'Отчёт ' + reportStamp(report)
              : shift.reconciliation.ready
                ? 'Сохранено'
                : 'Сверка не готова';
  return (
    <>
      <section className="fin-total" aria-label="Состав выручки">
        <div className="fin-line">
          <strong>
            {dirty
              ? 'Предварительно'
              : automatic
                ? 'Выручка за смену'
                : 'Выручка по отчёту'}
          </strong>
          <span data-pending={pending}>{caption}</span>
        </div>
        <strong className="fin-revenue" data-long={(total?.length ?? 0) > 11}>
          {formatMoney(total)}
        </strong>
        {compare && (
          <div className="fin-last">
            <span>Последний отчёт · {reportStamp(report)}</span>
            <b>{formatMoney(report.revenueMinor)}</b>
          </div>
        )}
        {automatic && fraction !== null && fraction >= 0 && fraction <= 100 && (
          <div className="fin-bar" aria-hidden>
            <span style={{ width: fraction + '%' }} />
          </div>
        )}
        {automatic && (
          <div className="fin-parts">
            <button type="button" onClick={() => jump('fin-journal')}>
              <span>
                Столы · авто <ChevronRight size={14} />
              </span>
              <b>{formatMoney(receipts)}</b>
            </button>
            <button type="button" onClick={() => jump('fin-fields')}>
              <span>
                Вручную <ChevronRight size={14} />
              </span>
              <b>{formatMoney(manual)}</b>
            </button>
          </div>
        )}
      </section>
      {!automatic && (
        <section
          className="fin-match"
          data-diff={shift.reconciliation.differenceMinor !== '0'}
        >
          <b>Ручная сверка · отдельно от выручки</b>
          <div>
            <span>
              По отчёту<b>{formatMoney(reportedMinor)}</b>
            </span>
            <span>
              Журнал столов<b>{formatMoney(actualMinor)}</b>
            </span>
          </div>
          <button type="button" onClick={() => jump('fin-journal')}>
            {pending
              ? 'Дождитесь подтверждения перед сверкой.'
              : dirty
                ? 'Сохраните изменения перед сверкой.'
                : describeDifference(shift.reconciliation)}{' '}
            <ChevronRight size={16} />
          </button>
        </section>
      )}
      {automatic && !journalKnown(shift) && (
        <p className="po-notice">
          {shift.receipts.available
            ? 'Неполный журнал столов.'
            : 'Журнал недоступен.'}{' '}
          {!closed && 'Можно отправить показатели. Закрытие недоступно.'}
        </p>
      )}
      {shift.closeProblems
        ?.filter((key) => key === 'unclassified' || key === 'overflow')
        .map((key) => (
          <p key={key} className="po-notice">
            {closeMessages[key]}
          </p>
        ))}
    </>
  );
}

export function FinanceReview({
  shift,
  article,
}: {
  shift: Shift;
  article?: string | null;
}) {
  const automatic = shift.reportingModel === 'AUTOMATIC';
  const last = shift.interimReports?.at(-1);
  const change = knownDifference(
    shift.revenueMinor,
    last?.revenueMinor ?? null,
  );
  const prior = new Set(last?.corrections.map((x) => x.id));
  return (
    <>
      <h2>
        <ClipboardCheck size={19} aria-hidden />
        Итог перед закрытием
      </h2>
      <dl className="finance-shift-data">
        {automatic && last && (
          <div>
            <dt>Последний отчёт · {reportStamp(last)}</dt>
            <dd>{formatMoney(last.revenueMinor)}</dd>
          </div>
        )}
        <div>
          <dt>{automatic ? 'Текущая выручка' : 'Выручка по отчёту'}</dt>
          <dd>{formatMoney(shift.revenueMinor)}</dd>
        </div>
        {automatic && last && (
          <div>
            <dt>Изменение с отчёта</dt>
            <dd>{change ?? 'Нет данных'}</dd>
          </div>
        )}
        {automatic ? (
          <>
            <div>
              <dt>Ручная выручка</dt>
              <dd>{formatMoney(shift.manualRevenueMinor ?? null)}</dd>
            </div>
            <div>
              <dt>Поступления по столам</dt>
              <dd>{formatMoney(shift.receipts.amountMinor)}</dd>
            </div>
          </>
        ) : (
          <>
            <div>
              <dt>По отчёту · {article}</dt>
              <dd>{formatMoney(shift.reconciliation.reportedMinor)}</dd>
            </div>
            <div>
              <dt>Журнал столов · отдельно</dt>
              <dd>{formatMoney(shift.reconciliation.actualMinor)}</dd>
            </div>
            <div>
              <dt>Расхождение</dt>
              <dd>{describeDifference(shift.reconciliation)}</dd>
            </div>
          </>
        )}
      </dl>
      {shift.receiptCorrections
        ?.filter((row) => !prior.has(row.id))
        .map((row) => (
          <p className="po-notice" key={row.id}>
            Поправка в журнале · {row.reason}
          </p>
        ))}
    </>
  );
}
