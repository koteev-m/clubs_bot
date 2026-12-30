import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  BarChart3,
  Bell,
  Bot,
  Building2,
  CalendarDays,
  ChevronDown,
  ClipboardCheck,
  ClipboardList,
  FileCheck,
  History,
  Inbox,
  LayoutGrid,
  Layers,
  LogOut,
  Mail,
  MoreHorizontal,
  Plus,
  Settings2,
  ShieldCheck,
  Store,
  UsersRound,
  X,
} from 'lucide-react';
import { Shell } from './OnboardingShared';
import type { Club, ClubProfile, OnboardingContext } from './onboarding.types';
import { authorityLost, isFinancialReportDenial } from './onboarding.api';
import { useRemote } from './onboarding.hooks';
import { OperationalReportPanel, type Report } from './ClubOperatingReports';
import FinancialPeriodReports, {
  ClosedShiftDetail,
  type PeriodReport,
} from './FinancialPeriodReports';
import { staffTasksPath, type TaskListData } from './StaffTasks';
import {
  checkOperations,
  checkFinances,
  covered,
  dates,
  financePath,
  operationPath,
  periodNames,
  type Period,
  type Range,
  zoneLabel,
} from './leaderData';
import {
  ClubChoice,
  Empty,
  FinanceCard,
  Hint,
  NightCard,
  PeriodChooser,
  ReportsIndex,
  Row,
} from './LeaderCards';
import { CompareClubs, NetworkGrid } from './LeaderNetwork';
import { useCalendarPreview } from './useCalendarPreview';
import { scheduleText, reportInterval } from './leaderData';
import './leader.css';

type Tab = 'Сводка' | 'Отчёты' | 'Команда' | 'Настройки';
const tabs = [
  ['Сводка', LayoutGrid],
  ['Отчёты', BarChart3],
  ['Команда', UsersRound],
  ['Настройки', Settings2],
] as const;
type Sheet = 'Период' | 'Заведения' | 'Меню';
type Page =
  | 'На проверке'
  | 'Сравнение'
  | 'Работа клуба'
  | 'Финансовые отчёты'
  | 'Заявки';
type View = {
  tab: Tab;
  period: Period;
  all: boolean;
  page?: Page;
  pair?: [string, string];
  fixed?: Range;
  shift?: { id: string; zone: string };
  y?: number;
  parentY?: number;
  detailY?: number;
};
// ClientAccess scopes this state to one session. Replacing a view on club
// selection must not clear a denial for that club.
export type LeaderMemory = {
  views: Map<string, View>;
  deniedFinance: Set<string>;
};
export type TaskView = 'mine' | 'issued' | 'review' | 'create';
export type ManagerPanel = 'active' | 'history' | 'invitations';
export type OrgRoute = 'space' | 'network-profile' | 'new' | 'templates';
type Action = () => void;
type Props = {
  credential: string;
  memory?: LeaderMemory;
  back: Action;
  home?: Action;
  returnToClub?: Action;
  openClub?: (id: string) => void;
  openOrg?: (name: OrgRoute, id: string) => void;
  org?: OnboardingContext;
  applications?: ReactNode;
  profile?: ClubProfile;
  more?: { label: string; run: Action }[];
  settings?: Action;
  ready?: Action;
  edit?: Action;
  calendar?: Action;
  bot?: Action;
  notices?: Action;
  guestProgram?: Action;
  access?: Action;
  corrections?: Action;
  tasks?: (view: TaskView, id?: string) => void;
  managers?: (view: ManagerPanel) => void;
  team?: Action;
  exit?: Action;
  rename?: Action;
};

