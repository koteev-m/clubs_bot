import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import {
  Award as Medal,
  Gift,
  MessageCircle,
  CalendarDays,
  Check,
  ChevronRight,
  RefreshCw,
  Sparkles,
  Radio,
  ScanLine,
} from 'lucide-react';
import { errorStatus, type guestApi } from '../guest-cabinet/guest-api';
import {
  clock,
  condition,
  windowEnd,
  dateLabel,
  describe,
  moment,
  nextStep,
  seriesVisits,
  stationWindow,
  prizes,
  type Passport,
  type Task,
} from './season';
import { RewardGuest } from './rewards/RewardGuest';
import { ClubTitle } from './ClubTitle';
import { SeasonCard } from './SeasonCard';
import './season.css';

function Journey({
  task,
  paused,
  now,
  ways,
  marks,
}: {
  task: Task;
  paused: boolean;
  now: string;
  ways: Passport['ways'];
  marks: Passport['marks'];
}) {
  const { rule, goals, score } = task;
  const next = nextStep(task);
  const target = next?.step.count ?? goals[goals.length - 1].step.count;
  const calendar = [
    ...new Map(
      [...task.calendar, ...goals.flatMap((g) => g.laterNights ?? [])].map((d) => [d.event, d]),
    ).values(),
  ].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const rolling = rule.period === 'rolling';
  const needed = new Set(next?.seriesEvents ?? []);
  const available = Boolean(next && task.next && !paused);
  const inactive =
    !paused &&
    rule.source === 'self' &&
    !goals.every((g) => g.earned) &&
    !ways?.some((p) =>
      task.calendar.some((d) => p.events.includes(d.event) && Date.parse(d.end) > Date.parse(now)),
    ) &&
    task.calendar.some((d) => Date.parse(d.end) > Date.parse(now));
  return (
    <article className={'sp-box' + (available ? ' sp-live' : '')}>
      <div className="sp-row">
        <h3>{rule.name}</h3>
        <b>
          {score} / {target}
        </b>
      </div>
      {task.carried && <small>Условия начатого цикла сохранены</small>}
      <small>
        {condition(rule)}
        {rule.repeat ? ' · круг ' + task.cycle : ''}
        {' · '}
        {goals.some((g) => g.laterNights?.length)
          ? 'С первого зачёта · ' + rule.window + ' дн.'
          : rolling
            ? 'программа по ' + windowEnd(rule.end, task.calendar)
            : rule.period === 'window' && task.best > 0
              ? 'Срок по ' + windowEnd(task.until, task.calendar)
              : 'по ' + windowEnd(task.until, task.calendar)}
      </small>
      <progress value={score} max={target} aria-label={rule.name} />
      {rule.description && <p>{rule.description}</p>}
      {task.lateVisit && task.lateZone && (
        <small>
          {rule.source === 'self' ? 'Последняя отметка' : 'Последний вход'} ·{' '}
          {moment(task.lateVisit, task.lateZone)}.{' '}
          {task.lateLimit
            ? 'Позже ' + clock(task.lateLimit, task.lateZone) + ' · эта ступень не продвинулась.'
            : 'По условиям этой ночи вход не отмечен как ранний.'}
        </small>
      )}
      {goals.map(({ step, earned, missing, laterNights, seriesEvents }) => (
        <div className="sp-step" key={step.count}>
          <span className={earned ? 'sp-mark' : ''}>
            {earned ? <Check aria-label="Получено" size={16} /> : step.count}
          </span>
          <div>
            <strong>{step.label}</strong>
            <small>
              {prizes[step.reward]}
              {step.days ? ' · на ' + step.days + ' дн.' : ''} ·{' '}
              {earned
                ? 'получено'
                : missing
                  ? inactive
                    ? 'ожидаем доступную точку'
                    : rolling
                      ? 'не хватает ночей подряд — ' + missing
                      : 'не хватает ночей в календаре — ' + missing
                  : rolling && seriesEvents?.length
                    ? 'ещё ' + seriesVisits(seriesEvents.length)
                    : 'осталось ' + (step.count - score)}
            </small>
            {!!laterNights?.length && !paused && (
              <small>
                Если первый зачёт{' '}
                {moment(
                  (rule.source === 'self' ? stationWindow(laterNights[0], ways)?.open : undefined) ??
                    laterNights[0].start,
                  laterNights[0].zone,
                )}
              </small>
            )}
          </div>
        </div>
      ))}
      {rule.kind === 'series' && !rolling && <small>Лучшая серия · {task.best}</small>}
      {rolling && task.best > 0 && (
        <small>
          Лучшая серия — {seriesVisits(task.best)}.{' '}
          {available && !score ? 'Для ближайшей серии нужны новые входы.' : ''}
        </small>
      )}
      <div className="sp-hint">
        {available && <CalendarDays size={17} />}
        <span className="sp-dates">
          {(inactive
            ? 'Сейчас нет подходящей точки. Прогресс сохранён.'
            : describe(task, paused, now, ways, marks)
          )
            .split('\n')
            .map((line, index) => (
              <span key={index}>{line}</span>
            ))}
          {rule.period === 'window' && rule.repeat && !goals.every((g) => g.earned)
            ? ' Новый круг — только после последней ступени.'
            : ''}
        </span>
      </div>
      {calendar.length > 0 && (
        <details>
          <summary>Календарь задания</summary>
          {calendar.map((d) => (
            <p key={d.event}>
              {moment(d.start, d.zone)} · {d.title || 'Ночь клуба'}
              {rolling && available && needed.has(d.event) && <strong> · для серии</strong>}
            </p>
          ))}
        </details>
      )}
      {task.collected.length > 0 && (
        <details>
          <summary>Что засчитано · {task.collected.length}</summary>
          {task.collected.map((d) => (
            <p key={d.event}>
              {dateLabel(d.date)} · {d.title || 'Вечеринка клуба'}
            </p>
          ))}
        </details>
      )}
    </article>
  );
}

