import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronRight, ListFilter } from 'lucide-react';
import { dateLabel, moment } from '../season';
import { abbreviate, status, type Api, type Office, type Stock } from './model';
import { Alert, rewardTop } from './RewardKit';
import { denied, rewardError } from './useRewards';

const operations: Record<string, string> = {
  access: 'Полномочия',
  draft: 'Черновик',
  publish: 'Публикация',
  pause: 'Пауза',
  resume: 'Возобновление',
  end: 'Завершение',
  design: 'Оформление',
  handlers: 'Исполнители',
  adjust: 'Изменён тираж',
  earn: 'Право получено',
  choose: 'Выбор',
  alternative: 'Добровольная замена',
  later: 'Решить позже',
  reserve: 'Резерв',
  cancel: 'Резерв отменён',
  begin: 'Передача начата',
  finish: 'Вручение',
  uncertain: 'На сверку',
  dispute: 'Вопрос гостя',
  delivered: 'Сверка · вручено',
  notDelivered: 'Сверка · не вручено',
  withdraw: 'Утрачено основание',
  restore: 'Основание восстановлено',
  basis: 'Основание обновлено',
  expire: 'Срок права истёк',
  release: 'Срок резерва истёк',
};
const states: Record<string, string> = {
  ...status,
  issue: 'Выдача',
  review: 'Сверка',
  stock: 'Остатки',
  report: 'Отчёты',
  LIVE: 'Действует',
  PAUSED: 'На паузе',
  DRAFT: 'Черновик',
  ENDED: 'Завершено',
};
type Entry = {
  seq: string;
  previous?: string;
  fact: string;
  recorded: string;
  date: string;
  night?: string;
  guest?: string;
  actor?: string;
  handler?: string;
  operation: string;
  offerRevision?: string;
  reward?: string;
  right?: string;
  receipt?: string;
  cycle?: number;
  task?: string;
  edition?: number;
  step?: number;
  item?: string;
  before?: string;
  after?: string;
  state?: keyof typeof status;
  reason: string;
};
type TaskStats = {
  edition: number;
  name: string;
  participants: number;
  finished: number;
  cycles: number;
  unfinished: number;
  entitled: number;
  collected: number;
};
type OfferStats = {
  id: string;
  name: string;
  edition: number;
  rights: number;
  people: number;
  delivered: number;
  alternatives: number;
  expired: number;
  voided: number;
  disputed: number;
  reserved: number;
  handoff: number;
  averageMinutes: number | null;
  items: { name: string; selected: number; delivered: number; stock: Stock }[];
};
type Guests = {
  people: number;
  visits: number;
  repeat: number;
  early: number;
  observed: number;
  returned: number;
  open: number;
  months: { month: string; people: number; visits: number; early: number }[];
};
type Report = {
  start: string;
  end: string;
  at: string;
  zone: string;
  total: number;
  more: boolean;
  entries: Entry[];
  incomplete: boolean;
  tasks: TaskStats[];
  rewards: OfferStats[];
  guests: Guests;
};
type Query = {
  start: string;
  end: string;
  guest?: string;
  employee?: string;
  edition?: number;
  offer?: string;
  status?: string;
  byOperation?: boolean;
  right?: string;
  before?: number;
};

function dates(now: string, zone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(now));
  const one = (name: string) => parts.find((p) => p.type === name)?.value;
  const end = [one('year'), one('month'), one('day')].join('-');
  return { end, start: new Date(Date.parse(end) - 29 * 86400000).toISOString().slice(0, 10) };
}
function Cell({ value, label }: { value: number | string; label: string }) {
  return (
    <div className="rw-cell">
      <strong className="rw-total">{value}</strong>
      <small>{label}</small>
    </div>
  );
}

export function visitsPerGuest(visits: number, people: number) {
  if (!people) return 'Посещений за период нет';
  const mean = visits / people;
  const precision = { maximumFractionDigits: 2 };
  const form = new Intl.PluralRules('ru-RU', precision).select(mean);
  const noun = form === 'one' ? 'визит' : form === 'many' ? 'визитов' : 'визита';
  return mean.toLocaleString('ru-RU', precision) + ' ' + noun + ' на гостя';
}

