import { useRef, useState } from 'react';
import { Building2, Check, ChevronRight, UserRound, X } from 'lucide-react';
import type { Booking, Desk, Night, SourceChoice } from './clubNightDesk.types';

export const nightPeriod = (night: Night, timeZone: string) =>
  'Ночь ' +
  new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone })
    .formatRange(new Date(night.opensAt), new Date(night.closesAt))
    .replace(/\s*[–—]\s*/, ' → ');

export const localStamp = (instant: string, timeZone: string) =>
  new Intl.DateTimeFormat('ru-RU', {
    timeZone,
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(instant));

export function sourceName(view: Desk, id?: string | null, unknown = false) {
  if (unknown) return 'Источник неизвестен';
  if (!id) return 'Клуб';
  return (view.promoters?.find((p) => p.id === id)?.name || 'Промоутер') + ' · №' + id;
}

export function sourceValid(view: Desk, choice?: SourceChoice, booking?: Booking) {
  if (!choice) return !view.seatingSourceSupported;
  if (!view.seatingSourceSupported) return false;
  if (choice.kind === 'CLUB') return true;
  if (choice.kind === 'AUTO' && booking && booking.autoSourceAvailable !== true) return false;
  const id = choice.kind === 'PROMOTER' ? choice.promoterId : booking?.promoterId;
  return id
    ? view.promoters?.some((p) => p.id === id)
    : choice.kind === 'AUTO' && booking?.source !== 'PROMOTER';
}

export function SeatingOrigin({
  view,
  current,
  unknown,
  select,
  disabled,
  automatic,
  table,
}: {
  view: Desk;
  current?: string | null;
  unknown?: boolean;
  select: (id: string) => void;
  disabled: boolean;
  automatic?: boolean;
  table: number;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const [search, setSearch] = useState('');
  const people = view.promoters ?? [];
  const person = people.find((p) => p.id === current);
  const handle = (name?: string | null) => (name ? '@' + name.replace(/^@/, '') : '');
  const normalize = (s: string) =>
    s.toLocaleLowerCase('ru-RU').replace(/ё/g, 'е').trim().replace(/\s+/g, ' ');
  const same = (name?: string | null) =>
    people.filter((p) => normalize(p.name ?? '') === normalize(name ?? '')).length > 1;
  const q = normalize(search).replace(/^[№@]\s*/, '');
  const matches = people.filter(
    (p) => normalize(p.name ?? '').includes(q) || p.id.includes(q) || normalize(p.username ?? '').includes(q),
  );
  const choose = (id: string) => {
    if (!disabled) select(id);
    modal.current?.close();
  };
  return (
    <>
      <button
        disabled={disabled}
        className="staff-origin"
        type="button"
        onClick={() => {
          setSearch('');
          modal.current?.showModal();
        }}
      >
        <span>
          <small>Чей стол</small>
          <b>{sourceName(view, current, unknown)}</b>
          {person?.username && same(person.name) && <small>{handle(person.username)}</small>}
        </span>
        <span>
          Изменить <ChevronRight size={16} />
        </span>
      </button>
      <dialog
        ref={modal}
        className="staff-source-dialog"
        aria-label="Чей стол"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault();
        }}
      >
        <div>
          <header>
            <strong>Чей стол · №{table}</strong>
            <button type="button" aria-label="Закрыть выбор" onClick={() => modal.current?.close()}>
              <X />
            </button>
          </header>
          <input
            type="search"
            className="ob-input"
            aria-label="Поиск промоутера"
            placeholder="Имя, @username или номер"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <section>
            <button type="button" disabled={disabled} onClick={() => choose('')}>
              <Building2 />
              <span>
                Клуб
                {automatic && !current && !unknown && (
                  <small>Сейчас автоматически · нажмите для явного выбора</small>
                )}
              </span>
              {!current && !unknown && <Check />}
            </button>
            <h3>Промоутеры</h3>
            {matches.some((p) => same(p.name)) && (
              <p>
                Спросите @username в Telegram. Он мог измениться. При сомнении попросите показать «Мой номер в
                Night Concierge» в профиле.
              </p>
            )}
            {matches.map((p) => (
              <button disabled={disabled} key={p.id} type="button" onClick={() => choose(p.id)}>
                <UserRound size={19} />
                <span>
                  {p.name || 'Промоутер'}
                  {p.username && p.name !== handle(p.username) && <small>{handle(p.username)}</small>}
                </span>
                <b>№{p.id}</b>
                {p.id === current ? <Check size={18} /> : <ChevronRight size={18} />}
              </button>
            ))}
            {!matches.length && <p>Совпадений нет. Проверьте имя или номер.</p>}
          </section>
          <button type="button" className="ob-button" onClick={() => modal.current?.close()}>
            Вернуться без выбора
          </button>
        </div>
      </dialog>
    </>
  );
}
