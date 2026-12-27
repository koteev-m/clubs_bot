import { useLayoutEffect, useState } from 'react';
import {
  ArrowLeftRight,
  ChevronRight,
  ChevronDown,
  Store,
  FileBarChart2,
  RefreshCw,
} from 'lucide-react';
import type { Club } from './onboarding.types';
import {
  dates,
  figures,
  money,
  type Period,
  type Range,
  type Snapshot,
  useNetwork,
  zoneLabel,
} from './leaderData';
import { Hint } from './LeaderCards';

type Props = {
  credential: string;
  client: string;
  clubs: Club[];
  period: Period;
  confirmDates: (range?: Range) => void;
  choose: (id: string, range?: Range) => void;
  compare: (range?: Range) => void;
};
function useConfirmedDates(confirm: Props['confirmDates'], range?: Range) {
  const from = range?.from,
    to = range?.to;
  useLayoutEffect(() => {
    confirm(from && to ? { period: 'range', from, to } : undefined);
    return () => confirm(undefined);
  }, [confirm, from, to]);
}
function ClubTile({
  club,
  data,
  open,
}: {
  club: Club;
  data?: Snapshot;
  open: () => void;
}) {
  if (data?.denied)
    return (
      <div className="card netcard">
        <strong>{club.name}</strong>
        <span className="extra">Доступ не подтверждён</span>
      </div>
    );
  const zone = data?.op?.timezone ?? data?.fin?.timezone;
  const s = data?.op?.summary,
    f = data?.fin,
    metric = s?.metrics;
  const confirmed = f?.totals.closedCount ? figures(f) : undefined;
  const atClose = !!confirmed && !confirmed.known;
  const value = atClose ? f?.totals.revenueMinor : confirmed?.actual;
  return (
    <button className="card netcard" onClick={open}>
      <span className="between">
        <span className="cname">
          <span className="icon">
            <Store size={19} />
          </span>
          <span>
            <strong>{club.name}</strong>
            {zone && (
              <small>Местное время · {zoneLabel(zone, s?.to ?? f?.to)}</small>
            )}
          </span>
        </span>
        <span className="row">
          {f && <small>Закрыто смен: {f.totals.closedCount}</small>}
          <ChevronRight size={17} />
        </span>
      </span>
      {!data ? (
        <small>Получаем данные…</small>
      ) : (
        <>
          <span className="netmet" data-large={money(value).length > 11}>
            {[
              money(value),
              metric?.entrants ?? '—',
              metric?.bookings ?? '—',
            ].map((v, i) => (
              <span key={i}>
                <b>{v}</b>
                <small>
                  {
                    [
                      atClose ? 'На закрытии' : 'Выручка',
                      'Отметки входа',
                      'Всего броней',
                    ][i]
                  }
                </small>
              </span>
            ))}
          </span>
          {!s ? (
            <span className="extra">Операционные показатели недоступны</span>
          ) : !s.nights ? (
            <span className="extra">Нет начавшихся ночей</span>
          ) : (
            s.nights !== s.verifiedNights && (
              <span className="extra">
                Вход и брони · {s.verifiedNights} из {s.nights} ночей
              </span>
            )
          )}
          {s?.preliminary && <span className="extra">Ночь продолжается</span>}
          {data.finFailed ? (
            <span className="extra">Финансы недоступны</span>
          ) : !f ? (
            s && <small>Загружаем финансы…</small>
          ) : (
            <>
              {!!f.openReports?.length && (
                <span className="extra">
                  Открытых смен с отчётом · {f.openReports.length}
                </span>
              )}
              {atClose && (
                <span className="extra">Актуальная выручка неизвестна</span>
              )}
            </>
          )}
        </>
      )}
    </button>
  );
}
export function NetworkGrid({
  credential,
  client,
  clubs,
  period,
  confirmDates,
  choose,
  compare,
}: Props) {
  const { rows, range, retry } = useNetwork(credential, client, clubs, period);
  useConfirmedDates(confirmDates, range);
  return (
    <>
      <div className="between">
        <small>{range ? dates(range, true) : 'Обзор сети'}</small>
        {clubs.length > 1 && (
          <button className="link" onClick={() => compare(range)}>
            <ArrowLeftRight size={16} />
            Сравнить
          </button>
        )}
      </div>
      {clubs.map((c) => (
        <ClubTile
          key={c.id}
          club={c}
          data={rows[c.id]}
          open={() => choose(c.id, range)}
        />
      ))}
      <Hint>
        Выручка по закрытым сменам с учётом доступных поправок. Даты местные для
        каждого клуба.
      </Hint>
      <button className="outline" onClick={retry}>
        <RefreshCw size={17} />
        Обновить показатели
      </button>
    </>
  );
}
function values(data: Snapshot | undefined, finance: boolean) {
  const f = data?.fin,
    op = data?.op?.summary,
    m = op?.metrics;
  if (!finance)
    return [
      op ? op.verifiedNights + ' из ' + op.nights : '—',
      m?.entrants,
      m?.bookings,
      m?.cancelledBookings,
      m?.noShowBookings,
      m?.sessions,
      m?.usedTables,
    ];
  if (!f?.totals.closedCount) return [f?.totals.closedCount];
  const x = figures(f);
  return [
    f.totals.closedCount,
    money(f.totals.revenueMinor),
    money(x.delta, true),
    money(x.actual),
    money(x.tables),
    f.totals.people,
  ];
}
export function CompareClubs({
  credential,
  client,
  clubs,
  period,
  confirmDates,
  choose,
  left,
  right,
  change,
}: {
  left: string;
  right: string;
  change: (a: string, b: string, dates?: Range) => void;
} & Omit<Props, 'compare'>) {
  const [financial, setFinancial] = useState(false);
  const first = clubs.find((c) => c.id === left) ?? clubs[0];
  const second =
    clubs.find((c) => c.id === right && c !== first) ??
    clubs.find((c) => c !== first)!;
  const pair = [first, second];
  const { rows, range, retry } = useNetwork(credential, client, pair, period);
  useConfirmedDates(confirmDates, range);
  const cols = pair.map((c) => values(rows[c.id], financial));
  const stacked =
    financial &&
    cols.some((col) => col.some((v) => typeof v === 'string' && v.length > 9));
  const names = financial
    ? [
        'Закрыто смен',
        'На закрытии',
        'Поправки',
        'Выручка',
        'Поступления по столам',
        'Посетители по отчётам',
      ]
    : [
        'Учтено ночей',
        'Отметки входа',
        'Всего броней',
        'Отмены',
        'Неявки',
        'Посадки',
        'Использовано столов',
      ];
  return (
    <>
      <div className="between topline">
        <small>{range ? dates(range, true) : 'Местные даты клубов'}</small>
        <button className="link" onClick={retry}>
          <RefreshCw size={16} />
          Обновить
        </button>
      </div>
      <div className="cross">
        {pair.map((c, i) => {
          const row = rows[c.id],
            other = pair[1 - i];
          return (
            <label key={c.id} className="card select-club">
              <span className="between">
                <span>{i ? 'Второй клуб' : 'Первый клуб'}</span>
                <ChevronDown size={18} />
              </span>
              <strong>{c.name}</strong>
              <select
                value={c.id}
                aria-label={i ? 'Второй клуб' : 'Первый клуб'}
                onChange={(e) => {
                  const id = e.target.value;
                  const o = id === other.id ? c.id : other.id;
                  change(i ? o : id, i ? id : o, range);
                }}
              >
                {clubs.map((a) => (
                  <option value={a.id} key={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              <small>
                {row?.op || (financial && row?.fin)
                  ? zoneLabel(row.op?.timezone ?? row.fin!.timezone, range?.to)
                  : row
                    ? 'Недоступно'
                    : 'Загрузка…'}
              </small>
              {row?.op?.summary.preliminary && <small>Предварительно</small>}
              {financial && row?.finFailed && <small>Финансы недоступны</small>}
              {financial && !!row?.fin?.openReports?.length && (
                <small>Есть открытые смены</small>
              )}
            </label>
          );
        })}
      </div>
      <div className="switch">
        {['Работа клуба', 'Финансы'].map((s, i) => (
          <button
            key={s}
            aria-pressed={financial === !!i}
            className={financial === !!i ? 'sel' : ''}
            onClick={() => setFinancial(!!i)}
          >
            {s}
          </button>
        ))}
      </div>
      <div className="card comp" data-stacked={stacked}>
        <table>
          <thead>
            <tr>
              <th>Показатель</th>
              {pair.map((c) => (
                <th key={c.id}>{c.name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {names.map((label, i) => (
              <tr key={label}>
                <td>{label}</td>
                {cols.map((col, j) => (
                  <td key={j}>
                    {stacked && (
                      <span className="column-name" aria-hidden>
                        {j === 0 ? 'Первый клуб' : 'Второй клуб'}
                      </span>
                    )}
                    {col[i] ?? '—'}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Hint>
        {financial
          ? 'Только закрытые смены. Поступления по столам показаны справочно.'
          : 'Даты по времени каждого клуба. Число столов учитывается отдельно за каждую ночь.'}{' '}
        Прочерк означает отсутствие данных.
      </Hint>
      {pair.map((c) => (
        <button
          key={c.id}
          className="outline"
          disabled={rows[c.id]?.denied}
          onClick={() => choose(c.id, range)}
        >
          <FileBarChart2 size={18} />
          Отчёты · {c.name}
        </button>
      ))}
    </>
  );
}