export function SeasonWays({ passport }: { passport: Passport }) {
  const now = Date.parse(passport.now);
  const shown = passport.tasks.filter((t) => t.rule.source !== 'visit');
  if (!shown.length || passport.paused) return null;
  const gained = shown.flatMap((t) =>
    t.collected.filter((n) => now >= Date.parse(n.start) && now < Date.parse(n.end)),
  );
  const noted = passport.marks?.filter((f) => gained.some((d) => d.event === f.event)) ?? [];
  const available = (passport.ways ?? []).filter(
    (w) =>
      w.open &&
      shown.some((t) => {
        const current = t.calendar.find((n) => n.event === w.current);
        if (!current || Date.parse(current.end) <= now || t.collected.some((d) => d.event === w.current))
          return false;
        return (
          t.rule.kind === 'pick' ||
          (!!nextStep(t) && t.next?.event === current.event && (!t.boundary || Date.parse(t.boundary) >= now))
        );
      }),
  );
  if (!available.length && !gained.length) return null;
  const nfc = available.filter((w) => w.method === 'NFC');
  const qr = available.filter((w) => w.method === 'SCREEN');
  return (
    <article className="sp-box sp-live">
      <div className="sp-row">
        <h3>{gained.length ? 'Игровая ночь зачтена' : 'Как отметиться'}</h3>
        {!!passport.gameNights && <b>В игре · {passport.gameNights}</b>}
      </div>
      {gained.length > 0 && (
        <small>
          {noted.length
            ? 'Игровой результат сохранён. Повтор не нужен.'
            : 'По личному входу. Для той же афиши отмечаться не нужно.'}
        </small>
      )}
      {available.length > 0 && (
        <>
          {gained.length > 0 && <small>Для других заданий этой ночи</small>}
          {!!nfc.length && (
            <div className="sp-way">
              <Radio size={20} />
              <div>
                <strong>Приложите телефон к NFC</strong>
                {nfc.map((w) => w.name).join(' или ')}
                <small>Откройте уведомление и подтвердите отметку в Telegram.</small>
              </div>
            </div>
          )}
          {!!qr.length && (
            <div className="sp-way">
              <ScanLine size={20} />
              <div>
                <strong>Сканируйте QR камерой телефона</strong>
                {qr.map((w) => w.name).join(' или ')}
                <small>Подтвердите отметку в Telegram.</small>
              </div>
            </div>
          )}
          <small>
            {nfc.length && !qr.length ? 'Телефон без NFC? Других точек сейчас нет. ' : ''}Самоотметка не
            заменяет личный вход.
          </small>
        </>
      )}
      {!!noted.length && (
        <details>
          <summary>Игровые отметки · {noted.length}</summary>
          {noted.map((m) => (
            <p key={m.event + m.method}>
              {m.method === 'NFC' ? 'NFC' : 'QR'} ·{' '}
              {moment(m.at, gained.find((n) => n.event === m.event)!.zone)}
            </p>
          ))}
        </details>
      )}
    </article>
  );
}

