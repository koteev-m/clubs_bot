import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { Hall, TableStatus } from './clubNightDesk.types';
import { hallCounts, statuses, statusLabels } from './hallStatus';

export default function ManagerHallSummary({
  halls,
  firstHall,
  setFirstHall,
  showTables,
}: {
  halls: Hall[];
  firstHall?: string;
  setFirstHall: (id: string) => void;
  showTables: (status?: TableStatus, hall?: string) => void;
}) {
  const tables = halls.flatMap((h) => h.tables);
  const totals = hallCounts(tables);
  const single = halls.length === 1;
  const longest = Math.max(0, ...halls.map((h) => (h.name === 'Основной зал' ? 8 : h.name.length)));
  const size = longest > 17 ? 1 : longest > 8 ? 2 : 3;
  const index = halls.findIndex((h) => h.id === firstHall);
  const offset = index < 0 ? 0 : index - (index % size);
  const visible = halls.slice(offset, offset + size).map((h) => ({ ...h, counts: hallCounts(h.tables) }));
  const next = offset + size;
  const paged = halls.length > size;

  if (!halls.length) return <p className="po-muted">Для этой ночи нет доступных залов.</p>;

  return (
    <div className="mn-summary">
      {paged && (
        <div className="mn-page">
          <button
            type="button"
            aria-label="Предыдущие залы"
            disabled={!offset}
            onClick={() => setFirstHall(halls[offset - size].id)}
          >
            <ChevronLeft size={19} />
          </button>
          <span aria-live="polite">
            {visible.length > 1 ? 'Залы ' : 'Зал '}
            {offset + 1}
            {visible.length > 1 && '–' + (offset + visible.length)} из {halls.length}
          </span>
          <button
            type="button"
            aria-label="Следующие залы"
            disabled={next >= halls.length}
            onClick={() => setFirstHall(halls[next].id)}
          >
            <ChevronRight size={19} />
          </button>
        </div>
      )}
      <table className="mn-counts" data-single={single} aria-label="Столы по залам и статусам">
        <thead>
          <tr>
            <th scope="col">
              <button
                type="button"
                onClick={() => showTables()}
                aria-label={'Все столы · ' + tables.length}
              >
                Столы · {tables.length}
              </button>
            </th>
            {!single && (
              <th scope="col">
                <button type="button" onClick={() => showTables()}>
                  Всего
                </button>
              </th>
            )}
            {visible.map((h) => (
              <th scope="col" key={h.id}>
                <button
                  type="button"
                  aria-label={h.name + ' · все столы · ' + h.tables.length}
                  onClick={() => showTables(undefined, h.id)}
                >
                  {h.name === 'Основной зал' && visible.length === 3 ? (
                    <>
                      <span className="mn-wide">Основной</span>
                      <span className="mn-short">Осн.</span>
                      <br />
                      зал
                    </>
                  ) : (
                    h.name
                  )}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {/* The five routine rows stay fixed. The full breakdown in Tables also lists zero exceptions. */}
          {statuses
            .filter((s) => s !== 'unavailable' || totals[s])
            .map((status) => (
              <tr key={status} data-status={status}>
                <th scope="row">
                  <button type="button" onClick={() => showTables(status)}>
                    {statusLabels[status]}
                  </button>
                </th>
                {!single && (
                  <td>
                    <button
                      type="button"
                      data-zero={!totals[status]}
                      aria-label={statusLabels[status] + ' · все залы · ' + totals[status]}
                      onClick={() => showTables(status)}
                    >
                      {totals[status]}
                    </button>
                  </td>
                )}
                {visible.map((h) => (
                  <td key={h.id}>
                    <button
                      type="button"
                      data-zero={!h.counts[status]}
                      aria-label={h.name + ' · ' + statusLabels[status] + ' · ' + h.counts[status]}
                      onClick={() => showTables(status, h.id)}
                    >
                      {h.counts[status]}
                    </button>
                  </td>
                ))}
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}