function GuestsPanel({ g }: { g: Guests }) {
  return (
    <>
      <article className="sp-box">
        <h3>Подтверждённые визиты</h3>
        <div className="rw-grid">
          <Cell value={g.people} label="Гостей" />
          <Cell value={g.visits} label="Ночей у гостей" />
          <Cell value={g.early} label="Ранних входов" />
          <Cell value={g.repeat + ' из ' + g.people} label="Были дважды и чаще" />
        </div>
        <p>{visitsPerGuest(g.visits, g.people)}</p>
        <small>Один гость в одну рабочую ночь учитывается один раз, даже если он не открывал паспорт.</small>
      </article>
      <article className="sp-box">
        <h3>Возврат за 30 дней</h3>
        <strong className="rw-total">
          {g.observed ? g.returned + ' из ' + g.observed : 'Нет закрытых периодов'}
        </strong>
        <p>Ещё наблюдаем · {g.open}</p>
        <small>
          Считаем гостей с новым личным визитом в другую ночь в течение 30 дней после первого вручения по
          правам периода. Сверяем на сегодня. Незавершённые 30 дней не включаем в долю. Влияние программы не
          доказано.
        </small>
      </article>
      <article className="sp-box">
        <h3>По месяцам</h3>
        {g.months.map((m) => (
          <div className="rw-divider" key={m.month}>
            <strong>
              {new Date(m.month + '-01T00:00:00Z').toLocaleDateString('ru-RU', {
                month: 'long',
                year: 'numeric',
                timeZone: 'UTC',
              })}
            </strong>
            <small>
              Гостей {m.people} · визитов {m.visits} · ранних {m.early}
            </small>
          </div>
        ))}
      </article>
    </>
  );
}
function Totals({ report, open }: { report: Report; open: (q: Partial<Query>) => void }) {
  const sum = (field: 'rights' | 'delivered' | 'disputed' | 'reserved' | 'handoff') =>
    report.rewards.reduce((v, o) => v + o[field], 0);
  return (
    <>
      <article className="sp-box sp-live">
        <h3>Права за выбранные ночи</h3>
        <div className="rw-grid">
          <Cell value={sum('rights')} label="Получено прав" />
          <Cell value={sum('delivered')} label="Вручено" />
        </div>
        <p>
          В резерве · {sum('reserved')}
          <br />
          Передают сейчас · {sum('handoff')}
          <br />
          На сверке · {sum('disputed')}
        </p>
        <small>
          По ночи выполнения. Каждое право учтено один раз. Вручения, резервы, передачи и сверки входят в
          число прав. Состояние на {moment(report.at, report.zone)}.
        </small>
        <button className="gc-secondary" type="button" onClick={() => open({})}>
          К операциям <ChevronRight size={16} />
        </button>
      </article>
      <h3>По заданиям</h3>
      {!report.tasks.length && <p>Нет опубликованных заданий.</p>}
      {report.tasks.map((t) => (
        <article className="sp-box" key={t.edition}>
          <div className="sp-row">
            <strong>{t.name}</strong>
            <b>Ред. {t.edition}</b>
          </div>
          <div className="rw-grid">
            <Cell value={t.participants} label="Участвовали" />
            <Cell value={t.finished} label="Выполнили" />
            <Cell value={t.entitled} label="Получили право" />
            <Cell value={t.collected} label="Забрали приз" />
          </div>
          <small>
            Люди без дублей в каждом показателе. Завершено циклов · {t.cycles}. Без завершения в периоде ·{' '}
            {t.unfinished}.
          </small>
          <button type="button" className="gc-back" onClick={() => open({ edition: t.edition })}>
            Операции по заданию <ChevronRight size={16} />
          </button>
        </article>
      ))}
      <h3>По наградам</h3>
      {!report.rewards.length && <p>У клуба пока нет наград для выдачи.</p>}
      {report.rewards.map((o) => (
        <article className="sp-box" key={o.id}>
          <div className="sp-row">
            <strong>{o.name}</strong>
            <b>Ред. {o.edition}</b>
          </div>
          <p>
            У {o.people} гостей · {o.rights} прав. Вручено {o.delivered}, из них замен {o.alternatives}.
          </p>
          <small>
            В резерве {o.reserved} · передают сейчас {o.handoff}
            <br />
            Истекло {o.expired} · без основания {o.voided} · на сверке {o.disputed}
          </small>
          <small>
            От получения права до подтверждения вручения ·{' '}
            {o.averageMinutes === null ? 'нет данных' : o.averageMinutes + ' мин. в среднем'}
          </small>
          {o.items.map((it, i) => (
            <div className="rw-divider" key={i}>
              <b>{it.name}</b>
              <p>
                Выбран по {it.selected} из {o.rights} прав · вручено {it.delivered}
              </p>
              <small>
                Фонд сейчас ·{' '}
                {it.stock.free === null
                  ? 'без лимита'
                  : 'свободно ' + it.stock.free + ', занято ' + it.stock.occupied}
              </small>
            </div>
          ))}
          <button className="gc-back" type="button" onClick={() => open({ offer: o.id })}>
            К записям награды <ChevronRight size={16} />
          </button>
        </article>
      ))}
      <details className="sp-box rw-conditions">
        <summary>Как считаем</summary>
        <div className="rw-flow">
          <p>
            Участник получил зачёт хотя бы за одну ночь задания. Выполнение — последняя ступень. Право может
            появиться и на промежуточной ступени.
          </p>
          <p>
            Выбор — текущий вариант у права, включая вручённый. Замена — гость выбрал иной вариант при
            отсутствии первого и получил его.
          </p>
          <p>
            Исправления меняют прогресс, но не стирают прежние выдачи. Фонд показан на момент запроса,
            независимо от периода.
          </p>
        </div>
      </details>
      <GuestsPanel g={report.guests} />
    </>
  );
}