type Access = {
  credential?: string;
  backLabel?: string;
  request: ReturnType<typeof guestApi>;
  root: string;
  club: string;
  enabled: boolean;
  back: () => void;
  visits: () => void;
  inner: MutableRefObject<(() => void) | undefined>;
};
export function SeasonPassport({ root, club, credential, request, enabled, back, visits, inner, backLabel }: Access) {
  const url = root + '/passport';
  const [data, set] = useState<Passport>();
  const [error, say] = useState('');
  const [revision, load] = useState(0);
  const [large, showLarge] = useState(false);
  const [key, choose] = useState('');
  const [tab, select] = useState<'tasks' | 'awards'>('tasks');
  const scroll = useRef(0);
  const selected = data?.awards.find((award) => award.key === key);
  const close = () => {
    choose('');
    requestAnimationFrame(() => window.scrollTo(0, scroll.current));
  };
  useEffect(() => {
    if (selected) inner.current = close;
    return () => {
      if (inner.current === close) inner.current = undefined;
    };
  }, [inner, selected]);
  useEffect(() => {
    if (!enabled) {
      set(undefined);
      return;
    }
    const abort = new AbortController();
    say('');
    let timer: number | undefined;
    const refresh = () => {
      if (document.visibilityState === 'visible') load((v) => v + 1);
    };
    document.addEventListener('visibilitychange', refresh);
    void request<Passport>(url, { signal: abort.signal })
      .then((value) => {
        if (abort.signal.aborted) return;
        set(value);
        const times = [
          ...value.tasks.flatMap((t) => [t.boundary, t.next?.end]),
          ...value.awards.map((a) => a.expires),
          ...(value.ways ?? []).map((w) => w.until),
          ...(value.tasks.some((t) => t.rule.source !== 'visit')
            ? [new Date(Date.parse(value.now) + 12000).toISOString()]
            : []),
        ]
          .map((t) => (t ? Date.parse(t) - Date.parse(value.now) : 0))
          .filter((ms) => ms > 0 && ms < 2147480000);
        if (times.length) timer = window.setTimeout(refresh, Math.min(...times) + 200);
      })
      .catch((e) => {
        if (abort.signal.aborted) return;
        set(undefined);
        say(
          [401, 403, 404].includes(errorStatus(e) ?? 0)
            ? 'Паспорт сейчас недоступен.'
            : 'Не удалось обновить паспорт. Ваши визиты сохранены.',
        );
      });
    return () => {
      abort.abort();
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [enabled, url, request, revision]);
  const reopen = () => load((n) => n + 1);
  const home = (
    <button className="gc-back" onClick={back}>
      ‹ {backLabel ?? 'К профилю'}
    </button>
  );
  if (!enabled || !data)
    return (
      <div className="sp">
        {home}
        <p role="status">{error || (!enabled ? 'Паспорт недоступен' : 'Открываем паспорт…')}</p>
        {error && (
          <button className="gc-secondary" onClick={reopen}>
            Повторить
          </button>
        )}
      </div>
    );
  const { tasks, awards, paused } = data;
  const expired = (until: string | null) => !!until && Date.parse(until) <= Date.parse(data.now);
  if (key === 'rewards' && data.rewards && credential) return <RewardGuest request={request} url={url+'/rewards'} club={club} credential={credential} back={close} inner={inner}/>;
  if (key === 'chat') return <ClubTitle url={url + '/title'} request={request} back={close} inner={inner} />;
  if (selected)
    return (
      <SeasonCard
        key={selected.key}
        url={url}
        request={request}
        award={selected}
        expired={expired(selected.expires)}
        sharing={data.sharing}
        back={close}
        backLabel={tab === 'tasks' ? 'К заданиям' : 'К наградам'}
      />
    );
  const album = tasks.find((t) => t.rule.kind === 'pick');
  const poster =
    album && awards.find((a) => a.key === album.revision + '-collection' && a.reward === 'collection');
  const order = (t: Task) =>
    Date.parse(
      (t.rule.source === 'self' ? stationWindow(t.next!, data.ways)?.open : undefined) ?? t.next!.start,
    );
  const nearest = tasks
    .filter((t) => nextStep(t) && t.next)
    .sort(
      (a, b) =>
        order(a) - order(b) || Date.parse(a.boundary ?? a.next!.end) - Date.parse(b.boundary ?? b.next!.end),
    )[0];

  const open = (value: string) => {
    scroll.current = window.scrollY;
    choose(value);
    window.scrollTo(0, 0);
  };
  return (
    <section className="sp" aria-label="Паспорт">
      <div className="sp-row">
        {home}
        <div className="sp-kicker">{club}</div>
        <button className="gc-back" aria-label="Обновить паспорт" onClick={reopen}>
          <RefreshCw size={17} />
        </button>
      </div>

      {paused && (
        <div className="sp-hint">
          Программа на паузе. Награды сохранены. Входы во время паузы не продвигают задания.
        </div>
      )}
      {data.rewards && credential && <button className="sp-award" type="button" onClick={()=>open('rewards')}>
        <span data-design="dawn"><Gift size={20}/></span>
        <div><strong>Мои награды</strong><small>Условия, выбор и получение</small></div>
        <ChevronRight size={18}/>
      </button>}
      {data.community && (
        <button className="ct-row" onClick={() => open('chat')}>
          <MessageCircle size={19} />
          Титул в чате
          <ChevronRight size={17} />
        </button>
      )}
      <div className="sp-tabs">
        <button aria-pressed={tab === 'tasks'} onClick={() => select('tasks')}>
          Задания · {tasks.length}
        </button>
        <button aria-pressed={tab === 'awards'} onClick={() => select('awards')}>
          {data.rewards?'Коллекция':'Награды'} · {awards.length}
        </button>
      </div>
      {tab === 'tasks' ? (
        <>
          <SeasonWays passport={data} />
          {!paused && nearest && !nearest.goals.some((g) => g.laterNights?.length) && (
            <div className="sp-hint">
              <Sparkles size={19} />
              <div>
                <strong>
                  {nearest.rule.name} · {nearest.score}/{nextStep(nearest)?.step.count}
                </strong>
                <br />
                {nearest.rule.period === 'rolling' ? (
                  <span className="sp-series-next">
                    {describe(nearest, false, data.now, data.ways, data.marks)}
                  </span>
                ) : (
                  describe(nearest, false, data.now, data.ways, data.marks)
                )}
                <small>Награда · {nextStep(nearest)?.step.label}</small>
                {nearest.lateVisit && nearest.lateZone && (
                  <small>
                    {nearest.rule.source === 'self' ? 'Поздняя отметка' : 'Поздний вход'} в{' '}
                    {clock(nearest.lateVisit, nearest.lateZone)}.
                  </small>
                )}
              </div>
            </div>
          )}
          {album && album.total > 0 && (
            <article className="sp-cover">
              <div className="sp-row">
                <h3>Афиши сезона</h3>
                <b>
                  {album.collected.length} / {album.total}
                </b>
              </div>
              <div className="sp-grid">
                {album.calendar.slice(0, large ? undefined : 4).map((date, i) => {
                  const got = album.collected.some((item) => item.event === date.event);
                  return (
                    <div key={date.event} className={got ? 'sp-got' : ''}>
                      <div className="sp-row">
                        {String(i + 1).padStart(2, '0')}
                        {got && <Check size={17} aria-label="В коллекции" />}
                      </div>
                      <strong>{date.title || 'Вечеринка'}</strong>
                      <small>{dateLabel(date.date)}</small>
                    </div>
                  );
                })}
              </div>
              {album.calendar.length > 4 && (
                <button className="gc-secondary" onClick={() => showLarge(!large)}>
                  {large ? 'Свернуть' : 'Все афиши · ' + album.calendar.length}
                </button>
              )}
              {album.total > 0 && album.collected.length === album.total ? (
                poster ? (
                  <button className="gc-primary" onClick={() => open(poster.key)}>
                    Открыть общий постер
                  </button>
                ) : (
                  <strong>Общий постер собран</strong>
                )
              ) : album.posterPossible ? (
                <small>Соберите все афиши, чтобы открыть общий постер.</small>
              ) : (
                <p>Постер уже не собрать. Ваши афиши останутся в коллекции.</p>
              )}
            </article>
          )}
          {!paused && !nearest && <p>Сейчас нет доступных целей.</p>}
          {tasks.map((task) => (
            <Journey
              key={task.revision}
              task={task}
              paused={paused}
              now={data.now}
              ways={data.ways}
              marks={data.marks}
            />
          ))}
        </>
      ) : (
        <>
          {!awards.length && (
            <p>
              Здесь появятся заработанные карточки. Клуб засчитывает подтверждённый личный вход автоматически.
            </p>
          )}
          {awards.map((a) => (
            <button key={a.key} className="sp-award" onClick={() => open(a.key)}>
              <span data-design={a.art}>
                <Medal />
              </span>
              <div>
                <small>
                  {prizes[a.reward]} · {expired(a.expires) ? 'архив' : moment(a.earned, a.zone)}
                </small>
                <strong>{a.label || 'Афиша события'}</strong>
                {a.expires && !expired(a.expires) && <small>До {moment(a.expires, a.zone)}</small>}
              </div>
              <ChevronRight size={18} />
            </button>
          ))}
          <small>Личные титулы видны только вам.</small>
        </>
      )}
      <button className="gc-secondary" onClick={visits}>
        <CalendarDays size={17} />
        Мои ночи
      </button>
    </section>
  );
}
