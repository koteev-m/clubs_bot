import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { isFinancialReportDenial, OnboardingError } from './onboarding.api';
import { useRemote } from './onboarding.hooks';
import { RemoteState } from './OnboardingShared';
import ReportExportButton from './ReportExportButton';
import InterimFinanceHistory from './InterimFinanceHistory';
import { LeaderPeriod, LeaderShift } from './LeaderFinance';
import { checkFinances } from './leaderData';
import {
  validAmounts,
  validShift,
  count,
  minor,
  date,
  type ShiftDetail,
  type Amounts,
  type Shift,
  type PeriodReport,
} from './financialReportValues';
export type { PeriodReport } from './financialReportValues';
import './financial-period-reports.css';

type Period = 'week' | 'month' | 'range';
type Query = { period: Period; from?: string; to?: string };
const options: { period: Period; label: string }[] = [
  { period: 'week', label: '7 дней' },
  { period: 'month', label: 'Этот месяц' },
  { period: 'range', label: 'Свой период' },
];
const money = new Intl.NumberFormat('ru-RU', {
  style: 'currency',
  currency: 'RUB',
});
const displayDate = (value: string) => value.split('-').reverse().join('.');

function formatMinor(value: string | null) {
  if (value === null) return 'Нет данных';
  const amount = BigInt(value);
  return money
    .formatToParts(amount / 100n)
    .map((part) =>
      part.type === 'fraction'
        ? String(amount % 100n).padStart(2, '0')
        : part.value,
    )
    .join('');
}

function ReceiptTotals({ amounts }: { amounts: Amounts }) {
  return (
    <dl className="period-finance-values">
      <div>
        <dt>На закрытии</dt>
        <dd>{formatMinor(amounts.originalReceiptsMinor)}</dd>
      </div>
      <div>
        <dt>С учётом поправок</dt>
        <dd>{formatMinor(amounts.currentReceiptsMinor)}</dd>
      </div>
    </dl>
  );
}

