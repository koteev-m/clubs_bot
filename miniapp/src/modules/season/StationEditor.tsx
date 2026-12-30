import { useEffect, useRef, useState } from 'react';
import { ChevronRight, Plus, Radio, RefreshCw, Tablet, Check } from 'lucide-react';
import { errorCode, type guestApi } from '../guest-cabinet/guest-api';
import { dateLabel, type Night } from './season';

type Method = 'NFC' | 'SCREEN';
type Policy = { name: string; from: string | null; until: string | null; events: string[]; seconds: number };
const states = {
  PENDING: 'Ожидает метку',
  CHECK: 'Ожидает проверки',
  VERIFIED: 'Проверена',
  ACTIVE: 'Активна',
  STOPPED: 'Отключена',
};
type Point = {
  point: string;
  version: number;
  generation: number;
  name?: string;
  method: Method;
  policy: Policy;
  available: boolean;
  unavailableEvents?: number;
  state: keyof typeof states;
  connected: boolean;
  installed?: boolean;
  reads: number;
  seen?: string;
  binding?: string;
  exhausted?: boolean;
};
export type Stations = {
  ready: boolean;
  host?: string;
  vault: boolean;
  points: Point[];
  pairing?: string;
  expires?: string;
};
type Props = {
  initial: Stations;
  request: ReturnType<typeof guestApi>;
  root: string;
  nights: Night[];
  close: () => void;
  update: (next: Stations) => void;
  denied: (e: unknown) => boolean;
  tracking?: {
    reportPending: (v: boolean) => void;
    reportDirty: (v: boolean) => void;
    canLeave: () => boolean;
  };
};

function pointName(p: Point) {
  if (p.state === 'PENDING' && p.method === 'SCREEN') return 'Ожидает планшет';
  if (p.state === 'ACTIVE' && p.unavailableEvents && !p.policy.events.length) return 'Уточните события';
  if (p.exhausted) return 'Нужна замена';
  if (p.state === 'ACTIVE' && !p.available) return p.method === 'NFC' ? 'Недоступна' : 'Нет связи';
  return states[p.state];
}
const nextDay = (p: Policy) => !!p.from && !!p.until && p.from > p.until;
const selectedOnly = (p?: Point) => !!(p?.policy.events.length || p?.unavailableEvents);
function schedule(point: Point) {
  const p = point.policy;
  const title = p.from ? p.from + '–' + p.until + (nextDay(p) ? ' следующего дня' : '') : 'Всю ночь';
  return title + ' · ' + (selectedOnly(point) ? 'событий ' + p.events.length : 'по календарю');
}
const icon = (m: Method) => (m === 'NFC' ? <Radio size={22} /> : <Tablet size={22} />);
const methodName = (m: Method) => (m === 'NFC' ? 'Метка NFC' : 'Планшет с QR');
const initialPolicy: Policy = { name: '', events: [], from: null, until: null, seconds: 45 };
type Edit = { old?: Point; method: Method; policy: Policy; custom: boolean };

