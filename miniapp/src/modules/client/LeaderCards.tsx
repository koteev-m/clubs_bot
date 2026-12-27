import { type ReactNode, useState } from 'react';
import {
  ArrowUpRight,
  ChevronRight,
  Clock3,
  CloudOff,
  ReceiptText,
  type LucideIcon,
  Info,
  CalendarDays,
  Check,
  ChevronDown,
} from 'lucide-react';
import type { Club } from './onboarding.types';
import type { Report } from './ClubOperatingReports';
import type { PeriodReport } from './FinancialPeriodReports';
import {
  type Period,
  type Range,
  dates,
  money,
  figures,
  span,
  stamp,
  periodNames,
  validRange,
  count,
} from './leaderData';

export function Row({
  icon: Icon,
  title,
  hint,
  onClick,
  selected,
  disabled,
}: {
  icon: LucideIcon;
  title: string;
  hint?: string;
  onClick: () => void;
  selected?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className={'item' + (selected ? ' on' : '')}
      onClick={onClick}
      disabled={disabled}
    >
      <span className="icon">
        <Icon size={20} />
      </span>
      <span className="copy">
        <strong>{title}</strong>
        {hint && <small>{hint}</small>}
      </span>
      {selected ? <Check size={18} /> : <ChevronRight size={18} />}
    </button>
  );
}
export function Orbit() {
  return (
    <svg
      className="orbit"
      viewBox="0 0 310 254"
      fill="none"
      stroke="#b2e59d"
      strokeWidth=".85"
      aria-hidden
    >
      {Array.from({ length: 18 }, (_, i) => (
        <ellipse
          key={i}
          cx="157"
          cy="128"
          rx={50 + i * 5.3}
          ry={19 + i * 4.6}
          transform={'rotate(' + i * 2 + ' 157 128)'}
        />
      ))}
    </svg>
  );
}
export function LinkRow({
  children,
  open,
}: {
  children: ReactNode;
  open: () => void;
}) {
  return (
    <button type="button" className="navline" onClick={open}>
      {children}
      <ChevronRight size={17} />
    </button>
  );
}
export function Hint({ children }: { children: ReactNode }) {
  return (
    <div className="info">
      <Info size={16} />
      <span>{children}</span>
    </div>
  );
}
export function Pair({ name, value }: { name: string; value: ReactNode }) {
  return (
    <div className="pair">
      <span>{name}</span>
      <b>{value}</b>
    </div>
  );
}
export function Empty({
  title,
  children,
  retry,
}: {
  title: string;
  children?: ReactNode;
  retry?: () => void;
}) {
  return (
    <section className="card blank">
      <div className="row">
        <span className="icon">{retry ? <CloudOff /> : <Clock3 />}</span>
        <h2>{title}</h2>
      </div>
      {children && <p>{children}</p>}
      {retry && <LinkRow open={retry}>Повторить загрузку</LinkRow>}
    </section>
  );
}
export function PeriodChooser({
  value,
  range,
  network,
  interval,
  set,
}: {
  value: Period;
  range?: Range;
  network: boolean;
  interval?: string;
  set: (value: Period) => void;
}) {
  const [custom, show] = useState(value.period === 'range');
  const [from, start] = useState(range?.from ?? ''),
    [to, end] = useState(range?.to ?? '');
  return (
    <>
      <div className="card">
        {(['current', 'previous', 'week', 'month', 'range'] as const)
          .filter((p) => !network || !['current', 'previous'].includes(p))
          .map((p) => (
            <button
              type="button"
              key={p}
              aria-label={periodNames[p]}
              className={'pick' + (value.period === p ? ' on' : '')}
              onClick={() => (p === 'range' ? show(true) : set({ period: p }))}
            >
              <span>
                {periodNames[p]}
                {value.period === p && range && (
                  <small>{interval ?? dates(range, true)}</small>
                )}
              </span>
              {p === 'range' ? (
                <ChevronDown size={18} />
              ) : value.period === p ? (
                <Check size={18} />
              ) : null}
            </button>
          ))}
      </div>
      {custom && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (validRange(from, to)) set(span(from, to));
          }}
        >
          <div className="datefields">
            <label>
              С
              <input
                type="date"
                required
                value={from}
                onChange={(e) => start(e.target.value)}
              />
            </label>
            <label>
              По
              <input
                type="date"
                required
                min={from}
                value={to}
                onChange={(e) => end(e.target.value)}
              />
            </label>
          </div>
          <small>
            {from && to && !validRange(from, to)
              ? 'Проверьте порядок и длину периода. '
              : ''}
            До 93 дней, включая обе даты.
          </small>
          <button className="button" disabled={!validRange(from, to)}>
            Показать
          </button>
        </form>
      )}
      <Hint>
        {network
          ? 'Одинаковые даты по местному времени каждого клуба.'
          : 'Ночь относится к дате по календарю клуба.'}
      </Hint>
    </>
  );
}
export function nightCount(n: number) {
  const rule = new Intl.PluralRules('ru').select(n);
  return (
    n + ' ' + (rule === 'one' ? 'ночь' : rule === 'few' ? 'ночи' : 'ночей')
  );
}
export function NightCard({
  report,
  range,
  city,
  open,
  night,
  interval,
}: {
  interval?: string;
  report: Report;
  range: Range;
  city: string;
  open: () => void;
  night: boolean;
}) {
  const s = report.summary,
    metrics = s.metrics;
  const values = [metrics?.entrants, metrics?.bookings, metrics?.sessions];
  return (
    <section className="hero">
      <Orbit />
      <div className="between">
        <h2>Работа клуба</h2>
        <span className="live">
          {s.preliminary
            ? night
              ? 'Идёт ночь'
              : 'Предварительно'
            : night
              ? 'Ночь завершена'
              : nightCount(s.nights)}
        </span>
      </div>
      <div className="stamp">
        {interval ?? dates(range, true)} · {city}
      </div>
      <div className="numbers">
        {['Отметки входа', 'Всего броней', 'Посадки'].map((label, i) => (
          <div key={label}>
            <strong>{count(values[i]) ? values[i] : '—'}</strong>
            <span>{label}</span>
          </div>
        ))}
      </div>
      {(!metrics || s.verifiedNights !== s.nights) && (
        <p className="coverage">
          Ночей с данными: {s.verifiedNights} из {s.nights}
        </p>
      )}
      <button className="between cut" onClick={open}>
        Операционный отчёт
        <ArrowUpRight size={18} />
      </button>
    </section>
  );
}
export function shiftCount(n: number) {
  const rule = new Intl.PluralRules('ru').select(n);
  return (
    n + ' ' + (rule === 'one' ? 'смена' : rule === 'few' ? 'смены' : 'смен')
  );
}