export default function FinancialPeriodReports({
  credential,
  clubId,
  initial,
  openShift,
  expectedZone,
  onAvailability,
}: {
  credential: string;
  clubId: string;
  initial?: Query;
  expectedZone?: string;
  onAvailability?: (allowed: boolean) => void;
  openShift?: (id: string, timezone: string) => void;
}) {
  const [period, setPeriod] = useState<Period>(initial?.period ?? 'week');
  const [from, setFrom] = useState(initial?.from ?? '');
  const [to, setTo] = useState(initial?.to ?? '');
  const [query, setQuery] = useState<Query>(initial ?? { period: 'week' });
  const [selected, setSelected] = useState<Shift>();
  const path = '/api/client/clubs/' + clubId + '/operations/financial-reports';
  const remote = useRemote<PeriodReport>(credential, path, query, {
    onError: (error) => {
      if (isFinancialReportDenial(error, path)) onAvailability?.(false);
    },
    onSuccess: (view) => {
      if (
        initial &&
        openShift &&
        query.period === 'range' &&
        query.from &&
        query.to
      ) {
        checkFinances(
          view,
          clubId,
          { period: 'range', from: query.from, to: query.to },
          expectedZone ?? view.timezone,
        );
        onAvailability?.(true);
        return;
      }
      if (
        view.clubId !== clubId ||
        (query.period === 'range' &&
          (view.from !== query.from || view.to !== query.to)) ||
        !date(view.from) ||
        !date(view.to) ||
        !validAmounts(view.totals) ||
        !count(view.totals.closedCount) ||
        !count(view.totals.originalReceiptsKnown) ||
        !count(view.totals.currentReceiptsKnown) ||
        !Array.isArray(view.reports) ||
        view.reports.length !== view.totals.closedCount ||
        !view.reports.every(validShift)
      ) {
        throw new OnboardingError(503, 'invalid_response');
      }
    },
  });

  if (isFinancialReportDenial(remote.error, path)) {
    return (
      <p className="po-notice" role="status">
        Для просмотра финансовых отчётов нужно разрешение клуба.
      </p>
    );
  }
  if (selected && remote.data?.reports.some(({ id }) => id === selected.id)) {
    return (
      <ClosedShiftDetail
        credential={credential}
        clubId={clubId}
        path={path + '/' + selected.id}
        reportId={selected.id}
        timezone={remote.data.timezone}
        onBack={() => setSelected(undefined)}
      />
    );
  }
  const view = remote.data;
  const totals = view?.totals;
  if (initial && openShift) {
    return (
      <section aria-label="Финансовые показатели" className="ledger">
        <RemoteState {...remote} />
        {view && !remote.error && !remote.stale && !remote.revalidating && (
          <LeaderPeriod view={view} openShift={openShift}>
            <ReportExportButton
              credential={credential}
              path={path + '/export'}
              filters={query}
              version={view.exportVersion}
              filename={'finance-period-' + clubId + '.csv'}
              refresh={remote.refresh}
              description="В CSV войдут итоги закрытых смен и отдельные промежуточные срезы открытых смен."
            />
          </LeaderPeriod>
        )}
      </section>
    );
  }
  return (
    <section
      className="po-card ob-card period-finance"
      aria-label="Финансовые показатели"
    >
      <h2>Финансовые показатели</h2>
      {!initial && (
        <>
          <div
            className="period-finance-options"
            role="group"
            aria-label="Период"
          >
            {options.map(({ period: option, label }) => (
              <button
                key={option}
                type="button"
                className="ob-button"
                aria-pressed={period === option}
                onClick={() => {
                  setSelected(undefined);
                  setPeriod(option);
                  if (option !== 'range') setQuery({ period: option });
                  else if (!from && !to && view) {
                    setFrom(view.from);
                    setTo(view.to);
                  }
                }}
              >
                {label}
              </button>
            ))}
          </div>
          {period === 'range' && (
            <form
              className="period-finance-range"
              onSubmit={(event) => {
                event.preventDefault();
                setSelected(undefined);
                setQuery({ period, from, to });
              }}
            >
              <label>
                С даты{' '}
                <input
                  type="date"
                  required
                  value={from}
                  max={to || undefined}
                  onChange={(event) => setFrom(event.target.value)}
                />
              </label>
              <label>
                По дату{' '}
                <input
                  type="date"
                  required
                  value={to}
                  min={from || undefined}
                  onChange={(event) => setTo(event.target.value)}
                />
              </label>
              <p className="po-muted">До 93 дней включительно.</p>
              <button className="po-primary" type="submit">
                Показать
              </button>
            </form>
          )}
        </>
      )}
      {query.period === period && (
        <>
          <RemoteState {...remote} />
          {view && totals && (
            <>
              <p className="po-muted">
                {displayDate(view.from)} – {displayDate(view.to)}
              </p>
              <ReportExportButton
                credential={credential}
                path={path + '/export'}
                filters={query}
                version={view.exportVersion}
                filename={'finance-period-' + clubId + '.csv'}
                refresh={remote.refresh}
                description="В CSV войдут итоги закрытых смен и отдельные промежуточные срезы открытых смен."
              />
              {!!view.openReports?.length && (
                <div className="period-finance-block">
                  <h3>Открытые смены</h3>
                  {view.openReports.map((open) => (
                    <details key={open.id}>
                      <summary>Смена {displayDate(open.date)}</summary>
                      <InterimFinanceHistory rows={open.interimReports} />
                    </details>
                  ))}
                </div>
              )}
              {totals.closedCount === 0 ? (
                <p>За этот период закрытых смен нет.</p>
              ) : (
                <>
                  <dl className="period-finance-overview">
                    <div>
                      <dt>Закрытые смены</dt>
                      <dd>{totals.closedCount}</dd>
                    </div>
                    <div>
                      <dt>Посетители по отчётам</dt>
                      <dd>{totals.people}</dd>
                    </div>
                    <div>
                      <dt>
                        {totals.currentRevenueMinor === undefined
                          ? 'Итоговая выручка'
                          : 'Выручка на закрытии'}
                      </dt>
                      <dd>{formatMinor(totals.revenueMinor)}</dd>
                    </div>
                    {totals.currentRevenueMinor !== undefined && (
                      <div>
                        <dt>Выручка с учётом поправок</dt>
                        <dd>{formatMinor(totals.currentRevenueMinor)}</dd>
                      </div>
                    )}
                  </dl>
                  <div className="period-finance-block">
                    <h3>Фактические поступления по столам</h3>
                    <ReceiptTotals amounts={totals} />
                    {(totals.originalReceiptsKnown < totals.closedCount ||
                      totals.currentReceiptsKnown < totals.closedCount) && (
                      <p className="po-muted">
                        Данные на закрытии есть для{' '}
                        {totals.originalReceiptsKnown} из {totals.closedCount}{' '}
                        смен, актуальные — для {totals.currentReceiptsKnown} из{' '}
                        {totals.closedCount}.
                      </p>
                    )}
                  </div>
                  <div className="period-finance-block">
                    <h3>Закрытые смены</h3>
                    <ul className="period-finance-shifts">
                      {view.reports.map((report) => (
                        <li key={report.id}>
                          <button
                            type="button"
                            className="ob-button"
                            onClick={() =>
                              openShift
                                ? openShift(report.id, view.timezone)
                                : setSelected(report)
                            }
                            aria-label={
                              'Отчёт смены за ' +
                              displayDate(report.businessDate)
                            }
                          >
                            <span>
                              {displayDate(report.businessDate)}
                              <small>{report.people} посет. по отчёту</small>
                            </span>
                            <strong>{formatMinor(report.revenueMinor)}</strong>
                            <ChevronRight size={16} aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                </>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}

export function ClosedShiftDetail({
  fromNotice,
  embedded,
  credential,
  clubId,
  path,
  reportId,
  timezone,
  onBack,
}: {
  credential: string;
  clubId: string;
  path: string;
  fromNotice?: boolean;
  embedded?: boolean;
  reportId: string;
  timezone: string;
  onBack: () => void;
}) {
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    back.current?.focus({ preventScroll: true });
    back.current?.scrollIntoView?.({ block: 'nearest' });
  }, [reportId]);
  const remote = useRemote<ShiftDetail>(credential, path, undefined, {
    onSuccess: (view) => {
      if (
        view.clubId !== clubId ||
        !validShift(view.report) ||
        view.report.id !== reportId ||
        !view.people ||
        !Object.values(view.people).every(count) ||
        !Array.isArray(view.articles) ||
        !view.articles.every(
          (article) =>
            typeof article.name === 'string' && minor(article.amountMinor),
        ) ||
        !Array.isArray(view.bracelets) ||
        !view.bracelets.every((bracelet) => count(bracelet.count))
      ) {
        throw new OnboardingError(503, 'invalid_response');
      }
    },
  });
  const view =
    remote.error || remote.stale || remote.revalidating
      ? undefined
      : remote.data;
  if (embedded) {
    return (
      <section aria-label="Детализация закрытой смены" className="ledger">
        {isFinancialReportDenial(remote.error, path) ? (
          <p className="po-notice">Отчёт недоступен для текущего назначения.</p>
        ) : (
          <RemoteState {...remote} />
        )}
        {view && (
          <LeaderShift view={view} timezone={timezone}>
            <ReportExportButton
              credential={credential}
              path={path + '/export'}
              version={view.exportVersion}
              filename={'finance-shift-' + clubId + '.csv'}
              refresh={remote.refresh}
              description="В CSV войдут исходные итоги, актуальные суммы, статьи и накопительные срезы смены."
            />
          </LeaderShift>
        )}
      </section>
    );
  }
  return (
    <section
      className="po-card ob-card period-finance"
      aria-label="Детализация закрытой смены"
    >
      {!fromNotice && (
        <button
          ref={back}
          type="button"
          className="ob-button period-finance-back"
          onClick={onBack}
        >
          <ArrowLeft size={18} aria-hidden="true" /> К итогам периода
        </button>
      )}
      {isFinancialReportDenial(remote.error, path) ? (
        <p className="po-notice">Отчёт недоступен для текущего назначения.</p>
      ) : (
        <RemoteState {...remote} />
      )}
      {view && (
        <>
          <h2>Смена {displayDate(view.report.businessDate)}</h2>
          <ReportExportButton
            credential={credential}
            path={path + '/export'}
            version={view.exportVersion}
            filename={'finance-shift-' + clubId + '.csv'}
            refresh={remote.refresh}
            description="В CSV войдут исходные итоги, актуальные суммы, статьи и накопительные срезы смены."
          />
          <p className="po-muted">
            Закрыта{' '}
            {new Intl.DateTimeFormat('ru-RU', {
              timeZone: timezone,
              dateStyle: 'short',
              timeStyle: 'short',
            }).format(Date.parse(view.report.closedAt))}
          </p>
          <dl className="period-finance-values">
            <div>
              <dt>
                {view.report.currentRevenueMinor === undefined
                  ? 'Итоговая выручка'
                  : 'Выручка на закрытии'}
              </dt>
              <dd>{formatMinor(view.report.revenueMinor)}</dd>
            </div>
            {view.report.currentRevenueMinor !== undefined && (
              <div>
                <dt>Выручка с учётом поправок</dt>
                <dd>{formatMinor(view.report.currentRevenueMinor)}</dd>
              </div>
            )}
            <div>
              <dt>Женщины</dt>
              <dd>{view.people.women}</dd>
            </div>
            <div>
              <dt>Мужчины</dt>
              <dd>{view.people.men}</dd>
            </div>
            <div>
              <dt>Отказы</dt>
              <dd>{view.people.rejected}</dd>
            </div>
          </dl>
          <div className="period-finance-block">
            <h3>Фактические поступления по столам</h3>
            <ReceiptTotals amounts={view.report} />
          </div>
          {view.articles.length > 0 && (
            <div className="period-finance-block">
              <h3>Статьи отчёта</h3>
              <dl className="period-finance-values">
                {view.articles.map((article) => (
                  <div key={article.id}>
                    <dt>
                      {article.name}
                      <small>
                        {article.includeInTotal
                          ? 'Входит в выручку'
                          : 'Отдельно от выручки'}
                      </small>
                    </dt>
                    <dd>
                      {article.reportSource === 'COUNT'
                        ? article.amountMinor
                        : formatMinor(article.amountMinor)}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
          {view.interimReports && (
            <InterimFinanceHistory rows={view.interimReports} />
          )}
          {view.bracelets.length > 0 && (
            <div className="period-finance-block">
              <h3>Браслеты</h3>
              <dl className="period-finance-values">
                {view.bracelets.map((bracelet) => (
                  <div key={bracelet.id}>
                    <dt>{bracelet.name ?? 'Тип браслета неизвестен'}</dt>
                    <dd>{bracelet.count}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
        </>
      )}
    </section>
  );
}