export function StationEditor({ initial, request, root, nights, close, update, denied, tracking }: Props) {
  const [selected, pick] = useState('');
  const [form, edit] = useState<Edit>();
  const [intent, ask] = useState<{ action: 'replace' | 'stop'; version: number }>();
  const [code, pair] = useState<{ id: string; value: string; version: number }>();
  const [busy, waiting] = useState(false);
  const [note, say] = useState('');
  const mounted = useRef(true);
  const lock = useRef(false);
  const retry = useRef<{ signature: string; id: string }>();
  const box = useRef<HTMLElement>(null);
  const refreshTop = () =>
    requestAnimationFrame(() => {
      box.current?.closest('main')?.scrollTo?.(0, 0);
      window.scrollTo(0, 0);
    });
  const point = initial.points.find((p) => p.point === selected);
  const active = initial.points.filter((p) => p.available);
  const changed =
    !!form &&
    (form.custom !== selectedOnly(form.old) ||
      JSON.stringify(form.policy) !== JSON.stringify(form.old?.policy ?? initialPolicy));
  // Refresh after a background period can receive a newer revision without a local click.
  const confirm = intent && intent.version === point?.version ? intent.action : undefined;
  useEffect(() => {
    if (intent && !confirm) {
      ask(undefined);
      say('Точка изменилась. Проверьте новые данные перед подтверждением.');
    }
  }, [confirm, intent]);
  const pending = tracking?.reportPending;
  const dirty = tracking?.reportDirty;
  useEffect(() => {
    pending?.(busy);
    return () => pending?.(false);
  }, [busy, pending]);
  useEffect(() => {
    dirty?.(changed);
    return () => dirty?.(false);
  }, [changed, dirty]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!code) return;
    const timer = setTimeout(() => pair(undefined), 300000);
    const hide = () => {
      if (document.hidden) pair(undefined);
    };
    document.addEventListener('visibilitychange', hide);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', hide);
    };
  }, [code]);
  function select(id = '') {
    pick(id);
    edit(undefined);
    ask(undefined);
    pair(undefined);
    say('');
    refreshTop();
  }
  function back() {
    if (busy) return;
    if (changed && tracking && !tracking.canLeave()) return;
    if (confirm) {
      ask(undefined);
      return;
    }
    if (form) {
      edit(undefined);
      say('');
      refreshTop();
      return;
    }
    if (point) {
      select();
      return;
    }
    close();
  }
  async function send(action: string, target = point) {
    if (lock.current) return;
    lock.current = true;
    waiting(true);
    say('');
    const config =
      (action === 'create' || action === 'edit') && form
        ? { policy: { ...form.policy, name: form.policy.name.trim() } }
        : {};
    const body = {
      action,
      ...(target ? { point: target.point, version: target.version } : { method: form?.method }),
      ...config,
    };
    const signature = JSON.stringify(body);
    if (retry.current?.signature !== signature) retry.current = { signature, id: crypto.randomUUID() };
    try {
      const response =
        action === 'refresh'
          ? (await request<{ stations: Stations }>(root)).stations
          : await request<Stations>(root + '/points', {
              method: 'POST',
              data: { ...body, requestId: retry.current.id },
            });
      if (!mounted.current) return;
      const { pairing, ...result } = response;
      update(result);
      retry.current = undefined;
      ask(undefined);
      edit(undefined);
      const updated = result.points.find((p) => p.point === target?.point);
      if (action === 'create') {
        const created = result.points.find((p) => !initial.points.some((o) => o.point === p.point));
        select(created?.point);
      } else {
        if (action === 'pair' && pairing && updated)
          pair({ value: pairing, id: updated.point, version: updated.version });
        else if (action !== 'refresh' || updated?.state !== 'CHECK') pair(undefined);
        if (action === 'refresh') say('Состояние обновлено');
        if (action === 'pair' && !pairing) say('Запрос уже принят. Если кода нет, запросите новый.');
        if (action === 'edit') say('Расписание сохранено');
        refreshTop();
      }
    } catch (e) {
      if (!mounted.current || denied(e)) return;
      const error = errorCode(e);
      ask(undefined);
      if (error === 'version_conflict') {
        say('Данные изменились. Обновите состояние и сверьте точку.');
        retry.current = undefined;
      } else if (error === 'self_check_in_unavailable')
        say('Устройство пока не готово. Проверьте настройку и обновите состояние.');
      else if (error === 'validation_error' || error === 'season_calendar')
        say('Проверьте название, расписание и выбранные события.');
      else if (error === 'invalid_transition') say('Сначала завершите проверку оборудования.');
      else say('Ответ не получен. Повторите действие или обновите состояние.');
      refreshTop();
    } finally {
      lock.current = false;
      if (mounted.current) waiting(false);
    }
  }
  const actions = (op: string, label: string, disabled = false, primary = true) => (
    <button
      type="button"
      className={primary ? 'gc-primary' : 'gc-secondary'}
      disabled={disabled}
      onClick={() => void send(op)}
    >
      {label}
    </button>
  );
  const backLabel = form && point ? 'К точке' : point || form ? 'К точкам' : 'К программе';
  const refresh = (
    <button className="gc-back" aria-label="Обновить состояние" onClick={() => void send('refresh')}>
      <RefreshCw size={17} />
      Обновить
    </button>
  );
  return (
    <section ref={box} className="sp-points">
      <fieldset disabled={busy}>
        <div className="sp-row">
          <button className="gc-back" onClick={back}>
            ‹ {backLabel}
          </button>
          {!form && !confirm && refresh}
        </div>
        {note && (
          <p className="sp-hint" role="status">
            {note}
          </p>
        )}
        {form ? (
          <PolicyForm
            value={form}
            edit={edit}
            nights={nights}
            save={() => void send(form.old ? 'edit' : 'create', form.old)}
            cancel={back}
          />
        ) : point ? (
          <>
            <div className="sp-row sp-point-title">
              <h2>{point.policy.name}</h2>
              <b>{pointName(point)}</b>
            </div>
            <small>
              {methodName(point.method)} · версия {point.generation} · {schedule(point)}
            </small>
            {!!point.unavailableEvents && (
              <p className="sp-hint">
                Вне календаря — {point.unavailableEvents}. Проверьте выбранные события. Другие даты сами не
                подключатся.
              </p>
            )}
            {confirm ? (
              <section className="sp-box sp-live">
                <h3>{confirm === 'stop' ? 'Отключить точку?' : 'Заменить устройство?'}</h3>
                <p>
                  Прежнее устройство и уже открытые переходы перестанут давать новые отметки. Полученные
                  награды сохранятся.
                </p>
                {point.state === 'ACTIVE' && !active.some((p) => p.point !== point.point) && (
                  <p>
                    <strong>Последняя точка.</strong> Задания по самоотметке станут недоступны. Личный вход
                    продолжит учитываться.
                  </p>
                )}
                {actions(confirm, confirm === 'stop' ? 'Отключить точку' : 'Заменить устройство')}
                <button className="gc-secondary" onClick={() => ask(undefined)}>
                  Отменить
                </button>
              </section>
            ) : (
              <>
                <div className="sp-box sp-live">
                  {point.method === 'NFC' ? (
                    <>
                      {point.exhausted ? (
                        <p>Ресурс метки исчерпан. Подготовьте замену.</p>
                      ) : point.state === 'ACTIVE' ? (
                        <p>
                          {point.installed
                            ? 'Метка проверена. Действует только в выбранном расписании.'
                            : 'Защита недоступна. Новые отметки выключены.'}
                        </p>
                      ) : point.state === 'VERIFIED' ? (
                        <>
                          <strong>Оба чтения подтверждены</strong>
                          <p>Включите метку, чтобы гости могли отмечаться.</p>
                          {actions('activate', 'Включить метку', !point.installed)}
                        </>
                      ) : point.state === 'CHECK' ? (
                        <>
                          <strong>Контрольных чтений · {point.reads} из 2</strong>
                          <p>
                            Поднесите телефон к табличке и откройте уведомление. Уберите телефон и повторите.
                            Проверка не даёт наград.
                          </p>
                          {actions('refresh', 'Проверить чтение')}
                        </>
                      ) : (
                        <>
                          <strong>{point.installed ? 'Профиль подготовлен' : 'Подготовка метки'}</strong>
                          <p>
                            Передайте оператору номер привязки этой точки. Для каждой метки нужен отдельный
                            профиль NTAG 424 DNA.
                          </p>
                          <code>{point.binding}</code>
                          {!initial.vault ? (
                            <small>Серверная защита NFC не настроена. Включение недоступно.</small>
                          ) : (
                            !point.installed && (
                              <small>Ожидаем настройку оператором. Затем обновите состояние.</small>
                            )
                          )}
                          {actions(
                            'bind',
                            point.state === 'STOPPED' ? 'Проверить заново' : 'Привязать и проверить',
                            !point.installed,
                          )}
                        </>
                      )}
                    </>
                  ) : (
                    <>
                      {point.state === 'ACTIVE' ? (
                        <p>
                          {point.connected
                            ? 'Экран на связи. QR появится во время задания.'
                            : 'Связь прервалась. Код появится после синхронизации планшета.'}
                        </p>
                      ) : point.state === 'VERIFIED' ? (
                        <>
                          <strong>{point.connected ? 'Экран подключён' : 'Нет связи с экраном'}</strong>
                          {point.connected ? (
                            <>
                              <p>Сверьте название клуба и точки на экране. Включите показ для гостей.</p>
                              {actions('activate', 'Включить показ')}
                            </>
                          ) : (
                            <>
                              <p>
                                Проверьте связь. При потере подключения получите новый код. Предыдущий доступ
                                закроется.
                              </p>
                              {actions('refresh', 'Проверить подключение')}
                              {actions('pair', 'Получить новый код', !initial.ready, false)}
                            </>
                          )}
                        </>
                      ) : (
                        <>
                          <strong>Только для настройки планшета</strong>
                          {initial.host && (
                            <p>
                              На планшете откройте адрес и введите код подключения.
                              <b className="sp-screen-address">
                                {initial.host}
                                <wbr />
                                /season/screen
                              </b>
                            </p>
                          )}
                          {code?.id === point.point &&
                            point.version === code.version &&
                            point.state === 'CHECK' && (
                              <>
                                <code className="sp-pair">{code.value.match(/.{1,4}/g)?.join(' ')}</code>
                                <small>Одно использование · 5 минут. Не показывайте гостям.</small>
                              </>
                            )}
                          {point.state === 'CHECK' && (
                            <>
                              {actions('refresh', 'Проверить подключение')}
                              <small>
                                Нет подтверждения на планшете? Получите новый код. Прежний перестанет
                                действовать.
                              </small>
                            </>
                          )}
                          {actions(
                            'pair',
                            point.state === 'CHECK' ? 'Получить новый код' : 'Подключить планшет',
                            !initial.ready,
                            point.state !== 'CHECK',
                          )}
                        </>
                      )}
                      <small>
                        Кадр действует до {point.policy.seconds} с. Обновляется заранее, пока экран на связи.
                      </small>
                    </>
                  )}
                  {!initial.ready && <small>Адрес перехода или гостевой вход ещё не настроен.</small>}
                </div>
                <button
                  className="gc-secondary"
                  onClick={() => {
                    edit({
                      method: point.method,
                      policy: point.policy,
                      custom: selectedOnly(point),
                      old: point,
                    });
                    say('');
                    refreshTop();
                  }}
                >
                  Название и расписание
                </button>
                {point.state !== 'PENDING' && point.state !== 'STOPPED' && (
                  <button
                    className="gc-secondary"
                    onClick={() => {
                      ask({ action: 'stop', version: point.version });
                      refreshTop();
                    }}
                  >
                    Отключить
                  </button>
                )}
                <button
                  className="gc-secondary"
                  onClick={() => {
                    ask({ action: 'replace', version: point.version });
                    refreshTop();
                  }}
                >
                  Заменить {point.method === 'NFC' ? 'метку' : 'планшет'}
                </button>
              </>
            )}
          </>
        ) : (
          <>
            <div className="sp-row">
              <h2>Точки отметки</h2>
              <b>
                {active.length} из {initial.points.length}
              </b>
            </div>
            <p>Одной точки достаточно. Личный вход по-прежнему засчитывается автоматически.</p>
            {[...initial.points]
              .sort((a, b) => Number(b.available) - Number(a.available))
              .map((p) => (
                <button className="sp-award" key={p.point} onClick={() => select(p.point)}>
                  <span>{icon(p.method)}</span>
                  <div>
                    <strong>{p.policy.name}</strong>
                    <small className={p.available ? 'sp-ok' : ''}>
                      {p.method === 'NFC' ? 'NFC' : 'QR'} · {pointName(p)}
                    </small>
                    <small>{schedule(p)}</small>
                  </div>
                  <ChevronRight size={16} />
                </button>
              ))}
            {!!initial.points.length && !active.length && (
              <p className="sp-hint">
                Самоотметка недоступна. Прогресс сохранён. Подключите точку, чтобы продолжить.
              </p>
            )}
            <div className="sp-tabs">
              {(['NFC', 'SCREEN'] as Method[]).map((m) => (
                <button
                  key={m}
                  onClick={() => {
                    edit({ method: m, policy: initialPolicy, custom: false });
                    say('');
                    refreshTop();
                  }}
                >
                  <Plus size={17} />
                  {m === 'NFC' ? 'Метка NFC' : 'Планшет'}
                </button>
              ))}
            </div>
            <small>
              Свежую ссылку или кадр можно переслать. Для игры этого достаточно, для подтверждения личного
              входа требуется отдельная регистрация.
            </small>
          </>
        )}
      </fieldset>
    </section>
  );
}

