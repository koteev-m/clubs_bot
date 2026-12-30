import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronRight, Eye, Pause, Play, Plus, Radio, MessagesSquare, Gift } from 'lucide-react';
import { errorCode, errorStatus, guestApi } from '../guest-cabinet/guest-api';
import {
  clock,
  conditions,
  condition,
  dateLabel,
  designs,
  eventTarget,
  firstSeries,
  seriesDays,
  seriesExample,
  moment,
  prizes,
  publicationState,
  previewWarning,
  templates,
  type Art,
  type Kind,
  type Night,
  type Rule,
  type Step,
  type Studio,
} from './season';
import './season.css';
import { CommunityEditor } from './CommunityEditor';
import { StationEditor } from './StationEditor';
import { RewardOffice } from './rewards/RewardOffice';
import type { Tracking } from './rewards/model';

type Props = { clubId: string; credential: string; club?: string; tracking?: Tracking };
const faults: Record<string, string> = {
  season_dates: 'Проверьте начало и конец периода. Допустимо до 366 дней.',
  season_calendar:
    'Проверьте календарь, ночь запуска и время. Ночь или ранняя граница уже прошла, либо нет условия раннего прихода.',
  season_unreachable: 'Порог недостижим в выбранном периоде. Добавьте ночи или снизьте порог.',
  season_next_night: 'Новая версия должна начинаться позже первой ночи предыдущей версии.',
  self_check_in_unavailable:
    'Самостоятельная отметка не подключена для всех выбранных дат. Проверьте точки, расписание и время. Можно сохранить черновик.',
  validation_error: 'Проверьте названия, сроки и порядок ступеней.',
  version_conflict: 'Программу изменили. Сверьте свежие условия перед новой правкой.',
};
function initial(kind: Kind, dates: Night[]): Rule {
  const first = dates[0];
  const start = first?.date ?? '';
  const month = dates.filter((d) => d.date.slice(0, 7) === start.slice(0, 7));
  return {
    kind,
    name: kind === 'before' ? 'Ночная волна' : templates[kind],
    art: kind === 'early' ? 'dawn' : kind === 'all' ? 'star' : kind === 'pick' ? 'poster' : 'local',
    description: '',
    period: 'range',
    start,
    end: month.at(-1)?.date ?? start,
    window: 7,
    launch: first?.event ?? '',
    events: month.map((d) => d.event),
    cutoff: kind === 'before' && first ? clock(first.early ?? first.end, first.zone) : null,
    source: kind === 'before' ? 'self' : 'visit',
    repeat: false,
    steps: [
      {
        count: 1,
        reward: kind === 'pick' ? 'poster' : 'badge',
        label: kind === 'before' ? 'В ритме ночи' : templates[kind],
        days: null,
      },
    ],
  };
}
function monthPeriod(value: string) {
  if (!value) return { start: '', end: '' };
  const date = new Date(value + '-01T00:00:00Z');
  date.setUTCMonth(date.getUTCMonth() + 1, 0);
  return { start: value + '-01', end: date.toISOString().slice(0, 10) };
}
const fixed = (kind: Kind) => kind === 'weekly' || kind === 'all';
function normalize(rule: Rule, calendar: Night[]) {
  const selected = calendar.filter(
    (n) => rule.events.includes(n.event) && n.date >= rule.start && n.date <= rule.end,
  );
  return {
    ...rule,
    launch: selected[0]?.event ?? '',
    events: selected.map((d) => d.event),
    steps: fixed(rule.kind)
      ? [{ ...rule.steps[0], count: eventTarget(rule.kind, selected) || 1 }]
      : rule.steps,
  };
}
export function publicationError(rule: Rule, dates: Night[], stations?: Studio['stations']) {
  if (
    rule.source === 'self' &&
    (!stations?.points.some((p) => p.available) ||
      dates.some(
        (d) =>
          !stations.points.some(
            (p) => p.available && (!p.policy.events.length || p.policy.events.includes(d.event)),
          ),
      ))
  )
    return faults.self_check_in_unavailable;
  if (rule.source !== 'visit' && rule.steps.some((s) => s.reward === 'title'))
    return 'Замените личный титул на знак или афишу. Титул требует личного входа.';
  if (rule.source === 'self' && !rule.cutoff) return 'Укажите время игровой отметки.';
  if (!rule.start || !rule.end || rule.end < rule.start) return faults.season_dates;
  if (!dates.length || !rule.launch || new Set(dates.map((d) => d.night)).size !== dates.length)
    return faults.season_calendar;
  if (
    !rule.name.trim() ||
    rule.steps.some(
      (s, i) =>
        !s.label.trim() ||
        s.count <= 0 ||
        s.count <= (rule.steps[i - 1]?.count ?? 0) ||
        (s.days !== null && s.days <= 0),
    )
  )
    return faults.validation_error;
  const rolling = rule.period === 'rolling';
  if (
    rolling &&
    (rule.kind !== 'series' || rule.source !== 'visit' || rule.steps.some((s) => !Number.isInteger(s.count)))
  )
    return faults.validation_error;
  const span = rule.period === 'window' || rolling ? rule.window : 366;
  if (
    !Number.isInteger(span) ||
    span < 1 ||
    span > 366 ||
    Date.parse(rule.end) - Date.parse(rule.start) >= 366 * 86400000
  )
    return faults.season_dates;
  if (rolling)
    return firstSeries(rule, dates).length
      ? ''
      : 'Для этой серии не хватает выбранных ночей подряд. Увеличьте число дней, добавьте ночи или снизьте порог.';
  const max = Math.max(
    ...dates.map((d) =>
      eventTarget(
        rule.kind,
        dates.filter((x) => x.date >= d.date && Date.parse(x.date) - Date.parse(d.date) < span * 86400000),
      ),
    ),
  );
  return rule.steps.some((s) => s.count > max) ? faults.season_unreachable : '';
}

