import type { ReactNode } from 'react';
import { ChevronRight, Clock3, ReceiptText } from 'lucide-react';
import type { PeriodReport, ShiftDetail, Shift } from './financialReportValues';
import {
  type InterimFinanceEntry,
  SavedFinanceFields,
} from './InterimFinanceHistory';
import { ClosedAmounts, Pair } from './LeaderCards';
import { dates, money, span, stamp } from './leaderData';

const day = (date: string) => dates(span(date, date));
function Breakdown({
  rows,
  index,
}: {
  rows: InterimFinanceEntry[];
  index: number;
}) {
  const row = rows[index];
  const previous = rows[index - 1];
  const prior = new Set(previous?.corrections?.map((entry) => entry.id));
  const at = Date.parse(row.submittedAt);
  const before = row.previousAt ? Date.parse(row.previousAt) : NaN;
  // Deltas are supplied by the server, including corrections between submissions.
  const linked =
    previous && before === Date.parse(previous.submittedAt) && before <= at;
  return (
    <>
      <Pair name="Внесено вручную" value={money(row.manualRevenueMinor)} />
      <Pair name="Поступления по столам" value={money(row.receiptsMinor)} />
      {linked && (
        <div className="change">
          <small>
            С прошлого отчёта · {stamp(previous.submittedAt, row.timezone)}
          </small>
          <Pair name="Выручка" value={money(row.revenueDeltaMinor, true)} />
          <details>
            <summary>Состав изменения</summary>
            <Pair name="Вручную" value={money(row.manualDeltaMinor, true)} />
            <Pair
              name="По столам"
              value={money(row.receiptsDeltaMinor, true)}
            />
          </details>
        </div>
      )}
      <SavedFinanceFields row={row} prior={prior} />
    </>
  );
}

function History({
  rows,
  closed = false,
}: {
  rows: InterimFinanceEntry[];
  closed?: boolean;
}) {
  const entries = closed ? rows : rows.slice(0, -1);
  if (!entries.length) return null;
  return (
    <details className="history">
      <summary>
        {closed ? 'Промежуточные отчёты' : 'Предыдущие отчёты'} ·{' '}
        {entries.length}
      </summary>
      {entries
        .map((row, index) => (
          <details key={row.id}>
            <summary>
              <span>{stamp(row.submittedAt, row.timezone)}</span>
              <b>{money(row.revenueMinor)}</b>
            </summary>
            <Breakdown rows={rows} index={index} />
          </details>
        ))
        .reverse()}
    </details>
  );
}

function Interim({
  rows,
  date,
}: {
  rows: InterimFinanceEntry[];
  date: string;
}) {
  const last = rows.at(-1);
  if (!last) return null;
  return (
    <section
      className="card ledger-section provisional"
      aria-label="Промежуточный отчёт"
    >
      <div className="between">
        <h2>Открытая смена</h2>
        <span className="flag warn">Предварительно</span>
      </div>
      <small className="hint">
        Ночь {day(date)} · Отчёт от {stamp(last.submittedAt, last.timezone)}
      </small>
      <small className="total-kind">Выручка с начала смены</small>
      <div className="money">{money(last.revenueMinor)}</div>
      <Breakdown rows={rows} index={rows.length - 1} />
      <History rows={rows} />
    </section>
  );
}

function Receipts({ view }: { view: PeriodReport }) {
  const t = view.totals;
  return (
    <details className="receipt-detail">
      <summary>Поступления по столам</summary>
      <Pair name="На закрытии" value={money(t.originalReceiptsMinor)} />
      <Pair name="С учётом поправок" value={money(t.currentReceiptsMinor)} />
      {(t.originalReceiptsKnown < t.closedCount ||
        t.currentReceiptsKnown < t.closedCount) && (
        <small>
          Смены с данными на закрытии · {t.originalReceiptsKnown} из{' '}
          {t.closedCount}. С актуальными данными · {t.currentReceiptsKnown} из{' '}
          {t.closedCount}.
        </small>
      )}
    </details>
  );
}

function ShiftRow({ report, open }: { report: Shift; open: () => void }) {
  const partial = report.currentRevenueMinor === null;
  const date = report.businessDate;
  return (
    <button
      className="shift-jump"
      onClick={open}
      aria-label={'Отчёт смены за ' + date.split('-').reverse().join('.')}
    >
      <span>
        <strong>{day(date)}</strong>
        <small>Посетители по отчёту · {report.people}</small>
      </span>
      <span className="shift-sum">
        <b>{money(report.currentRevenueMinor ?? report.revenueMinor)}</b>
        {partial && <small>На закрытии</small>}
      </span>
      <ChevronRight size={18} aria-hidden />
    </button>
  );
}

