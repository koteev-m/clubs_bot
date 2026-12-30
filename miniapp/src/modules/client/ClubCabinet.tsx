import {useCalendarPreview} from './useCalendarPreview';
import LeaderDesk,{type LeaderMemory,type OrgRoute,type TaskView,type ManagerPanel} from './LeaderDesk';
import { PromoPanel, PromoTeaser, ScheduleLine } from './PromoPanel';
import { type Desk, promoPath } from './promo';
import { Network, Store, Megaphone } from 'lucide-react';
import { PromoterCabinet, PROMOTER_BOOKING_PERMISSION } from './PromoterCabinet';
import { EntranceCabinet } from './EntranceCabinet';
import { RewardOffice } from '../season/rewards/RewardOffice';
import { StoppedCounter } from '../season/rewards/RewardCounter';
import type { RewardDeskState } from '../season/rewards/model';
import { ClubGuestProgramStaff } from './ClubGuestProgramStaff';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useRemote } from './onboarding.hooks';
import { authorityLost, endWorkingSession, OnboardingError, pauseWorkingActivity } from './onboarding.api';
import { businessRoleNames, ClubProfile } from './onboarding.types';
import type { ClientLayout } from './layout.api';
import { PreparationView } from './preparation.types';
import ClubPreparation from './ClubPreparation';
import ClubNightDesk from './ClubNightDesk';
import SupportShell from '../support/pages/SupportShell';
import { useNoticeLeaveGuard } from '../../shared/noticeNavigation';
import StaffNoticeSettings from './StaffNoticeSettings';
import StaffTasks, { StaffTasksEntry } from './StaffTasks';
import type { WorkspaceLocation } from './ClubNightWorkspaceViews';
import ClubSetup from './ClubSetup';
import ManagedBotEntry from '../managed-bot/ManagedBotEntry';
import { decodeConnection, decodePilot, pilotPath } from '../managed-bot/managedBotPilot.api';
import BusinessOverview from './BusinessOverview';
import FinanceShiftWorkspace, { type FinanceMemory } from './FinanceShiftWorkspace';
import { RemoteState, Shell } from './OnboardingShared';
import {
  ClubRequestScopeProvider,
  createClubRequestScope,
} from './clubRequestScope';
import ClubManagement, { clubGuestLink, GuestLink } from './ClubManagement';
import { availablePage, employeeGroups, EmployeeWorkspace, type EmployeePage } from './EmployeeWorkspace';
import ClubShowcaseEditor from './ClubShowcaseEditor';
import ClubPhotoReports from './ClubPhotoReports';
import TableDepositSettings from './TableDepositSettings';
import './club-management.css';
import { ClubMusicWorkspace } from './ClubMusicWorkspace';
import { ClubNewsComposer } from './ClubNewsComposer';
import { ChannelPosts, channelPath } from './ChannelPosts';
import { MyStaffCard } from './MyStaffCard';
import './cabinet.css';

const WorkspaceGuest = lazy(() => import('../guest-cabinet/GuestCabinet').then(({ WorkspaceGuest }) => ({ default: WorkspaceGuest })));

export type Section =
  | 'profile'
  | 'layout'
  | 'table-conditions'
  | 'calendar'
  | 'booking-rules'
  | 'finance'
  | 'modules'
  | 'team'
  | 'managers'
  | 'booking-preview'
  | 'deposit-configuration'
  | 'operational-reports'
  | 'financial-report-access'
  | 'closed-correction-access'
  | 'settings'
  | 'readiness'
  | 'management'
  | 'management-reports'
  | 'club';
type Props = {
  credential: string;
  sessionEpoch?: number;
  id: string;
  initialTask?: string;
  initialTable?: { nightId: string; tableId: string };
  initialBooking?: { nightId: string; bookingId: string };
  mode?: 'table-conditions' | 'overview' | 'settings' | 'management' | 'management-reports' | 'readiness' | 'choice';
  back: (clientId?: string) => void;
  leaveClub?: () => void;
  openClub?: (id: string) => void;
  editNetwork?: (id: string) => void;
  leaderBack?:()=>void;
  leaderMemory?:LeaderMemory;
  openOrg?:(route:OrgRoute,id:string)=>void;
  managers?:(panel:ManagerPanel)=>void;
  workspaceMemory?: Map<string, WorkspaceLocation>;
  open: (section: Section) => void;
  reportDirty: (value: boolean) => void;
  reportPending: (value: boolean) => void;
};
function NextNight({
  credential,
  profile,
  open,
  showCurrent,
}: {
  credential: string;
  profile: ClubProfile;
  open: () => void;
  showCurrent: boolean;
}) {
  const [, setClockTick] = useState(0);
  const remote = useCalendarPreview(credential,profile);
  const now = Date.now();
  const next = remote.data?.nights
    .filter((night) => Date.parse(night.closesAt) > now)
    .sort((a, b) => Date.parse(a.opensAt) - Date.parse(b.opensAt))[0];
  const current = next !== undefined && Date.parse(next.opensAt) <= now;
  const boundary = next && Date.parse(current ? next.closesAt : next.opensAt);
  useEffect(() => {
    if (!showCurrent || boundary === undefined) return;
    const timer = window.setTimeout(
      () => setClockTick((tick) => tick + 1),
      Math.min(Math.max(0, boundary - now), 60_000),
    );
    return () => window.clearTimeout(timer);
  }, [boundary, now, showCurrent]);
  const title =
    showCurrent && current
      ? 'Текущая ночь по расписанию'
      : 'Ближайшая клубная ночь';
  const dateTime = (date: string) =>
    new Intl.DateTimeFormat('ru-RU', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: profile.timezone,
    }).format(new Date(date));
  return (
    <section className="po-card ob-card" aria-label={title}>
      <h2>{title}</h2>
      {remote.loading ? (
        <p>Проверяем расписание…</p>
      ) : remote.error ? (
        <RemoteState {...remote} />
      ) : next ? (
        <>
          <p className="cm-status">
            Вечеринка {next.businessDate.split('-').reverse().join('.')}
          </p>
          <p>Открытие: {dateTime(next.opensAt)}</p>
          <p>Закрытие: {dateTime(next.closesAt)}</p>
          <p className="po-muted">
            {next.nightId
              ? 'Ночь сформирована'
              : 'По расписанию · ночь ещё не сформирована'}
          </p>
        </>
      ) : (
        <p>В предварительном расписании нет предстоящих ночей.</p>
      )}
      {Boolean(remote.data?.invalidDates.length) && (
        <p className="po-notice">
          Есть даты, для которых интервал не подтверждён. Откройте календарь.
        </p>
      )}
      <button type="button" className="ob-button" onClick={open}>
        Открыть календарь
      </button>
    </section>
  );
}

