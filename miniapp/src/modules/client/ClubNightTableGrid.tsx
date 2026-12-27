import { Grid2X2, Map, AlertTriangle } from 'lucide-react';
import { hallCounts, statuses, statusLabels } from './hallStatus';
import WorkingHallPlan from './WorkingHallPlan';
import { tableName } from './clubNightDesk.types';
import type { Hall, Table, TableStatus } from './clubNightDesk.types';

export const tableStatus: Record<TableStatus, string> = {
  free: 'Свободен',
  reserved: 'Забронировано',
  holding: 'Оформляется',
  seated: 'Занят',
  stopped: 'Стоп продаж',
  unavailable: 'Недоступен',
};

const filters = [
  [undefined, 'Все'],
  ['free', 'Свободные'],
  ['holding', 'Оформляются'],
  ['reserved', 'Брони'],
  ['seated', 'Занятые'],
] as const;

function hallTotals(room: Hall) {
  const count = hallCounts(room.tables);
  return statuses
    .map((s) => statusLabels[s] + ' ' + count[s])
    .join(' · ');
}

export default function ClubNightTableGrid({
  manager, staff, history, reservation,
  halls,
  hallId,
  setHallId,
  status,
  setStatus,
  map,
  setMap,
  picking,
  eligible,
  choose,
  credential,
  clubId,
  fresh,
  refresh,
}: {
  manager?: boolean;
  staff?: boolean;
  history?: () => void;
  reservation?: (id: string) => {time:string; alert:boolean} | undefined;
  halls: Hall[];
  credential: string;
  clubId: string;
  fresh: boolean;
  refresh: () => void;
  hallId: string;
  setHallId: (id: string) => void;
  status?: TableStatus;
  setStatus: (status?: TableStatus) => void;
  map: boolean;
  setMap: (map: boolean) => void;
  picking: boolean;
  eligible: (table: Table) => boolean;
  choose: (hall: Hall, table: Table) => void;
}) {
  const visibleHalls = halls.filter((hall) => !hallId || hall.id === hallId);
  const visibleTables = (hall: Hall) =>
    hall.tables.filter((table) => eligible(table) && (picking || !status || table.status === status));
  const hasTables = visibleHalls.some((hall) => visibleTables(hall).length > 0);
  return (
    <>
      {manager && !staff && !picking && halls.length > 1 && (
        <details className="mn-rooms">
          <summary>По залам</summary>
          {halls.map((room) => (
            <button
              type="button"
              key={room.id}
              onClick={(event) => {
                setHallId(room.id);
                setStatus();
                event.currentTarget.closest('details')?.removeAttribute('open');
              }}
            >
              <b>
                {room.name} · {room.tables.length}
              </b>
              <small>{hallTotals(room)}</small>
            </button>
          ))}
        </details>
      )}
      <div className={'mn-table-controls' + (staff && !picking ? ' staff-floor-controls' : '')}>
        <div className="night-work-section-title">
          {history && <button className="ob-button" type="button" onClick={history} aria-label="История посадок">История</button>}
          {!staff && (!manager || halls.length < 2) && <h3>Столы</h3>}
          <button
            type="button"
            className="ob-button night-grid-map-toggle"
            onClick={() => setMap(!map)}
            aria-pressed={map}
          >
            {map ? <Grid2X2 size={16} aria-hidden="true" /> : <Map size={16} aria-hidden="true" />}
            {map ? 'Сетка' : 'Схема'}
          </button>
        </div>
        {halls.length > 1 && (
          <label className="night-work-select night-grid-hall-select">
            <span className="sr-only">Зал</span>
            <select value={hallId} onChange={(event) => setHallId(event.target.value)}>
              <option value="">Все залы</option>
              {halls.map((hall) => (
                <option key={hall.id} value={hall.id}>
                  {hall.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {!picking && (
        <div className="night-grid-filters" aria-label="Статус стола" role="group">
          {filters
            .filter(([value]) => !manager || (value !== 'holding' && value !== 'seated'))
            .map(([value, label]) => (
              <button
                key={label}
                type="button"
                className="ob-button"
                aria-pressed={status === value}
                onClick={() => setStatus(value)}
                aria-label={value === 'reserved' ? 'Столы с бронью' : undefined}
              >
                {label}
              </button>
            ))}
          {manager && (
            <select
              aria-label="Другие статусы столов"
              value={status && ['holding', 'seated', 'stopped', 'unavailable'].includes(status) ? status : ''}
              onChange={(e) => setStatus((e.target.value as TableStatus) || undefined)}
            >
              <option value="">Ещё</option>
              <option value="seated">Занятые</option>
              <option value="holding">Оформляются</option>
              <option value="stopped">Стоп продаж</option>
              <option value="unavailable">Недоступные</option>
            </select>
          )}
        </div>
      )}
      {!hasTables && (
        <p className="po-muted">
          {halls.length ? 'Подходящих столов нет.' : 'Для этой ночи нет доступных залов.'}
        </p>
      )}
      {visibleHalls.map((hall) => {
        const tables = visibleTables(hall);
        if (!tables.length) return null;
        const grid = tables;
        return (
          <section key={hall.id} className="night-grid-hall" aria-label={hall.name}>
            <h4>
              {hall.name}
              {manager && (
                <small>
                  {staff && !picking ? hall.tables.filter(t=>t.status==='free' && !t.salesStopped).length+' своб.' : tables.length} из {hall.tables.length}
                </small>
              )}
            </h4>
            {manager && (!staff || picking) && tables.some(t => t.status === 'free' && (t.staffCapacity ?? t.capacity) > t.capacity) &&
              <p className="mn-limit">* Сверх гостевого лимита — по договорённости с клубом.</p>}
            {map &&
              (fresh ? (
                <WorkingHallPlan
                  key={hall.plan?.layoutRevision + ':' + hall.plan?.sha256}
                  hall={hall}
                  tables={tables}
                  credential={credential}
                  clubId={clubId}
                  refresh={refresh}
                  grid={() => setMap(false)}
                  choose={(table) => choose(hall, table)}
                />
              ) : (
                <p role="status">Проверяем доступ к плану…</p>
              ))}
            {grid.length > 0 && (
              <ul className="night-grid-tiles">
                {grid.map((table) => {
                  const booking = staff && table.status === 'reserved' && table.bookingId
                    ? reservation?.(table.bookingId) : undefined;
                  return (
                    <li key={table.id}>
                      <button
                        type="button"
                        className="night-grid-tile"
                        data-status={table.status}
                        aria-label={tableName(table)}
                        aria-describedby={'table-status-' + table.id}
                        onClick={() => choose(hall, table)}
                      >
                        {staff ? <>
                          <strong>{table.number}</strong>
                          {booking?.alert && <AlertTriangle aria-hidden className="staff-tile-alert" size={15} />}
                          {tableName(table) !== String(table.number) && tableName(table).toLowerCase() !== 'стол ' + table.number &&
                            <small className="staff-table-label" title={tableName(table)}>{tableName(table)}</small>}
                        </> : <strong>{tableName(table).replace(/^Стол\s+(?=\d+$)/i, '')}</strong>}
                        <span id={'table-status-' + table.id}>
                          {manager && table.status === 'reserved' ? 'Бронь' : tableStatus[table.status]}
                          {staff && table.status==='seated' && table.seatedGuests != null && <small>{table.seatedGuests} чел.</small>}
                          {booking?.alert && <span className="sr-only"> · Требует внимания</span>}
                          {booking?.time && <small>{booking.time}</small>}
                          {manager && table.status === 'free' && (
                            <small>
                              До {table.capacity} чел.
                              {(!staff || picking) && (table.recommendedCapacity ?? table.capacity) < table.capacity && <><br />Комфорт · {table.recommendedCapacity}</>}
                              {(!staff || picking) && (table.staffCapacity ?? table.capacity) > table.capacity && <><br />До {table.staffCapacity}*</>}
                            </small>
                          )}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        );
      })}
    </>
  );
}