export function ClosedAmounts({
  data,
  detail = false,
}: {
  data: PeriodReport;
  detail?: boolean;
}) {
  const t = data.totals,
    f = figures(data),
    changed = !!f.delta && f.delta !== '0';
  const multiple = data.from !== data.to;
  const one = data.reports.length === 1 ? data.reports[0] : undefined;
  return (
    <>
      <div className="between">
        <h2>
          {multiple
            ? 'Закрытые смены'
            : !f.known
              ? 'Выручка на закрытии'
              : changed
                ? 'Актуальная выручка'
                : 'Выручка'}
        </h2>
        <span className="flag">
          {multiple
            ? shiftCount(t.closedCount)
            : changed
              ? 'С поправками'
              : 'Закрыто смен: ' + t.closedCount}
        </span>
      </div>
      {(!detail || one) && (
        <small className="hint">
          {!detail && dates(span(data.from, data.to), true)}
          {one &&
            (detail ? '' : ' · ') +
              'Закрыта ' +
              stamp(one.closedAt, data.timezone)}
        </small>
      )}
      {multiple && (
        <small className="total-kind">
          {f.known
            ? changed
              ? 'Актуальная выручка'
              : 'Выручка'
            : 'Выручка на закрытии'}
        </small>
      )}
      <div
        className="money"
        data-wide={(f.actual ?? t.revenueMinor).length > 12}
      >
        {money(f.actual ?? t.revenueMinor)}
      </div>
      {f.allAuto && f.known && (
        <Pair name="Из них поступления по столам" value={money(f.tables)} />
      )}
      {(changed || (detail && f.delta !== null)) && (
        <>
          <Pair name="Выручка на закрытии" value={money(t.revenueMinor)} />
          <Pair name="Поправки" value={money(f.delta, true)} />
        </>
      )}
      {!f.known && <p className="extra">Актуальная выручка неизвестна</p>}
      <Pair name="Посетители по отчётам" value={t.people} />
      {(!f.allAuto || !f.known) && (
        <>
          <hr />
          <Pair name="Поступления по столам" value={money(f.tables)} />
          <small>Отдельная справка. К выручке не прибавляется.</small>
        </>
      )}
      {t.currentReceiptsKnown < t.closedCount && (
        <p className="extra">
          Смены с данными о поступлениях · {t.currentReceiptsKnown} из{' '}
          {t.closedCount}
        </p>
      )}
    </>
  );
}
// Each submission is cumulative. Only compare the last entry of each shift.
function latestOpen(value: PeriodReport) {
  return value.openReports
    ?.flatMap((shift) => {
      const row = shift.interimReports.at(-1);
      return row ? [{ date: shift.date, row }] : [];
    })
    .sort(
      (a, b) => Date.parse(b.row.submittedAt) - Date.parse(a.row.submittedAt),
    )[0];
}
export function FinanceCard({
  current,
  value,
  open,
  retry,
}: {
  current: boolean;
  value: PeriodReport;
  open: () => void;
  retry: () => void;
}) {
  const latest = latestOpen(value);
  const closed = value.totals.closedCount > 0;
  const range = span(value.from, value.to);
  const multiple = value.from !== value.to;
  if (!closed && !latest)
    return (
      <section className="card nest">
        <div className="row">
          <span className="icon">
            <Clock3 />
          </span>
          <div>
            <h2>
              {multiple
                ? 'Нет закрытых смен'
                : value.openReports && current
                  ? 'Отчёт ещё не поступил'
                  : 'Нет закрытых отчётов'}
            </h2>
            <small>{dates(range, true)}</small>
          </div>
        </div>
        <LinkRow open={retry}>Обновить данные</LinkRow>
        <LinkRow open={open}>Финансовые отчёты</LinkRow>
      </section>
    );
  const people = latest?.row.people;
  return (
    <>
      {closed && (
        <section className="card nest">
          <ClosedAmounts data={value} />
          <LinkRow open={open}>Отчёты по сменам</LinkRow>
        </section>
      )}
      {multiple && !closed && (
        <section className="card period-empty">
          <div className="row">
            <span className="icon">
              <ReceiptText size={20} />
            </span>
            <div>
              <h2>Нет закрытых смен</h2>
              <small>{dates(range, true)}</small>
            </div>
          </div>
        </section>
      )}
      {latest && (
        <section className="card nest provisional">
          <div className="between">
            <h2>{multiple ? 'Открытая смена' : 'Выручка за ночь'}</h2>
            <span className="flag warn">Предварительно</span>
          </div>
          <small className="hint">
            Ночь {dates(span(latest.date, latest.date))} · Отчёт от{' '}
            {stamp(latest.row.submittedAt, latest.row.timezone)}
          </small>
          <div
            className="money"
            data-wide={(latest.row.revenueMinor?.length ?? 0) > 12}
          >
            {money(latest.row.revenueMinor)}
          </div>
          {latest.row.revenueMinor == null && (
            <small>Сумма в отчёте не указана</small>
          )}
          <Pair
            name={
              latest.row.revenueMinor == null
                ? 'Поступления по столам'
                : 'Из них поступления по столам'
            }
            value={money(latest.row.receiptsMinor)}
          />
          {people && count(people.women) && count(people.men) && (
            <Pair
              name="Посетители по отчёту"
              value={people.women + people.men}
            />
          )}
          <small className="hint">
            С начала смены. В итог периода не входит.
          </small>
          <LinkRow open={open}>Промежуточные отчёты</LinkRow>
        </section>
      )}
    </>
  );
}
export function ClubChoice({
  clubs,
  choose,
}: {
  clubs: Club[];
  choose: (id: string) => void;
}) {
  return (
    <div className="card">
      {clubs.map((c) => (
        <Row
          key={c.id}
          icon={CalendarDays}
          title={c.name}
          onClick={() => choose(c.id)}
        />
      ))}
    </div>
  );
}
export function ReportsIndex({
  operating,
  finance,
  compare,
}: {
  operating: () => void;
  finance?: () => void;
  compare?: () => void;
}) {
  return (
    <div className="card">
      <Row
        icon={CalendarDays}
        title="Операционные показатели"
        hint="Приходы, бронирования, источники и промоутеры"
        onClick={operating}
      />
      {finance && (
        <Row
          icon={ReceiptText}
          title="Финансовые отчёты"
          hint="Выручка, смены, поправки и выгрузка CSV"
          onClick={finance}
        />
      )}
      {compare && (
        <Row
          icon={ArrowUpRight}
          title="Сравнить заведения"
          hint="Работа клубов и финансы"
          onClick={compare}
        />
      )}
    </div>
  );
}