function PolicyForm({
  value,
  edit,
  save,
  nights,
  cancel,
}: {
  value: Edit;
  edit: (v: Edit) => void;
  save: () => void;
  nights: Night[];
  cancel: () => void;
}) {
  const p = value.policy;
  const set = (fields: Partial<Policy>) => edit({ ...value, policy: { ...p, ...fields } });
  const current = p.events.filter((id) => nights.some((n) => n.event === id));
  const valid =
    p.name.trim() &&
    (!value.custom || current.length > 0) &&
    (p.from === null || (!!p.from && !!p.until && p.from !== p.until));
  return (
    <>
      <h2>{methodName(value.method)}</h2>
      <section className="sp-box">
        <label>
          Название точки
          <input
            maxLength={48}
            value={p.name}
            placeholder="Например, Лаунж"
            onChange={(e) => set({ name: e.target.value })}
          />
        </label>
        <label>
          Часы работы
          <select
            value={p.from === null ? 'full' : 'range'}
            onChange={(e) =>
              set(e.target.value === 'full' ? { from: null, until: null } : { from: '', until: '' })
            }
          >
            <option value="full">Всю рабочую ночь</option>
            <option value="range">Выбрать время клуба</option>
          </select>
        </label>
        {p.from !== null && (
          <div className="sp-pair-fields">
            <label>
              С<input type="time" value={p.from} onChange={(e) => set({ from: e.target.value })} />
            </label>
            <label>
              До
              <input type="time" value={p.until ?? ''} onChange={(e) => set({ until: e.target.value })} />
              {nextDay(p) && <small>На следующий день</small>}
            </label>
          </div>
        )}
        {value.method === 'SCREEN' && (
          <label>
            Срок кадра
            <select value={p.seconds} onChange={(e) => set({ seconds: Number(e.target.value) })}>
              {[20, 45, 60, 90, 120].map((n) => (
                <option key={n} value={n}>
                  {n} с
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          События
          <select
            value={value.custom ? 'select' : 'all'}
            onChange={(e) =>
              edit({ ...value, custom: e.target.value === 'select', policy: { ...p, events: [] } })
            }
          >
            <option value="all">По календарю клуба</option>
            <option value="select">Только выбранные</option>
          </select>
        </label>
        {value.custom &&
          nights.map((n) => (
            <label className="sp-check" key={n.event}>
              <input
                type="checkbox"
                checked={current.includes(n.event)}
                onChange={(e) =>
                  set({
                    events: e.target.checked ? [...current, n.event] : current.filter((id) => id !== n.event),
                  })
                }
              />
              {dateLabel(n.date)} · {n.title}
            </label>
          ))}
        {value.custom && !current.length && <small>Выберите хотя бы одно событие.</small>}
        {!!value.old?.unavailableEvents && (
          <small>После сохранения останутся только выбранные здесь условия.</small>
        )}
        <small>
          Если в одну ночь идут разные события, выберите одно для этой точки. При неоднозначности отметка
          недоступна.
        </small>
      </section>
      {value.old && <small>Изменение расписания потребует нового касания или сканирования.</small>}
      <button className="gc-primary" disabled={!valid} onClick={save}>
        <Check size={17} />
        {value.old ? 'Сохранить' : 'Создать точку'}
      </button>
      <button className="gc-secondary" onClick={cancel}>
        Отмена
      </button>
    </>
  );
}