function HallOverview({
  credential,
  profile,
  open,
}: {
  credential: string;
  profile: ClubProfile;
  open: () => void;
}) {
  const remote = useRemote<ClientLayout>(
    credential,
    '/api/client/clubs/' + profile.id + '/layout',
    undefined,
    {
      onSuccess: (layout) => {
        if (
          layout.clubId !== profile.id ||
          layout.clientId !== profile.clientId ||
          !Array.isArray(layout.permissions) ||
          !layout.permissions.includes('client.club.read') ||
          !Array.isArray(layout.halls) ||
          !layout.halls.every(
            (hall) =>
              typeof hall?.id === 'string' &&
              typeof hall.name === 'string' &&
              Array.isArray(hall.tables) &&
              hall.tables.every(
                (table) =>
                  table?.hallId === hall.id &&
                  Number.isSafeInteger(table.capacity) &&
                  table.capacity > 0,
              ),
          )
        )
          throw new OnboardingError(503, 'invalid_response');
      },
    },
  );
  const halls = remote.data?.halls;
  return (
    <section className="po-card ob-card cm-halls" aria-label="Обзор залов">
      <h2>Обзор залов</h2>
      <RemoteState {...remote} />
      {halls &&
        (halls.length > 0 ? (
          <ul>
            {halls.map((hall) => (
              <li key={hall.id}>
                <strong>{hall.name}</strong>
                <span>Столов в настройках: {hall.tables.length}</span>
                <span>
                  Мест за этими столами:{' '}
                  {hall.tables.reduce(
                    (total, table) => total + table.capacity,
                    0,
                  )}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p>Залы ещё не добавлены.</p>
        ))}
      <button type="button" className="ob-button" onClick={open}>
        Открыть залы и столы
      </button>
    </section>
  );
}

const mayEditSeason = (profile?: ClubProfile) => profile?.businessRole === 'BUSINESS_OWNER' ||
  profile?.guestProgramPermissions?.includes('loyalty.manage') === true;

function hasLimitedFloorSettings(profile: ClubProfile) {
  return (profile.businessRole === 'FLOOR_MANAGER' || profile.managerProfile === true) &&
    !profile.permissions.includes('client.club.operations.team.manage');
}

function Settings({
  profile,
  open,
}: {
  profile: ClubProfile;
  open: Props['open'];
}) {
  const can = (permission: string) =>
    profile.permissions.includes('client.club.' + permission);
  const sections: {
    key: Section;
    title: string;
    hint: string;
    write: boolean;
  }[] = [
    {
      key: 'profile',
      title: 'Профиль',
      hint: 'Название и описание клуба',
      write:
        profile.availableActions?.includes('update_text') ||
        (can('profile.write') && profile.availableActions?.includes('update') === true),
    },
    {
      key: 'calendar',
      title: 'Расписание и ночи',
      hint: 'Предстоящие ночи, неделя и особые даты',
      write: can('calendar.write'),
    },
    {
      key: 'layout',
      title: 'Залы, зоны и столы',
      hint: 'Схемы залов и размещение столов',
      write: can('layout.write'),
    },
    {
      key: 'booking-rules',
      title: 'Правила бронирования',
      hint: 'Сохранённые условия для столов',
      write: can('booking_rules.write'),
    },
    ...(can('operations.deposit_categories.write')
      ? [{
          key: 'deposit-configuration' as const,
          title: 'Распределение депозита',
          hint: 'Основная и дополнительные категории клуба',
          write: true,
        }]
      : []),
    ...(can('finance.read')
      ? [
          {
            key: 'finance' as const,
            title: 'Финансовые шаблоны',
            hint: 'Только настройки, без денежных операций',
            write: can('finance.write'),
          },
        ]
      : []),
    ...(can('modules.read')
      ? [
          {
            key: 'modules' as const,
            title: 'Настройки модулей',
            hint: 'Доступные параметры клуба',
            write: can('modules.write'),
          },
        ]
      : []),
  ];
  const visible = hasLimitedFloorSettings(profile)
    ? sections.filter((section) => section.write || (section.key === 'calendar' && can('night.create')))
    : sections;
  if (visible.length === 0) return <p>Разделы настройки пока не делегированы.</p>;
  return (
    <nav className="cm-sections" aria-label="Разделы настройки">
      {visible.map((section) => (
        <button
          type="button"
          className="po-card ob-card cm-section"
          key={section.key}
          onClick={() => open(section.key)}
        >
          <strong>{section.title}</strong>
          <span>{section.hint}</span>
          <small>
            {section.write ? 'Просмотр и изменение' : 'Только просмотр'}
          </small>
          <span className="cm-chevron" aria-hidden="true">
            →
          </span>
        </button>
      ))}
    </nav>
  );
}
export default function ClubCabinet(props: Props) {
  return (
    <CabinetContext key={props.credential + ':' + props.id} {...props} />
  );
}
function CabinetContext(props: Props) {
  const [denial, setDenial] = useState<{ error: unknown }>();
  const [profileCheck, setProfileCheck] = useState(0);
  const recheckProfile = useCallback(() => setProfileCheck((version) => version + 1), []);
  const { id, workspaceMemory } = props;
  const denied = useCallback((error: unknown) => {
    workspaceMemory?.delete(id);
    setDenial({ error });
  }, [id, workspaceMemory]);
  const [scope, setScope] = useState(() =>
    createClubRequestScope(props.credential, props.id, denied, recheckProfile),
  );
  if (denial)
    return (
      <Shell
        title="Кабинет клуба"
        back={props.leaveClub ?? (() => props.back())}
        backLabel="Мои заведения"
      >
        <RemoteState
          loading={false}
          error={denial.error}
          refresh={() => {
            setScope(
              createClubRequestScope(props.credential, props.id, denied, recheckProfile),
            );
            setDenial(undefined);
          }}
        />
      </Shell>
    );
  return (
    <ClubRequestScopeProvider value={scope}>
      <Cabinet key={props.mode} {...props} profileCheck={profileCheck} />
    </ClubRequestScopeProvider>
  );
}

function Cabinet({
  credential,
  sessionEpoch,
  id,
  mode = 'overview',
  initialTask, initialTable, initialBooking,
  back,
  leaveClub,
  openClub,
  editNetwork, leaderBack, leaderMemory, openOrg, managers,
  workspaceMemory,
  open,
  reportDirty,
  reportPending,
  profileCheck,
}: Props & { profileCheck: number }) {
  const [pending, setPending] = useState(false);
  const dirty = useRef(false);
  const trackDirty = useCallback(
    (value: boolean) => {
      dirty.current = value;
      reportDirty(value);
    },
    [reportDirty],
  );
  const trackPending = useCallback(
    (value: boolean) => {
      setPending(value);
      reportPending(value);
    },
    [reportPending],
  );
  useNoticeLeaveGuard(() => ({ pending, dirty: dirty.current }));
  const canLeave = () =>
    !pending &&
    (!dirty.current ||
      window.confirm('Есть несохранённые изменения. Уйти без сохранения?'));
  const safeOpen: Props['open'] = (section) => {
    if (canLeave()) open(section);
  };
  const [preparation, setPreparation] = useState<PreparationView>();
  const [profile, setProfile] = useState<ClubProfile>();
  const [asGuest, setAsGuest] = useState(false);
  useLayoutEffect(() => asGuest ? pauseWorkingActivity() : undefined, [asGuest]);
  const [noticeSettingsOpen, setNoticeSettingsOpen] = useState(false);
  const [fromLink, setFromLink] = useState(Boolean(initialTable || initialBooking));
  const [employeePage, setEmployeePage] = useState<EmployeePage | undefined>(() =>
    initialBooking || initialTable ? { kind: 'desk', tab: initialBooking ? 'bookings' : 'tables' } : undefined);
  const [reviewTask,setReviewTask]=useState<string>();
  const [taskView,setTaskView]=useState<TaskView>();
  const [workMode,setWorkMode]=useState(false);
  const [staffTasksOpen, setStaffTasksOpen] = useState(Boolean(initialTask));
  const [promoterOpen, setPromoterOpen] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  const [entranceOpen, setEntranceOpen] = useState(false);
  const guestSectionBack = useRef<() => boolean>();
  const [guestProgramOpen, setGuestProgramOpen] = useState(false);
  const [giving, openGifts] = useState<RewardDeskState>();
  const giftBack = useRef<() => boolean>();
  // The profile, season editor and desk can report revoked access in any order.
  // Remember only that an issue screen is open, never the guest or the grant.
  const issueInSeason = useRef(false);
  const reportSeasonDesk = useCallback((state: RewardDeskState) => {
    if (state === 'stopped' && issueInSeason.current) {
      setGuestProgramOpen(false);
      openGifts('stopped');
    }
    issueInSeason.current = state === 'issuing';
  }, []);
  const [ownCard,setOwnCard] = useState(false);
  const ownBack = useRef<() => boolean>();
  const financeMemory = useRef<FinanceMemory>();
  const financeBack = useRef<() => boolean>();
  const [financeShiftOpen, setFinanceShiftOpen] = useState(false);
  const [showcaseOpen, setShowcaseOpen] = useState(false);
  const [photoReportsOpen, setPhotoReportsOpen] = useState(false);
  const [channelOpen, setChannelOpen] = useState(false);
  const [newsOpen, setNewsOpen] = useState(false);
  const [musicOpen, setMusicOpen] = useState(false);
  const [botOpen, setBotOpen] = useState(false);
  const openedPilot = useRef(false);
  const client = useRef<string>();
  const remote = useRemote<ClubProfile>(
    credential,
    '/api/client/clubs/' + id + '/profile',
    undefined,
    {
      retainOnForeground: true,
      retainOnFailure: true,
      onError: (error) => {
        if (authorityLost(error)) {
          setProfile(undefined);
          setPreparation(undefined);
        }
      },
      onSuccess: (received) => {
        if (
          received.id !== id ||
          !/^[1-9][0-9]*$/.test(received.clientId) ||
          (client.current && received.clientId !== client.current) ||
          !Array.isArray(received.permissions) ||
          !received.permissions.includes('client.club.read')
        )
          throw new OnboardingError(404, 'not_found');
        client.current = received.clientId;
        if (received.businessRole !== 'CLUB_MANAGER' || received.guestPublished !== true ||
            !received.permissions.includes('client.club.operations.read')) setAsGuest(false);
        if (!mayEditSeason(received) || !received.rewardPermissions?.includes('issue')) reportSeasonDesk('stopped');
        setProfile(received);
      },
    },
  );
  const lastProfileCheck = useRef(profileCheck);
  const revalidateProfile = remote.revalidate;
  useEffect(() => {
    if (lastProfileCheck.current === profileCheck) return;
    lastProfileCheck.current = profileCheck;
    revalidateProfile();
  }, [profileCheck, revalidateProfile]);
  const reloadProfile = remote.refresh;
  const returnToWork = useCallback(() => {
    // Never remount the desk from the profile saved before the visit.
    setProfile(undefined);
    reloadProfile();
    setAsGuest(false);
  }, [reloadProfile]);
  const businessRole = profile?.businessRole;
  const channels = useRemote<{ allowed: boolean }>(credential,
    businessRole && ['BUSINESS_OWNER', 'NETWORK_MANAGER', 'CLUB_MANAGER', 'FLOOR_MANAGER'].includes(businessRole)
      ? channelPath(id) + '/access' : null, undefined, { retainOnForeground: true });
  const openChannels = () => { if (canLeave()) setChannelOpen(true); };
  const channelEntry = channels.data?.allowed && <button className="ob-button task-entry" onClick={openChannels}>
    <Megaphone size={18} aria-hidden /> Публикации в каналах
  </button>;
  const clubManager = businessRole === 'CLUB_MANAGER';
  const directionSource = businessRole === 'ENTRANCE_MANAGER' || businessRole === 'FINANCE_MANAGER';
  const floorManager = businessRole === 'FLOOR_MANAGER' || (directionSource && profile?.managerProfile === true);
  const staffHome = (mode === 'overview' || mode === 'choice' || mode === 'management' || mode === 'settings') &&
    (floorManager || businessRole === 'PROMOTER' || (directionSource && profile?.promoterAssigned === true));
  const limitedStaff = directionSource && !floorManager;
  const permits = (permission: string) => profile?.permissions.includes('client.club.operations.' + permission);
  const floorSettings = profile?.permissions.some((permission) => [
    'client.club.profile.write', 'client.club.layout.write', 'client.club.calendar.write',
    'client.club.night.create', 'client.club.booking_rules.write',
  ].includes(permission));
  const networkCanConfigure =
    businessRole === 'NETWORK_MANAGER' &&
    profile?.permissions.includes('client.club.profile.write');
  const owner = !businessRole && preparation?.canManage;
  const callbacks = {
    openProfile: () => safeOpen('profile'),
    openLayout: () => safeOpen('layout'),
    openFinance: () => safeOpen('finance'),
    openModules: () => safeOpen('modules'),
    openTeam: () => safeOpen('team'),
    openManagers: () => safeOpen('managers'),
    openTableConditions: () => safeOpen('table-conditions'),
    openWorkspace: () => safeOpen('club'),
    openCalendar: () => safeOpen('calendar'),
    openBookingRules: () => safeOpen('booking-rules'),
    openBookingPreview: () => safeOpen('booking-preview'),
  };
  const deskBack = useRef<() => boolean>();
  const tableBack = useRef<() => void>();
  const trackTableBack = useCallback((handler?: () => void) => { tableBack.current = handler; }, []);
  const programPermissions = profile?.guestProgramPermissions ?? [];
  const canManageReleases = programPermissions.some(code => code === 'music.upload' || code === 'music.publish');
  const canPreparePlaylists = programPermissions.includes('music.playlists.prepare');
  const canPublishPlaylists = programPermissions.includes('music.playlists.publish');
  const canManagePlaylists = canPreparePlaylists || canPublishPlaylists;
  const canManageMusic = canManageReleases || canManagePlaylists;
  const canEditShowcase = profile?.permissions.includes('client.club.profile.write') === true;
  const canEditBrand = canEditShowcase || profile?.permissions.includes('client.club.showcase.write');
  const canEditPosters = profile?.permissions.some(code => ['client.club.calendar.write', 'client.club.posters.write'].includes(code));
  const canPrepareReports = canEditShowcase || programPermissions.includes('photo.reports.prepare');
  const canPublishReports = canEditShowcase || programPermissions.includes('photo.reports.publish');
  const photoReportsAccess = canPrepareReports || canPublishReports;
  const newsTopics = !profile?.guestLink ? [] : clubManager ? ['EVENTS', 'PHOTOS', 'MUSIC'] as const :
    programPermissions.includes('club.news.send') ? [
      ...(canEditPosters ? ['EVENTS' as const] : []),
      ...(canPublishReports ? ['PHOTOS' as const] : []),
      ...(programPermissions.includes('music.publish') ? ['MUSIC' as const] : []),
    ] : [];
  const canSendNews = newsTopics.length > 0;
  const canEditSeason = mayEditSeason(profile);
  const hasGuestProgram = canEditSeason || canManageReleases || programPermissions.some(code =>
    code.startsWith('invitations.') || code === 'visits.correct' || code === 'loyalty.manage');
  const businessOwner = businessRole === 'BUSINESS_OWNER';
  const canCheckPilot = businessOwner || clubManager || businessRole === 'FLOOR_MANAGER';
  const pilotCabinetMode = mode === 'management' || mode === 'settings' ||
    ((businessOwner || floorManager) && (mode === 'overview' || mode === 'choice'));
  const managedPilotAccess = useRemote<unknown>(credential,
    !botOpen && profile && profile.clubBotService === undefined && profile.managedBotAccess !== true && canCheckPilot && pilotCabinetMode
      ? pilotPath(id) + (businessOwner ? '' : '/connection') : null, undefined,
    { onSuccess: payload => { if (businessOwner) decodePilot(payload); else decodeConnection(payload); } });
  const hasPilotAccess = !managedPilotAccess.loading && !managedPilotAccess.error && Boolean(managedPilotAccess.data);
  const canOpenBot = canCheckPilot &&
    (profile?.clubBotService === true || profile?.managedBotAccess === true || hasPilotAccess || (botOpen && openedPilot.current));
  const openBot = () => {
    if (!canLeave()) return;
    openedPilot.current = hasPilotAccess;
    setBotOpen(true);
  };
  const managementEntry = businessOwner || canOpenBot || clubManager || floorSettings ||
    canManageMusic || photoReportsAccess || canSendNews || canEditBrand || canEditPosters || hasGuestProgram;
  const promoterEntry = profile?.promoterAssigned && (mode === 'overview' || mode === 'choice');
  const entranceEntry = ((limitedStaff && businessRole === 'ENTRANCE_MANAGER') || profile?.entranceAssigned) &&
    (staffHome || mode === 'overview' || mode === 'choice');
  const managesFinanceShift = profile?.permissions.includes('client.club.finance.shift.manage');
  const openFinanceShift = () => { if (canLeave()) setFinanceShiftOpen(true); };
  const openPromoter = () => { if (canLeave()) setPromoterOpen(true); };
  const openEntrance = () => { if (canLeave()) setEntranceOpen(true); };
  const canConfigureNotices = Boolean(profile?.staffNoticeCategories?.length);
  const openNoticeSettings = () => { if (canLeave()) setNoticeSettingsOpen(true); };
  const guestLink = profile && floorManager && managementEntry ? clubGuestLink(profile) : undefined;
  const channelAccess = Boolean(channels.data?.allowed && !channels.error && !channels.stale);
  const [promoPage, setPromoPage] = useState<'home'|'invitations'|'guest-lists'>();
  const [promoNight, setPromoNight] = useState<string>();
  const ownLists = profile?.permissions.includes('client.club.promoter.guest_lists');
  const personalInvite = profile?.promoterAssigned && profile.guestProgramPermissions?.includes('invitations.issue');
  const promoSectionLost = (promoPage === 'guest-lists' && !ownLists) ||
    (promoPage === 'invitations' && !personalInvite);
  const promoSync = useRemote<Desk>(credential, profile?.promoDesk && (staffHome || mode === "overview" || mode === "choice") && !promoPage ? promoPath(id) : null);
  const employeePosition = useRef<{club:string;top:number}>();
  const [accessChanged, setAccessChanged]=useState(false);
  const openPromo = (night?: string) => {
    if (!canLeave()) return;
    setAccessChanged(false);
    setPromoNight(night);
    setPromoPage('home');
  };
  const groups = profile && staffHome ? employeeGroups(profile, {
    brand: Boolean(canEditBrand), posters: Boolean(canEditPosters), photos: photoReportsAccess,
    releases: canManageReleases, playlists: canManagePlaylists, news: canSendNews,
    channels: channelAccess, bot: canOpenBot, guestLink,
  }) : [];
  // The automatic entry is a starting point, never a redirect on Back.
  const [sectionsRequested, showSections] = useState(false);
  const direct = !sectionsRequested && !employeePage && staffHome && mode !== 'management' &&
    mode !== 'settings' && floorManager && !profile?.promoterAssigned && !managesFinanceShift;
  const handlesTables = permits('seat') || permits('release');
  const handlesBookings = permits('booking.write');
  const directFinance = !sectionsRequested && !employeePage && staffHome && mode !== 'management' &&
    mode !== 'settings' && managesFinanceShift && !profile?.promoterAssigned && !profile?.promoDesk &&
    groups.every(group => group.cards.every(({ destination }) => destination.kind === 'local' &&
      ['shift', 'tasks', 'notices'].includes(destination.action)));
  // A refreshed profile can add another section. Keep an already opened form
  // mounted until the employee leaves it or actually loses access.
  useLayoutEffect(() => { if (directFinance) setFinanceShiftOpen(true); }, [directFinance]);
  const directDesk = direct && !entranceEntry && permits('read') && Boolean(handlesTables) !== Boolean(handlesBookings);
  const directEntrance = direct && entranceEntry && !handlesTables && !handlesBookings;
  const page = availablePage(groups, employeePage ?? (directDesk ?
    {kind:'desk', tab:handlesTables ? 'tables':'bookings'} : undefined));
  useLayoutEffect(() => {
    if (profile && !profile.promoDesk) {
      setPromoPage(undefined);
      setPromoNight(undefined);
    } else if (profile && promoSectionLost) {
      setPromoPage('home');
    }
    if (profile && employeePage && !page) {
      showSections(true);
      setAccessChanged(true);
      employeePosition.current=undefined;
      setEmployeePage(undefined);
      setFromLink(false);
    }
  }, [profile, employeePage, page, promoSectionLost]);
  const closePage = () => {
    if (fromLink) {
      (leaveClub ?? back)();
      return;
    }
    showSections(true);
    setEmployeePage(undefined);
    revalidateProfile();
  };
  const leaveHome = () => { if (canLeave()) (leaveClub ?? back)(); };
  const logout = () => {
    if (canLeave() && window.confirm('Завершить рабочую сессию?')) {
      void endWorkingSession(credential).catch(() => window.alert('Не удалось завершить сессию. Повторите попытку.'));
    }
  };
  // A later grant must never reopen a previous editor or its draft.
  useLayoutEffect(() => {
    if (!profile) return;
    if (typeof profile.staffTaskPendingCount !== 'number') setStaffTasksOpen(false);
    if (!canConfigureNotices) setNoticeSettingsOpen(false);
    if (!staffHome) return;
    const lostSection=(staffTasksOpen && typeof profile.staffTaskPendingCount!=='number') ||
      (noticeSettingsOpen && !canConfigureNotices) || (supportOpen && !profile.canViewSupport) ||
      (entranceOpen && !entranceEntry) || (financeShiftOpen && !managesFinanceShift) ||
      (photoReportsOpen && !photoReportsAccess) || (newsOpen && !canSendNews) ||
      (channelOpen && !channels.loading && !channels.data?.allowed) ||
      (promoPage && !profile.promoDesk);
    if(lostSection){
      showSections(true);
      setAccessChanged(true);
      employeePosition.current=undefined;
    }
    if (!profile.canViewSupport) setSupportOpen(false);
    if (!entranceEntry) setEntranceOpen(false);
    if (!managesFinanceShift) { setFinanceShiftOpen(false); financeMemory.current = undefined; }
    if (!photoReportsAccess) setPhotoReportsOpen(false);
    if (!canSendNews) setNewsOpen(false);
    if (!channels.loading && !channels.data?.allowed) setChannelOpen(false);
  }, [profile, staffHome, canConfigureNotices, entranceEntry, managesFinanceShift, photoReportsAccess, canSendNews,
    channels.loading, channels.data?.allowed,staffTasksOpen,noticeSettingsOpen,supportOpen,entranceOpen,
    financeShiftOpen,photoReportsOpen,newsOpen,channelOpen,promoPage]);
  const openCard = profile?.staffCard ? () => {if (canLeave()) setOwnCard(true);} : undefined;
  const canGive = profile?.rewardPermissions?.includes('issue');
  const canWorkWithGifts = canGive || profile?.rewardPermissions?.includes('review') ||
    (!canEditSeason && profile?.rewardPermissions?.some(code => ['report','stock'].includes(code)));
  const openRewards = () => { if (canLeave()) openGifts('menu'); };
  const stopped = giving === 'stopped' || (giving === 'issuing' && !canGive);
  const giftLabel = canGive ? 'Выдача наград' : 'Награды клуба';
  const personal = [
    ...(openCard ? [{label:'Моя карточка',run:openCard}] : []),
    ...(canWorkWithGifts ? [{label:giftLabel,run:openRewards}] : []),
  ];
  useLayoutEffect(() => {
    if (!profile || asGuest || (!canWorkWithGifts && !stopped)) openGifts(undefined);
    else if (stopped) openGifts('stopped');
  }, [profile, canWorkWithGifts, stopped, asGuest]);
  useLayoutEffect(() => { if (!profile?.staffCard || asGuest) setOwnCard(false); }, [profile?.staffCard,asGuest]);
  if (profile && (canWorkWithGifts || stopped) && giving && !asGuest) {
    const leave = () => { if (canLeave()) { openGifts(undefined); revalidateProfile(); } };
    if (stopped) {
      return <Shell compact title="Рабочий кабинет" back={leave}>
        <div className="gc-shell gc-staff-program"><StoppedCounter leave={leave} /></div>
      </Shell>;
    }
    return <Shell compact title={giftLabel} subtitle={profile.name} backDisabled={pending}
      back={() => { if (!giftBack.current?.()) leave(); }}>
      <div className="gc-shell gc-staff-program">
        <RewardOffice key={id} clubId={id} club={profile.name} credential={credential} close={leave} desk
          tracking={{inner:giftBack,canLeave, reportDirty:trackDirty,reportPending:trackPending,reportDesk:openGifts}}/>
      </div>
    </Shell>;
  }
  if (profile?.staffCard && ownCard && !asGuest) {
    return <Shell title="Моя карточка" subtitle={profile.name} backDisabled={pending}
      back={() => { if (!ownBack.current?.() && canLeave()) { setOwnCard(false); revalidateProfile(); } }}>
      <MyStaffCard credential={credential} club={id} back={ownBack} reportPending={trackPending}/>
    </Shell>;
  }
  const cardEntry = <>{openCard && <button className="ob-button" type="button" disabled={pending} onClick={openCard}>Моя карточка</button>}
    {canWorkWithGifts && <button className="ob-button" type="button" disabled={pending} onClick={openRewards}>{giftLabel}</button>}</>;
  if (profile && noticeSettingsOpen && canConfigureNotices) {
    return <Shell title="Рабочие уведомления" subtitle={profile.name} backDisabled={pending}
      back={() => { if (canLeave()) setNoticeSettingsOpen(false); }}>
      <StaffNoticeSettings key={id} credential={credential} clubId={id} reportPending={trackPending} />
    </Shell>;
  }
  const noticeEntry = canConfigureNotices && <button type="button" className="ob-button"
    disabled={pending} onClick={openNoticeSettings}>Рабочие уведомления</button>;
  const taskEntry = profile && typeof profile.staffTaskPendingCount === 'number' && <StaffTasksEntry due={profile.staffTaskPendingCount}
    open={() => { if (canLeave()) setStaffTasksOpen(true); }} />;
  if (asGuest) {
    return <Suspense fallback={<main lang="ru" aria-busy="true">Открываем клуб…</main>}>
      <WorkspaceGuest club={id} credential={credential} epoch={sessionEpoch} onManage={returnToWork} />
    </Suspense>;
  }
  if (profile && botOpen) {
    const closeBot = () => { setBotOpen(false); revalidateProfile(); };
    if (!canOpenBot) return <Shell title="Нет доступа к боту" subtitle={profile.name} back={closeBot}>
      <p>В текущем назначении нет доступа к настройкам отдельного бота.</p>
    </Shell>;
    return <ManagedBotEntry key={profile.clientId + ':' + id} credential={credential} club={profile}
      back={closeBot} reportPending={trackPending} />;
  }
  if (profile && channelOpen && channels.data?.allowed) {
    return <ChannelPosts key={id + ':' + credential} credential={credential} club={id} name={profile.name}
      back={() => { setChannelOpen(false); channels.refresh(); }} reportPending={trackPending} />;
  }
  if (profile && typeof profile.staffTaskPendingCount === 'number' && staffTasksOpen) {
    return <StaffTasks initialView={taskView} initialTask={initialTask??reviewTask} key={id + ':' + credential} credential={credential} club={id} name={profile.name}
      leave={initialTask ? () => back() : () => { setStaffTasksOpen(false); setReviewTask(undefined);setTaskView(undefined); revalidateProfile(); }} reportPending={trackPending} reportDirty={trackDirty} />;
  }
  if (profile?.canViewSupport && supportOpen && staffHome) {
    return <section lang="ru" className="night-desk">
      <SupportShell credential={credential} clubId={profile.id} onExit={() => setSupportOpen(false)} />
    </section>;
  }
  if (profile?.promoDesk && promoPage) {
    if (promoPage !== 'home' && !promoSectionLost) return <PromoterCabinet key={promoPage} initialSection={promoPage} initialNight={promoNight}
      credential={credential} profile={profile} leave={()=>setPromoPage('home')} reportPending={trackPending} reportDirty={trackDirty} />;
    return <PromoPanel key={id} club={id} credential={credential} night={promoNight} remember={setPromoNight}
      ownLists={ownLists ? ()=>setPromoPage('guest-lists') : undefined}
      personalInvite={personalInvite ? ()=>setPromoPage('invitations') : undefined}
      back={()=>{ setPromoPage(undefined); revalidateProfile(); }} />;
  }
  if (profile && entranceEntry && (entranceOpen || directEntrance ||
      (!staffHome && limitedStaff && businessRole === 'ENTRANCE_MANAGER' && !promoterOpen && !financeShiftOpen))) {
    return <EntranceCabinet key={id} credential={credential} profile={profile}
      leave={directEntrance ? closePage : entranceOpen ? () => {setEntranceOpen(false); revalidateProfile()} : leaveClub ?? back}
      backLabel={directEntrance || entranceOpen ? 'Назад к клубу' : 'Другие кабинеты'}
      reportPending={trackPending}
      otherWorkspaces={!staffHome && <>
        {taskEntry}{noticeEntry}{cardEntry}
        {!entranceOpen && promoterEntry && <button className="ob-button" type="button" onClick={openPromoter}>Кабинет промоутера</button>}
        {!entranceOpen && managesFinanceShift && <button className="ob-button" type="button" onClick={openFinanceShift}>Финансовая смена</button>}
      </>} />;
  }
  if (profile && (page?.kind === 'promoter' || (promoterEntry && promoterOpen))) {
    return <PromoterCabinet key={id + ':' + profile.permissions.includes(PROMOTER_BOOKING_PERMISSION)} credential={credential} profile={profile}
      initialSection={page?.kind === 'promoter' ? page.section : undefined}
      leave={page?.kind === 'promoter' ? closePage : promoterOpen ? () => setPromoterOpen(false) : leaveClub ?? back}
      backLabel={promoterOpen ? 'Назад к клубу' : undefined}
      staffTasks={<>{taskEntry}{noticeEntry}</>}
      reportPending={trackPending} reportDirty={trackDirty} />;
  }
  if (profile && (staffHome || mode === 'overview' || mode === 'choice') && managesFinanceShift &&
      (financeShiftOpen || directFinance || (!staffHome && ((limitedStaff && businessRole === 'FINANCE_MANAGER') || (!floorManager && !permits('read')))))) {
    const leaveFinanceShift = () => {
      if (financeBack.current?.() || !canLeave()) return;
      if (directFinance) { setFinanceShiftOpen(false); closePage(); }
      else if (financeShiftOpen) { setFinanceShiftOpen(false); showSections(true); revalidateProfile(); }
      else (leaveClub ?? back)();
    };
    const backLabel = financeShiftOpen || directFinance ? 'Назад к клубу' : 'Другие кабинеты';
    return <Shell compact title="Финансовая смена" backDisabled={pending}
      back={leaveFinanceShift} backLabel={backLabel}>
      <RemoteState {...remote} />
      <FinanceShiftWorkspace key={id} credential={credential} clubId={id} clubName={profile.name}
        profileUnverified={remote.loading || remote.stale || remote.revalidating || Boolean(remote.error)}
        remember={financeMemory} reportBack={financeBack} links={!staffHome && <>{taskEntry}{noticeEntry}{cardEntry}
      {promoterEntry && <button className="ob-button" type="button" onClick={openPromoter}>Кабинет промоутера</button>}
      {entranceEntry && !entranceOpen &&
        <button className="ob-button" type="button" onClick={openEntrance}>Кабинет входа</button>}</>}
        canClose={(!profile.managerProfile && businessRole === 'FINANCE_MANAGER') || profile.permissions.includes('client.club.finance.shift.close')}
        back={leaveFinanceShift} backLabel={backLabel} backDisabled={pending}
        reportDirty={trackDirty} reportPending={trackPending} />
    </Shell>;
  }
  if (profile && guestProgramOpen && hasGuestProgram) {
    return <Shell title="Гостевая программа" subtitle={profile.name} backDisabled={pending}
      back={() => { if (!guestSectionBack.current?.() && canLeave()) setGuestProgramOpen(false); }}>
      <ClubGuestProgramStaff clubId={id} credential={credential} permissions={programPermissions} club={profile.name} season={canEditSeason}
        music={{ canLeave, pending, inner:guestSectionBack, reportDirty: trackDirty, reportPending: trackPending,
          reportDesk: reportSeasonDesk }} />
    </Shell>;
  }
  if (staffHome || mode === 'settings' || mode === 'management' || mode === 'table-conditions') {
    if (profile && (musicOpen || page?.kind === 'music' || page?.kind === 'playlists') && canManageMusic) return <ClubMusicWorkspace key={id} credential={credential}
      direct={page?.kind === 'music' || page?.kind === 'playlists' ? page.kind : undefined}
      clubId={id} name={profile.name} backDisabled={pending} reportPending={trackPending}
      canManageReleases={canManageReleases} canPreparePlaylists={canPreparePlaylists}
      canPublishPlaylists={canPublishPlaylists} canLeave={canLeave} reportDirty={trackDirty}
      canAnnounce={newsTopics.includes('MUSIC') && programPermissions.includes('music.publish')}
      back={() => { if (canLeave()) { if (staffHome) closePage(); else setMusicOpen(false); } }} />;
    if (newsOpen && canSendNews) return <ClubNewsComposer key={id + newsTopics.join()} credential={credential} club={id} topics={newsTopics}
      back={() => setNewsOpen(false)} reportPending={trackPending} />;
    if (photoReportsOpen && photoReportsAccess) return <ClubPhotoReports key={id} canPrepare={canPrepareReports} canPublish={canPublishReports}
      credential={credential} clubId={id} back={() => setPhotoReportsOpen(false)} reportDirty={trackDirty} reportPending={trackPending} />;
    if ((showcaseOpen || page?.kind === 'showcase' || page?.kind === 'posters') && (canEditBrand || canEditPosters)) return <ClubShowcaseEditor
      credential={credential} clubId={id}
      canEditNights={page?.kind !== 'showcase' && canEditPosters} postersOnly={page?.kind === 'posters' || !canEditBrand}
      back={staffHome ? closePage : () => setShowcaseOpen(false)} reportDirty={trackDirty} reportPending={trackPending} />;
  }
  if (profile && staffHome && page?.kind !== 'desk') {
    if (page?.kind === 'guest') return <Shell title={page.section === 'visits' ? 'История входа' :
      page.section === 'loyalty' ? 'Лояльность' : 'Приглашения клуба'} subtitle={profile.name} back={closePage}>
      <ClubGuestProgramStaff clubId={id} credential={credential} permissions={programPermissions} only={page.section} />
    </Shell>;
    if (page?.kind === 'link' && guestLink) return <Shell title="Гостевая ссылка" subtitle={profile.name} back={closePage}>
      <GuestLink key={guestLink} link={guestLink} busy={pending} />
    </Shell>;
    const local = {
      rewards: openRewards, promo: () => openPromo(),
      tasks: () => setStaffTasksOpen(true), notices: openNoticeSettings, channels: openChannels,
      bot: openBot, entrance: openEntrance, shift: openFinanceShift, support: () => setSupportOpen(true),
      photos: () => setPhotoReportsOpen(true), news: () => setNewsOpen(true),
    };
    return <Shell compact minimal title={profile.name} back={leaveHome} backDisabled={pending}>
      <RemoteState {...remote} />
      <EmployeeWorkspace openCard={openCard} profile={profile} groups={groups} position={employeePosition} accessChanged={accessChanged}
        feature={profile.promoDesk && (promoSync.data?.focus && !promoSync.error ?
          <PromoTeaser compact={profile.businessRole !== 'PROMOTER'} data={promoSync.data} id={promoNight} select={setPromoNight} enter={openPromo} /> :
          <button className="ob-button" disabled={promoSync.loading} onClick={()=>openPromo()}>Приглашения и списки</button>)} back={leaveHome} logout={logout}
        disabled={pending || remote.loading || remote.stale || Boolean(remote.error)}
        open={destination => {
          if (!canLeave()) return;
          showSections(true);
          setAccessChanged(false);
          if (destination.kind === 'route') open(destination.route);
          else if (destination.kind === 'local') local[destination.action]();
          else setEmployeePage(destination);
        }} />
    </Shell>;
  }
  const leader = profile && (businessOwner || businessRole === 'NETWORK_MANAGER') &&
    profile.permissions.includes('client.club.reports.read') && (mode==='overview'||mode==='choice');
  if (leader && !workMode && !initialBooking && !initialTable) {
    return <LeaderDesk credential={credential} profile={profile} memory={leaderMemory}
      back={leaderBack??leaveHome} home={leaveHome} openClub={openClub} openOrg={openOrg} exit={logout}
      guestProgram={canEditSeason ? () => setGuestProgramOpen(true) : undefined}
      settings={()=>safeOpen('settings')} ready={()=>safeOpen('readiness')}
      edit={businessOwner && profile.availableActions?.some(action=>['update_text','update'].includes(action))?callbacks.openProfile:undefined}
      calendar={callbacks.openCalendar}
      rename={businessOwner&&editNetwork?()=>editNetwork(profile.clientId):undefined}
      bot={canOpenBot?openBot:undefined} notices={canConfigureNotices?openNoticeSettings:undefined}
      access={businessOwner?()=>safeOpen('financial-report-access'):undefined}
      corrections={businessOwner?()=>safeOpen('closed-correction-access'):undefined}
      managers={profile.permissions.includes('client.staff.assign.club_manager')?managers??callbacks.openManagers:undefined}
      team={permits('team.manage')?callbacks.openTeam:undefined}
      tasks={typeof profile.staffTaskPendingCount==='number'?(view,task)=>{setReviewTask(task);setTaskView(view);setStaffTasksOpen(true)}:undefined}
      more={[
       ...personal,
       ...(permits('read')?[{label:'Рабочая ночь',run:()=>setWorkMode(true)}]:[]),
       ...(promoterEntry?[{label:'Кабинет промоутера',run:openPromoter}]:[]),
       ...(entranceEntry?[{label:'Кабинет входа',run:openEntrance}]:[]),
       ...(managesFinanceShift?[{label:'Финансовая смена',run:openFinanceShift}]:[]),
       ...(channels.data?.allowed?[{label:'Публикации в каналах',run:openChannels}]:[]),
       ...(hasGuestProgram&&!canEditSeason?[{label:'Гостевая программа',run:()=>setGuestProgramOpen(true)}]:[]),
       ...(profile.promoDesk?[{label:'Гостевые списки и команды',run:()=>openPromo()}]:[]),
      ]}/>;
  }
  if (profile && (staffHome || mode === 'overview' || mode === 'choice') && permits('read')) {
    const switchable = clubManager && profile.guestPublished === true;
    const menu = staffHome ? [] : [
      ...personal,
      ...(workMode?[{label:'Кабинет руководителя',run:()=>{if(canLeave())setWorkMode(false)}}]:[]),
      ...(profile.promoDesk && !promoSync.data?.focus ? [{label:'Гостевые списки и команды',run:()=>openPromo()}] : []),
      ...(channels.data?.allowed ? [{ label: 'Публикации в каналах', run: openChannels }] : []),
      ...(canConfigureNotices ? [{ label: 'Рабочие уведомления', run: openNoticeSettings }] : []),
      ...(entranceEntry ? [{ label: 'Кабинет входа', run: openEntrance }] : []),
      ...(promoterEntry ? [{ label: 'Кабинет промоутера', run: openPromoter }] : []),
      ...(managesFinanceShift ? [{ label: 'Финансовая смена', run: () => { if (canLeave()) setFinanceShiftOpen(true); } }] : []),
      ...(!managementEntry && permits('team.manage') ? [{ label: 'Команда клуба', run: () => safeOpen('managers') }] : []),
      ...(!managementEntry && permits('analytics.read') ? [{ label: 'Операционные показатели', run: () => safeOpen('operational-reports') }] : []),
      ...(hasGuestProgram ? [{ label: 'Гостевая программа', run: () => { if (canLeave()) setGuestProgramOpen(true); } }] : []),
      { label: 'Завершить рабочую сессию', run: logout },
      { label: 'Другие кабинеты', run: () => { if (canLeave()) (leaveClub ?? back)(); } },
    ];
    return (
      <Shell compact title={profile.name} backDisabled={pending} back={() => {
        if (!deskBack.current?.() && canLeave()) { if (staffHome) closePage(); else if(workMode)setWorkMode(false); else (leaveClub ?? back)(); }
      }}>
        <RemoteState {...remote} />
        {!staffHome && !clubManager && taskEntry}
        {!staffHome && !clubManager && promoSync.data?.focus && !promoSync.error &&
          <ScheduleLine night={promoSync.data.focus} open={()=>openPromo(promoSync.data?.focus?.id)} />}
        <ClubNightDesk credential={credential} profile={profile} reportDirty={trackDirty}
          entryTab={page?.kind === 'desk' ? page.tab : undefined}
          initialTable={!staffHome || fromLink ? initialTable : undefined}
          initialBooking={!staffHome || fromLink ? initialBooking : undefined}
          reportPending={trackPending} reportBack={(handler) => { deskBack.current = handler; }}
          openClub={openClub ? (clubId) => { if (canLeave()) openClub(clubId); } : undefined}
          openManagement={staffHome ? () => { if (canLeave()) closePage(); } : managementEntry ? () => safeOpen('management') : undefined}
          openLayout={profile.permissions.includes('client.club.layout.write') ? callbacks.openLayout : undefined}
          openCalendar={profile.permissions.some((permission) =>
            permission === 'client.club.calendar.write' || permission === 'client.club.night.create')
            ? callbacks.openCalendar : undefined}
          guestMode={switchable ? {
            tasks: taskEntry,
            disabled: sessionEpoch === undefined || remote.stale || remote.loading || Boolean(remote.error) || pending,
            open: () => { if (canLeave()) setAsGuest(true); },
          } : undefined}
          managerShortcuts={clubManager ? {
            lists: profile.promoDesk ? openPromo : undefined,
            tasks: taskEntry ? () => { if(canLeave()) setStaffTasksOpen(true); } : undefined,
            due: profile.staffTaskPendingCount,
          } : undefined}
          menu={menu} workspaceMemory={workspaceMemory}
          financialReport={permits('financial_reports.read')
            ? <BusinessOverview credential={credential} profile={profile} financialOnly /> : undefined} />
      </Shell>
    );
  }
  if (mode === 'settings' || mode === 'management' || mode === 'table-conditions') {
    const close = () => { if (canLeave()) back(profile?.clientId); };
    const backgroundRefresh = profile && remote.stale && !remote.error;
    return <Shell title={profile?.name ?? 'Кабинет клуба'} minimal={Boolean(profile)} compact
      back={() => { if (mode === 'table-conditions' && tableBack.current) tableBack.current(); else close(); }} backDisabled={pending}>
      {!backgroundRefresh && <RemoteState {...remote} />}
      {mode === 'management' && !clubManager && <>{taskEntry}{channelEntry}</>}
      {profile && (mode === 'table-conditions'
        ? profile.permissions.includes('client.club.layout.write')
          ? <TableDepositSettings credential={credential} club={id} clubName={profile.name} browse back={close}
              reportPending={trackPending} reportBack={trackTableBack} />
          : <button type="button" className="ob-button" onClick={close}>Условия столов недоступны · Назад</button>
        : <ClubManagement workspace={workspaceMemory?.get(id)}
            selectTab={tab => {
              const saved = workspaceMemory?.get(id);
              if (saved) workspaceMemory?.set(id, {...saved,tab,tableId:undefined,bookingId:undefined});
              close();
            }}
            tasks={taskEntry ? () => { if (canLeave()) setStaffTasksOpen(true); } : undefined}
            channels={channels.data?.allowed ? openChannels : undefined}
            promo={profile.promoDesk ? () => openPromo(workspaceMemory?.get(id)?.actualNight) : undefined}
            profile={profile} open={safeOpen} back={close} busy={pending}
            managedBot={canOpenBot ? openBot : undefined}
            showcase={canEditBrand || canEditPosters ? () => { if (canLeave()) setShowcaseOpen(true); } : undefined}
            photoReports={photoReportsAccess ? () => { if (canLeave()) setPhotoReportsOpen(true); } : undefined}
            music={canManageMusic ? () => { if (canLeave()) setMusicOpen(true); } : undefined}
            notices={canConfigureNotices ? openNoticeSettings : undefined}
            news={canSendNews ? () => { if (canLeave()) setNewsOpen(true); } : undefined}
            guestProgram={hasGuestProgram ? () => setGuestProgramOpen(true) : undefined} />)}
      {backgroundRefresh && <RemoteState {...remote} />}
    </Shell>;
  }
  return (
    <Shell
      title={
        mode === 'management-reports'
          ? 'Показатели'
          : mode === 'readiness'
            ? 'Проверка готовности'
            : profile?.name || 'Кабинет клуба'
      }
      subtitle={
        businessRole && (mode === 'overview' || mode === 'choice')
          ? (floorManager && profile?.positionTitle ? 'Менеджер · ' + profile.positionTitle : businessRoleNames[businessRole])
          : mode === 'overview'
            ? owner
              ? 'Контроль клуба'
              : 'Кабинет клуба'
            : profile?.name
      }
      back={() => {
        if (canLeave()) back(profile?.clientId);
      }}
      backDisabled={pending}
      backLabel={
        mode === 'overview' ? 'Организация и другие заведения' : 'Назад к клубу'
      }
    >
      <RemoteState {...remote} />
      {profile && (
        <>
          <div className="po-context">
            <span>
              {profile.clientName} · <strong>{profile.name}</strong>
            </span>
            {mode === 'overview' && !businessRole && (
              <span className="po-context-badge">
                {preparation
                  ? preparation.published
                    ? 'Опубликован'
                    : 'Не опубликован'
                  : 'Статус: проверка недоступна'}
              </span>
            )}
          </div>
          {(mode === 'overview' || mode === 'choice') && (
            <>
              {businessRole === 'BUSINESS_OWNER' && <div className="cm-actions cm-profile-links">
                {profile.availableActions?.some(action => action === 'update_text' || action === 'update') &&
                  <button className="ob-button" disabled={pending} onClick={callbacks.openProfile}>
                    <Store size={18} aria-hidden="true" /> Название и описание клуба
                  </button>}
                {editNetwork && <button className="ob-button" disabled={pending}
                  onClick={() => { if (canLeave()) editNetwork(profile.clientId); }}>
                  <Network size={18} aria-hidden="true" /> Изменить название сети
                </button>}
              </div>}
              {taskEntry}{channelEntry}
              {floorManager && profile.canViewSupport && !permits('read') &&
                <button className="ob-button" type="button" onClick={() => { if (canLeave()) setSupportOpen(true); }}>
                  Обращения гостей
                </button>}
              {floorManager && managesFinanceShift && <button className="ob-button" type="button" onClick={openFinanceShift}>Финансовая смена</button>}
              {promoterEntry && <button className="ob-button" type="button" onClick={openPromoter}>Кабинет промоутера</button>}
              {entranceEntry && <button className="ob-button" type="button" onClick={openEntrance}>Кабинет входа</button>}
              {mode === 'choice' && !businessRole && preparation?.canManage && (
                <p className="po-notice">
                  {preparation.published
                    ? 'Клуб сохранён.'
                    : 'Клуб не опубликован.'}{' '}
                  Право собственности остаётся у вас. Выберите, кто займётся
                  подготовкой.
                </p>
              )}
              {!businessRole && (
                <ClubPreparation
                  credential={credential}
                  id={id}
                  clientId={profile.clientId}
                  reportDirty={trackDirty}
                  reportPending={trackPending}
                  openTeam={callbacks.openTeam}
                  openSettings={() => open('settings')}
                  openReadiness={() => safeOpen('readiness')}
                  choice={mode === 'choice'}
                  onChosen={() => open('club')}
                  onView={setPreparation}
                  externallyBlocked={
                    remote.loading ||
                    remote.revalidating ||
                    Boolean(remote.error)
                  }
                />
              )}
              {(mode === 'overview' || businessRole) && (
                <>
                  {permits('read') && (
                    <ClubNightDesk
                      credential={credential}
                      profile={profile}
                      reportDirty={trackDirty}
                      reportPending={trackPending}
                    />
                  )}
                  <div className="cm-actions">
                    {canConfigureNotices && <button className="ob-button" type="button"
                      onClick={openNoticeSettings}>Рабочие уведомления</button>}
                    {permits('financial_reports.read') &&
                      !profile.permissions.includes('client.club.reports.read') && (
                        <BusinessOverview credential={credential} profile={profile} financialOnly />
                      )}
                    {canOpenBot && <button className="ob-button" disabled={pending} onClick={openBot}>Отдельный бот клуба</button>}
                  {!limitedStaff && (!floorManager || managementEntry) && (
                      <button
                        type="button"
                        className="ob-button"
                        disabled={pending}
                        onClick={() => safeOpen(floorManager ? 'management' : 'settings')}
                      >
                        {floorManager ? 'Мои разделы клуба' : businessRole === 'BUSINESS_OWNER' ||
                        (businessRole === 'NETWORK_MANAGER' &&
                          !networkCanConfigure)
                          ? 'Сохранённые настройки'
                          : clubManager || networkCanConfigure
                            ? 'Управление клубом'
                            : owner
                              ? 'Открыть настройки клуба'
                              : 'Перейти к настройкам'}
                      </button>
                    )}
                    {businessRole &&
                      profile.permissions.includes(
                        'client.staff.assign.club_manager',
                      ) && (
                        <button
                          type="button"
                          className="ob-button"
                          onClick={() => safeOpen('managers')}
                        >
                          Управляющие
                        </button>
                      )}
                    {permits('team.manage') && (
                      <button type="button" className="ob-button" disabled={pending} onClick={() => safeOpen('managers')}>
                        Команда клуба
                      </button>
                    )}
                    {permits('analytics.read') && (
                      <button type="button" className="ob-button" disabled={pending} onClick={() => safeOpen('operational-reports')}>
                        Операционные показатели
                      </button>
                    )}
                    {businessRole === 'BUSINESS_OWNER' && (
                      <button type="button" className="ob-button" onClick={() => safeOpen('financial-report-access')}>
                        Допуск к финансовым итогам
                      </button>
                    )}
                    {businessRole === 'BUSINESS_OWNER' && (
                      <button type="button" className="ob-button" onClick={() => safeOpen('closed-correction-access')}>
                        Исправления закрытой смены
                      </button>
                    )}
                    {profile.permissions.includes('client.club.team.manage') &&
                      owner && (
                        <button
                          type="button"
                          className="ob-button"
                          disabled={pending}
                          onClick={callbacks.openTeam}
                        >
                          Команда клуба
                        </button>
                      )}
                  </div>
                  {clubManager && (
                    <>
                      <NextNight
                        key={profile.id + ':' + profile.timezone}
                        credential={credential}
                        profile={profile}
                        open={callbacks.openCalendar}
                        showCurrent={true}
                      />
                      <HallOverview
                        credential={credential}
                        profile={profile}
                        open={callbacks.openLayout}
                      />
                    </>
                  )}
                  {!businessRole && preparation && !owner && (
                    <section aria-label="Настройка клуба">
                      <h2>Настройка клуба</h2>
                      <Settings profile={profile} open={safeOpen} />
                    </section>
                  )}
                  {profile.permissions.includes('client.club.reports.read') && (
                    <BusinessOverview
                      credential={credential}
                      profile={profile}
                    />
                  )}
                  {!limitedStaff && !clubManager && !floorManager && (
                    <NextNight
                      key={profile.id + ':' + profile.timezone}
                      credential={credential}
                      profile={profile}
                      open={callbacks.openCalendar}
                      showCurrent={false}
                    />
                  )}
                  {!limitedStaff && !floorManager && <section className="po-card ob-card">
                    <h2>Готовность клуба</h2>
                    {!profile.description.trim() && (
                      <p>В профиле клуба пока нет описания.</p>
                    )}
                    <button
                      type="button"
                      className="ob-button"
                      onClick={() => safeOpen('readiness')}
                    >
                      Открыть проверку готовности
                    </button>
                  </section>}
                </>
              )}
            </>
          )}
          {hasGuestProgram && ['overview', 'choice'].includes(mode) && (
            <button className="ob-button" onClick={() => { if (canLeave()) setGuestProgramOpen(true); }}>Гостевая программа</button>
          )}
          {mode === 'management-reports' && (permits('analytics.read') || permits('financial_reports.read') || profile.permissions.includes('client.club.reports.read')) && (
            <>
              {permits('analytics.read') && <section className="po-card ob-card">
                <h3>Операционные данные</h3>
                <button className="ob-button" onClick={() => safeOpen('operational-reports')}>Открыть операционные показатели</button>
              </section>}
              {profile.permissions.includes('client.club.reports.read') &&
                <BusinessOverview credential={credential} profile={profile} />}
              {!profile.permissions.includes('client.club.reports.read') && permits('financial_reports.read') && <section aria-label="Финансовые итоги">
                <h3>Финансовые итоги</h3>
                <BusinessOverview credential={credential} profile={profile} financialOnly />
              </section>}
            </>
          )}
          {mode === 'management-reports' &&
            !permits('analytics.read') && !permits('financial_reports.read') &&
            !profile.permissions.includes('client.club.reports.read') &&
            <p>Раздел недоступен для текущего назначения.</p>}
          {mode === 'readiness' && !floorManager && (
            <ClubSetup
              key={profile.clientId + ':' + id + ':' + profile.timezone}
              credential={credential}
              profile={profile}
              navigationBlocked={pending}
              openManagedBot={canOpenBot ? openBot : undefined}
              {...callbacks}
            />
          )}
        </>
      )}
    </Shell>
  );
}
