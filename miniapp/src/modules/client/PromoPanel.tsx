import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  CalendarDays,
  ChevronRight,
  ClipboardList,
  Forward,
  Link2,
  ListPlus,
  Ticket,
  Users,
} from 'lucide-react';
import { RemoteState, Shell, CommandState } from './OnboardingShared';
import { OnboardingError } from './onboarding.api';
import { useCommand, useRemote } from './onboarding.hooks';
import { ClubDateField, DateRule, EditorRule, Regular } from './PromoSettings';
import { PromoBulk } from './PromoBulk';
import { PromoShare } from './PromoShare';
import { Occupancy, Teams } from './PromoTeams';
import {
  type PromoNight,
  type Desk,
  type Run,
  type Saved,
  when,
  localValue,
  instantValue,
  promoPath,
} from './promo';
import './promo.css';

type Page = 'home' | 'teams' | 'date' | 'regular' | 'manual' | 'share' | 'named' | 'link';
type Context = { club: string; credential: string };
type PanelProps = Context & {
  back: () => void;
  initial?: Page;
  night?: string;
  personalInvite?: () => void;
  ownLists?: () => void;
  remember?: (night: string) => void;
};

function status(n: PromoNight) {
  return n.open ? 'Запись открыта' : n.enabled ? 'Запись завершена' : 'Запись закрыта';
}

export function ScheduleLine({
  night,
  open,
  label = 'Гостевые списки',
}: {
  night?: PromoNight;
  open: () => void;
  label?: string;
}) {
  return (
    <button className="pc-access" type="button" onClick={open}>
      <ClipboardList size={19} />
      <span>
        {label}
        <small>{night ? status(night) : 'Расписание и команды'}</small>
      </span>
      <ChevronRight />
    </button>
  );
}

export function PromoEditor({ credential, club, assignment }: Context & { assignment: string }) {
  const path = promoPath(club);
  const remote = useRemote<Desk>(credential, path);
  const command = useCommand<Saved>(credential);
  const item = remote.data?.editors?.find((e) => e.id === assignment);
  if (!item || !remote.data?.boss || remote.error || remote.stale) return null;
  return (
    <div className="pc">
      <fieldset disabled={command.blocked}>
        <EditorRule
          key={assignment + ':' + remote.data.revision}
          item={item}
          data={remote.data}
          run={(body) => command.run(path, body, () => remote.refresh())}
        />
      </fieldset>
      <CommandState command={command} refresh={remote.refresh} />
    </div>
  );
}

export function PromoLaunch({ credential, club, code }: Context & { code: string }) {
  const [accepted, setAccepted] = useState(false);
  const command = useCommand<Saved>(credential);

  const invitation = useRemote<{ club: string; team: string; lead: boolean; joined: boolean }>(
    credential,
    accepted ? null : promoPath(club),
    { action: 'resolve', code },
  );
  if (accepted || (invitation.data?.joined && !invitation.error && !invitation.stale)) {
    return <PromoPanel credential={credential} club={club} back={() => window.history.back()} />;
  }
  return (
    <Shell title="Промо-команда" compact>
      <section className="pc pc-card pc-frame">
        <RemoteState {...invitation} />
        {invitation.data && !invitation.error && !invitation.stale && (
          <>
            <h2>{invitation.data.team}</h2>
            <strong>
              {invitation.data.club} · {invitation.data.lead ? 'Руководитель' : 'Участник'}
            </strong>
            <p>
              Проверьте отправителя личной ссылки. Участие не даёт прав сотрудника клуба или доступа к
              бронированию.
            </p>
            <button
              className="pc-main"
              disabled={command.blocked || !credential}
              onClick={() => command.run(promoPath(club), { action: 'join', code }, () => setAccepted(true))}
            >
              Принять приглашение
            </button>
            <CommandState command={command} />
          </>
        )}
      </section>
    </Shell>
  );
}

