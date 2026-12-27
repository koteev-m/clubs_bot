import { SeatingOrigin, sourceName as describe, localStamp } from './SeatingOrigin';
import MoneyInput from '../../shared/MoneyInput';
import { useEffect, useState } from 'react';
import type { Command, Desk, Method, Seating, SeatingPayment } from './clubNightDesk.types';

type Props = {
  seating: Seating;
  timezone?:string;
  view: Desk;
  disabled: boolean;
  record: (body: Command) => void;
  onEditing: (editing: boolean) => void;
};
const formatMinor = (value: string) => (Number(value) / 100).toLocaleString('ru-RU') + ' ₽';
const inputAmount = (value: string | undefined) => value == null ? '' : String(Number(value) / 100).replace('.', ',');
const minor = (value: string) => {
  const text = value.trim().replace(',', '.');
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(text)) return undefined;
  const [whole, rest = ''] = text.split('.');
  return String(BigInt(whole) * 100n + BigInt(rest.padEnd(2, '0')));
};
const methodLabels = { CASH: 'Наличные', CARD: 'Карта', MIXED: 'Наличные и карта' };

function CorrectionReview({ seating, timeZone, view, before, after }: {
  seating: Seating; timeZone?: string; view: Desk; before: string; after?: string;
}) {
  const table = view.halls.flatMap((hall) => hall.tables).find((item) => item.id === seating.tableId);
  const currentId = seating.status === 'CLOSED' && !view.historical && table?.status === 'seated' &&
    table.sessionId !== seating.id ? table.sessionId : undefined;
  const source = currentId ? view.seatings?.find((item) =>
    item.tableId === seating.tableId && item.id === currentId && item.status === 'OPEN')?.details : undefined;
  const currentName = source?.sourceKind === 'PROMOTER' && source.promoterId
    ? describe(view, source.promoterId)
    : source?.sourceKind === 'CLUB' ? 'Клуб' : undefined;

  return <section className="staff-correction-review" aria-label="Проверка исправления">
    <strong>Стол №{seating.tableNumber}{timeZone && ' · ' + localStamp(seating.openedAt, timeZone)}</strong>
    <span>Посадка №{seating.id} · {seating.status === 'OPEN' ? 'За столом' : 'Гости ушли'}</span>
    {after ? <div className="staff-source-change">
      <span><small>Было</small>{before}</span>
      <span><small>Станет</small>{after}</span>
    </div> : <span>Чей стол · {before}</span>}
    {currentId ? <span>Текущая посадка №{currentId}{currentName && ' · ' + currentName} — без изменений.</span>
      : <span>Другие посадки не изменятся.</span>}
  </section>;
}

