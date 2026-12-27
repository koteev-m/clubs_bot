import { useState } from 'react';
import { seatingCredits } from './seatingCredits';
import { Armchair, ChevronRight } from 'lucide-react';
import { localStamp, nightPeriod, sourceName } from './SeatingOrigin';
import type { Desk, Seating } from './clubNightDesk.types';
import { formatTime, timeInput } from './clubNightDesk.types';

type Props = {
  view: Desk;
  timezone: string;
  selected?: string;
  select: (id: string) => void;
  back: () => void;
  selectNight: (id: string) => void;
  locked: boolean;
  card: (seat: Seating) => React.ReactNode;
};

export default function SeatingHistory({
  view,
  timezone,
  selected,
  select,
  back,
  selectNight,
  locked,
  card,
}: Props) {
  const [room, setRoom] = useState('');
  const [number, setNumber] = useState('');
  const [time, setTime] = useState('');
  const reset = () => {
    setRoom('');
    setNumber('');
    setTime('');
  };
  const hall = (s: Seating) => view.halls.find((h) => h.tables.some((t) => t.id === s.tableId));
  const rows = (view.seatings ?? [])
    .filter(
      (s) =>
        (!room || hall(s)?.id === room) &&
        (!number || String(s.tableNumber) === number) &&
        (!time || formatTime(s.openedAt, timezone).startsWith(time)),
    )
    .sort((a, b) => Date.parse(b.openedAt) - Date.parse(a.openedAt));
  const current = view.seatings?.find((s) => s.id === selected);
  return (
    <section aria-label="История посадок" className="staff-history">
      <div className="mn-line">
        <button className="po-back" type="button" disabled={locked} onClick={back}>
          ← {selected ? 'К истории' : 'К столам'}
        </button>
        <h3>История посадок</h3>
      </div>
      {selected ? (
        <>
          {view.night && <p>{nightPeriod(view.night, timezone)}</p>}
          {current ? card(current) : <p>Посадка недоступна. Обновите историю.</p>}
        </>
      ) : (
        <>
          <label className="ob-field">
            Рабочая ночь
            <select
              aria-label="Рабочая ночь"
              value={view.historical ? view.night?.id : ''}
              onChange={(e) => {
                reset();
                selectNight(e.target.value);
              }}
            >
              <option value="">
                {!view.historical && view.night ? nightPeriod(view.night, timezone) : 'Текущая ночь'}
              </option>
              {view.recentNights?.map((n) => (
                <option value={n.id} key={n.id}>
                  {nightPeriod(n, timezone)}
                </option>
              ))}
            </select>
          </label>
          <label className="ob-field">
            Зал
            <select value={room} onChange={(e) => setRoom(e.target.value)}>
              <option value="">Все залы</option>
              {view.halls.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
          </label>
          <div className="staff-pair">
            <label className="ob-field">
              Стол
              <input
                inputMode="numeric"
                value={number}
                onChange={(e) => setNumber(e.target.value.replace(/\D/g, ''))}
              />
            </label>
            <label className="ob-field">
              Время посадки
              <input
                inputMode="numeric"
                placeholder="ЧЧ:ММ"
                value={time}
                onChange={(e) => setTime(timeInput(e.target.value))}
              />
            </label>
          </div>
          <div className="mn-line">
            <strong>Посадки · {rows.length}</strong>
            <button type="button" onClick={reset}>
              Сбросить
            </button>
          </div>
          {rows.length > 0 && (
            <details className="staff-credit">
              <summary>Кому зачтены посадки</summary>
              <p>По выбранным условиям в доступной истории. С учётом исправлений, независимо от автора брони.</p>
              <dl>
                {seatingCredits(rows).map(({key,count,promoterId})=>(
                  <div key={key}>
                    <dt>{sourceName(view,promoterId,key==='UNKNOWN')}</dt>
                    <dd>{count}</dd>
                  </div>
                ))}
              </dl>
            </details>
          )}
          {!rows.length && <p>Посадок по этим условиям нет.</p>}
          <ul className="mn-list">
            {rows.map((s) => (
              <li key={s.id}>
                <button className="staff-history-row" type="button" onClick={() => select(s.id)}>
                  <Armchair size={18} />
                  <span>
                    <b>
                      Стол {s.tableNumber} · {localStamp(s.openedAt, timezone)}
                    </b>
                    <small>
                      {hall(s)?.name} · №{s.id}
                    </small>
                    <small>
                      Чей стол ·{' '}
                      {sourceName(
                        view,
                        s.details.promoterId,
                        s.details.sourceKind === 'UNKNOWN' ||
                          (!s.details.sourceKind && !s.details.promoterId),
                      )}
                    </small>
                    <em className={s.status === 'OPEN' ? undefined : 'staff-closed'}>
                      {s.status === 'OPEN' ? 'За столом' : 'Гости ушли'}
                    </em>
                  </span>
                  <ChevronRight size={17} />
                </button>
              </li>
            ))}
          </ul>
          <p className="po-muted">Время клуба. Исправление действует только для выбранной посадки.</p>
        </>
      )}
    </section>
  );
}
