import { useState } from 'react';
import { OnboardingError } from './onboarding.api';
import { useRemote } from './onboarding.hooks';
import { RemoteState, Shell } from './OnboardingShared';
import { CreditMethod, PromoterOutcomeMetrics, type PromoterOutcomeReport } from './PromoterAnalytics';
import ReportExportButton from './ReportExportButton';
import './operationalReports.css';

type Query = { period: string; from?: string; to?: string; comparisonClubId?: string; promoterId?: string };
type Metrics = {
  bookings: number;
  cancelledBookings: number;
  noShowBookings: number;
  entrants: number;
  selfBookings: number;
  promoterBookings: number;
  clubBookings: number;
  phoneBookings: number;
  websiteBookings: number;
  unknownBookings: number;
  usedTables: number;
  sessions: number;
  sessionsWithKnownCount: number;
  knownSeatedGuests: number | null;
};
type Night = { id: string; businessDate: string; preliminary: boolean; metrics: Metrics | null };
type Summary = {
  from: string | null;
  to: string | null;
  nights: number;
  verifiedNights: number;
  preliminary: boolean;
  metrics: Metrics | null;
};
type ClubReport = {
  clubId: string;
  clubName: string;
  timezone: string;
  configuredTables: number;
  configuredPlaces: number;
  summary: Summary;
  previousPeriod?: Summary;
  nights: Night[];
};
type Subject = { id: string; name: string };
type SelectedPromoter = { subject: Subject; outcomes: PromoterOutcomeReport };
export type Report = ClubReport & {
  exportVersion?: string;
  promoterOptions?: Subject[];
  promoter?: SelectedPromoter;
  promoterUnavailable?: true;
  comparisonClubs: { id: string; name: string }[];
  comparison?: ClubReport;
  comparisonUnavailable?: true;
};

const totals = [
  ['entrants', 'Отметки прихода'],
  ['bookings', 'Всего броней'],
  ['cancelledBookings', 'Отмены'],
  ['noShowBookings', 'Неявки'],
  ['usedTables', 'Использовано столов'],
  ['sessions', 'Фактические посадки'],
] as const;

const sources = [
  ['selfBookings', 'Самостоятельно в Mini App'],
  ['promoterBookings', 'Через промоутера'],
  ['clubBookings', 'Через клуб'],
  ['phoneBookings', 'По телефону'],
  ['websiteBookings', 'На сайте'],
  ['unknownBookings', 'Источник неизвестен'],
] as const;

const guestPlural = new Intl.PluralRules('ru');
function guestCount(value: number) {
  const unit = { one: 'гость', few: 'гостя', many: 'гостей', other: 'гостя', zero: 'гостей', two: 'гостя' };
  return value + ' ' + unit[guestPlural.select(value)];
}

function dateLabel(value: string) {
  return value.split('-').reverse().join('.');
}

function dates(summary: Summary) {
  if (!summary.from || !summary.to) return null;
  const start = dateLabel(summary.from);
  return summary.from === summary.to ? start : start + ' — ' + dateLabel(summary.to);
}

function Coverage({ summary }: { summary: Summary }) {
  return (
    <div className="operational-coverage">
      {dates(summary) && <p>{dates(summary)}</p>}
      {summary.preliminary && <p>Предварительные данные. Ночь ещё продолжается.</p>}
      {summary.nights === 0 && <p>За выбранный период нет начавшихся операционных ночей.</p>}
      {summary.verifiedNights < summary.nights && (
        <p>Данные получены за {summary.verifiedNights} из {summary.nights} ночей. {summary.verifiedNights > 0
          ? 'Итоги по приходам, броням, столам и посадкам неполные.'
          : 'Итоги по приходам, броням, столам и посадкам недоступны.'}</p>
      )}
    </div>
  );
}

function MetricsView({ metrics, byNight = false }: { metrics: Metrics | null; byNight?: boolean }) {
  if (!metrics) return <p>Показатели недоступны.</p>;
  return (
    <>
      <dl className="operational-counters">
        {totals.map(([key, label]) => (
          <div key={key}>
            <dt>{key === 'usedTables' && !byNight ? 'Использовано столов, сумма по ночам' : label}</dt>
            <dd>{metrics[key]}</dd>
          </div>
        ))}
      </dl>
      <p>
        {metrics.knownSeatedGuests === null
          ? 'Число гостей за столами неизвестно.'
          : 'Учтено ' + guestCount(metrics.knownSeatedGuests) + ' за столами. Число гостей указано в ' +
            metrics.sessionsWithKnownCount + ' из ' + metrics.sessions + ' посадок.'}
      </p>
      <details className="operational-details">
        <summary>Брони по источникам</summary>
        <dl className="operational-sources">
          {sources.map(([key, label]) => (
            <div key={key}><dt>{label}</dt><dd>{metrics[key]}</dd></div>
          ))}
        </dl>
      </details>
    </>
  );
}