export function PromoPanel({
  club,
  credential,
  initial = 'home',
  night: initialNight,
  back,
  personalInvite,
  ownLists,
  remember,
}: PanelProps) {
  const [page, setPage] = useState<Page>(initial);
  const [id, setId] = useState(initialNight);
  const [source, setSource] = useState('');
  const [recipient, setRecipient] = useState('');
  const [earlier, setEarlier] = useState('');
  const [saved, setSaved] = useState<Saved>();
  const [dirty, setDirty] = useState(false);
  const [consumed, setConsumed] = useState(0);
  const [note, setNote] = useState('');
  const scroll = useRef(0);
  const path = promoPath(club);
  const remote = useRemote<Desk>(credential, path + (id ? '?night=' + id : ''), undefined, {
    retainOnForeground: true,
    // A successful foreground read already includes the last saved batch.
    onSuccess: (desk) => {
      setConsumed(0);
      if ((page === 'date' && (!desk.edit || !desk.focus)) || (page === 'regular' && !desk.boss)) {
        setPage('home');
      }
    },
  });
  const command = useCommand<Saved>(credential);
  const d = remote.error ? undefined : remote.data;
  const n = d?.focus;
  const sources = d?.teams.filter((t) => t.member && t.enabled && t.open) ?? [];
  const options = [
    ...(d?.personal && n?.open ? [{ id: 'own', name: 'От своего имени' }] : []),
    ...sources.map((t) => ({ id: t.member!, name: t.name })),
  ].filter((it) => page !== 'named' || it.id !== 'own');
  const chosen = source ? options.find((it) => it.id === source) : options.length === 1 ? options[0] : undefined;
  const team = sources.find((t) => t.member === chosen?.id);
  const selected = team ? { member: team.member } : {};
  const postNight =
    n && team ? { ...n, cutoff: team.cutoff!, until: team.until!, conditions: team.conditions! } : n;
  const expired = Boolean(remote.error || remote.stale || remote.loading);
  const pending = command.blocked;
  const allowBack = () => !pending && (!dirty || window.confirm('Выйти без сохранения оставшихся строк?'));
  const run: Run = (body, success) => {
    if (expired) return;
    setNote('');
    command.run(path, body, (result) => {
      success?.(result);
      if (result.kind === 'source') setSaved(result);
      else if (
        (body as { action: string }).action !== 'manual' &&
        (body as { action: string }).action !== 'prepare'
      ) {
        remote.refresh();
      }
    });
  };
  function go(next: Page) {
    if (pending) return;
    scroll.current = window.scrollY;
    command.reset();
    setPage(next);
    setSaved(undefined);
    setNote('');
    setSource(options.length === 1 && next !== 'named' ? options[0].id : '');
    setRecipient('');
    setEarlier('');
    setConsumed(0);
    setDirty(false);
    window.scrollTo(0, 0);
  }
  function leave() {
    if (!allowBack()) return;
    if (page === initial || page === 'home') back();
    else {
      const top = scroll.current;
      go('home');
      remote.refresh();
      requestAnimationFrame(() => window.scrollTo(0, top));
    }
  }
  useEffect(() => {
    if (n) remember?.(n.id);
  }, [n, remember]);
  const title = {
    home: 'Приглашения и списки',
    teams: 'Промо-команды',
    date: 'Гостевые списки',
    regular: 'Расписание',
    manual: 'Список гостей',
    share: 'Пригласить друзей',
    link: 'Поделиться записью',
    named: 'Именное приглашение',
  }[page];
  const start = (shared = false) => {
    if (!n || !chosen) return;
    const until = earlier ? instantValue(earlier, n.timezone) : undefined;
    if (earlier && !until) {
      setNote('Проверьте время входа');
      return;
    }
    run({
      action: 'source',
      night: n.id,
      ...selected,
      shared,
      until,
      ...(page === 'named' ? { recipient } : {}),
    });
  };
  return (
    <Shell compact title={title} subtitle={d?.club} back={leave} backDisabled={pending}>
      <div className="pc pc-frame">
        <header className="pc-heading">
          <button type="button" aria-label="Назад" disabled={pending} onClick={leave}>
            <ArrowLeft />
          </button>
          <div>
            <small>{d?.club}</small>
            <h1>{title}</h1>
          </div>
        </header>
        <RemoteState {...remote} />
        <CommandState
          command={saved || page === 'manual' ? { ...command, success: false } : command}
          refresh={remote.refresh}
        />
        {note && <p role="status">{note}</p>}
        {d && (
          <fieldset disabled={pending || expired}>
            {n && (
              <section className="pc-night">
                <div className="pc-time">
                  <CalendarDays size={18} />
                  {when(n.start, n.timezone)}
                </div>
                <h2>{n.title || 'Клубная ночь'}</h2>
                {(page === 'home' || page === 'teams' || page === 'date') && d.nights.length > 1 && (
                  <label className="pc-select">
                    Другая дата
                    <select
                      aria-label="Выберите вечеринку"
                      value={n.id}
                      onChange={(e) => {
                        setId(e.target.value);
                        setSaved(undefined);
                        command.reset();
                        setNote('');
                      }}
                    >
                      {d.nights.map((item) => (
                        <option key={item.id} value={item.id}>
                          {when(item.start, item.timezone)} · {item.title}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </section>
            )}
            {page === 'home' && (
              <>
                {!n && <p>Подготовленных вечеринок для записи пока нет.</p>}
                {n && d.edit && <ScheduleLine night={n} open={() => go('date')} />}
                {n && options.length > 0 && (
                  <section className="pc-card">
                    {options.length > 0 && (
                      <button className="pc-main" onClick={() => go('share')}>
                        <Forward />
                        Пригласить друзей
                      </button>
                    )}
                    {sources.length > 0 && (
                      <button onClick={() => go('named')}>
                        <Ticket />
                        Именное приглашение
                      </button>
                    )}
                    {options.length > 0 && (
                      <>
                        <button onClick={() => go('link')}>
                          <Link2 />
                          Поделиться записью
                        </button>
                        <button onClick={() => go('manual')}>
                          <ListPlus />
                          Вставить список
                        </button>
                      </>
                    )}
                  </section>
                )}
                {personalInvite && <button onClick={personalInvite}>Личные приглашения · вне списка</button>}
                {ownLists && <button onClick={ownLists}>Мои списки</button>}
                {d.boss && <button onClick={() => go('regular')}>Постоянное расписание</button>}
                {(d.boss || d.teams.length > 0) && (
                  <button onClick={() => go('teams')}>
                    <Users />
                    Команды и результаты
                  </button>
                )}
                {d.links?.map((link) => (
                  <details className="pc-card" key={link.list}>
                    <summary>
                      {link.name} · {link.named ? 'Именное' : link.shared ? 'Общая ссылка' : 'Моя ссылка'}
                    </summary>
                    <button
                      onClick={() => {
                        if (window.confirm('Закрыть ссылку? Уже выданные приглашения сохранятся.'))
                          run({ action: 'revoke', list: link.list, linkId: link.linkId });
                      }}
                    >
                      Закрыть ссылку
                    </button>
                  </details>
                ))}
              </>
            )}
            {page === 'teams' && <Teams data={d} run={run} />}
            {page === 'regular' && d.boss && <Regular key={d.revision} data={d} run={run} />}
            {page === 'date' && d.edit && n && (
              <DateRule key={n.id + ':' + d.revision} night={n} data={d} run={run} />
            )}
            {n && postNight && ['manual', 'share', 'link', 'named'].includes(page) && (
              <>
                {!saved && options.length > 1 && (
                  <label>
                    От чьего имени
                    <select
                      disabled={dirty}
                      value={source}
                      onChange={(e) => {
                        setSource(e.target.value);
                        setConsumed(0);
                        setEarlier('');
                      }}
                    >
                      <option value="">Выберите источник</option>
                      {options.map((o) => (
                        <option value={o.id} key={o.id}>
                          {o.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {!chosen && (options.length === 0 || source) && (
                  <p>Сбор недоступен. Вернитесь к выбору команды.</p>
                )}
                {chosen && !saved && (
                  <section className="pc-card">
                    <h2>{chosen.name}</h2>
                    {team && <Occupancy team={{ ...team, used: team.used + consumed }} />}
                    <small>Запись до {when(postNight.cutoff, n.timezone)}</small>
                    <small>Вход до {when(postNight.until, n.timezone)}</small>
                    {postNight.conditions && <p>{postNight.conditions}</p>}
                    {page === 'named' && (
                      <>
                        <label>
                          Telegram ID гостя
                          <input
                            inputMode="numeric"
                            value={recipient}
                            onChange={(e) => setRecipient(e.target.value)}
                          />
                        </label>
                        <small>Нужен известный клубу аккаунт. Место резервируется при выдаче.</small>
                        <ClubDateField
                          label="Вход до"
                          zone={n.timezone}
                          value={earlier || localValue(postNight.until, n.timezone)}
                          onChange={setEarlier}
                          max={localValue(postNight.until, n.timezone)}
                        />
                      </>
                    )}
                    {page !== 'manual' && (
                      <button
                        className="pc-main"
                        disabled={page === 'named' && !/^[1-9]\d*$/.test(recipient)}
                        onClick={() => start()}
                      >
                        {page === 'named' ? 'Зарезервировать место' : 'Подготовить ссылку'}
                      </button>
                    )}
                    {team?.lead && page === 'link' && (
                      <button onClick={() => start(true)}>Общая ссылка команды</button>
                    )}
                  </section>
                )}
                {chosen && page === 'manual' && (
                  <PromoBulk
                    key={chosen.id}
                    existingMatch={
                      command.error instanceof OnboardingError &&
                      command.error.code === 'guest_list_duplicate_names'
                    }
                    dirty={setDirty}
                    remaining={Math.max(0, (team ? Number(team.quota) - team.used : 1000) - consumed)}
                    save={(names, allowDuplicates, done) =>
                      run({ action: 'manual', night: n.id, ...selected, names, allowDuplicates }, () => {
                        setConsumed((c) => c + names.length);
                        done();
                      })
                    }
                  />
                )}
                {saved?.link && chosen && (
                  <PromoShare
                    name={d.club}
                    credential={credential}
                    club={club}
                    saved={saved}
                    night={postNight}
                    run={run}
                  />
                )}
              </>
            )}
          </fieldset>
        )}
      </div>
    </Shell>
  );
}

export function PromoTeaser({
  data,
  id,
  select,
  enter,
}: {
  data: Desk;
  id?: string;
  select: (night: string) => void;
  enter: (night: string) => void;
}) {
  const focus = data.nights.find((n) => n.id === id) ?? data.focus;
  if (!focus) return null;
  return (
    <section className="pc pc-night">
      <div className="pc-time">
        <CalendarDays size={16} />
        {when(focus.start, focus.timezone)}
      </div>
      <h2>{focus.title || 'Клубная ночь'}</h2>
      {data.nights.length > 1 && (
        <label className="pc-select">
          Сменить дату
          <select aria-label="Сменить дату" value={focus.id} onChange={(e) => select(e.target.value)}>
            {data.nights.map((n) => (
              <option key={n.id} value={n.id}>
                {when(n.start, n.timezone)}
              </option>
            ))}
          </select>
        </label>
      )}
      <button className="pc-main" onClick={() => enter(focus.id)}>
        <Ticket />
        {data.edit ? 'Гостевые списки' : 'Приглашения и списки'}
      </button>
    </section>
  );
}