function JournalRow({ row, zone, open }: { row: Entry; zone: string; open: (q: Partial<Query>) => void }) {
  const text = (source?: string) =>
    source
      ? source
          .split(', ')
          .map((value) => states[value] ?? value)
          .join(', ')
      : '—';
  return (
    <details className="sp-box rw-conditions">
      <summary>
        <strong>{operations[row.operation] ?? row.operation}</strong>
        <small>
          № {row.seq} · {moment(row.fact, zone)}
        </small>
        {row.guest && <small>{row.guest}</small>}
        <small>{[row.reward, row.item].filter(Boolean).join(' · ')}</small>
      </summary>
      <div className="rw-flow">
        <p>
          {text(row.before)} → {text(row.after)}
        </p>
        {row.reason && <p>{row.reason}</p>}
        <small>Исполнил · {row.actor ?? 'Автоматически'}</small>
        {row.handler && row.handler !== row.actor && <small>Выдавал · {row.handler}</small>}
        {row.task && (
          <small>
            {row.task} · ред. {row.edition} · ступень {row.step}
            {row.cycle ? ' · цикл ' + row.cycle : ''}
          </small>
        )}
        {row.offerRevision && <small>Редакция награды · {row.offerRevision}</small>}
        {row.night && <small>Ночь основания · {row.night}</small>}
        <small>Дата операции · {row.date}</small>
        <small>
          Событие · {moment(row.fact, zone)}
          <br />
          Записано · {moment(row.recorded, zone)}
        </small>
        {row.previous && <small>Предыдущая операция № {row.previous}</small>}
        {row.receipt && <small>Квитанция № {abbreviate(row.receipt)}</small>}
        {row.right && (
          <button type="button" className="gc-back" onClick={() => open({ right: row.right })}>
            История права № {abbreviate(row.right)} <ChevronRight size={16} />
          </button>
        )}
      </div>
    </details>
  );
}