function Comparison({ label, baseline, other }: { label: string; baseline: Summary; other: Summary }) {
  return (
    <div className="operational-comparison">
      <h4>{label}</h4>
      <Coverage summary={other} />
      <dl className="operational-sources">
        {totals.map(([key, name]) => (
          <div key={key}>
            <dt>{key === 'usedTables' ? 'Использовано столов, сумма по ночам' : name}</dt>
            <dd>{baseline.metrics?.[key] ?? '—'} / {other.metrics?.[key] ?? '—'}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function ClubResults({ report }: { report: ClubReport }) {
  return (
    <section className="po-card ob-card operational-report">
      <h3>{report.clubName}</h3>
      <p>Часовой пояс {report.timezone}</p>
      <Coverage summary={report.summary} />
      <MetricsView metrics={report.summary.metrics} />
      {report.summary.metrics && <p>Один стол, использованный в разные ночи, учитывается в каждой из них.</p>}
      <details className="operational-details">
        <summary>Текущая конфигурация клуба</summary>
        <p>Столов {report.configuredTables} · мест за столами {report.configuredPlaces}</p>
      </details>
      {report.nights.length > 0 && (
        <div className="operational-nights">
          <h4>По операционным ночам</h4>
          {report.nights.map(({ id, businessDate, preliminary, metrics }) => (
            <details className="operational-details" key={id}>
              <summary>
                {dateLabel(businessDate)}
                {metrics === null ? ' · нет данных' : ' · приходов ' + metrics.entrants}
                {preliminary && ' · предварительно'}
              </summary>
              {metrics === null ? <p>Связь ночи с операционным источником не подтверждена.</p> :
                <MetricsView metrics={metrics} byNight />}
            </details>
          ))}
        </div>
      )}
    </section>
  );
}

function PromoterResults({ subject, outcomes }: SelectedPromoter) {
  return (
    <section className="po-card ob-card operational-report" aria-label="Результаты промоутера">
      <h3>{subject.name}</h3>
      <p className="po-muted">Промоутер №{subject.id} · Только начавшиеся ночи</p>
      {outcomes.from && outcomes.to && <p>{dateLabel(outcomes.from)} — {dateLabel(outcomes.to)}</p>}
      {outcomes.partial && outcomes.totals && <p>Итоги промоутера неполные. Для части ночей нет данных.</p>}
      {outcomes.nights.some((night) => night.preliminary && night.metrics) && <p>Включает предварительные данные.</p>}
      {outcomes.totals ? <PromoterOutcomeMetrics metrics={outcomes.totals} bookingTitle="Бронирования промоутера" /> : <p>Показатели промоутера недоступны.</p>}
      <details className="operational-details">
        <summary>Как считаем</summary>
        <CreditMethod />
      </details>
      {outcomes.nights.length > 0 && <h4>Результаты по ночам</h4>}
      {outcomes.nights.map((night) => (
        <details className="operational-details" key={night.id}>
          <summary>{dateLabel(night.date)}{night.preliminary && ' · предварительно'}</summary>
          {night.metrics ? <PromoterOutcomeMetrics metrics={night.metrics} bookingTitle="Бронирования промоутера" /> : <p>Данные ночи недоступны.</p>}
        </details>
      ))}
    </section>
  );
}

export function OperationalReportPanel({ id, credential, initial }: { id: string; credential: string; initial?: Query }) {
  const [period, setPeriod] = useState(initial?.period ?? 'current');
  const [from, setFrom] = useState(initial?.from ?? '');
  const [to, setTo] = useState(initial?.to ?? '');
  const [comparisonClubId, setComparisonClubId] = useState('');
  const [promoterId, setPromoterId] = useState('');
  const [invalidated, setInvalidated] = useState(false);
  const [query, setQuery] = useState<Query>(initial ?? { period: 'current' });
  const remote = useRemote<Report>(credential, '/api/client/clubs/' + id + '/operations/reports', query, {
    onSuccess: (data) => {
      if (data.clubId !== id || !Array.isArray(data.nights) || !data.summary ||
          !Array.isArray(data.comparisonClubs) ||
          (data.comparisonUnavailable
            ? !query.comparisonClubId || !!data.comparison
            : data.comparison?.clubId !== query.comparisonClubId) ||
          (data.promoterUnavailable
            ? !query.promoterId || !!data.promoter
            : data.promoter?.subject.id !== query.promoterId)) {
        throw new OnboardingError(502, 'invalid_response');
      }
      if (data.comparisonUnavailable) setComparisonClubId('');
      if (data.promoterUnavailable) setPromoterId('');
    },
  });
  const report = remote.data;
  return (
    <section className="operational-panel" aria-label="Операционные показатели">
      <form className="po-card ob-card cm-preparation operational-report" onSubmit={(event) => {
        event.preventDefault();
        setInvalidated(false);
        setQuery({
          period,
          ...(period === 'range' ? { from, to } : {}),
          ...(comparisonClubId ? { comparisonClubId } : {}),
          ...(promoterId ? { promoterId } : {}),
        });
      }}>
        <h2>Операционные показатели</h2>
        <p>Приходы считаются по отметкам входа. Полная посещаемость по ним неизвестна. Столы и посадки считаются по журналу посадок.</p>
        {!initial&&<><label>Период <select value={period} onChange={(event) => setPeriod(event.target.value)}>
          <option value="current">Текущая ночь</option>
          <option value="previous">Предыдущая ночь</option>
          <option value="week">7 дней</option>
          <option value="month">Этот месяц</option>
          <option value="range">Выбранный диапазон</option>
        </select></label>
        {period === 'range' && <>
          <label>Начальная дата <input type="date" required value={from} onChange={(event) => setFrom(event.target.value)} /></label>
          <label>Конечная дата <input type="date" required value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} /></label>
        </>}
        </>}
        {!!report?.comparisonClubs.length && (
          <label>Клуб для сравнения <select value={comparisonClubId} onChange={(event) => setComparisonClubId(event.target.value)}>
            <option value="">Без сравнения клубов</option>
            {report.comparisonClubs.map((club) => <option key={club.id} value={club.id}>{club.name}</option>)}
          </select></label>
        )}
        {!!report?.promoterOptions?.length && (
          <label>Промоутер <select value={promoterId} onChange={(event) => setPromoterId(event.target.value)}>
            <option value="">Все операционные показатели</option>
            {report.promoterOptions.map((subject) => <option key={subject.id} value={subject.id}>{subject.name} · №{subject.id}</option>)}
          </select></label>
        )}
        <button className="po-primary" type="submit" disabled={remote.loading}>Показать</button>
      </form>
      <RemoteState {...remote} />
      {invalidated && report?.promoter && <p role="status">
        Данные или доступ изменились. Проверьте обновлённый отчёт перед выгрузкой.
      </p>}
      {report && (
        <>
          {report.comparisonUnavailable && <p role="status">Клуб для сравнения недоступен.</p>}
          {report.promoterUnavailable && <p role="status">Результаты выбранного промоутера недоступны.</p>}
          {!report.comparisonUnavailable && !report.promoterUnavailable && (
            <ReportExportButton credential={credential} path={'/api/client/clubs/' + id + '/operations/reports/export'}
              filters={query} version={report.exportVersion} filename={'operations-' + id + '.csv'}
              onInvalidated={report.promoter ? () => { setInvalidated(true); remote.refresh(); } : undefined}
              refresh={remote.refresh} description="В CSV войдут операционные ночи, статусы данных и выбранные сравнения." />
          )}
          <ClubResults report={report} />
          {report.promoter && <PromoterResults {...report.promoter} />}
          {(report.previousPeriod || report.comparison) && (
            <section className="po-card ob-card operational-report">
              <h3>Сравнение</h3>
              <p>Значения показаны в порядке «выбранный период / сравнение». Прочерк означает, что показатель недоступен.</p>
              {report.previousPeriod && <Comparison label="Предшествующий период" baseline={report.summary} other={report.previousPeriod} />}
              {report.comparison && <Comparison label={report.comparison.clubName} baseline={report.summary} other={report.comparison.summary} />}
            </section>
          )}
          {report.comparison && <ClubResults report={report.comparison} />}
        </>
      )}
    </section>
  );
}

export default function ClubOperatingReports({ id, credential, back }: { id: string; credential: string; back: () => void }) {
  return (
    <Shell title="Клубная отчётность" back={back} backLabel="Назад к клубу">
      <OperationalReportPanel key={id} id={id} credential={credential} />
    </Shell>
  );
}