export function LeaderPeriod({
  view,
  openShift,
  children,
}: {
  view: PeriodReport;
  openShift: (id: string, timezone: string) => void;
  children: ReactNode;
}) {
  const closed = !!view.totals.closedCount;
  const open = view.openReports?.filter((s) => s.interimReports.length);
  const single = view.from === view.to;
  return (
    <>
      {closed ? (
        <section className="card ledger-section">
          <ClosedAmounts data={view} detail />
          <Receipts view={view} />
        </section>
      ) : (
        !(single && open?.length) && (
          <div className="card period-empty">
            <div className="row">
              <span className="icon">
                <Clock3 size={20} />
              </span>
              <h2>Нет закрытых смен</h2>
            </div>
          </div>
        )
      )}
      {open?.map((s) => (
        <Interim key={s.id} date={s.date} rows={s.interimReports} />
      ))}
      {closed && (
        <section className="card ledger-section">
          <h2 className="row">
            <ReceiptText size={19} />
            Отчёты по сменам
          </h2>
          {view.reports.map((report) => (
            <ShiftRow
              key={report.id}
              report={report}
              open={() => openShift(report.id, view.timezone)}
            />
          ))}
        </section>
      )}
      {children}
    </>
  );
}

export function LeaderShift({
  view,
  timezone,
  children,
}: {
  view: ShiftDetail;
  timezone: string;
  children: ReactNode;
}) {
  const { report: r, people } = view;
  const auto = r.currentRevenueMinor !== undefined;
  const actual = r.currentRevenueMinor;
  const change =
    actual == null
      ? null
      : (BigInt(actual) - BigInt(r.revenueMinor)).toString();
  return (
    <>
      <section className="card ledger-section">
        <div className="between">
          <h2>{auto ? 'Актуальная выручка' : 'Итоговая выручка'}</h2>
          <span className="flag">
            {change && change !== '0' ? 'С поправками' : 'Закрыта'}
          </span>
        </div>
        <small className="hint">
          Ночь {day(r.businessDate)} · Закрыта {stamp(r.closedAt, timezone)}
        </small>
        <div className="money">{money(auto ? actual : r.revenueMinor)}</div>
        {actual === null && (
          <p className="extra">Актуальная выручка неизвестна</p>
        )}
        {auto && (
          <>
            {actual != null && (
              <Pair
                name="Из них поступления по столам"
                value={money(r.currentReceiptsMinor)}
              />
            )}
            <Pair name="Выручка на закрытии" value={money(r.revenueMinor)} />
            <Pair name="Поправки" value={money(change, true)} />
          </>
        )}
      </section>
      <section className="card ledger-section">
        <h2>Поступления по столам</h2>
        {!auto && (
          <small className="hint">
            Отдельная справка. К выручке не прибавляется.
          </small>
        )}
        <Pair name="На закрытии" value={money(r.originalReceiptsMinor)} />
        <Pair name="С учётом поправок" value={money(r.currentReceiptsMinor)} />
        {!!view.articles.length && (
          <>
            <hr />
            <h2>Статьи на закрытии</h2>
            <dl>
              {view.articles.map((a) => (
                <div key={a.id}>
                  <dt>
                    {a.name}
                    <small>
                      {a.includeInTotal
                        ? 'Входит в выручку'
                        : 'Отдельно от выручки'}
                    </small>
                  </dt>
                  <dd>
                    {a.reportSource === 'COUNT'
                      ? a.amountMinor
                      : money(a.amountMinor)}
                  </dd>
                </div>
              ))}
            </dl>
          </>
        )}
      </section>
      <section className="card ledger-section">
        <div className="between">
          <h2>Посетители по отчёту</h2>
          <strong>{r.people}</strong>
        </div>
        <Pair name="Женщины" value={people.women} />
        <Pair name="Мужчины" value={people.men} />
        <Pair name="Отказы" value={people.rejected} />
        {!!view.bracelets.length && (
          <details>
            <summary>Браслеты</summary>
            {view.bracelets.map((b) => (
              <Pair
                key={b.id}
                name={b.name ?? 'Тип браслета неизвестен'}
                value={b.count}
              />
            ))}
          </details>
        )}
        {view.interimReports && <History rows={view.interimReports} closed />}
      </section>
      {children}
    </>
  );
}
