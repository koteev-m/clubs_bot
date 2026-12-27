import { DepositCondition } from './GuestCheckout';
import { useEffect, useState } from 'react';
import { ChevronRight, LayoutGrid, List } from 'lucide-react';
import { businessDate, minimum, nightHours } from './guest-format';
import { loadPlan, type Floor, type Hall, type Table } from './guest-api';

export interface GuestFloorView {
  nightId: string;
  hallId: string;
  map: boolean;
  availableOnly: boolean;
}

export function GuestFloor({
  floor, root, credential, busy, onSelect, view, setView, showNightHeading = true,
}: {
  floor: Floor;
  view?: GuestFloorView;
  setView: (view: GuestFloorView) => void;
  root: string;
  credential: string;
  busy: boolean;
  showNightHeading?: boolean;
  onSelect: (table: Table) => void;
}) {
  const nightId = floor.night.id;
  const saved = view?.nightId === nightId && floor.halls.some(item => item.id === view.hallId) ? view : undefined;
  const hall = floor.halls.find(item => item.id === saved?.hallId) ?? floor.halls[0];
  const available = hall?.tables.filter(table => table.available) ?? [];
  const availableOnly = Boolean(saved?.availableOnly);
  const selectHall = (hallId: string) => setView({ nightId, hallId, map: false, availableOnly: false });
  const setMap = (map: boolean) => setView({ nightId, hallId: hall.id, map, availableOnly });
  const canShowMap = Boolean(hall?.plan && hall.tables.some(hasCoordinates));
  const showMap = canShowMap && saved?.map;
  return <section className="gc-card gc-floor">
    {showNightHeading ? <header className="gc-floor-heading">
      <h2>{floor.night.title || businessDate(floor.night.businessDate)}</h2>
      <p className="gc-muted">{nightHours(floor.night)}</p>
    </header> : <h2>Столы</h2>}
    {floor.halls.length > 1 && <fieldset className="gc-hall-choice">
      <legend>Выберите зал</legend>
      <div>
        {floor.halls.map((item) => <button key={item.id} type="button" aria-pressed={item.id === hall.id}
          onClick={() => selectHall(item.id)}>{item.name}</button>)}
      </div>
    </fieldset>}
    {hall && <>
      {floor.halls.length === 1 && <h3>{hall.name}</h3>}
      {canShowMap && <div className="gc-segment gc-floor-toggle" role="group" aria-label="Вид столов">
        <button aria-pressed={!showMap} onClick={() => setMap(false)}><List aria-hidden="true" />Список</button>
        <button aria-pressed={showMap} onClick={() => setMap(true)}><LayoutGrid aria-hidden="true" />Схема</button>
      </div>}
      {!showMap && (hall.tables.length > 5 || availableOnly) && <div className="gc-filter-tables">
        <span>Доступно {available.length} из {hall.tables.length}</span>
        <button type="button" aria-pressed={availableOnly}
          onClick={() => setView({ nightId, hallId: hall.id, map: false, availableOnly: !availableOnly })}>
          Только свободные
        </button>
      </div>}
      {showMap ? <HallPlan
        key={`${hall.id}/${hall.layoutRevision}/${hall.plan?.sha256}`}
        hall={hall} root={root} credential={credential} busy={busy} onSelect={onSelect} showList={() => setMap(false)}
      /> : <ul className="gc-table-list" aria-label={`Столы · ${hall.name}`}>
        {(availableOnly ? available : hall.tables).map((table) => <li key={table.id}>
          <button className="gc-row" disabled={!table.available || busy} onClick={() => onSelect({ ...table, hallName: hall.name })}>
            <strong>№ {table.tableNumber} · {table.label}</strong>
            <span>{table.recommendedCapacity && table.recommendedCapacity < table.capacity && 'Рекомендуем ' + table.recommendedCapacity + ' · '}До {table.capacity} гостей</span>
            <span>{table.depositRule ? <DepositCondition rule={table.depositRule} /> : minimum(table.minDeposit)}</span>
            {table.available ? <ChevronRight aria-hidden="true" /> : <small>Сейчас недоступен</small>}
          </button>
        </li>)}
      </ul>}
      {!showMap && availableOnly && !available.length && hall.tables.length > 0 && <p role="status">В этом зале нет свободных столов для онлайн-брони.</p>}
      {hall.tables.length === 0 && <p>В этом зале пока нет столов для онлайн-брони.</p>}
    </>}
    {!hall && <p>На эту ночь столы пока недоступны.</p>}
  </section>;
}

function hasCoordinates(table: Table) {
  return table.x != null && table.y != null;
}

function HallPlan({ hall, root, credential, busy, onSelect, showList }: {
  hall: Hall;
  root: string;
  credential: string;
  busy: boolean;
  onSelect: (table: Table) => void;
  showList: () => void;
}) {
  const [src, setSrc] = useState('');
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const sha = hall.plan?.sha256;
  useEffect(() => {
    const controller = new AbortController();
    let url: string | undefined;
    void loadPlan(credential, `${root}/halls/${hall.id}/plan?revision=${hall.layoutRevision}&sha256=${sha}`, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setSrc(url);
      }, () => { if (!controller.signal.aborted) setFailed(true); });
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url); };
  }, [credential, root, hall.id, hall.layoutRevision, sha, attempt]);
  if (failed) return <div className="gc-plan-error">
    <p role="status">Схема недоступна. Стол можно выбрать из списка.</p>
    <button className="gc-secondary" onClick={showList}>Открыть список</button>
    <button className="gc-back" onClick={() => { setSrc(''); setFailed(false); setAttempt((value) => value + 1); }}>Повторить загрузку</button>
  </div>;
  if (!src) return <p role="status">Загружаем схему…</p>;
  return <>
    <div className="gc-map">
      <img src={src} alt={`Схема зала «${hall.name}»`} onError={() => setFailed(true)} />
      {hall.tables.filter(hasCoordinates).map((table) => <button
        className="gc-marker" key={table.id} disabled={busy || !table.available} data-available={table.available}
        aria-label={`Стол ${table.tableNumber}, ${table.available ? 'доступен' : 'недоступен'}`}
        style={{ left: `${table.x! * 100}%`, top: `${table.y! * 100}%` }}
        onClick={() => onSelect({ ...table, hallName: hall.name })}>{table.tableNumber}</button>)}
    </div>
    <p className="gc-map-legend"><span>Свободен</span><span>Недоступен</span></p>
    <details className="gc-map-deposits">
      <summary>Условия депозитов</summary>
      <dl>{hall.tables.filter((table) => table.available).map((table) => <div key={table.id}>
        <dt>Стол № {table.tableNumber} · до {table.capacity} гостей{table.recommendedCapacity && table.recommendedCapacity < table.capacity ? ' (рекомендуем ' + table.recommendedCapacity + ')' : ''}</dt>
        <dd>{table.depositRule ? <DepositCondition rule={table.depositRule} /> : minimum(table.minDeposit)}</dd>
      </div>)}</dl>
    </details>
    {hall.tables.some((table) => !hasCoordinates(table)) && <p className="gc-muted">В списке есть столы без отметок на схеме.</p>}
  </>;
}