export default function ClubSeatingCard({ timezone, seating, view, disabled, record, onEditing }: Props) {
  const [editor, setEditor] = useState<'details' | SeatingPayment>();
  const [reason, setReason] = useState('');
  const [version, setVersion] = useState('');
  const [categoryVersion, setCategoryVersion] = useState('');
  const [guests, setGuests] = useState(String(seating.details.guests ?? ''));
  const [capacityConfirmed, confirmCapacity] = useState(false);
  const aboveGuestMaximum = Number(guests) > seating.capacity && Number(guests) !== seating.details.guests;
  const [note, setNote] = useState(seating.details.note ?? '');
  const [promoter, setPromoter] = useState(seating.details.promoterId ?? '');
  const [total, setTotal] = useState('');
  const [method, setMethod] = useState<Method>('CASH');
  const [cash, setCash] = useState('');
  const [extras, setExtras] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState('');
  useEffect(() => () => onEditing(false), [onEditing]);
  const [chosen, setChosen] = useState(false);
  const sourceName = (id?:string|null,kind?:string) => describe(view,id,kind==='UNKNOWN'||!kind&&!id);
  const previousName=sourceName(seating.details.promoterId,seating.details.sourceKind);
  const changed = chosen && (promoter !== (seating.details.promoterId ?? '') || seating.details.sourceKind==='UNKNOWN');
  const stale = editor === 'details' && (!seating.canEdit || seating.version !== version ||
    (changed && !!promoter && !view.promoters?.some(person=>person.id===promoter)));
  const amountMinor = minor(total);
  const cashMinor = minor(cash);
  function categories(payment: SeatingPayment) {
    const all = new Map(view.categories.extras.map(({ id, name }) => [id, name]));
    for (const { code, name } of payment.allocations) {
      if (code.startsWith('category_')) all.set(code.slice('category_'.length), name);
    }
    return [...all].map(([id, name]) => ({ id, name }));
  }
  const cardMinor = amountMinor && cashMinor ? BigInt(amountMinor) - BigInt(cashMinor) : null;
  function open(next: 'details' | SeatingPayment) {
    setProblem('');
    setReason('');
    setChosen(false);
    confirmCapacity(false);
    setVersion(next === 'details' ? seating.version : next.version);
    setCategoryVersion(view.categories.version);
    if (next === 'details') {
      setGuests(String(seating.details.guests ?? ''));
      setNote(seating.details.note ?? '');
      setPromoter(seating.details.promoterId ?? '');
    } else {
      setTotal(inputAmount(next.amountMinor));
      setMethod(next.method ?? 'CASH');
      setCash(inputAmount(next.cashMinor));
      setExtras(Object.fromEntries(categories(next).map(({ id }) => [id,
        inputAmount(next.allocations.find(({ code }) => code === 'category_' + id)?.amountMinor)])));
    }
    setEditor(next);
    onEditing(true);
  }

  function close() {
    onEditing(false);
    setEditor(undefined);
  }

  function submit() {
    if (!view.night || disabled || stale || !editor || !reason.trim()) return;
    const subject = {
      nightId: view.night.id, tableId: seating.tableId, sessionId: seating.id, reason: reason.trim(),
    };
    if (editor === 'details') {
      if (guests && (!/^[0-9]+$/.test(guests) || Number(guests) < 1 ||
        (Number(guests) !== seating.details.guests && Number(guests) > (seating.staffCapacity ?? seating.capacity)))) {
        setProblem('Проверьте фактическое число гостей.');
        return;
      }
      if (aboveGuestMaximum && !capacityConfirmed) {
        setProblem('Подтвердите размещение сверх гостевого максимума.');
        return;
      }
      record({
        ...subject, action: 'correct_seating', expectedVersion: version,
        ...(changed ? {sourceAction:'CHOOSE' as const}:{}),
        guests: guests ? Number(guests) : null, note, promoterId: promoter || null,
        ...(aboveGuestMaximum ? { capacityExceptionConfirmed: true } : {}),
      });
      close();
      return;
    }
    const distribution: Record<string, string> = {};
    for (const [id, value] of Object.entries(extras)) {
      if (!value.trim()) continue;
      const part = minor(value);
      if (part === undefined) { setProblem('Проверьте суммы категорий.'); return; }
      distribution[id] = part;
    }
    const allocated = Object.values(distribution).reduce((sum, value) => sum + BigInt(value), 0n);
    if (!amountMinor || BigInt(amountMinor) <= 0n || allocated > BigInt(amountMinor) ||
      (method === 'MIXED' && (!cashMinor || BigInt(cashMinor) <= 0n || cardMinor === null || cardMinor <= 0n))) {
      setProblem('Проверьте сумму, способы оплаты и распределение.');
      return;
    }
    record({
      ...subject, action: 'correct_payment', confirmed: true, expectedVersion: version, operationId: editor.operationId,
      amountMinor, method, ...(method === 'MIXED' ? { cashMinor } : {}),
      categoryVersion, extras: distribution,
    });
    close();
  }

  return <section className="night-seating-card" aria-label="Карточка посадки">
    <strong>Посадка · стол №{seating.tableNumber}</strong>
    <p>№{seating.id}{timezone && ' · '+localStamp(seating.openedAt,timezone)}</p>
    <p>{seating.status === 'OPEN' ? 'За столом' : 'Завершена'} · {seating.bookingId ? 'По брони' : 'Без брони'}</p>
    <p>{seating.details.guests == null ? 'Число гостей не указано' : 'Гостей: ' + seating.details.guests} · {
      'Чей стол · '+previousName}</p>
    {seating.details.note && <p>{seating.details.note}</p>}
    {seating.canEdit && !editor && <button type="button" className="ob-button" disabled={disabled}
      onClick={() => open('details')}>Изменить посадку</button>}
    {seating.payments?.map((payment) => <div key={payment.operationId} className="night-seating-payment">
      <span>{formatMinor(payment.amountMinor)} · {payment.method && methodLabels[payment.method]}</span>
      {seating.canCorrectMoney && !editor && <button type="button" className="ob-button" disabled={disabled}
        onClick={() => open(payment)}>Исправить поступление {formatMinor(payment.amountMinor)}</button>}
    </div>)}
    {seating.payments?.length && !seating.canCorrectMoney
      ? <p className="po-muted">Для денежного исправления закрытой смены нужен отдельный допуск.</p> : null}
    {editor && <form className="night-desk-form" onSubmit={(event) => { event.preventDefault(); submit(); }}>
      <strong>{editor === 'details' ? 'Изменить посадку' : 'Исправить записанное поступление'}</strong>
      {editor === 'details' ? <>
        <label className="ob-field">Фактическое число гостей
          <input type="number" inputMode="numeric" min="1" value={guests}
            onChange={(e) => { setGuests(e.target.value); confirmCapacity(false); }} />
        </label>
        {aboveGuestMaximum && <label className="ob-check">
          <input type="checkbox" checked={capacityConfirmed} onChange={(event) => confirmCapacity(event.target.checked)} />
          Подтверждаю размещение сверх гостевого максимума
        </label>}
        {view.seatingSourceSupported ? <>
          <SeatingOrigin view={view} current={promoter} disabled={disabled||stale}
            table={seating.tableNumber} unknown={!chosen && seating.details.sourceKind==='UNKNOWN'}
            select={id=>{setChosen(true);setPromoter(id)}}/>
        </> : <label className="ob-field">Источник посадки
          <select value={promoter} onChange={(e) => setPromoter(e.target.value)}>
            <option value="">От клуба</option>
            {promoter && !view.promoters?.some(({ id }) => id === promoter) &&
              <option value={promoter}>{sourceName(promoter)}</option>}
            {view.promoters?.map(({ id, name }) => <option key={id} value={id}>{name ?? 'Промоутер'}</option>)}
          </select>
        </label>}
        <label className="ob-field">Комментарий
          <textarea maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      </> : <>
        <p>Записано {formatMinor(editor.amountMinor)}. Исправление относится только к этому поступлению.</p>
        <label className="ob-field">Фактически получено, ₽
          <MoneyInput required inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} />
        </label>
        <label className="ob-field">Способ оплаты<select value={method} onChange={(e) => setMethod(e.target.value as Method)}>
          {Object.entries(methodLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        {method === 'MIXED' && <label className="ob-field">Наличными, ₽
          <MoneyInput required inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value)} />
          {cardMinor !== null && cardMinor > 0n && <span>Картой {formatMinor(String(cardMinor))}</span>}
        </label>}
        {categories(editor).map(({ id, name }) => <label className="ob-field" key={id}>{name}, ₽
          <MoneyInput inputMode="decimal" value={extras[id] ?? ''} onChange={(e) => setExtras({ ...extras, [id]: e.target.value })} />
        </label>)}
        <p className="po-muted">Остаток попадёт в «{editor.allocations.find(({ code }) => code === 'primary')?.name ?? view.categories.primary.name}».</p>
      </>}
      <label className="ob-field">Причина исправления
        <textarea required maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      {problem && <p role="alert">{problem}</p>}
      {stale && <p role="alert">Данные изменились. Отмените правку и сверьте актуальную карточку.</p>}
      {editor === 'details' && view.seatingSourceSupported && !stale &&
        <CorrectionReview seating={seating} view={view} timeZone={timezone}
          before={previousName} after={changed ? describe(view, promoter) : undefined} />}
      <div className={'night-desk-actions night-seating-submit' + (editor === 'details' && view.seatingSourceSupported ? ' staff-edit-actions' : '')}>
        <button className="ob-button po-primary" disabled={disabled || stale || !reason.trim()}>
          {editor === 'details' && view.seatingSourceSupported ? 'Исправить посадку №' + seating.id : 'Подтвердить исправление'}
        </button>
        <button type="button" className="ob-button" onClick={close}>Отмена</button>
      </div>
    </form>}
    {seating.corrections.length > 0 && <details>
      <summary>История исправлений ({seating.corrections.length})</summary>
      <ul>{seating.corrections.map(({ at, actorId, operationId, reason: why, previous, current }, index) =>
        <li key={index}>
          <p>{timezone ? localStamp(at,timezone) : new Date(at).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })} · {why}</p>
          <p>{operationId && previous.amountMinor && current.amountMinor
            ? formatMinor(previous.amountMinor) + ' → ' + formatMinor(current.amountMinor)
            : (previous.guests!==current.guests?'Гости · '+(previous.guests ?? '—') + ' → ' + (current.guests ?? '—') + ' · ':'') +
              sourceName(previous.promoterId,previous.sourceKind) + ' → ' + sourceName(current.promoterId,current.sourceKind)}</p>
          {!operationId && previous.note !== current.note && <p>{previous.note || '—'} → {current.note || '—'}</p>}
          <small>Сотрудник №{actorId}</small>
        </li>)}</ul>
    </details>}
  </section>;
}
