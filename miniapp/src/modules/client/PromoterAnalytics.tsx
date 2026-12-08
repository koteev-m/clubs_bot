import { useState } from 'react';
import { nightHours } from '../guest-cabinet/guest-format';
import { RemoteState, Shell } from './OnboardingShared';
import { useRemote } from './onboarding.hooks';

const periods = [
  ['current', 'Текущая ночь'],
  ['previous', 'Предыдущая ночь'],
  ['week', 'Последние 7 дней'],
  ['month', 'Текущий месяц'],
  ['range', 'Выбранный диапазон'],
] as const;

const bookingStatuses = [
  ['BOOKED', 'Забронированы'],
  ['CONFIRMED', 'Подтверждены'],
  ['SEATED', 'Брони с посадкой'],
  ['CANCELLED', 'Отменены'],
  ['NO_SHOW', 'Неявки'],
] as const;

type Period = typeof periods[number][0];
type Metrics = {
  manual?: number;
  registrations?: number;
  personal: number;
  arrivals: number;
  bookings?: Record<typeof bookingStatuses[number][0], number>;
};
export type PromoterOutcomeReport = {
  timezone: string;
  from: string | null;
  to: string | null;
  partial: boolean;
  totals: Metrics | null;
  nights: { id: string; date: string; start: string; end: string; preliminary: boolean; metrics: Metrics | null }[];
};

export function PromoterAnalytics({ credential, club, clubName, leave }: {
  credential: string; club: string; clubName: string; leave: () => void;
}) {
  const [period, setPeriod] = useState<Period>('current');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [range, setRange] = useState<{ from: string; to: string }>();
  const request = period === 'range' ? { period, ...range } : { period };
  const remote = useRemote<PromoterOutcomeReport>(credential, period !== 'range' || range
    ? '/api/client/clubs/' + club + '/promoter/analytics' : null,
  request, { retainOnFailure: true, retainOnForeground: true });
  const data = remote.data;

  return <Shell title="Моя статистика" subtitle={clubName} back={leave}>
    <div className="promoter-workspace">
      <section className="po-card ob-card promoter-form">
        <label className="ob-field"><span>Период</span>
          <select value={period} onChange={(event) => setPeriod(event.target.value as Period)}>
            {periods.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {period === 'range' && <form className="promoter-analytics-range" onSubmit={(event) => {
          event.preventDefault();
          if (from && to && from <= to) setRange({ from, to });
        }}>
          <label className="ob-field"><span>С даты</span>
            <input type="date" required value={from} onChange={(event) => setFrom(event.target.value)} />
          </label>
          <label className="ob-field"><span>По дату</span>
            <input type="date" required min={from || undefined} value={to} onChange={(event) => setTo(event.target.value)} />
          </label>
          <p>До 93 операционных дат включительно.</p>
          <button className="po-primary promoter-analytics-submit">Показать</button>
        </form>}
        {data?.from && data.to && <p>{dateLabel(data.from)} — {dateLabel(data.to)}</p>}
      </section>
      <RemoteState {...remote} />
      {data && <>
        {data.totals && <section className="po-card ob-card">
          <h2>Итого{data.partial ? ' по доступным ночам' : ''}</h2>
          {data.nights.some((night) => night.preliminary && night.metrics) && <p>Включает предварительные данные.</p>}
          <PromoterOutcomeMetrics metrics={data.totals} />
        </section>}
        {data.nights.length === 0 && <p className="po-notice">За выбранный период нет операционных ночей.</p>}
        {data.partial && <p className="po-notice">{data.totals
          ? 'Для части ночей нет подтверждённых данных.' : 'Данные по выбранным ночам недоступны.'}</p>}
        {data.nights.length > 0 && <section className="po-card ob-card">
          <h2>По операционным ночам</h2>
          {data.nights.map((night) => <details className="promoter-analytics-night" key={night.id}>
            <summary>
              <strong>{dateLabel(night.date)}</strong>
              {night.preliminary && <span> · Предварительно</span>}
            </summary>
            <p>{nightHours({ startsAt: night.start, endsAt: night.end, timezone: data.timezone })}</p>
            {night.metrics ? <PromoterOutcomeMetrics metrics={night.metrics} /> : <p>Данные недоступны.</p>}
          </details>)}
        </section>}
        <section className="po-card ob-card">
          <h2>Как считаем</h2>
          <p>Самостоятельные записи и принятые персональные приглашения — разные способы записи.
            Первое подтверждение учитывается один раз за операционную ночь.</p>
          <p>Приходы считаются по действующим отметкам для ваших записей и приглашений в пределах доступных прав.
            Отсутствие отметки не означает отказ во входе.</p>
          <p>Бронирования учитываются отдельно по текущему статусу.</p>
        </section>
      </>}
    </div>
  </Shell>;
}

export function PromoterOutcomeMetrics({ metrics, bookingTitle = 'Мои бронирования' }: { metrics: Metrics; bookingTitle?: string }) {
  return <>
    <dl className="promoter-analytics-metrics">
      {metrics.manual !== undefined && <Metric label="Добавлено вручную" value={metrics.manual} />}
      {metrics.registrations !== undefined && <Metric label="Записались по ссылке" value={metrics.registrations} />}
      <Metric label="Приняли персональное приглашение" value={metrics.personal} />
      <Metric label="Приходы гостей" value={metrics.arrivals} />
    </dl>
    {metrics.bookings && <>
      <h3>{bookingTitle}</h3>
      <dl className="promoter-analytics-metrics">
        <Metric label="Всего" value={Object.values(metrics.bookings).reduce((total, count) => total + count, 0)} />
        {bookingStatuses.map(([status, label]) => <Metric key={status} label={label} value={metrics.bookings![status]} />)}
      </dl>
    </>}
  </>;
}

function Metric({ label, value }: { label: string; value: number }) {
  return <div><dt>{label}</dt><dd>{value}</dd></div>;
}

function dateLabel(date: string) {
  return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(date + 'T00:00:00Z'));
}