function Upcoming({
  nights,
  zone,
  pending,
  failed,
  invalid,
  open,
}: {
  nights?: import('./calendar').CalendarNight[];
  zone: string;
  pending: boolean;
  failed: boolean;
  invalid: boolean;
  open: Action;
}) {
  const [, tick] = useState(0);
  const now = Date.now();
  const next = nights
    ?.filter((n) => Date.parse(n.opensAt) > now)
    .sort((a, b) => Date.parse(a.opensAt) - Date.parse(b.opensAt))[0];
  const boundary = next && Date.parse(next.opensAt);
  useEffect(() => {
    if (boundary === undefined) return;
    const timer = window.setTimeout(
      () => tick((i) => i + 1),
      Math.max(0, Math.min(boundary - Date.now(), 60000)),
    );
    return () => window.clearTimeout(timer);
  }, [boundary, now]);
  return (
    <div className="card">
      <Row
        icon={CalendarDays}
        title="Следующая ночь"
        onClick={open}
        hint={
          failed
            ? 'Расписание недоступно'
            : pending
              ? 'Проверяем расписание…'
              : next
                ? scheduleText(next, zone)
                : invalid
                  ? 'Проверьте даты в календаре'
                  : 'Нет предстоящих ночей в расписании'
        }
      />
    </div>
  );
}
function useNight(
  credential: string,
  p: ClubProfile | undefined,
  period: Period,
) {
  const id = p?.id ?? '';
  const query =
    period.period === 'auto' ? ({ period: 'current' } as const) : period;
  // Keep only date boundaries during transient read failures. A new
  // selection, different principal, or denial must never inherit them.
  const last = useRef<{
    period: Period;
    credential: string;
    id: string;
    range?: Range;
  }>();
  // Retain only the list of candidates during a transient refresh. Each
  // club's metrics are always fetched again under its current permissions.
  const selection = useRef<{
    credential: string;
    id: string;
    client?: string;
    version?: string;
    clubs: Club[];
  }>();
  const primary = useRemote<Report>(
    credential,
    p ? operationPath(id) : null,
    query,
    {
      onSuccess: (r) => {
        checkOperations(r, id, p?.clientId, query);
        last.current = { period, credential, id, range: covered(r) };
        selection.current = {
          credential,
          id,
          client: p?.clientId,
          version: p?.version,
          clubs: r.comparisonClubs,
        };
      },
      onError: (error) => {
        if (authorityLost(error)) {
          selection.current = undefined;
          last.current = undefined;
        }
      },
    },
  );
  const prior = period.period === 'auto' && primary.data?.summary.nights === 0;
  const previous = useRemote<Report>(
    credential,
    prior ? operationPath(id) : null,
    { period: 'previous' },
    { onSuccess: (r) => checkOperations(r, id, p?.clientId) },
  );
  return {
    op: prior ? previous : primary,
    fallback:
      primary.error &&
      !authorityLost(primary.error) &&
      (period.period === 'week' || period.period === 'month') &&
      last.current?.period === period &&
      last.current.credential === credential &&
      last.current.id === id
        ? last.current.range
        : undefined,
    choices:
      primary.data?.comparisonClubs ??
      (!authorityLost(primary.error) &&
      selection.current?.id === id &&
      selection.current.credential === credential &&
      selection.current.client === p?.clientId &&
      selection.current.version === p?.version
        ? selection.current.clubs
        : []),
    prior,
  };
}
function Team({
  p,
  data,
  review,
  onReview,
  error,
  retry,
}: {
  p: Props;
  data?: TaskListData;
  review: number;
  onReview: Action;
  error: boolean;
  retry: Action;
}) {
  const t = p.tasks,
    m = p.managers;
  return (
    <>
      {review > 0 && t && (
        <button className="card attention" onClick={onReview}>
          <span className="icon">
            <ClipboardCheck />
          </span>
          <span className="copy">
            <strong>Ждут проверки · {review}</strong>
            <small>Результаты ваших поручений</small>
          </span>
          <span>→</span>
        </button>
      )}
      {t && error && (
        <Empty title="Не удалось проверить поручения" retry={retry} />
      )}
      {t && (
        <>
          <h2>Поручения</h2>
          <div className="card">
            <Row
              icon={ClipboardList}
              title="Поставленные поручения"
              onClick={() => t('issued')}
            />
            <Row
              icon={Inbox}
              title="Мои поручения"
              hint={
                p.profile?.staffTaskPendingCount
                  ? 'Новых: ' + p.profile.staffTaskPendingCount
                  : undefined
              }
              onClick={() => t('mine')}
            />
            {!!data?.recipients?.length && (
              <Row
                icon={Plus}
                title="Поставить поручение"
                onClick={() => t('create')}
              />
            )}
          </div>
        </>
      )}
      {m && (
        <>
          <h2>Управляющие</h2>
          <div className="card">
            <Row
              icon={UsersRound}
              title="Управляющие"
              hint="Действующие назначения"
              onClick={() => m('active')}
            />
            <Row
              icon={Mail}
              title="Приглашения"
              hint="Пригласить или проверить статус"
              onClick={() => m('invitations')}
            />
            <Row
              icon={History}
              title="История назначений"
              onClick={() => m('history')}
            />
          </div>
        </>
      )}
      {p.team && (
        <div className="card">
          <Row icon={UsersRound} title="Команда клуба" onClick={p.team} />
        </div>
      )}
      {!m && !t && !p.team && (
        <Empty title="Нет доступных действий с командой">
          Доступ зависит от назначения в этом заведении.
        </Empty>
      )}
    </>
  );
}
function Organisation({
  p,
  org,
  applications,
}: {
  p: Props;
  org: OnboardingContext;
  applications: Action;
}) {
  const route = (name: OrgRoute) => () => p.openOrg?.(name, org.id);
  return (
    <>
      {org.clubs.length > 0 && <h2>{org.name}</h2>}
      <div className="card">
        {org.canCreate && (
          <Row
            icon={Plus}
            title="Создать заведение"
            disabled={!org.availableClubs}
            onClick={route('new')}
          />
        )}
        {org.nameVersion && (
          <Row
            icon={Building2}
            title="Изменить название сети"
            onClick={route('network-profile')}
          />
        )}
        <Row
          icon={Layers}
          title="Шаблоны заведений"
          onClick={route('templates')}
        />
        {p.applications && (
          <Row icon={FileCheck} title="Заявки" onClick={applications} />
        )}
      </div>
      {org.showClubLimit !== false && (
        <Hint>
          {org.allowedClubs == null
            ? 'Для нового заведения владелец платформы должен установить лимит.'
            : 'Создано заведений: ' +
              (org.createdClubs ?? org.clubs.length) +
              ' из ' +
              org.allowedClubs +
              '. ' +
              (org.availableClubs === 0
                ? 'Для увеличения лимита обратитесь к владельцу платформы.'
                : '')}{' '}
          <span>Можно добавить: {org.availableClubs ?? 0}</span>
        </Hint>
      )}
    </>
  );
}
function Settings({ p }: { p: Props }) {
  const profile = p.profile!;
  const canWrite = profile.permissions.some(
    (a) =>
      /^client\.club\..+\.write$/.test(a) || a === 'client.club.night.create',
  );
  return (
    <>
      <div className="card">
        {p.edit && (
          <Row
            icon={Store}
            title="Название и описание клуба"
            onClick={p.edit}
          />
        )}
        {p.settings && (
          <Row
            icon={Settings2}
            title="Управление клубом"
            hint={
              canWrite
                ? 'Профиль, залы, правила и модули'
                : 'Сохранённые настройки'
            }
            onClick={p.settings}
          />
        )}
        {p.calendar && (
          <Row
            icon={CalendarDays}
            title="Календарь клуба"
            onClick={p.calendar}
          />
        )}
        {p.ready && (
          <Row
            icon={ClipboardCheck}
            title="Готовность клуба"
            onClick={p.ready}
          />
        )}
        {p.bot && (
          <Row icon={Bot} title="Отдельный бот клуба" onClick={p.bot} />
        )}
        {p.guestProgram && (
          <Row icon={UsersRound} title="Гостевая программа" hint="Паспорт сезона" onClick={p.guestProgram} />
        )}
        {p.notices && (
          <Row icon={Bell} title="Рабочие уведомления" onClick={p.notices} />
        )}
      </div>
      {(p.access || p.corrections) && (
        <>
          <h2>Финансовые допуски</h2>
          <div className="card">
            {p.access && (
              <Row
                icon={ShieldCheck}
                title="Допуск к финансовым итогам"
                onClick={p.access}
              />
            )}
            {p.corrections && (
              <Row
                icon={History}
                title="Исправления закрытой смены"
                onClick={p.corrections}
              />
            )}
          </div>
        </>
      )}
      {profile.businessRole === 'BUSINESS_OWNER' && (
        <>
          <h2>{profile.clientName}</h2>
          <div className="card">
            {p.rename && (
              <Row
                icon={Building2}
                title="Изменить название сети"
                onClick={p.rename}
              />
            )}
            {p.openOrg && (
              <Row
                icon={Layers}
                title="Шаблоны заведений"
                onClick={() => p.openOrg?.('templates', profile.clientId)}
              />
            )}
            <Row
              icon={Plus}
              title="Заведения и заявки"
              hint="Управление сетью"
              onClick={() => {
                p.memory?.views.set(profile.clientId + '/', {
                  all: true,
                  tab: 'Настройки',
                  period: { period: 'week' },
                });
                p.openOrg?.('space', profile.clientId);
              }}
            />
          </div>
        </>
      )}
    </>
  );
}