export function SeasonEditor({ clubId, credential, club, tracking }: Props) {
  const request = useMemo(() => guestApi(credential), [credential]);
  const root = '/api/guest-program/staff/clubs/' + clubId + '/passport';
  const [studio, apply] = useState<Studio>();
  const ready = studio !== undefined;
  const [rule, edit] = useState<Rule>();
  const [points, devices] = useState(false);
  const [rewards, openRewards] = useState(false);
  const [community, openCommunity] = useState(false);
  const [preview, show] = useState(false);
  const [dirty, mark] = useState(false);
  const [pending, wait] = useState(false);
  const [note, say] = useState('');
  const [conflict, stale] = useState(false);
  const serverVersion = useRef<number>();
  const [reload, load] = useState(0);
  const [denied, deny] = useState(false);
  const busy = useRef(false);
  const current = useRef(true);
  const retry = useRef<{ signature: string; key: string }>();
  const box = useRef<HTMLDivElement>(null);
  const top = () =>
    requestAnimationFrame(() => {
      const boxTop = box.current;
      if (boxTop) {
        boxTop.closest('main')?.scrollTo?.(0, 0);
        window.scrollTo(0, 0);
      }
    });
  useEffect(() => {
    const pane = box.current;
    if (!pane) return;
    const viewport = window.visualViewport;
    let frame = 0;
    const reveal = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const target = document.activeElement;
        if (
          !(target instanceof HTMLElement) ||
          !target.matches('input,select,textarea') ||
          !pane.contains(target)
        )
          return;
        const area = pane.closest('main')?.getBoundingClientRect();
        const rect = target.getBoundingClientRect();
        const offset = viewport?.offsetTop ?? 0;
        const top = Math.max(area?.top ?? 0, offset);
        const bottom = Math.min(area?.bottom ?? Infinity, offset + (viewport?.height ?? window.innerHeight));
        if (rect.top < top + 12 || rect.bottom > bottom - 32) {
          target.scrollIntoView?.({ block: 'center', inline: 'nearest' });
        }
      });
    };
    pane.addEventListener('focusin', reveal);
    window.addEventListener('resize', reveal);
    viewport?.addEventListener('resize', reveal);
    return () => {
      cancelAnimationFrame(frame);
      pane.removeEventListener('focusin', reveal);
      window.removeEventListener('resize', reveal);
      viewport?.removeEventListener('resize', reveal);
    };
  }, [rule?.kind, preview, points, ready]);
  const reportDirty = tracking?.reportDirty;
  const reportPending = tracking?.reportPending;
  useEffect(() => {
    reportDirty?.(dirty);
    return () => reportDirty?.(false);
  }, [dirty, reportDirty]);
  useEffect(() => {
    reportPending?.(pending);
    return () => reportPending?.(false);
  }, [pending, reportPending]);
  const reportDesk = tracking?.reportDesk;
  const access = useCallback((error: unknown) => {
    if (![401, 403, 404].includes(errorStatus(error) ?? 0)) return false;
    reportDesk?.('stopped');
    apply(undefined);
    edit(undefined);
    mark(false);
    deny(true);
    say('Доступ к программе закрыт. Вернитесь в кабинет клуба.');
    return true;
  }, [reportDesk]);
  useEffect(() => {
    current.current = true;
    const control = new AbortController();
    async function refresh() {
      if (busy.current || document.hidden || denied) return;
      try {
        const state = await request<Studio>(root, { signal: control.signal });
        if (control.signal.aborted || busy.current) return;
        if (serverVersion.current !== undefined && serverVersion.current !== state.version) {
          stale(true);
          say(faults.version_conflict);
        } else {
          serverVersion.current = state.version;
          apply(state);
        }
      } catch (e) {
        if (!control.signal.aborted && !access(e)) say('Не удалось загрузить программу. Повторите запрос.');
      }
    }
    void refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => {
      current.current = false;
      control.abort();
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [request, root, access, reload, denied]);
  const reset = () => {
    if (!dirty || !tracking || tracking.canLeave()) {
      apply(undefined);
      edit(undefined);
      mark(false);
      show(false);
      stale(false);
      openCommunity(false);
      say('');
      serverVersion.current = undefined;
      load((v) => v + 1);
    }
  };
  if (!studio)
    return (
      <p role="status">
        {note || 'Загружаем программу…'}
        {!denied && note && (
          <button className="gc-secondary" onClick={reset}>
            Повторить
          </button>
        )}
      </p>
    );
  const state = studio;
  const live = Object.keys(studio.live);
  const dates = state.calendar.filter((d) => rule?.events.includes(d.event));
  const original = rule && studio.live[rule.kind];
  const previousLaunch = studio.calendar.find((d) => d.event === original?.launch);
  const warning = rule
    ? publicationError(rule, dates, studio.stations) ||
      (previousLaunch && dates.length && dates[0].start <= previousLaunch.start
        ? faults.season_next_night
        : '')
    : '';
  const update = (patch: Partial<Rule>) => {
    if (rule) edit(normalize({ ...rule, ...patch }, state.calendar));
    mark(true);
    show(false);
    if (!conflict) say('');
  };
  async function save(action: 'pause' | 'resume' | 'draft' | 'publish') {
    if (busy.current || conflict || (action === 'publish' && (!preview || warning))) return;
    const body = {
      action,
      expectedVersion: state.version,
      rule: action === 'pause' || action === 'resume' ? null : rule,
    };
    const signature = JSON.stringify(body);
    if (retry.current?.signature !== signature) retry.current = { signature, key: crypto.randomUUID() };
    busy.current = true;
    wait(true);
    say('');
    try {
      const saved = await request<Studio>(root, {
        method: 'POST',
        data: { ...body, requestId: retry.current.key },
      });
      if (!current.current) return;
      serverVersion.current = saved.version;
      apply(saved);
      mark(false);
      edit(undefined);
      show(false);
      retry.current = undefined;
      say(
        {
          pause: 'Пауза включена. Уже заработанные карточки сохранены.',
          resume: 'Программа возобновлена.',
          draft: 'Черновик сохранён. Гости его не видят.',
          publish: 'Условия опубликованы.',
        }[action],
      );
    } catch (e) {
      if (!current.current || access(e)) return;
      const code = errorCode(e) ?? '';
      if (code === 'version_conflict') stale(true);
      say(faults[code] ?? 'Ответ не получен. Повторите это же действие, чтобы сверить результат.');
    } finally {
      busy.current = false;
      if (current.current) {
        wait(false);
        top();
      }
    }
  }
  const cancel = () => {
    if (dirty && tracking && !tracking.canLeave()) return;
    edit(undefined);
    show(false);
    mark(false);
    say('');
    top();
  };
  return (
    <div ref={box} className="sp sp-studio">
      {note && (
        <p className="sp-hint" role="status">
          {note}
        </p>
      )}
      {conflict && (
        <button className="gc-secondary" onClick={reset}>
          Открыть свежие условия
        </button>
      )}
      <fieldset disabled={pending || conflict}>
        {rewards && state.rewards ? (
          <RewardOffice key={clubId} credential={credential} clubId={clubId} club={club} tracking={tracking}
            close={()=>{openRewards(false); top(); load(x=>x+1);}}/>
        ) : community && state.community === 'LOCAL' ? (
          <CommunityEditor
            key={clubId}
            request={request}
            url={root + '/community'}
            tracking={tracking}
            close={() => {
              openCommunity(false);
              top();
            }}
          />
        ) : points && state.stations ? (
          <StationEditor
            key={clubId}
            initial={state.stations}
            request={request}
            root={root}
            nights={state.calendar}
            denied={access}
            tracking={tracking}
            close={() => {
              devices(false);
              mark(false);
              say('');
              top();
              load((x) => x + 1);
            }}
            update={(stations) => apply((prev) => (prev ? { ...prev, stations } : prev))}
          />
        ) : !rule ? (
          <>
            <div className="sp-row">
              <h2>Паспорт сезона</h2>
              <b>{publicationState(state)}</b>
            </div>
            {state.rewards && <button className="sp-award" type="button" onClick={()=>{openRewards(true);say('');top();}}>
              <span data-design="dawn"><Gift size={20}/></span>
              <div><strong>Награды клуба</strong><small>Подарки, выдача и результаты</small></div>
              <ChevronRight size={18}/>
            </button>}
            {state.community === 'LOCAL' && (
              <button
                className="sp-award"
                type="button"
                onClick={() => {
                  openCommunity(true);
                  say('');
                  top();
                }}
              >
                <span>
                  <MessagesSquare size={20} />
                </span>
                <div>
                  <strong>Сообщество клуба</strong>
                  <small>Группа гостей и титулы · по желанию</small>
                </div>
                <ChevronRight size={18} />
              </button>
            )}
            {state.community === 'OFF' && (
              <small>Сообщество клуба · публичные титулы отключены. Паспорт работает без группы.</small>
            )}
            {state.stations && (
              <button
                className="sp-award"
                onClick={() => {
                  devices(true);
                  say('');
                  top();
                }}
              >
                <span>
                  <Radio size={20} />
                </span>
                <div>
                  <strong>Точки отметки</strong>
                  <small>
                    {state.stations.points.length
                      ? 'Доступно ' +
                        state.stations.points.filter((p) => p.available).length +
                        ' из ' +
                        state.stations.points.length
                      : 'Метки NFC и планшеты · по желанию'}
                  </small>
                </div>
                <ChevronRight size={17} />
              </button>
            )}
            <small>
              Личный вход засчитывается автоматически. Самоотметка работает только для выбранных заданий.
            </small>
            {live.length > 0 && (
              <button className="gc-secondary" onClick={() => void save(state.paused ? 'resume' : 'pause')}>
                {state.paused ? <Play size={16} /> : <Pause size={16} />}
                {state.paused ? 'Возобновить программу' : 'Поставить на паузу'}
              </button>
            )}
            <div className="sp-kicker">Задания клуба</div>
            {(Object.keys(templates) as Kind[]).map((kind) => {
              const active = state.live[kind];
              const draft = state.drafts[kind];
              const start = () => {
                const next = draft ?? active ?? initial(kind, state.calendar);
                edit(normalize(next, state.calendar));
                say('');
                top();
              };
              return (
                <button className="sp-award" key={kind} onClick={start}>
                  <span data-design={active?.art ?? draft?.art}>{active ? <Check /> : <Plus />}</span>
                  <div>
                    <strong>{draft?.name ?? active?.name ?? templates[kind]}</strong>
                    <small>
                      {draft ? 'Черновик · ' : ''}
                      {active
                        ? !active.launch
                          ? 'Ночи отменены · выберите новые даты'
                          : dateLabel(active.start) + ' — ' + dateLabel(active.end)
                        : kind === 'before'
                          ? state.stations?.points.some((p) => p.available)
                            ? 'Отметка в клубе · время на выбор'
                            : 'Только черновик · добавьте точку'
                          : conditions[kind]}
                    </small>
                  </div>
                  <ChevronRight size={17} />
                </button>
              );
            })}
          </>
        ) : preview ? (
          <>
            <button
              className="gc-back"
              onClick={() => {
                show(false);
                say('');
                top();
              }}
            >
              ‹ К настройке
            </button>
            <div className="sp-kicker">Так увидит гость</div>
            <section className="sp-box sp-live">
              <h2>{rule.name}</h2>
              {rule.description && <p>{rule.description}</p>}
              <strong>
                {condition(rule)}
                {rule.cutoff
                  ? ' до ' + rule.cutoff + ' включительно'
                  : rule.kind === 'early'
                    ? ' по условиям ночи'
                    : ''}
              </strong>
              <p>
                {dateLabel(rule.start)} — {dateLabel(rule.end)}
                {rule.period === 'window' &&
                  (rule.kind === 'series'
                    ? ' · с первого зачёта, ' + seriesDays(rule.window)
                    : ' · ' + rule.window + ' дн. с первой отметки')}
                {rule.repeat ? ' · повторяется' : ''}
              </p>
              {rule.period === 'rolling' && (
                <small>Если серия прервалась, можно начать снова, пока хватает ночей.</small>
              )}
              {rule.kind === 'series' && rule.period === 'window' && (
                <small>
                  Срок начинается с первого подходящего личного входа. Если не успеть, новой попытки не будет.
                </small>
              )}
              {rule.steps.map((step, i) => (
                <div className="sp-step" key={i}>
                  <span>{step.count}</span>
                  <div>
                    <strong>{step.label}</strong>
                    <small>
                      {prizes[step.reward]} ·{' '}
                      {step.days ? 'на ' + step.days + ' дн.' : 'без ограничения срока'}
                    </small>
                  </div>
                </div>
              ))}
              <small>Оформление · {designs[rule.art]}</small>
              <details>
                <summary>Календарь задания</summary>
                {dates.map((n) => (
                  <p key={n.event}>
                    {moment(n.start, n.zone)} · {n.title || 'Ночь клуба'}
                  </p>
                ))}
              </details>
            </section>
            <p>
              Запуск с {dates[0] ? moment(dates[0].start, dates[0].zone) : 'невыбранной ночи'} · выбрано
              событий {dates.length}
            </p>
            {!warning && rule.period === 'rolling' && (
              <div className="sp-hint">
                <span className="sp-series-next">{seriesExample(rule, dates)}</span>
              </div>
            )}
            {state.live[rule.kind] && (
              <p className="sp-hint">
                Прежний порог · {state.live[rule.kind]?.steps.at(-1)?.count}. Новый ·{' '}
                {rule.steps.at(-1)?.count}. Начатые циклы завершаются по прежним условиям. Новые начнутся с
                нуля. Полученные награды сохранятся.
              </p>
            )}
            {state.paused && <p>Публикация не снимает паузу.</p>}
            {!warning && previewWarning(rule, dates) && (
              <div className="sp-box">
                <strong>Проверьте первый круг</strong>
                <p>{previewWarning(rule, dates)}</p>
              </div>
            )}
            {warning && <p role="alert">{warning}</p>}
            <button className="gc-primary" disabled={!!warning} onClick={() => void save('publish')}>
              Опубликовать условия
            </button>
          </>
        ) : (
          <>
            <button className="gc-back" onClick={cancel}>
              ‹ Все задания
            </button>
            <h2>Условия задания</h2>
            <p>
              {templates[rule.kind]} · {condition(rule)}
            </p>
            <RuleForm
              value={rule}
              calendar={state.calendar}
              rollingSeries={state.rollingSeries}
              update={update}
            />
            {warning && <p role="status">{warning}</p>}
            <button
              className="gc-primary"
              onClick={() => {
                show(true);
                top();
              }}
            >
              <Eye size={18} />
              Предпросмотр
            </button>
            <button className="gc-secondary" onClick={() => void save('draft')}>
              Сохранить черновик
            </button>
          </>
        )}
      </fieldset>
    </div>
  );
}

function RuleForm({
  value: r,
  calendar,
  rollingSeries,
  update,
}: {
  value: Rule;
  calendar: Night[];
  rollingSeries?: boolean;
  update: (patch: Partial<Rule>) => void;
}) {
  const selected = calendar.filter((n) => n.date >= r.start && n.date <= r.end);
  const step = (index: number, patch: Partial<Step>) =>
    update({ steps: r.steps.map((s, i) => (i === index ? { ...s, ...patch } : s)) });
  return (
    <>
      <section className="sp-box">
        <label>
          Название
          <input maxLength={60} value={r.name} onChange={(e) => update({ name: e.target.value })} />
        </label>
        <label>
          Описание
          <textarea
            rows={2}
            maxLength={240}
            value={r.description}
            onChange={(e) => update({ description: e.target.value })}
          />
        </label>
        <label>
          Чем подтверждаем
          <select
            value={r.source}
            disabled={r.kind !== 'pick'}
            onChange={(e) => update({ source: e.target.value as Rule['source'] })}
          >
            {r.kind !== 'before' && <option value="visit">Личный вход</option>}
            {r.kind === 'before' && <option value="self">Самостоятельная отметка</option>}
            {r.kind === 'pick' && <option value="either">Вход или самоотметка</option>}
          </select>
          {r.source !== 'visit' && (
            <small>
              Подтверждение в приложении · только для игры.{' '}
              {r.kind === 'before' ? 'Время определяет сервер.' : 'За событие выдаётся одна афиша.'}
            </small>
          )}
        </label>
        {(r.kind === 'early' || r.kind === 'before') && (
          <>
            {r.kind === 'early' && (
              <label className="sp-check">
                <input
                  type="checkbox"
                  checked={r.cutoff === null}
                  onChange={(e) => update({ cutoff: e.target.checked ? null : '' })}
                />
                По правилам каждой ночи
              </label>
            )}
            {r.cutoff !== null && (
              <label>
                До какого времени включительно
                <input type="time" value={r.cutoff} onChange={(e) => update({ cutoff: e.target.value })} />
              </label>
            )}
            <small>Время клуба. Это условие действует только для задания.</small>
          </>
        )}
      </section>
      <section className="sp-box">
        <h3>Когда выполнить</h3>
        <label>
          Период
          <select
            value={r.period}
            onChange={(e) =>
              update({
                period: e.target.value as Rule['period'],
                ...(e.target.value === 'month' ? monthPeriod(r.start.slice(0, 7)) : {}),
              })
            }
          >
            <option value="range">Выбранные даты</option>
            <option value="month">Календарный месяц</option>
            <option value="window">
              {r.kind === 'series' ? 'С первого зачёта' : 'Окно с первой отметки'}
            </option>
            {r.kind === 'series' && rollingSeries && <option value="rolling">Любая серия за N дней</option>}
          </select>
        </label>
        {r.kind === 'series' && r.period === 'window' && (
          <small>
            Первый подходящий личный вход запускает срок. Если серия не собрана вовремя, начать заново нельзя.
          </small>
        )}
        {r.period === 'rolling' && (
          <small>
            Любая подходящая серия за {r.window ? seriesDays(r.window) : 'N дней'}. Считаем рабочие даты
            клуба, включая первую и дни без событий. Пока хватает ночей, можно начать снова.
          </small>
        )}
        {r.period === 'month' ? (
          <label>
            Месяц
            <input
              type="month"
              value={r.start.slice(0, 7)}
              onChange={(e) => update(monthPeriod(e.target.value))}
            />
          </label>
        ) : (
          <>
            <label>
              Начало{r.kind === 'series' && r.start ? ' · ' + dateLabel(r.start) : ''}
              <input type="date" value={r.start} onChange={(e) => update({ start: e.target.value })} />
            </label>
            <label>
              Окончание включительно{r.kind === 'series' && r.end ? ' · ' + dateLabel(r.end) : ''}
              <input type="date" value={r.end} onChange={(e) => update({ end: e.target.value })} />
            </label>
          </>
        )}
        {(r.period === 'window' || r.period === 'rolling') && (
          <label>
            {r.period === 'rolling'
              ? 'Дней на каждую попытку'
              : r.kind === 'series'
                ? 'Дней с первого зачёта'
                : 'Дней с первой отметки в периоде'}
            <input
              type="number"
              inputMode="numeric"
              min="1"
              max="366"
              value={r.window || ''}
              onChange={(e) => update({ window: Number(e.target.value) })}
            />
          </label>
        )}
        <div className="sp-row">
          <strong>Ночи · {r.events.length}</strong>
          {!!selected.length && (
            <button
              className="gc-back"
              onClick={() =>
                update({ events: r.events.length === selected.length ? [] : selected.map((d) => d.event) })
              }
            >
              {r.events.length === selected.length ? 'Снять все' : 'Выбрать все'}
            </button>
          )}
        </div>
        {!selected.length && <p>В этом периоде нет объявленных ночей.</p>}
        {selected.map((n) => (
          <label key={n.event} className="sp-check">
            <input
              type="checkbox"
              checked={r.events.includes(n.event)}
              onChange={(e) =>
                update({
                  events: e.target.checked ? [...r.events, n.event] : r.events.filter((id) => id !== n.event),
                })
              }
            />
            <span>
              {dateLabel(n.date)} · {n.title || 'Вечеринка'}
              {n.event === r.launch && <small>Начало программы</small>}
            </span>
          </label>
        ))}
        <small>Программа начнётся с первой выбранной ночи.</small>
      </section>
      <section className="sp-box">
        <h3>Цели и награды</h3>
        <label>
          Оформление карточки
          <select value={r.art} onChange={(e) => update({ art: e.target.value as Art })}>
            {Object.entries(designs).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {r.steps.map((s, i) => (
          <div key={i} className="sp-level">
            <div className="sp-row">
              <strong>Ступень {i + 1}</strong>
              {r.steps.length > 1 && (
                <button
                  className="gc-back"
                  onClick={() => update({ steps: r.steps.filter((_, j) => j !== i) })}
                >
                  Убрать
                </button>
              )}
            </div>
            <label>
              {r.kind === 'weekly' ? 'Недель' : r.kind === 'pick' || r.kind === 'all' ? 'Вечеринок' : 'Ночей'}
              <input
                type="number"
                inputMode="numeric"
                min="1"
                max="366"
                value={s.count || ''}
                disabled={fixed(r.kind)}
                onChange={(e) => step(i, { count: Number(e.target.value) })}
              />
            </label>
            <label>
              Награда
              <select
                value={s.reward}
                onChange={(e) => step(i, { reward: e.target.value as Step['reward'] })}
              >
                <option value="badge">Знак</option>
                <option value="poster">Афиша</option>
                <option disabled={r.source !== 'visit'} value="title">
                  Личный титул
                </option>
              </select>
            </label>
            <label>
              Подпись в паспорте
              <input maxLength={60} value={s.label} onChange={(e) => step(i, { label: e.target.value })} />
            </label>
            <label>
              Срок награды
              <select
                value={s.days === null ? 'keep' : 'days'}
                onChange={(e) => step(i, { days: e.target.value === 'keep' ? null : 1 })}
              >
                <option value="keep">Без ограничения</option>
                <option value="days">Дни с получения</option>
              </select>
            </label>
            {s.days !== null && (
              <label>
                Дней
                <input
                  type="number"
                  inputMode="numeric"
                  min="1"
                  max="3650"
                  value={s.days || ''}
                  onChange={(e) => step(i, { days: Number(e.target.value) })}
                />
              </label>
            )}
          </div>
        ))}
        {!fixed(r.kind) && (
          <>
            {r.steps.length < 8 && (
              <button
                className="gc-secondary"
                onClick={() =>
                  update({
                    steps: [
                      ...r.steps,
                      {
                        count: r.steps[r.steps.length - 1].count + 1,
                        label: '',
                        reward: 'badge',
                        days: null,
                      },
                    ],
                  })
                }
              >
                Добавить ступень
              </button>
            )}
            <label className="sp-check">
              <input
                type="checkbox"
                checked={r.repeat}
                onChange={(e) => update({ repeat: e.target.checked })}
              />
              Начать новый круг после последней ступени
            </label>
          </>
        )}
        <small>Сверьте описание с наградами. Личный титул виден только гостю.</small>
      </section>
    </>
  );
}
