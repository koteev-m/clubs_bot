import { useEffect, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { useTelegram } from '../../app/providers/TelegramProvider';
import { depositMoney, depositTotal, type DepositRule } from '../../shared/bookingDeposit';
import { rublesToMinor } from '../../shared/depositMoney';
import { mapAdminErrorMessage } from '../admin/utils/adminErrors';
import { createClientLayoutApi, type ClientLayoutTable, type LayoutState } from './layout.api';
import './table-deposit-settings.css';

type Draft = { mode: DepositRule['mode']; base: string; included: string; extra: string };
type Selection = { hall: string; table: string };

const amountLabel = (minor: string) => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(Number(minor) / 100);
const parseAmount = (rubles: string) => rublesToMinor(rubles.replace(/\s/g, ''));

function draftOf(rule: DepositRule): Draft {
  return { mode: rule.mode, base: amountLabel(rule.baseMinor), included: String(rule.includedGuests ?? ''),
    extra: rule.mode === 'FIXED' ? '' : amountLabel(rule.extraMinor) };
}

function ruleOf(draft: Draft, capacity: number, pricingCapacity: number): DepositRule | undefined {
  const base = parseAmount(draft.base);
  if (base == null || !Number.isInteger(capacity) || capacity < 1 || capacity > 50) return;
  if (draft.mode === 'FIXED') return { mode: 'FIXED', baseMinor: String(base), includedGuests: null, extraMinor: '0' };
  const included = Number(draft.included);
  const extra = parseAmount(draft.extra);
  if (!Number.isInteger(included) || included < 1 || included > capacity || extra == null || extra === 0n) return;
  const rule: DepositRule = { mode: draft.mode, baseMinor: String(base), includedGuests: included, extraMinor: String(extra) };
  return depositTotal(rule, pricingCapacity) <= 999999999999n ? rule : undefined;
}

function RuleFields({ draft, change, rule, capacity }: {
  draft: Draft; change: (next: Draft) => void; rule?: DepositRule; capacity: number;
}) {
  const set = (key: keyof Draft, value: string) => change({ ...draft, [key]: value });
  const first = rule?.includedGuests ?? capacity;
  const examples = rule ? Array.from({ length: Math.min(3, capacity - first + 1) }, (_, i) => first + i) : [];
  return <>
    <h2>Депозит</h2>
    <fieldset className="tds-modes" aria-label="Режим депозита">
      <label><input type="radio" checked={draft.mode === 'FIXED'} onChange={() => change({ ...draft, mode: 'FIXED' })} />Фиксированный</label>
      <label><input type="radio" checked={draft.mode === 'PER_GUEST'} onChange={() => change({ ...draft, mode: 'PER_GUEST' })} />С доплатой</label>
    </fieldset>
    <label>{draft.mode === 'FIXED' ? 'Фиксированный депозит, ₽' : 'Базовый депозит, ₽'}
      <input inputMode="decimal" value={draft.base} onChange={(event) => set('base', event.target.value)} /></label>
    {draft.mode === 'PER_GUEST' && <>
      <label>Гостей в базовом депозите<input type="number" min="1" max={capacity} value={draft.included}
        onChange={(event) => set('included', event.target.value)} /></label>
      <label>За каждого следующего, ₽<input inputMode="decimal" value={draft.extra}
        onChange={(event) => set('extra', event.target.value)} /></label>
      {Number(draft.included) > 0 && <p>Доплата начинается с {Number(draft.included) + 1}-го гостя.</p>}
    </>}
    {rule && <section className="tds-preview">
      <h2>Пример расчёта</h2>
      {examples.map((count) => <div key={count}>
        <span>{rule.mode === 'FIXED' ? 'За стол' : count + ' гостей'}</span><strong>{depositMoney(depositTotal(rule, count))}</strong>
      </div>)}
    </section>}
  </>;
}

function RuleEditor({ table, hallName, nightId, changeNight, save, busy }: {
  table: ClientLayoutTable; hallName: string; nightId?: string; changeNight: (id: string | undefined) => void;
  save: (fields: { capacity?: number; recommendedCapacity?: number; staffCapacity?: number; depositRule: DepositRule | null; nightId?: string }) => void; busy: boolean;
}) {
  const ordinary = table.depositRule!;
  const nights = table.nightDepositRules ?? [];
  const night = nights.find(({ id }) => id === nightId);
  const [capacity, setCapacity] = useState(String(table.capacity));
  const [recommended, setRecommended] = useState(String(table.recommendedCapacity ?? table.capacity));
  const [staff, setStaff] = useState(String(table.staffCapacity ?? table.capacity));
  const limitsValid = /^[0-9]+$/.test(recommended) && /^[0-9]+$/.test(staff) &&
    Number(recommended) >= 1 && Number(recommended) <= Number(capacity) &&
    Number(staff) >= Number(capacity) && Number(staff) <= 50;
  const [special, setSpecial] = useState(Boolean(night?.rule));
  const [draft, setDraft] = useState(() => draftOf(night?.rule ?? ordinary));
  const maximum = Number(capacity);
  const rule = ruleOf(draft, maximum, Number(staff));
  const editable = !nightId || special;
  if (nightId && !night) return <p role="alert">Ночь недоступна для настройки.</p>;
  return <form className="tds-form" onSubmit={(event) => {
    event.preventDefault();
    if (busy || (!nightId && !limitsValid) || (editable && !rule)) return;
    save(nightId ? { nightId, depositRule: special ? rule! : null } : { capacity: maximum, recommendedCapacity: Number(recommended), staffCapacity: Number(staff), depositRule: rule! });
  }}>
    <p className="tds-context">Стол № {table.tableNumber} · {hallName}</p>
    {night ? <>
      <label>Ночь<select aria-label="Ночь" value={nightId} onChange={(event) => changeNight(event.target.value)}>
        {nights.map((item) => <option key={item.id} value={item.id}>{dateLabel(item.date)}</option>)}
      </select></label>
      <fieldset className="tds-mode-night" aria-label="Условия ночи">
        <label><input type="radio" checked={!special} onChange={() => setSpecial(false)} />Как в настройках стола</label>
        <label><input type="radio" checked={special} onChange={() => setSpecial(true)} />Особые условия на эту ночь</label>
      </fieldset>
    </> : <>
      <h2>Вместимость</h2>
      <label>Рекомендуемое число гостей
        <input type="number" inputMode="numeric" required min="1" max={maximum} value={recommended}
          onChange={(event) => setRecommended(event.target.value)} />
      </label>
      <label>Максимум для самостоятельной брони
        <input type="number" inputMode="numeric" required min="1" max="50" value={capacity}
          onChange={(event) => {
            const next = event.target.value;
            if (recommended === capacity) setRecommended(next);
            if (staff === capacity) setStaff(next);
            setCapacity(next);
          }} />
      </label>
      <p>При превышении рекомендации гость увидит предупреждение. Депозит определяется отдельно.</p>
      <label>Максимум для индивидуальной договорённости
        <input type="number" inputMode="numeric" required min={maximum} max="50" value={staff}
          onChange={(event) => setStaff(event.target.value)} />
      </label>
      <p>Превышение гостевого максимума подтверждает сотрудник с правом на эту операцию.</p>
    </>}
    {editable && <RuleFields draft={draft} change={setDraft} capacity={maximum} rule={rule} />}
    {night && !special && <p>Для этой ночи применяется обычное условие стола.</p>}
    {!night && <>
      <button type="button" disabled={!nights.length || busy} className="tds-night" onClick={() => changeNight(nights[0]?.id)}>
        <CalendarDays aria-hidden="true" />Условия на отдельную ночь<ChevronRight aria-hidden="true" />
      </button>
      <p>По умолчанию — настройки стола.</p>
    </>}
    <p className="tds-note">Подтверждённые брони сохранят свои условия.</p>
    <button className="tds-primary" disabled={busy || (!nightId && !limitsValid) || (editable && !rule)}>Сохранить</button>
  </form>;
}

function dateLabel(date: string) {
  return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(date + 'T00:00:00Z'));
}