export default function LeaderDesk(p: Props) {
  const { org, credential, profile } = p;
  const memory = p.memory?.views;
  const client = org?.id ?? profile!.clientId,
    id = profile?.id ?? '';
  const key = client + '/' + id;
  const [view, update] = useState<View>(
    () =>
      memory?.get(key) ?? {
        tab: 'Сводка',
        period: { period: org ? 'week' : 'auto' },
        all: !!org,
      },
  );
  const [sheet, show] = useState<Sheet>();
  const root = useRef<HTMLDivElement>(null);
  const { tab, period, page, shift } = view;
  const { op, choices, prior, fallback } = useNight(
    credential,
    profile,
    period,
  );
  const report = op.data,
    rolling =
      period.period === 'range' ? period : (covered(report) ?? fallback),
    range = page === 'Финансовые отчёты' && view.fixed ? view.fixed : rolling;
  const detached =
    page === 'Финансовые отчёты' &&
    view.fixed &&
    (view.fixed.from !== rolling?.from || view.fixed.to !== rolling?.to);
  const activePeriod = detached ? view.fixed! : period;
  const clubs: Club[] = org?.clubs ?? [
    { id, name: profile!.name },
    ...choices.filter((c) => c.id !== id),
  ];
  const all = !!org || view.all;
  const comparing = page === 'Сравнение';
  const [networkDates, confirmDates] = useState<Range>();
  const calendar = useCalendarPreview(
    credential,
    !all && !page && tab === 'Сводка' ? profile : undefined,
  );
  const nights =
    calendar.error || calendar.stale ? undefined : calendar.data?.nights;
  const interval = reportInterval(report, nights);
  const networkPeriod: Period =
    period.period === 'month' || period.period === 'range'
      ? period
      : period.period === 'week'
        ? period
        : (range ?? { period: 'week' });
  const [refused, setRefused] = useState<
    | {
        key: string;
        credential: string;
        retry: boolean;
      }
    | undefined
  >(() =>
    p.memory?.deniedFinance.has(key)
      ? { key, credential, retry: false }
      : undefined,
  );
  const refusedHere = refused?.key === key && refused.credential === credential;
  const financeAccess = (allowed: boolean) => {
    if (allowed) p.memory?.deniedFinance.delete(key);
    else p.memory?.deniedFinance.add(key);
    setRefused(allowed ? undefined : { key, credential, retry: false });
  };
  const fin = useRemote<PeriodReport>(
    credential,
    !all &&
      (tab === 'Сводка' ||
        (tab === 'Отчёты' && refusedHere && refused.retry)) &&
      !page &&
      range
      ? financePath(id)
      : null,
    range,
    {
      onSuccess: (d) => {
        checkFinances(d, id, range!, report?.timezone ?? profile!.timezone);
        financeAccess(true);
      },
      onError: (error) => {
        if (isFinancialReportDenial(error, financePath(id)) || refusedHere)
          financeAccess(false);
      },
    },
  );
  const tasks = useRemote<TaskListData>(
    credential,
    !all && p.tasks ? staffTasksPath(id) : null,
  );
  const waiting =
    tasks.data?.issued?.filter((t) => t.status === 'REVIEW') ?? [];
  const review = waiting.length;
  const scroller = () => root.current?.closest('main');
  const scroll = () => scroller()?.scrollTop ?? 0;
  const save = (v: View) => {
    memory?.set(key, v);
    update(v);
    show(undefined);
  };
  const open = (next: Page, fixed?: Range) =>
    save({
      ...view,
      fixed: next === 'Сравнение' ? fixed : undefined,
      page: next,
      parentY: scroll(),
      y: 0,
    });
  const home = (next: Tab) =>
    save({
      ...view,
      tab: next,
      fixed: undefined,
      page: undefined,
      shift: undefined,
      y: 0,
    });
  const reset = (target: boolean) => {
    if (target && profile?.businessRole === 'BUSINESS_OWNER' && p.openOrg) {
      memory?.set(client + '/', { tab, period: networkPeriod, all: true });
      show(undefined);
      p.openOrg('space', client);
      return;
    }
    save({ tab, all: target, period: target ? networkPeriod : period });
  };
  const back = () => {
    if (sheet) show(undefined);
    else if (shift) save({ ...view, shift: undefined, y: view.detailY });
    else if (page)
      save({ ...view, fixed: undefined, page: undefined, y: view.parentY });
    else if (all && profile) reset(false);
    else if (org && p.returnToClub) p.returnToClub();
    else if (tab !== 'Сводка') home('Сводка');
    else p.back();
  };
  useLayoutEffect(() => {
    const el = scroller();
    if (!el) return;
    const pos = view.y ?? 0;
    const restore = () => {
      el.scrollTop = pos;
    };
    const frame = requestAnimationFrame(restore);
    const observer =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(restore)
        : undefined;
    if (pos && root.current) observer?.observe(root.current);
    const stop = () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
    const remember = () => {
      if (!observer || el.scrollTop >= pos) stop();
      memory?.set(key, { ...view, y: el.scrollTop });
    };
    el.addEventListener('scroll', remember);
    el.addEventListener('touchstart', stop);
    el.addEventListener('wheel', stop);
    return () => {
      cancelAnimationFrame(frame);
      stop();
      el.removeEventListener('scroll', remember);
      el.removeEventListener('touchstart', stop);
      el.removeEventListener('wheel', stop);
    };
  }, [key, memory, view]);
  useEffect(() => {
    if (!sheet) return;
    const close = (e: KeyboardEvent) => {
      if (e.key === 'Escape') show(undefined);
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [sheet]);
  const choose = (club: string, exact?: Range) => {
    const target: View = {
      tab: comparing ? 'Отчёты' : tab,
      all: false,
      period: exact ?? period,
    };
    if (club === id) return save(target);
    if (!p.openClub || !clubs.some((c) => c.id === club)) return;
    memory?.set(key, { ...view, y: scroll() });
    memory?.set(client + '/' + club, target);
    show(undefined);
    p.openClub(club);
  };
  const compare = clubs.length > 1 ? () => open('Сравнение', range) : undefined;
  const periodLabel = detached
    ? 'Свои даты'
    : all || comparing
      ? comparing &&
        view.fixed &&
        period.period !== 'week' &&
        period.period !== 'month'
        ? periodNames.range
        : periodNames[networkPeriod.period]
      : period.period === 'auto'
        ? !report?.summary.nights
          ? 'Период'
          : prior
            ? 'Прошлая ночь'
            : 'Эта ночь'
        : periodNames[period.period];
  const title = shift
    ? 'Отчёт смены'
    : (page ??
      (tab === 'Сводка'
        ? all
          ? (org?.name ?? profile!.clientName)
          : profile!.name
        : tab));
  const heading = all ? 'Все заведения' : profile?.name;
  const nav = (
    <nav className="leader-nav" aria-label="Кабинет руководителя">
      {tabs.map(([name, Icon]) => (
        <button
          key={name}
          className={'navitem' + (name === tab ? ' on' : '')}
          aria-current={name === tab ? 'page' : undefined}
          onClick={() => home(name)}
        >
          <Icon size={21} />
          {name}
          {name === 'Команда' && review > 0 && !all && (
            <em aria-label={'Ждут проверки: ' + review}>{review}</em>
          )}
        </button>
      ))}
    </nav>
  );
  const networkProps = {
    credential,
    client,
    clubs,
    confirmDates,
    period: (comparing ? view.fixed : undefined) ?? range ?? networkPeriod,
    choose,
  };
  const settings = org && (
    <Organisation p={p} org={org} applications={() => open('Заявки')} />
  );
  const details =
    page === 'Работа клуба' ||
    page === 'Финансовые отчёты' ||
    page === 'Заявки';
  return (
    <Shell compact minimal title={title} back={back} navigation={nav}>
      <div ref={root} className="leader">
        <header>
          {page ? (
            <button className="link" onClick={back}>
              <ArrowLeft size={18} />
              {shift ? 'К итогам периода' : 'Назад'}
            </button>
          ) : (
            <div className="brand">
              <div className="logo">
                n<i>c</i>
              </div>
              Night Concierge
            </div>
          )}
          <button
            className="icon bare"
            aria-label="Меню"
            onClick={() => show('Меню')}
          >
            <MoreHorizontal size={21} />
          </button>
        </header>
        <div className="venue">
          <div className="kicker">
            {tab === 'Сводка' && !page
              ? profile?.businessRole === 'NETWORK_MANAGER'
                ? 'Управляющий сети'
                : 'Владелец бизнеса'
              : heading}
          </div>
          <div className="between">
            <div className="row">
              <h1>{title}</h1>
              {clubs.length > 1 && !page && p.openClub && (
                <button
                  className="switchClub"
                  aria-label="Выбрать заведение"
                  onClick={() => show('Заведения')}
                >
                  <ChevronDown size={21} />
                </button>
              )}
            </div>
            {(comparing ||
              (details && !shift && page !== 'Заявки') ||
              (!page && ['Сводка', 'Отчёты'].includes(tab))) &&
              clubs.length > 0 && (
                <button
                  className="chip"
                  aria-label="Выбрать период"
                  onClick={() => show('Период')}
                >
                  {periodLabel}
                  <ChevronDown size={15} />
                </button>
              )}
          </div>
        </div>
        {page === 'На проверке' ? (
          <>
            {tasks.loading ? (
              <small>Проверяем результаты…</small>
            ) : tasks.error ? (
              <Empty title="Поручения недоступны" retry={tasks.refresh} />
            ) : !review ? (
              <Empty title="Нет результатов на проверке" />
            ) : (
              <div className="card">
                {waiting.map((t) => (
                  <Row
                    key={t.id}
                    title={t.title}
                    icon={ClipboardCheck}
                    hint={t.assignee}
                    onClick={() => p.tasks?.('review', t.id)}
                  />
                ))}
              </div>
            )}
            <Hint>
              Здесь только ваши поручения с ответом исполнителя. Откройте
              результат, чтобы принять его или вернуть на доработку.
            </Hint>
          </>
        ) : details ? (
          <div className="reportBody">
            {page !== 'Заявки' && !shift && range && (
              <small>
                {dates(range, true)} ·{' '}
                {zoneLabel(report?.timezone ?? profile!.timezone)}
              </small>
            )}
            {page === 'Заявки' ? (
              p.applications
            ) : !shift && !range && period.period !== 'range' ? (
              <Empty
                title={
                  op.error
                    ? 'Нет точных дат отчёта'
                    : report
                      ? 'Операционной ночи нет'
                      : 'Уточняем даты…'
                }
                retry={op.error ? op.refresh : undefined}
              >
                Выберите другой период или укажите даты.
              </Empty>
            ) : page === 'Работа клуба' ? (
              <OperationalReportPanel
                credential={credential}
                id={id}
                key={JSON.stringify(period)}
                initial={
                  range ?? (period.period === 'range' ? period : undefined)
                }
              />
            ) : shift ? (
              <ClosedShiftDetail
                embedded
                credential={credential}
                clubId={id}
                path={financePath(id) + '/' + shift.id}
                reportId={shift.id}
                timezone={shift.zone}
                onBack={back}
              />
            ) : (
              <FinancialPeriodReports
                credential={credential}
                clubId={id}
                expectedZone={report?.timezone ?? profile!.timezone}
                onAvailability={financeAccess}
                key={JSON.stringify([id, period, range])}
                initial={
                  range ?? (period.period === 'range' ? period : undefined)
                }
                openShift={(reportId, zone) =>
                  save({
                    ...view,
                    fixed: range,
                    shift: { id: reportId, zone },
                    detailY: scroll(),
                    y: 0,
                  })
                }
              />
            )}
          </div>
        ) : comparing ? (
          clubs.length > 1 ? (
            <CompareClubs
              {...networkProps}
              left={view.pair?.[0] ?? clubs[0].id}
              right={view.pair?.[1] ?? clubs[1].id}
              change={(a, b, dates) =>
                save({ ...view, fixed: dates ?? view.fixed, pair: [a, b] })
              }
            />
          ) : (
            <Empty title="Сравнение недоступно" />
          )
        ) : all ? (
          <>
            {org &&
              (tab === 'Настройки' || (!clubs.length && tab === 'Сводка')) &&
              settings}
            {!clubs.length ? (
              <Empty title="Клубов пока нет">
                Создайте первое заведение, чтобы начать работу.
              </Empty>
            ) : tab === 'Сводка' ? (
              <NetworkGrid
                {...networkProps}
                compare={(dates) => open('Сравнение', dates)}
              />
            ) : (
              <>
                {tab === 'Отчёты' && compare && (
                  <div className="card">
                    <Row
                      icon={ArrowLeftRight}
                      title="Сравнить заведения"
                      hint="Работа клубов и финансы"
                      onClick={compare}
                    />
                  </div>
                )}
                <h2>
                  {tab === 'Настройки'
                    ? 'Настройки заведений'
                    : 'Выберите заведение'}
                </h2>
                <ClubChoice clubs={clubs} choose={choose} />
              </>
            )}
          </>
        ) : tab === 'Команда' ? (
          <Team
            p={p}
            data={tasks.data}
            retry={tasks.refresh}
            error={!!tasks.error}
            review={review}
            onReview={() => open('На проверке')}
          />
        ) : tab === 'Настройки' ? (
          <Settings p={p} />
        ) : tab === 'Отчёты' ? (
          <>
            {op.error && !range && (
              <Empty title="Период недоступен" retry={op.refresh}>
                Можно указать даты вручную.
              </Empty>
            )}
            {range && (
              <small>
                {dates(range, true)} ·{' '}
                {zoneLabel(report?.timezone ?? profile!.timezone)}
              </small>
            )}
            <ReportsIndex
              operating={() => open('Работа клуба')}
              finance={
                refusedHere ? undefined : () => open('Финансовые отчёты')
              }
              compare={compare}
            />
            {refusedHere && (
              <Empty
                title={
                  refused.retry && range
                    ? 'Проверяем доступ…'
                    : 'Финансовые отчёты недоступны'
                }
                retry={
                  range && !refused.retry
                    ? () => setRefused({ ...refused, retry: true })
                    : undefined
                }
              />
            )}
          </>
        ) : (
          <>
            {op.error ? (
              <Empty title="Показатели недоступны" retry={op.refresh} />
            ) : !report ? (
              <small role="status">Загружаем показатели…</small>
            ) : (
              <>
                {report.summary.nights && range ? (
                  <NightCard
                    interval={interval}
                    report={report}
                    range={range}
                    city={
                      profile!.city ||
                      zoneLabel(report.timezone) ||
                      report.timezone
                    }
                    open={() => open('Работа клуба')}
                    night={
                      period.period === 'auto' ||
                      period.period === 'current' ||
                      period.period === 'previous'
                    }
                  />
                ) : (
                  <Empty title="Нет проведённых ночей">
                    {range
                      ? dates(range, true)
                      : 'За выбранное время нет рабочей ночи.'}
                  </Empty>
                )}
              </>
            )}
            {fallback && (
              <Hint>
                Не удалось уточнить новые границы периода. Финансы запрошены за
                последние подтверждённые даты.
              </Hint>
            )}
            {range &&
              (fin.error ? (
                <Empty
                  title="Финансовые данные недоступны"
                  retry={fin.refresh}
                />
              ) : fin.data ? (
                <FinanceCard
                  value={fin.data}
                  current={
                    report?.summary.preliminary === true &&
                    range.from === range.to
                  }
                  open={() => open('Финансовые отчёты')}
                  retry={fin.refresh}
                />
              ) : (
                <small>Загружаем финансовый отчёт…</small>
              ))}
            {review > 0 && (
              <div className="card">
                <Row
                  icon={ClipboardCheck}
                  title={'Ждут проверки · ' + review}
                  hint="Результаты поручений"
                  onClick={() => open('На проверке')}
                />
              </div>
            )}
            {profile && p.calendar && (
              <Upcoming
                nights={nights}
                zone={profile.timezone}
                pending={calendar.loading}
                failed={!!calendar.error}
                invalid={!!calendar.data?.invalidDates.length}
                open={p.calendar}
              />
            )}
          </>
        )}
        {sheet && (
          <div
            className="sheet-bg"
            onClick={(e) => {
              if (e.target === e.currentTarget) show(undefined);
            }}
          >
            <div
              className="sheet"
              role="dialog"
              aria-modal="true"
              aria-label={sheet}
            >
              <div className="handle" />
              <div className="between">
                <h2>{sheet}</h2>
                <button
                  aria-label="Закрыть"
                  className="icon bare"
                  onClick={() => show(undefined)}
                >
                  <X size={20} />
                </button>
              </div>
              {sheet === 'Период' ? (
                <PeriodChooser
                  value={
                    all || comparing
                      ? comparing &&
                        view.fixed &&
                        period.period !== 'week' &&
                        period.period !== 'month'
                        ? view.fixed
                        : networkPeriod
                      : activePeriod.period === 'auto' && report?.summary.nights
                        ? { period: prior ? 'previous' : 'current' }
                        : activePeriod
                  }
                  network={all || comparing}
                  interval={!all && !comparing ? interval : undefined}
                  range={
                    period.period === 'range'
                      ? period
                      : all || comparing
                        ? (networkDates ?? view.fixed ?? range)
                        : range
                  }
                  set={(period) =>
                    save({ ...view, fixed: undefined, period, y: 0 })
                  }
                />
              ) : sheet === 'Заведения' ? (
                <div className="card">
                  <Row
                    icon={Building2}
                    title="Все заведения"
                    selected={all}
                    onClick={() => reset(true)}
                  />
                  {clubs.map((c) => (
                    <Row
                      icon={Store}
                      key={c.id}
                      title={c.name}
                      selected={id === c.id && !all}
                      onClick={() => choose(c.id)}
                    />
                  ))}
                </div>
              ) : (
                <div className="card">
                  {clubs.length > 1 && p.openClub && (
                    <Row
                      icon={Store}
                      title="Выбрать заведение"
                      onClick={() => show('Заведения')}
                    />
                  )}
                  {!all &&
                    p.more?.map((action) => (
                      <Row
                        key={action.label}
                        icon={LayoutGrid}
                        title={action.label}
                        onClick={() => {
                          show(undefined);
                          action.run();
                        }}
                      />
                    ))}
                  <Row
                    icon={ArrowLeft}
                    title="Мои кабинеты"
                    onClick={p.home ?? p.back}
                  />
                  {p.exit && (
                    <Row
                      icon={LogOut}
                      title="Завершить работу"
                      onClick={p.exit}
                    />
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </Shell>
  );
}
