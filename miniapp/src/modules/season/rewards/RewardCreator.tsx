import { Plus, X } from 'lucide-react';
import { businessRoleNames, type BusinessRole } from '../../client/onboarding.types';
import { moment, dateLabel } from '../season';
import { Availability, Conditions, Cover, type Artwork } from './RewardKit';
import {
  abbreviate,
  confirmationOrder,
  isGift,
  guarantee,
  hours,
  kinds,
  limited,
  problem,
  ruleText,
  weekdays,
  type Assignment,
  type Goal,
  type Item,
  type Offer,
  type Office,
  type Terms,
} from './model';

export type Edit = {
  initial?: Offer;
  terms: Terms;
  previous?: string;
  mode: 'design' | 'create';
  preview: boolean;
  dirty: boolean;
};
export const assignmentText = (a: Assignment) =>
  [a.name, businessRoleNames[a.role as BusinessRole] ?? a.role, abbreviate(a.id)].join(' · ');
export function template(state: Office, source?: Offer, copy = false): Edit {
  const terms = source?.terms;
  const open = state.goals?.find(
    (g) =>
      g.future &&
      g.source === 'visit' &&
      (!copy || g.edition !== terms?.edition) &&
      g.steps.some(
        (s) =>
          !state.offers.some(
            (o) => o.state !== 'DRAFT' && o.terms.edition === g.edition && o.terms.step === s.count,
          ),
      ),
  );
  const step = open?.steps.find(
    (s) =>
      !state.offers.some(
        (o) => o.state !== 'DRAFT' && o.terms.edition === open.edition && o.terms.step === s.count,
      ),
  );
  const initial: Terms = terms ?? {
    name: '',
    description: '',
    edition: open?.edition ?? 0,
    step: step?.count ?? 0,
    items: [{ kind: 'gift', name: '', quantity: 1 }],
    guarantee: null,
    days: 7,
    reserveMinutes: 60,
    perGuest: 1,
    weekdays: [1, 2, 3, 4, 5, 6, 7],
    from: '00:00',
    until: '00:00',
    instructions: '',
    place: '',
    handlers: [],
    image: null,
  };
  if (copy && source)
    return {
      terms: {
        ...initial,
        edition: open?.edition ?? 0,
        step: step?.count ?? 0,
        perGuest: 1,
        guarantee: null,
        items: initial.items.map((i) => ({ ...i, quantity: i.quantity === null ? null : 0 })),
      },
      previous: source.id,
      mode: 'create',
      dirty: false,
      preview: false,
    };
  return {
    initial: source,
    mode: source && source.state !== 'DRAFT' ? 'design' : 'create',
    terms: initial,
    dirty: false,
    preview: false,
  };
}