export function RewardReport({
  api,
  url,
  data,
  initial,
  onDenied,
}: {
  api: Api;
  url: string;
  data: Office;
  initial: 'stats' | 'journal';
  onDenied: () => void;
}) {
  const [first] = useState<Query>(() => dates(data.now, data.zone));
  const [query, filter] = useState(first);
  const [tab, choose] = useState(initial);
  const [report, show] = useState<Report>();
  const [note, say] = useState('');
  const [busy, wait] = useState(false);
  const active = useRef<AbortController>();
  const guard = useRef(onDenied);
  guard.current = onDenied;
  const load = useCallback(
    async (input: Query, append = false) => {
      active.current?.abort();
      const control = new AbortController();
      active.current = control;
      if (!append) show(undefined);
      if (
        !input.start ||
        !input.end ||
        input.end < input.start ||
        Date.parse(input.end) - Date.parse(input.start) >= 366 * 86400000
      ) {
        say('Выберите до 366 рабочих дат включительно.');
        wait(false);
        return;
      }
      say('');
      wait(true);
      try {
        const next = await api<Report>(url + '/report', {
          method: 'POST',
          data: input,
          signal: control.signal,
        });
        if (!control.signal.aborted)
          show((prev) => (append && prev ? { ...next, entries: [...prev.entries, ...next.entries] } : next));
      } catch (e) {
        if (control.signal.aborted) return;
        if (append && !denied(e)) {
          say(
            'Продолжение не загрузилось. Прежние операции остались на экране. Нажмите «Ещё операции», чтобы повторить.',
          );
          return;
        }
        show(undefined);
        say(rewardError(e));
        if (denied(e)) guard.current();
      } finally {
        if (!control.signal.aborted) wait(false);
      }
    },
    [url, api],
  );
  useEffect(() => {
    void load(first);
    return () => active.current?.abort();
  }, [load, first]);
  const open = (part: Partial<Query>) => {
    const next = { start: report?.start ?? first.start, end: report?.end ?? first.end, ...part };
    setApplied(next);
    choose('journal');
    filter(next);
    void load(next);
    rewardTop();
  };
  const patch = (q: Partial<Query>) => filter((prev) => ({ ...prev, ...q }));
  const showLog = tab === 'journal';
  const editions = new Map(data.offers?.filter((o) => o.goal).map((o) => [o.terms.edition, o.goal!.name]));
  const [applied, setApplied] = useState<Query>(first);
  const selection = [
    applied.right && 'Право № ' + abbreviate(applied.right),
    applied.guest && 'Гость · ' + applied.guest,
    applied.employee && 'Сотрудник · ' + applied.employee,
    applied.edition && 'Редакция ' + applied.edition,
    applied.offer && (data.offers.find((o) => o.id === applied.offer)?.terms.name ?? 'Выбрана награда'),
    applied.status && status[applied.status as keyof typeof status],
  ]
    .filter(Boolean)
    .join(' · ');
  function apply(all: Query) {
    const selected = showLog ? all : { start: all.start, end: all.end };
    setApplied(selected);
    filter(selected);
    void load(selected);
  }
  return (
    <>
      <div className="sp-tabs">
        <button
          type="button"
          aria-pressed={!showLog}
          onClick={() => {
            choose('stats');
            const dates = { start: report?.start ?? first.start, end: report?.end ?? first.end };
            filter(dates);
            void load(dates);
          }}
        >
          Результаты
        </button>
        <button type="button" aria-pressed={showLog} onClick={() => open({})}>
          Журнал
        </button>
      </div>
      <details className="sp-box rw-conditions" key={tab}>
        <summary>
          <span className="rw-row">
            <b>
              {dateLabel(report?.start ?? query.start)} — {dateLabel(report?.end ?? query.end)}
            </b>
            <ListFilter size={18} />
          </span>
          <small>{showLog ? 'Период и фильтры' : 'Рабочие ночи клуба'}</small>
        </summary>
        <div className="rw-flow">
          <label>
            С даты
            <input type="date" value={query.start} onChange={(e) => patch({ start: e.target.value })} />
          </label>
          <label>
            По дату включительно
            <input type="date" value={query.end} onChange={(e) => patch({ end: e.target.value })} />
          </label>
          {showLog && (
            <>
              <label className="sp-check">
                <input
                  type="checkbox"
                  checked={!!query.byOperation}
                  onChange={(e) => patch({ byOperation: e.target.checked })}
                />
                По дате операции
              </label>
              <label>
                Гость
                <input
                  value={query.guest ?? ''}
                  maxLength={100}
                  onChange={(e) => patch({ guest: e.target.value })}
                />
              </label>
              <label>
                Сотрудник
                <input
                  value={query.employee ?? ''}
                  maxLength={100}
                  onChange={(e) => patch({ employee: e.target.value })}
                />
              </label>
              <label>
                Задание
                <select
                  value={query.edition ?? ''}
                  onChange={(e) => patch({ edition: Number(e.target.value) || undefined })}
                >
                  <option value="">Все задания</option>
                  {[...editions].map(([id, name]) => (
                    <option key={id} value={id}>
                      {name} · {id}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Награда
                <select value={query.offer ?? ''} onChange={(e) => patch({ offer: e.target.value })}>
                  <option value="">Все награды</option>
                  {data.offers
                    .filter((o) => o.state !== 'DRAFT')
                    .map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.terms.name} · {o.terms.edition}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Текущий статус права
                <select value={query.status ?? ''} onChange={(e) => patch({ status: e.target.value })}>
                  <option value="">Все статусы</option>
                  {Object.entries(status).map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          <button type="button" className="gc-primary" disabled={busy} onClick={() => apply(query)}>
            Применить
          </button>
          <button type="button" className="gc-secondary" onClick={() => apply(first)}>
            Сбросить
          </button>
        </div>
      </details>
      {busy && <p role="status">Сверяем операции…</p>}
      {!report && <Alert note={note} />}
      {report && (
        <>
          {report.incomplete && <small>Период ещё открыт. Показатели предварительные.</small>}
          {showLog ? (
            <>
              <b>Операций · {report.total}</b>
              <small>
                {applied.byOperation
                  ? 'По рабочей дате операции'
                  : 'По ночи получения права. Без права — по дате операции.'}
              </small>
              {selection && (
                <div className="sp-box rw-flow">
                  <b>{selection}</b>
                  <button type="button" className="gc-back" onClick={() => open({})}>
                    снять фильтр
                  </button>
                </div>
              )}
              {!report.entries.length && <p>Нет операций с этими условиями.</p>}
              {report.entries.map((row) => (
                <JournalRow row={row} key={row.seq} zone={report.zone} open={open} />
              ))}
              <Alert note={note} />
              {report.more && (
                <button
                  type="button"
                  className="gc-secondary"
                  disabled={busy}
                  onClick={() => void load({ ...applied, before: Number(report.entries.at(-1)!.seq) }, true)}
                >
                  Ещё операции
                </button>
              )}
            </>
          ) : (
            <Totals report={report} open={open} />
          )}
        </>
      )}
    </>
  );
}