export default function TableDepositSettings({ credential, club, initial, initialNight, back }: {
  credential: string; club: string; initial?: Selection; initialNight?: string; back: () => void;
}) {
  const telegram = useTelegram();
  const [selection, select] = useState(initial);
  const [night, changeNight] = useState(initialNight);
  const [state, setState] = useState<LayoutState>({ saving: false, pending: false });
  const [denied, setDenied] = useState(false);
  const [notice, setNotice] = useState('');
  const [api, setApi] = useState<ReturnType<typeof createClientLayoutApi>>();
  useEffect(() => {
    const client = createClientLayoutApi(credential, club, setState, () => setDenied(true));
    setApi(client);
    void client.load().catch(() => undefined);
    return () => client.dispose();
  }, [credential, club]);
  const choices = state.layout?.halls.flatMap((hall) => hall.tables.filter((table) => table.depositRule)
    .map((table) => ({ hall, table }))) ?? [];
  const picked = choices.find(({ hall, table }) => hall.id === selection?.hall && table.id === selection?.table);
  const writable = !denied && state.layout?.permissions.includes('client.club.layout.write');
  function navigateBack() {
    if (state.saving || state.pending) return;
    if (night && !initialNight) changeNight(undefined);
    else back();
  }
  return <section className="tds-screen" data-theme={telegram.colorScheme}>
    <button type="button" className="tds-back" disabled={state.saving || state.pending} onClick={navigateBack}>
      <ChevronLeft aria-hidden="true" />{night && !initialNight ? 'К настройкам стола' : initialNight ? 'К календарю' : 'К столам'}
    </button>
    <h1>{night ? 'Условия на отдельную ночь' : 'Настройки стола'}</h1>
    {state.error && <p role="alert">{mapAdminErrorMessage(state.error)}</p>}
    {notice && <p role="status">{notice}</p>}
    {state.pending && <button type="button" disabled={state.saving} onClick={() => {
      void api?.retry().then(() => setNotice('Условия сохранены.'), () => undefined);
    }}>Повторить сохранение</button>}
    {state.error?.code === 'version_conflict' && <button type="button" onClick={() => {
      void api?.load().catch(() => undefined);
    }}>Загрузить актуальные условия</button>}
    {!state.layout && !state.error && !denied && <p role="status">Загружаем условия…</p>}
    {state.layout && !writable && <p role="alert">У вас нет права менять настройки столов.</p>}
    {writable && !initial && <label>Стол<select value={picked?.table.id ?? ''} disabled={state.pending || state.saving}
      onChange={(event) => {
        const next = choices.find(({ table }) => table.id === event.target.value);
        select(next && { hall: next.hall.id, table: next.table.id });
      }}>
      <option value="">Выберите стол</option>
      {choices.map(({ hall, table }) => <option key={table.id} value={table.id}>Стол № {table.tableNumber} · {hall.name}</option>)}
    </select></label>}
    {writable && picked && <RuleEditor key={picked.table.id + ':' + picked.hall.layoutRevision + ':' + (night ?? '')}
      hallName={picked.hall.name} table={picked.table} nightId={night} changeNight={(id) => { setNotice(''); changeNight(id); }}
      busy={state.pending || state.saving} save={(fields) => {
        setNotice('');
        void api?.updateDeposit(picked.hall.id, picked.table.id, fields)
          .then(() => setNotice('Условия сохранены.'), () => undefined);
      }} />}
  </section>;
}