function NumberField({
  label,
  value,
  change,
  max = 1000000,
}: {
  label: string;
  value: number;
  change: (n: number) => void;
  max?: number;
}) {
  return (
    <label>
      {label}
      <input
        type="number"
        inputMode="numeric"
        min={1}
        max={max}
        step={1}
        value={value || ''}
        onChange={(e) => change(Number(e.target.value))}
      />
    </label>
  );
}
function ItemForm({
  item,
  index,
  remove,
  change,
}: {
  item: Item;
  index: number;
  remove?: () => void;
  change: (i: Item) => void;
}) {
  return (
    <div className="rw-flow rw-divider">
      <div className="rw-row">
        <b>Вариант {index + 1}</b>
        {remove && (
          <button type="button" className="gc-back" onClick={remove}>
            <X size={16} />
            Убрать
          </button>
        )}
      </div>
      <label>
        Вид награды
        <select
          value={item.kind}
          onChange={(e) => {
            const kind = e.target.value as Item['kind'];
            change({
              kind,
              name: item.name,
              quantity: limited({ ...item, kind }) ? (item.quantity ?? 1) : null,
            });
          }}
        >
          {Object.entries(kinds).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Что получит гость
        <input value={item.name} maxLength={80} onChange={(e) => change({ ...item, name: e.target.value })} />
      </label>
      {!limited(item) && (
        <label className="sp-check">
          <input
            type="checkbox"
            checked={item.quantity === null}
            onChange={(e) => change({ ...item, quantity: e.target.checked ? null : 1 })}
          />
          Без количественного лимита
        </label>
      )}
      {item.quantity !== null && (
        <NumberField
          label="Тираж, шт."
          value={item.quantity}
          change={(quantity) => change({ ...item, quantity })}
        />
      )}
    </div>
  );
}

export function editorIssue(state: Office, terms: Terms): string {
  const goal = state.goals?.find((g) => g.edition === terms.edition);
  const reason = problem(terms, goal);
  if (reason) return reason;
  if (state.paused) return 'Паспорт на паузе. Перед запуском возобновите программу.';
  if (
    state.offers.some(
      (o) => o.state !== 'DRAFT' && o.terms.edition === terms.edition && o.terms.step === terms.step,
    )
  )
    return 'Эта ступень уже связана с подарком. Выберите другую или создайте новую редакцию задания в паспорте.';
  const handlers = state.staff?.filter((a) => a.grants.includes('issue')) ?? [];
  if (!handlers.length || terms.handlers.some((id) => !handlers.some((a) => a.id === id)))
    return 'Проверьте назначения в разделе «Исполнители и права».';
  if (terms.items.some((i) => i.quantity !== null) && !state.permissions.includes('stock'))
    return 'Публикация с тиражом требует права на управление остатками. Сохраните черновик.';
  return '';
}

function GoalFields({
  state,
  terms: t,
  goal,
  change,
}: {
  state: Office;
  terms: Terms;
  goal?: Goal;
  change: (v: Partial<Terms>) => void;
}) {
  return (
    <article className="sp-box">
      <h3>За что получат</h3>
      <label>
        Задание
        <select
          value={t.edition}
          onChange={(e) => {
            const target = state.goals?.find((g) => g.edition === Number(e.target.value));
            change({ edition: target?.edition ?? 0, step: target?.steps[0]?.count ?? 0, perGuest: 1 });
          }}
        >
          <option value={0}>Выберите задание</option>
          {state.goals?.map((g) => (
            <option key={g.edition} value={g.edition}>
              {g.name} · ред. {g.edition}
              {!g.future ? ' · старт прошёл' : ''}
            </option>
          ))}
        </select>
      </label>
      {goal ? (
        <>
          <label>
            Ступень
            <select value={t.step} onChange={(e) => change({ step: Number(e.target.value) })}>
              {goal.steps.map((s) => (
                <option key={s.count} value={s.count}>
                  {s.count} · {s.label}
                </option>
              ))}
            </select>
          </label>
          <p>{ruleText(goal, t.step)}</p>
          {(goal.period === 'rolling' || goal.period === 'window') && (
            <p>
              Период программы · {dateLabel(goal.start)} — {dateLabel(goal.end)}
            </p>
          )}
          <small>
            {goal.launch ? 'Запуск с ночи ' + dateLabel(goal.launch) : 'Нет подходящих ночей'}.{' '}
            {goal.repeat ? 'Новая возможность в каждом цикле.' : 'Одно выполнение.'}
          </small>
          {goal.repeat && (
            <NumberField
              label="Лимит прав на гостя"
              value={t.perGuest}
              max={366}
              change={(perGuest) => change({ perGuest })}
            />
          )}
          {goal.source !== 'visit' && (
            <p className="rw-alert">
              По этому условию возможна игровая отметка. Для выдачи нужна цель, где каждый визит личный.
            </p>
          )}
        </>
      ) : (
        <p>
          Опубликуйте в паспорте задание со стартом в будущую рабочую ночь. Можно сохранить черновик награды.
        </p>
      )}
      <small>Основание, период и повторы заданы в паспорте. Старые визиты новых прав не создают.</small>
    </article>
  );
}

export function HandlerChoice({
  state,
  chosen,
  update,
}: {
  state: Office;
  chosen: string[];
  update: (rows: string[]) => void;
}) {
  const handlers = state.staff?.filter((a) => a.grants.includes('issue')) ?? [];
  return (
    <article className="sp-box">
      <h3>Кто может выдать</h3>
      {!handlers.length && <p>Пока нет сотрудников с правом выдачи.</p>}
      <small>
        Если никто не выбран, выдавать может любой сотрудник с отдельным правом выдачи этого клуба.
      </small>
      {handlers.map((a) => (
        <label className="sp-check" key={a.id}>
          <input
            type="checkbox"
            checked={chosen.includes(a.id)}
            onChange={(e) =>
              update(e.target.checked ? [...chosen, a.id] : chosen.filter((id) => id !== a.id))
            }
          />
          {assignmentText(a)}
        </label>
      ))}
      {chosen.some((id) => !handlers.some((a) => a.id === id)) && (
        <button
          type="button"
          className="gc-secondary"
          onClick={() => update(chosen.filter((id) => handlers.some((a) => a.id === id)))}
        >
          Сбросить недоступные назначения
        </button>
      )}
    </article>
  );
}

export function Editor({
  state,
  edit,
  update,
  preview,
  save,
  access,
}: {
  state: Office;
  edit: Edit;
  update: (e: Edit) => void;
  save: (publish: boolean) => void;
  preview: () => void;
  access: Artwork;
}) {
  const { terms: t } = edit;
  const design = edit.mode === 'design';
  const gift = isGift(t.items[0]?.kind);
  const goal = state.goals?.find((g) => g.edition === t.edition) ?? edit.initial?.goal;
  const change = (part: Partial<Terms>) => update({ ...edit, terms: { ...t, ...part }, dirty: true });
  const conflict = design ? '' : editorIssue(state, t);
  const offer: Offer = edit.initial
    ? { ...edit.initial, terms: t, goal }
    : { id: '', revision: 0, terms: t, goal, state: 'DRAFT', left: null };
  if (edit.preview)
    return (
      <>
        <p className="sp-kicker">Глазами гостя</p>
        <Cover offer={offer} access={access} tag={goal?.name ?? 'Награда клуба'} />
        <p>{guarantee(t)}</p>
        {t.items.map((item, i) => (
          <div className="sp-box" key={i}>
            <strong>{item.name}</strong>
            <Availability offer={offer} index={i} />
          </div>
        ))}
        <Conditions offer={offer} expanded />
        {design ? (
          <p>Изменятся только название, описание и обложка. Права и остатки сохранятся.</p>
        ) : (
          <article className="sp-box sp-live">
            <b>{goal?.launch ? 'Запуск с ночи ' + dateLabel(goal.launch) : 'Уточните ночь запуска'}</b>
            <p>
              {t.perGuest === 1 ? 'Одно право на гостя.' : 'Лимит прав на гостя · ' + t.perGuest + '.'}{' '}
              {t.guarantee ? 'Закрепится единиц · ' + t.guarantee + '.' : 'Один вариант по каждому праву.'}
            </p>
            <small>
              Сверьте описание с выбранными вариантами. У каждой редакции свой фонд. Прежние права и резервы
              сохранятся.
            </small>
          </article>
        )}
        {!!conflict && <p className="rw-alert">{conflict}</p>}
        <button
          type="button"
          className="gc-primary"
          disabled={!!conflict || !t.name.trim()}
          onClick={() => save(true)}
        >
          {design ? 'Сохранить оформление' : 'Опубликовать с выбранной ночи'}
        </button>
        <button type="button" className="gc-secondary" onClick={preview}>
          Изменить
        </button>
      </>
    );
  return (
    <>
      {edit.previous && (
        <p className="sp-hint">
          Новая редакция. Выберите новое задание и подтвердите отдельный тираж. Старые права и обязательства
          сохранятся.
        </p>
      )}
      {!design && <GoalFields state={state} terms={t} goal={goal} change={change} />}
      <article className="sp-box">
        <h3>Карточка награды</h3>
        <label>
          Название
          <input value={t.name} maxLength={80} onChange={(e) => change({ name: e.target.value })} />
        </label>
        <label>
          Описание
          <textarea
            rows={3}
            maxLength={500}
            value={t.description}
            onChange={(e) => change({ description: e.target.value })}
          />
        </label>
        <small>При смене приза сверьте текст с новыми условиями.</small>
        {state.images?.length ? (
          <>
            <label>
              Обложка из витрины
              <select value={t.image ?? ''} onChange={(e) => change({ image: e.target.value || null })}>
                <option value="">Без фотографии</option>
                {state.images.map((id, i) => (
                  <option value={id} key={id}>
                    Фото {i + 1}
                  </option>
                ))}
              </select>
            </label>
            {t.image && <Cover offer={offer} access={access} tag="Обложка" />}
          </>
        ) : (
          <small>Без фотографии. Для обложки подойдут опубликованные изображения витрины клуба.</small>
        )}
      </article>
      {!design && (
        <>
          <article className="sp-box">
            <h3>Приз и альтернатива</h3>
            <small>Один вариант на выбор. Тираж учитывается отдельно для этой награды.</small>
            {t.items.map((item, i) => (
              <ItemForm
                key={i}
                index={i}
                item={item}
                remove={
                  t.items.length > 1
                    ? () => change({ items: t.items.filter((_, n) => n !== i), guarantee: null })
                    : undefined
                }
                change={(value) =>
                  change({
                    items: t.items.map((v, n) => (n === i ? value : v)),
                    guarantee: value.quantity === null ? null : t.guarantee,
                  })
                }
              />
            ))}
            {t.items.length < 8 && (
              <button
                type="button"
                className="gc-secondary"
                onClick={() =>
                  change({
                    items: [...t.items, { kind: 'privilege', name: '', quantity: null }],
                    guarantee: null,
                  })
                }
              >
                <Plus size={18} />
                Добавить вариант
              </button>
            )}
            {t.items.length === 1 && t.items[0].quantity !== null && (
              <>
                <label className="sp-check">
                  <input
                    type="checkbox"
                    checked={t.guarantee !== null}
                    onChange={(e) => change({ guarantee: e.target.checked ? t.items[0].quantity : null })}
                  />
                  {gift ? 'Гарантировать конкретный подарок' : 'Гарантировать получение награды'}
                </label>
                {t.guarantee !== null && (
                  <>
                    <NumberField
                      label={gift ? 'Сколько подарков гарантируете' : 'Сколько мест гарантируете'}
                      value={t.guarantee}
                      change={(guarantee) => change({ guarantee })}
                    />
                    <small>
                      Награды закрепляются в порядке подтверждения результатов. {confirmationOrder}
                      {goal?.repeat &&
                        ' Каждый зачтённый цикл занимает одно место в пределах лимита на гостя.'}
                    </small>
                  </>
                )}
              </>
            )}
            <small>
              Тираж должен покрывать все обещанные награды. Для ограниченного выбора нужна замена без лимита.
            </small>
          </article>
          <article className="sp-box">
            <h3>Как получить</h3>
            <div className="rw-grid">
              <NumberField
                label="Право, дней"
                max={3650}
                value={t.days}
                change={(days) => change({ days })}
              />
              <NumberField
                label="Резерв, мин."
                max={10080}
                value={t.reserveMinutes}
                change={(reserveMinutes) => change({ reserveMinutes })}
              />
            </div>
            <b>Дни выдачи</b>
            <div className="rw-pills rw-week">
              {weekdays.map((day, i) => {
                const active = t.weekdays.includes(i + 1);
                return (
                  <button
                    aria-pressed={active}
                    type="button"
                    key={day}
                    onClick={() =>
                      change({
                        weekdays: active
                          ? t.weekdays.filter((v) => v !== i + 1)
                          : [...t.weekdays, i + 1].sort(),
                      })
                    }
                  >
                    {day}
                  </button>
                );
              })}
            </div>
            <div className="rw-grid">
              <label>
                С<input type="time" value={t.from} onChange={(e) => change({ from: e.target.value })} />
              </label>
              <label>
                До
                <input type="time" value={t.until} onChange={(e) => change({ until: e.target.value })} />
              </label>
            </div>
            {t.from && t.until && t.weekdays.length > 0 && <strong>{hours(t)} · по часам клуба</strong>}
            <small>Одинаковое время означает круглосуточную выдачу в выбранные дни.</small>
            <label>
              Место получения
              <input maxLength={80} value={t.place} onChange={(e) => change({ place: e.target.value })} />
            </label>
            <label>
              Инструкция
              <textarea
                rows={3}
                maxLength={500}
                value={t.instructions}
                onChange={(e) => change({ instructions: e.target.value })}
              />
            </label>
          </article>
          <HandlerChoice state={state} chosen={t.handlers} update={(handlers) => change({ handlers })} />
        </>
      )}
      {!!conflict && <p className="rw-alert">{conflict}</p>}
      <button disabled={!!conflict || !t.name.trim()} type="button" className="gc-primary" onClick={preview}>
        Предпросмотр для гостя
      </button>
      {!design && (
        <button type="button" className="gc-secondary" disabled={!t.name.trim()} onClick={() => save(false)}>
          Сохранить черновик
        </button>
      )}
    </>
  );
}

export function launchTime(offer: Offer, zone: string) {
  return offer.starts ? 'Старт ' + moment(offer.starts, zone) : 'Дата запуска ещё не назначена';
}
