import SeasonClaimCard from '../season/SeasonClaimCard';
import { seasonEvent, seasonStart } from '../season/launch';
import { SeasonPassport } from '../season/SeasonPassport';
import { GuestClubNewsSettings } from './GuestClubNewsSettings';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Bell, CalendarDays, ChevronLeft, ChevronRight, CheckCircle2, FlaskConical, Home as HomeIcon, MapPin, MessageCircle, Music2, Award, UserRound, Building2, MoreHorizontal, Compass } from 'lucide-react';
import { depositTotal } from '../../shared/bookingDeposit';
import WorkingModeSwitch from '../../app/WorkingModeSwitch';
import { useTelegram } from '../../app/providers/TelegramProvider';
import { useInitData } from '../auth/hooks/useInitData';
import { telegramPresentationSubject } from '../auth/telegramPresentationSubject';
import {
  ChangeTable, Checkout, DepositCondition, commandError, holdTime, loadDraft, pendingRelease,
  releaseReceipts, saveDraft, tableSelection, WaitingNotice, type CheckoutDetails, type Draft,
} from './GuestCheckout';
import { dates, distinctDate, money, nightHours, time } from './guest-format';
import { ClubAddress, ClubNights, GuestCalendar } from './GuestCalendar';
import { GuestFloor, type GuestFloorView } from './GuestFloor';
import {
  publishedNight, publishedShowcase, ShowcaseClubDescription, ShowcaseClubHeading, ShowcaseNightDetails, ShowcasePhotos, ShowcasePicture,
  type ShowcaseMedia,
} from './GuestShowcaseMedia';
import { GuestQuestions } from './GuestQuestions';
import { GuestMusic } from './GuestMusic';
import { GuestPlaylists } from './GuestPlaylists';
import { GuestInvitations, guestInvitationRoot, type GuestInvitationCard } from './GuestInvitations';
import { GuestRegistration } from './GuestRegistration';
import { GuestLoyalty, GuestVisits } from './GuestVisits';
import PhotoReports from './PhotoReports';
import { errorCode, errorStatus, guestApi, guestError, guestRoot, type Booking, type Floor, type GuestDirectory, type Hold, type Home } from './guest-api';
import './guest-cabinet.css';

type Theme = 'auto' | 'light' | 'dark';
const emptyCheckout: CheckoutDetails = { phone: '' };
const id = '[1-9][0-9]{0,18}';
const uuid = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const launchPattern = new RegExp(`^gc_(${id})(?:_(n|b|q|e|r|m)_([0-9a-f-]+))?$`);
const networkLaunchPattern = new RegExp(`^gn_(${id})$`);
const clubIdPattern = new RegExp(`^${id}$`);
const invitationLaunchPattern = new RegExp(`^gc_(${id})_i_([0-9a-f]{32})$`);
const signupLaunchPattern = new RegExp(`^gc_(${id})_s_([0-9a-f]{32})$`);
const routePattern = new RegExp(`^(?:home|calendar|bookings|profile|news|music|playlists|visits|passport|loyalty|invitations|q|r|[enqm]/${id}|pl/${id}|(?:b|confirmed|r)/${uuid})$`);

function guestLaunch(start?: string): { ticket?: string; club?: string; route?: string; token?: string; registrationToken?: string; network?: string } {
  const handoff = seasonStart(start);
  if (handoff) return handoff;
  const network = start?.match(networkLaunchPattern);
  if (network) return { network: network[1] };
  const invitation = start?.match(invitationLaunchPattern);
  if (invitation) return { club: invitation[1], route: 'invitations', token: invitation[2] };
  const signup = start?.match(signupLaunchPattern);
  if (signup) return { club: signup[1], route: 'signup', registrationToken: signup[2] };
  const match = start?.match(launchPattern);
  if (!match) return {};
  return { club: match[1], route: match[2] ? `${match[2]}/${match[3]}` : 'home' };
}

function boundManagedClub(directory?: GuestDirectory): string | undefined {
  const club = directory?.managedClubId;
  return directory?.canBrowseCatalogue === false && typeof club === 'string' && clubIdPattern.test(club) &&
    directory.clubs.length === 1 && directory.clubs[0]?.id === club ? club : undefined;
}
const rejectedGuestScope = (error: unknown) => [401, 403, 404].includes(errorStatus(error) ?? 0);

type Destination = { club?: string; network?: string; automatic?: boolean; scroll: number; search?: string };
const directoryThemeKey = 'clubs.guest.directory';

// ClientAccess keeps the credential-bound workspace mounted while Telegram
// restores its session. Do not start a second, shorter SDK recovery window.
export function WorkspaceGuest({ club, credential, epoch, onManage }: {
  club: string; credential: string; epoch?: number; onManage: () => void;
}) {
  return <GuestAccess credential={credential} enabled={epoch !== undefined} epoch={epoch ?? -1}
    start={'gc_' + club} onManage={onManage} managed={false} />;
}

export default function GuestCabinet({ start, onOwner, managed = false }: { start?: string; onOwner: () => void; managed?: boolean }) {
  const { initData, refreshEpoch = 0, restoring } = useInitData();
  const credential = useRef('');
  const firstSubject = useRef('');
  if (initData || (!document.hidden && !restoring)) credential.current = initData;
  if (!credential.current) return <main className="gc-shell"><p role="status">Откройте гостевой кабинет из Telegram.</p></main>;
  const subject = telegramPresentationSubject(credential.current);
  if (!firstSubject.current) firstSubject.current = subject;
  const allowed = subject === firstSubject.current || !seasonStart(start);
  return <GuestAccess key={subject}
    credential={credential.current} enabled={Boolean(initData)} epoch={refreshEpoch} start={allowed ? start : undefined} onOwner={onOwner} managed={managed} />;
}

function GuestAccess({ credential, enabled, epoch, start, onOwner, onManage, managed }: {
  credential: string; enabled: boolean; epoch: number; start?: string; onOwner?: () => void; onManage?: () => void; managed: boolean;
}) {
  const launch = guestLaunch(start);
  const webApp = useTelegram();
  const [trail, setTrail] = useState<Destination[]>(() => {
    if (managed) return [{ scroll: 0 }];
    const query = new URLSearchParams(location.search);
    const direct = query.get('club');
    if (launch.club) return [{ club: launch.club, scroll: 0 }];
    if (launch.network) return [{ network: launch.network, automatic: true, scroll: 0 }];
    if (start === 'gc_catalog') return [{ scroll: 0 }];
    if (direct && clubIdPattern.test(direct)) return [{ club: direct, scroll: 0 }];
    const saved = query.get('guestClub');
    if (saved && clubIdPattern.test(saved)) return [{ scroll: 0 }, { club: saved, scroll: 0 }];
    return [{ scroll: 0 }];
  });
  const destination = trail.at(-1)!;
  const { network } = destination;
  const [original, setOriginal] = useState(true);
  const [theme, setTheme] = useState<Theme>(() => savedTheme(directoryThemeKey));
  const request = useMemo(() => guestApi(credential), [credential]);
  const [directory, setDirectory] = useState<{ data: GuestDirectory; epoch: number; attempt: number; network?: string }>();
  const [directoryError, setDirectoryError] = useState('');
  const [snapshot, setSnapshot] = useState<{ home: Home; epoch: number; attempt: number; club: string; destination: Destination }>();
  const [error, setError] = useState('');
  const [ownerEpoch, setOwnerEpoch] = useState<number>();
  const owner = ownerEpoch === epoch;
  const [attempt, retry] = useState(0);
  const clubs = directory?.network === network ? directory?.data.clubs : undefined;
  const autoEnter = destination.automatic || (original && !start && directory?.data.canBrowseCatalogue === false);
  const selectedClub = !network || clubs?.some(({ id }) => id === destination.club) ? destination.club : undefined;
  const directoryFresh = directory?.epoch === epoch && directory.attempt === attempt;
  const homeAdmitted = !managed || directoryFresh;
  const boundClub = boundManagedClub(directory?.data);
  const club = managed ? boundClub : selectedClub ?? (autoEnter && clubs?.length === 1 ? clubs[0].id : undefined);
  const allowedLaunch = !managed || launch.club === boundClub;
  const managedEntryDenied = managed && directoryFresh && !boundClub;
  const current = useRef({ club, epoch, attempt, destination, enabled });
  const homeRead = useRef(0);
  current.current = { club, epoch, attempt, destination, enabled: enabled && homeAdmitted };
  const acceptsResult = useCallback(() => current.current.enabled && current.current.epoch === epoch && current.current.attempt === attempt &&
    current.current.club === club && current.current.destination === destination, [club, epoch, attempt, destination]);
  const url = club ? guestRoot + '?club=' + encodeURIComponent(club) : undefined;
  const refresh = useCallback(async () => {
    if (!club || !url || !acceptsResult()) return;
    const read = ++homeRead.current;
    const home = await request<Home>(url);
    if (read === homeRead.current && acceptsResult() && (!(managed || onManage) || home.clubId === club)) {
      setSnapshot({ home, epoch, attempt, club, destination });
      return home;
    }
  }, [request, url, club, epoch, attempt, destination, acceptsResult, managed, onManage]);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setDirectoryError('');
    const endpoint = guestRoot + '/entry' + (network ? '?network=' + network : '');
    void request<GuestDirectory>(endpoint, { signal: controller.signal }).then(
      (data) => {
        if (controller.signal.aborted) return;
        if (!Array.isArray(data?.clubs)) {
          setDirectory(undefined);
          if (managed) setSnapshot(undefined);
          setDirectoryError('Не удалось проверить доступ к клубу.');
          return;
        }
        if (managed) setSnapshot(previous => previous?.club === boundManagedClub(data) ? previous : undefined);
        setDirectory({ data, epoch, attempt, network });
      },
      (reason) => {
        if (controller.signal.aborted) return;
        if (!managed || rejectedGuestScope(reason)) {
          setDirectory(undefined);
          if (managed) setSnapshot(undefined);
        }
        setDirectoryError(guestError(reason));
      },
    );
    return () => controller.abort();
  }, [attempt, enabled, epoch, network, request, managed]);

  useEffect(() => {
    if (!enabled || managed || onManage) return;
    const controller = new AbortController();
    void request<{ platformOwner: boolean }>('/api/platform/access', { signal: controller.signal }).then(
      (access) => { if (!controller.signal.aborted) setOwnerEpoch(access.platformOwner ? epoch : undefined); },
      () => { if (!controller.signal.aborted) setOwnerEpoch(undefined); },
    );
    return () => controller.abort();
  }, [enabled, epoch, request, managed, onManage]);

  useEffect(() => {
    if (!enabled || !club || !url || !homeAdmitted) return;
    const controller = new AbortController();
    const read = ++homeRead.current;
    const currentRead = () => !controller.signal.aborted && read === homeRead.current && acceptsResult();
    setError('');
    void request<Home>(url, { signal: controller.signal }).then(
      (home) => {
        if (!currentRead()) return;
        if ((managed || onManage) && home?.clubId !== club) {
          setSnapshot(undefined);
          setError('Не удалось проверить доступ к клубу.');
          return;
        }
        setSnapshot({ home, epoch, attempt, club, destination });
      },
      (reason) => {
        if (!currentRead()) return;
        if (!managed || rejectedGuestScope(reason)) setSnapshot(undefined);
        setError(guestError(reason));
      },
    );
    return () => controller.abort();
  }, [attempt, club, destination, enabled, epoch, request, url, acceptsResult, managed, homeAdmitted, onManage]);

  const changeTrail = useCallback((next?: Destination, search?: string) => {
    const address = new URL(location.href);
    address.searchParams.delete('ticket');
    address.searchParams.delete('guestClub');
    address.searchParams.delete('guestDirectory');
    if (routePattern.test(address.hash.slice(1))) address.hash = '';
    if (!onManage) history.replaceState(null, '', address);
    current.current.enabled = false;
    setError('');
    setSnapshot(undefined);
    setOriginal(false);
    const scroll = window.scrollY;
    setTrail((previous) => next ? [...previous.slice(0, -1), { ...previous.at(-1)!, scroll, search }, next] : previous.slice(0, -1));
  }, [onManage]);
  const back = !managed && trail.length > 1 ? () => changeTrail() : undefined;
  const openCatalogue = !managed && directory?.epoch === epoch && directory.data.canBrowseCatalogue
    ? () => changeTrail({ scroll: 0 }) : undefined;
  const openNetwork = !managed && network && club ? () => changeTrail({ network, scroll: 0 }) : undefined;
  const matchingSnapshot = snapshot?.club === club && snapshot?.destination === destination ? snapshot : undefined;
  const networkConfirmed = !network || directory?.epoch === epoch && directory.network === network;
  const ready = enabled && networkConfirmed && homeAdmitted && (club ? Boolean(matchingSnapshot && matchingSnapshot.epoch === epoch && (!managed || matchingSnapshot.attempt === attempt)) :
    !managed && directory?.epoch === epoch && directory.network === network);
  const restoreScroll = useRef<Destination>();
  useLayoutEffect(() => {
    if (!ready || restoreScroll.current === destination) return;
    restoreScroll.current = destination;
    window.scrollTo(0, destination.scroll);
  }, [destination, ready]);

  useEffect(() => {
    const goBack = trail.length > 1 ? () => changeTrail() : onManage;
    if ((!club || error) && goBack && enabled) {
      const button = webApp.BackButton;
      button?.show();
      button?.onClick(goBack);
      return () => { button?.offClick(goBack); button?.hide(); };
    }
  }, [changeTrail, club, enabled, error, trail.length, webApp, onManage]);

  const sessionReady = useRef(ready);
  sessionReady.current = ready;
  const sessionRequest = useCallback<ReturnType<typeof guestApi>>((path, options) => {
    if (!sessionReady.current || document.hidden) return Promise.reject(new DOMException('Guest session unavailable', 'AbortError'));
    return request(path, options);
  }, [request]);
  const setGuestTheme = (value: Theme) => {
    setTheme(value);
    try { localStorage.setItem(directoryThemeKey + '.theme', value); } catch { /* Session theme stays applied. */ }
  };

  const failure = managed && directoryError ? directoryError : club ? error : directoryError || (managedEntryDenied ? 'Подключение гостевого кабинета клуба не подтверждено.' : '');
  return <>
    {matchingSnapshot && <div hidden={!ready}>
      <GuestSession key={matchingSnapshot.home.clubId + ':' + matchingSnapshot.home.guestId} credential={credential} request={sessionRequest} home={matchingSnapshot.home}
        enabled={Boolean(ready)} initialRoute={original && allowedLaunch ? launch.route : undefined}
        explicitRoute={managed || (original && Boolean(start))}
        handoff={original && allowedLaunch ? launch.ticket : undefined}
        invitationToken={original && allowedLaunch ? launch.token : undefined}
        registrationToken={original && allowedLaunch ? launch.registrationToken : undefined} refresh={refresh}
        owner={owner ? onOwner : undefined} onManage={onManage} changeClub={back}
        openCatalogue={openCatalogue} openNetwork={openNetwork} onTheme={setGuestTheme}
      />
    </div>}
    {(!club || !ready) && <main className="gc-shell gc-directory" lang="ru" data-theme={theme}>
      {onManage && <WorkingModeSwitch manager current="guest" change={onManage} />}
      <header className="gc-header">
        <div className="gc-directory-header">
          {back && <button className="gc-back" onClick={back}><ChevronLeft aria-hidden="true" />Назад</button>}
          <select aria-label="Тема оформления" value={theme} onChange={(event) => setGuestTheme(event.target.value as Theme)}>
            <option value="auto">Как в Telegram</option><option value="light">Светлая</option><option value="dark">Тёмная</option>
          </select>
        </div>
        <h1>{managed || club ? 'Гостевой кабинет' : network ? 'Клубы сети' : 'Клубы'}</h1>
        {!managed && !club && !network && <p className="gc-muted">Night Concierge</p>}
        {!managed && !club && network && directoryFresh && directory.network === network && !failure &&
          directory.data.networkName && <p className="gc-muted">{directory.data.networkName}</p>}
      </header>
      {enabled && failure ? <><p role="alert">{failure}</p><button className="gc-link" onClick={() => retry((value) => value + 1)}>Повторить</button></>
        : !club && ready && clubs ? (clubs.length ? <GuestDirectoryList key={trail.length} clubs={clubs} initial={destination.search}
          open={(id, search) => changeTrail({ club: id, network, scroll: 0 }, search)} /> : <p role="status">Пока нет доступных клубов.</p>) : <p role="status">Загружаем гостевой кабинет…</p>}
      {enabled && (network || club && failure) && openCatalogue &&
        <button className="gc-link gc-directory-link" onClick={openCatalogue}><Compass aria-hidden="true" />Другие клубы Night Concierge</button>}
      {enabled && owner && onOwner && <WorkingModeSwitch current="guest" change={onOwner} />}
    </main>}
  </>;
}

function GuestDirectoryList({ clubs, initial, open }: {
  clubs: GuestDirectory['clubs'];
  initial?: string;
  open: (id: string, search: string) => void;
}) {
  const [query, search] = useState(initial ?? '');
  const normalize = (text: string) => text.toLocaleLowerCase('ru').replaceAll('ё', 'е');
  const terms = normalize(query).trim().split(/\s+/);
  const matches = clubs.filter(({ name, address }) => {
    const label = normalize(name + ' ' + (address ?? ''));
    return terms.every(term => label.includes(term));
  });
  return <section aria-label="Опубликованные клубы" className="gc-directory-list">
    {(clubs.length > 5 || query) && <input type="search" placeholder="Клуб или адрес" aria-label="Клуб или адрес"
      autoComplete="off" value={query} onChange={e => search(e.target.value)} />}
    {matches.map(item => <button key={item.id} className="gc-row gc-directory-row" onClick={() => open(item.id, query)}>
      <Building2 aria-hidden="true" /><span><strong>{item.name}</strong>{item.address && <small>{item.address}</small>}</span>
      <ChevronRight aria-hidden="true" />
    </button>)}
    {!matches.length && <><p role="status">Совпадений нет.</p>
      <button type="button" className="gc-link" onClick={() => search('')}>Очистить поиск</button></>}
  </section>;
}

function initialRoute(value?: string, explicit = false) {
  if (explicit) return value && (value === 'signup' || routePattern.test(value)) ? value : 'home';
  const hash = location.hash.slice(1).split('?')[0];
  if (routePattern.test(hash)) return hash;
  const ticket = new URLSearchParams(location.search).get('ticket');
  if (ticket && routePattern.test('q/' + ticket)) return 'q/' + ticket;
  return value && routePattern.test(value) ? value : 'home';
}

export function GuestSession({
  credential, request, home, initialRoute: first, invitationToken, handoff, registrationToken, refresh, owner, onManage, changeClub, showcase, openCatalogue, openNetwork, onTheme, explicitRoute, enabled = true,
}: {
  credential: string;
  request: ReturnType<typeof guestApi>;
  home: Home;
  initialRoute?: string;
  handoff?: string;
  invitationToken?: string;
  registrationToken?: string;
  refresh: () => Promise<Home | void>;
  owner?: () => void;
  onManage?: () => void;
  changeClub?: () => void;
  openCatalogue?: () => void;
  openNetwork?: () => void;
  onTheme?: (theme: Theme) => void;
  explicitRoute?: boolean;
  enabled?: boolean;
  showcase?: ShowcaseMedia;
}) {
  const webApp = useTelegram();
  const namespace = window.location.pathname.startsWith('/club-bot/') ? window.location.pathname + '.' : '';
  const storageKey = `clubs.guest.${namespace}${home.clubId}.${home.guestId}`;
  const draftKey = storageKey + '.checkout';
  const [draft, setDraft] = useState(() => loadDraft(draftKey));
  const [route, setRoute] = useState(() => handoff && draft?.hold ? 'n/' + draft.nightId : initialRoute(first, explicitRoute));
  const [station, setStation] = useState(handoff);
  const stationScroll = useRef(0);
  const [overlayPassport, showPassport] = useState(false);
  const closeAward = useRef<() => void>();
  const closeStation = useCallback(() => {
    showPassport(false);
    setStation(undefined);
    requestAnimationFrame(() => window.scrollTo(0, stationScroll.current));
  }, []);
  const [pendingInvitationToken, setPendingInvitationToken] = useState(invitationToken);
  const [theme, setTheme] = useState<Theme>(() => savedTheme(storageKey) === 'auto' ? savedTheme(directoryThemeKey) : savedTheme(storageKey));
  const [floor, setFloor] = useState<Floor>();
  const rejectedTable = useRef<{ nightId: string; tableId: string }>();
  const tables = useRef<HTMLDivElement>(null);
  const [floorView, setFloorView] = useState<GuestFloorView | undefined>(() => draft?.floorView);
  const floorScroll = useRef<{ nightId: string; top: number }>();
  const eventOrigin = useRef<{ night: string; page: 'home' | 'calendar'; scroll: number }>();
  const [revision, reloadFloor] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [invitationUntil, setInvitationUntil] = useState(0);
  const [keyboard, setKeyboard] = useState(false);
  const [cancel, setCancel] = useState(false);
  const [contact, setContact] = useState<{ from: string; context: string }>();
  // Session is scoped to bot, club and guest. Contact details never enter the persisted draft.
  const [checkoutDetails, setCheckoutDetails] = useState<{ nightId: string; value: CheckoutDetails }>();
  const selection = useRef(draft?.switched && !draft.hold ? tableSelection(draft, now) : undefined);
  const [changing, setChanging] = useState<string>();
  const reportTrail = useRef<{ route: string; scroll: number }[]>([]);
  const closePassport = useRef<() => void>();
  const closePhoto = useRef<() => void>();
  const lock = useRef(false);
  const active = useRef(false);
  const refreshLatest = useRef(refresh);
  refreshLatest.current = refresh;
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const root = `${guestRoot}/clubs/${home.clubId}`;
  const [page, selected] = route.split('/');
  const media = useMemo(() => showcase ?? publishedShowcase(home, credential), [showcase, home, credential]);
  const remaining = draft?.hold ? Math.max(0, Math.ceil((Date.parse(draft.hold.expiresAt) - now) / 1000)) : null;
  // Expiration ends an ordinary checkout, but cannot decide an unconfirmed command.
  // An unavailable night can prevent replay from returning the original id.
  // Keep the recovery key without trapping the guest in a timeless checkout.
  const unresolved = draft?.releasing === 'unverified' && !draft.hold ? draft : null;
  const activeDraft = draft && !unresolved && (remaining == null || remaining > 0 || draft.uncertain) ? draft : null;
  const isCheckout = Boolean(activeDraft && page === 'n' && activeDraft.nightId === selected);
  const changingTable = Boolean(enabled && isCheckout && changing === activeDraft?.holdKey && !busy);
  const booking = home.bookings.find((item) => item.id === selected);
  const hasEvent = !showcase && Boolean(selected && (home.nights.find(n => n.id === selected)?.title?.trim()
    || media?.nights[selected] || (floor?.night.id === selected && floor.night.title?.trim())));

  useLayoutEffect(() => {
    if (page !== 'n') return;
    if (isCheckout) {
      window.scrollTo(0, 0);
      return;
    }
    if (floor?.night.id === selected && floorScroll.current?.nightId === selected) {
      window.scrollTo(0, error ? 0 : floorScroll.current.top);
      floorScroll.current = undefined;
    }
  }, [isCheckout, page, selected, floor, error]);

  const save = useCallback((next: Draft | null) => {
    if (!active.current) return;
    saveDraft(draftKey, next);
    setDraft(next);
    if (!next && !selection.current) setCheckoutDetails(undefined);
  }, [draftKey]);

  useEffect(() => {
    if (!isCheckout || !enabled) setChanging(undefined);
    if (draft && !activeDraft && !unresolved) setCheckoutDetails(undefined);
  }, [activeDraft, draft, enabled, isCheckout, unresolved]);

  const go = useCallback((next: string) => {
    if (!active.current) return;
    rejectedTable.current = undefined;
    setCancel(false);
    setError('');
    if (next.startsWith('e/')) setFloor(undefined);
    if (floorScroll.current && !next.endsWith('/' + floorScroll.current.nightId)) floorScroll.current = undefined;
    if (next !== 'q' && !next.startsWith('q/')) setContact(undefined);
    if (next !== 'invitations') setPendingInvitationToken(undefined);
    setRoute(next);
    // Keep the workspace history and selected night intact during in-app visits.
    if (!onManage) history.replaceState(null, '', '#' + next);
    window.scrollTo(0, 0);
  }, [onManage]);

  useEffect(() => {
    if (!enabled || onManage || showcase) return;
    const open = (event: Event) => {
      const input = (event as CustomEvent).detail;
      if(input?.club !== home.clubId || !/^[a-f0-9]{32}$/.test(input?.ticket ?? ''))return;
      event.preventDefault();
      if (!station) stationScroll.current = window.scrollY;
      setStation(input.ticket);
      showPassport(false);
      window.scrollTo(0,0);
    };
    window.addEventListener(seasonEvent,open);
    return () => window.removeEventListener(seasonEvent,open);
  }, [enabled, home.clubId, onManage, showcase, station]);
  const back = useCallback(() => {
    if (station) {
      if(closeAward.current) closeAward.current();
      else closeStation();
    }
    else if (changingTable) setChanging(undefined);
    else if (closePassport.current) closePassport.current();
    else if (closePhoto.current) closePhoto.current();
    else if (page === 'r') {
      const previous = reportTrail.current.pop();
      go(previous?.route ?? 'home');
      if (previous) requestAnimationFrame(() => window.scrollTo(0, previous.scroll));
    }
    else if (page === 'b' || page === 'confirmed') go('bookings');
    else if (page === 'm' || page === 'playlists') go('music');
    else if (page === 'pl') go('playlists');
    else if (page === 'n' && hasEvent) go('e/' + selected);
    else if (page === 'n' || page === 'e') {
      const origin = eventOrigin.current;
      if (origin && origin.night === selected) {
        go(origin.page);
        requestAnimationFrame(() => window.scrollTo(0, origin.scroll));
      } else go('calendar');
    }
    else if (page === 'passport' || page === 'loyalty' || page === 'visits' || page === 'news') go('profile');
    else if (page === 'q' && selected) go('q');
    else if (page === 'q' && contact) go(contact.from);
    else if (page === 'home' && changeClub) changeClub();
    else if (page === 'home' && onManage) { if (!lock.current) onManage(); }
    else go('home');
  }, [changeClub, changingTable, contact, go, page, selected, onManage, hasEvent, station, closeStation]);
  const openReport = (next: string) => {
    reportTrail.current = page === 'r' ? [...reportTrail.current, { route, scroll: window.scrollY }] :
      [{ route, scroll: window.scrollY }];
    go(next);
  };
  const registerPhoto = useCallback((close?: () => void) => { closePhoto.current = close; }, []);

  function contactClub(context: string) {
    setContact({ from: route, context });
    go('q');
  }

  useEffect(() => {
    if (onManage) return;
    const hash = () => {
      // Telegram launch parameters belong to App, including a refused or deferred transition.
      const fragment = new URLSearchParams(location.hash.slice(1));
      if (fragment.has('tgWebAppStartParam') || fragment.has('tgWebAppData') || fragment.has('season')) return;
      const next = initialRoute(first);
      rejectedTable.current = undefined;
      if (next.startsWith('e/')) setFloor(undefined);
      setError('');
      setCancel(false);
      setRoute(next);
    };
    window.addEventListener('hashchange', hash);
    return () => window.removeEventListener('hashchange', hash);
  }, [first, onManage]);

  useEffect(() => {
    if (!enabled) return;
    if (!station && !onManage && !(page === 'home' && changeClub) && !['calendar', 'e', 'n', 'b', 'confirmed', 'q', 'passport', 'loyalty', 'visits', 'invitations', 'signup', 'r', 'm', 'playlists', 'pl', 'news'].includes(page)) return;
    webApp.BackButton?.show();
    webApp.BackButton?.onClick(back);
    return () => { webApp.BackButton?.offClick(back); webApp.BackButton?.hide(); };
  }, [webApp, page, back, changeClub, enabled, onManage, station]);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    let tallest = viewport.height;
    const resize = () => {
      tallest = Math.max(tallest, viewport.height);
      const editable = document.activeElement?.matches('input:not([type="checkbox"]), textarea, select');
      const typing = Boolean(editable && viewport.scale === 1 && tallest - viewport.height > 120);
      setKeyboard(typing);
      if (typing) requestAnimationFrame(() => {
        const field = document.activeElement;
        if (!field?.closest('.gc-shell')) return;
        const rect = field.getBoundingClientRect();
        if (rect.top < viewport.offsetTop + 12 || rect.bottom > viewport.offsetTop + viewport.height - 12) {
          field.scrollIntoView({ block: 'center' });
        }
      });
    };
    viewport.addEventListener('resize', resize);
    return () => viewport.removeEventListener('resize', resize);
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    if (page !== 'home') {
      setInvitationUntil(0);
      return;
    }
    const controller = new AbortController();
    void request<{ invitations: GuestInvitationCard[] }>(`${guestInvitationRoot}/clubs/${home.clubId}`, {
      signal: controller.signal,
    }).then(
      ({ invitations }) => {
        if (controller.signal.aborted) return;
        const latestExpiry = invitations.reduce((latest, invitation) => {
          const expires = Date.parse(invitation.expiresAt);
          return invitation.status === 'ACCEPTED' && expires > latest ? expires : latest;
        }, 0);
        setInvitationUntil(latestExpiry);
      },
      () => { if (!controller.signal.aborted) setInvitationUntil(0); },
    );
    return () => controller.abort();
  }, [enabled, home.clubId, page, request]);

  useEffect(() => {
    const now = Date.now();
    const due = home.bookings
      .filter((booking) => booking.upcoming && booking.status === 'BOOKED' && !booking.entryStatus && booking.waitUntil)
      .map((booking) => Date.parse(booking.waitUntil!))
      .filter(Number.isFinite);
    if (!due.length) return;
    const until = Math.min(...due) - now;
    const timer = window.setTimeout(() => {
      void refresh().then(() => reloadFloor((value) => value + 1), () => setError('Не удалось обновить брони.'));
    }, Math.min(until <= 0 ? 15_000 : until, 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [home.bookings, refresh]);

  useEffect(() => {
    if (!enabled || (page !== 'n' && page !== 'e') || isCheckout) return;
    const controller = new AbortController();
    setFloor((current) => current?.night.id === selected ? current : undefined);
    void request<Floor>(`${root}/nights/${selected}`, { signal: controller.signal }).then(
      (value) => {
        if (controller.signal.aborted) return;
        setFloor(value);
        const rejected = rejectedTable.current;
        if (page === 'n' && rejected && rejected.nightId === selected && value.night.id === selected) {
          rejectedTable.current = undefined;
          const available = value.halls.flatMap(hall => hall.tables.filter(table => table.available));
          if (!available.length) setError('На эту ночь сейчас нет доступных столов.');
          else if (available.some(table => table.id === rejected.tableId)) {
            setError('Проверьте актуальные условия стола и выберите его заново.');
          } else setError('Стол больше недоступен. Выберите другой стол.');
        }
      },
      (reason) => { if (!controller.signal.aborted) setError(guestError(reason)); },
    );
    return () => controller.abort();
  }, [enabled, isCheckout, page, request, revision, root, selected]);

  async function run(action: () => Promise<unknown>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (reason) {
      setError(guestError(reason));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function returnToFloor(recovery: Draft | null = null) {
    setFloor(undefined);
    save(recovery);
    reloadFloor(value => value + 1);
  }

  async function hold(next: Draft) {
    const replay = draft?.holdKey === next.holdKey;
    save(next);
    try {
      const result = await request<Hold>(root + '/holds', {
        method: 'POST', key: next.holdKey, data: { nightId: next.nightId, tableId: next.table.id },
      });
      selection.current = undefined;
      setNow(Date.now());
      // The server checks for any other active hold for this guest in the
      // club under lock. Only a successful receipt supersedes older retries.
      save({ ...next, hold: result, needsTerms: false, pendingReleases: undefined });
    } catch (reason) {
      // A failed reprice is not a release. Keep the known hold for retry or
      // explicit release unless the server has already confirmed expiration.
      const code = errorCode(reason);
      const rejected = [400, 403, 404, 409].includes(errorStatus(reason) ?? 0);
      // On replay, not_found / invalid_transition may only mean that the
      // server cannot render the receipt for a now unavailable night or table.
      // Keep the original command and the explicit option to release it.
      if (code === 'hold_expired' || (!next.hold && ((!replay && rejected) || code === 'active_hold'))) {
        returnToFloor(pendingRelease(next.pendingReleases));
        if (code === 'table_not_available') {
          // The conflict alone cannot tell whether the table is still offered.
          // Wait for a fresh floor, including a retry after a failed refresh.
          rejectedTable.current = { nightId: next.nightId, tableId: next.table.id };
          return;
        }
      }
      if (next.pendingReleases?.length && code === 'active_hold') {
        setError('У вас уже есть удержание. Оформление другого стола не началось.');
        return;
      }
      throw reason;
    }
  }

  async function finishBooking(result: Booking) {
    if (!active.current) return;
    const updated = await refreshLatest.current().catch(() => undefined);
    if (!active.current) return;
    if (!updated?.bookings.some(({ id }) => id === result.id)) {
      setError('Бронь подтверждена, но список ещё не обновился. Проверьте результат оформления.');
      return;
    }
    selection.current = undefined;
    save(null);
    go((result.status === 'BOOKED' ? 'confirmed/' : 'b/') + result.id);
  }

  async function confirm(arrival: string, phone: string) {
    if (!draft?.hold?.depositRule || draft.releasing || draft.uncertain || draft.needsTerms) return;
    const current = draft;
    const quote = draft.hold.depositRule;
    await run(async () => {
      save({ ...current, uncertain: true });
      try {
        const result = await request<Booking>(root + '/bookings', {
          method: 'POST', key: current.confirmKey, data: {
            nightId: current.nightId, holdId: current.hold!.id, arrivalAt: new Date(arrival).toISOString(), phone,
            guests: current.guests, depositVersion: quote.version, expectedDepositMinor: depositTotal(quote, current.guests).toString(),
          },
        });
        await finishBooking(result);
      } catch (reason) {
        const status = errorStatus(reason);
        if ((status === 400 || status === 409) && errorCode(reason) !== 'idempotency_conflict') {
          save({ ...current, uncertain: false });
        }
        if (errorCode(reason) === 'hold_expired') {
          returnToFloor();
        } else if (['deposit_changed', 'capacity_exceeded'].includes(errorCode(reason) ?? '')) {
          await hold({ ...current, uncertain: false, needsTerms: true });
        }
        setError(commandError(reason));
      }
    });
  }

  function recover() {
    if (!draft) return;
    void run(async () => {
      try {
        const result = await request<Booking>(root + '/booking-result', { key: draft.confirmKey });
        await finishBooking(result);
      } catch (reason) {
        if (errorStatus(reason) === 404) {
          save({ ...draft, uncertain: false });
          setError('Подтверждение пока не найдено. Проверьте условия и повторите, если удержание ещё действует.');
        } else {
          throw reason;
        }
      }
    });
  }

  function release(target: Draft | null) {
    if (!target || target.uncertain) return;
    setChanging(undefined);
    void run(async () => {
      // A lost release response may mean the table has already gone. Only repeat
      // this release, never confirm the old quote or start a replacement in parallel.
      save({ ...target, releasing: true });
      // Recover a lost HOLD response using the original key before abandoning it.
      let current = target.hold;
      if (!current) {
        try {
          current = await request<Hold>(root + '/holds', {
            method: 'POST', key: target.holdKey, data: { nightId: target.nightId, tableId: target.table.id },
          });
          save({ ...target, hold: current, releasing: true, pendingReleases: undefined });
        } catch (reason) {
          const code = errorCode(reason);
          if (code === 'active_hold' && target.pendingReleases?.length) {
            returnToFloor(pendingRelease(target.pendingReleases));
            setError('У вас уже есть удержание. Проверьте освобождение предыдущего стола.');
            return;
          }
          if (['not_found', 'invalid_transition', 'operations_table_not_enabled', 'table_not_available', 'active_hold'].includes(code ?? '')) {
            // These errors can mean either rejection or failure to rebuild a
            // receipt. Do not infer release or silently select a replacement.
            // On an explicit selection the server checks active_hold under lock.
            returnToFloor({ ...target, releasing: 'unverified' });
            return;
          }
          if (code !== 'hold_expired') throw reason;
        }
      }
      if (current) await request(root + '/holds/' + current.id + '/release', { method: 'POST' });
      if (!active.current) return;
      selection.current = tableSelection(target, Date.now());
      returnToFloor(current ? null : pendingRelease(target.pendingReleases));
    });
  }

  const isUpcoming = (item: Booking) => item.upcoming && Date.parse(item.endsAt) > now;
  const upcoming = home.bookings.filter(isUpcoming).sort((a, b) => Date.parse(a.arrivalAt ?? a.startsAt) - Date.parse(b.arrivalAt ?? b.startsAt));
  const resume = activeDraft && <section className="gc-card gc-resume">
    <h2>Активное оформление</h2>
    <p>Стол № {activeDraft.table.tableNumber}{activeDraft.releasing ? ' · проверьте освобождение'
      : activeDraft.uncertain ? ' · проверьте результат' : remaining != null && remaining > 0 && ` · осталось ${holdTime(remaining)}`}</p>
    {activeDraft.hold && <p className="gc-muted">{[activeDraft.hold.night.title, nightHours(activeDraft.hold.night)].filter(Boolean).join(' · ')}</p>}
    <button className="gc-primary" onClick={() => go('n/' + activeDraft.nightId)}>
      {activeDraft.releasing || activeDraft.uncertain ? 'Проверить результат' : 'Продолжить оформление'}
    </button>
  </section>;
  const description = home.description?.trim();
  const photos = media?.photos;
  const floorReady = floor?.night.id === selected ? floor : undefined;
  const nightShowcase = !floorReady ? undefined : showcase
    ? showcase.nights[floorReady.night.id]
    : publishedNight(floorReady.night, { clubId: home.clubId, credential });
  const poster = nightShowcase?.poster;
  const homeTab = ['home', 'calendar', 'e', 'n', 'q', 'invitations', 'r'].includes(page);
  const rememberEvent = (nightId: string) => {
    if (page === 'home' || page === 'calendar') eventOrigin.current = { night: nightId, page, scroll: window.scrollY };
  };
  const openNight = (nightId: string) => {
    rememberEvent(nightId);
    go('n/' + nightId);
  };
  const openDetails = (nightId: string) => {
    rememberEvent(nightId);
    const hasTitle = home.nights.find(({ id }) => id === nightId)?.title?.trim();
    if (!showcase && (hasTitle || media?.nights[nightId])) go('e/' + nightId);
    else openNight(nightId);
  };
  const eventDetails = page === 'e' || Boolean(showcase && page === 'n');
  const eventCheckout = page === 'e' && activeDraft?.nightId === selected ? activeDraft : null;
  const expired = !activeDraft && draft?.nightId === selected && remaining === 0;
  const expiration = expired && <p role="status">Время оформления истекло. Проверьте доступные столы.</p>;
  const pageTitles: Record<string, string> = {
    profile: 'Профиль', news: 'Новости клуба', m: 'Музыкальный релиз', bookings: 'Мои брони', calendar: 'Календарь', music: 'Музыка',
    invitations: 'Приглашения', signup: 'Запись на вечеринку', visits: 'Мои ночи', passport: 'Паспорт сезона', loyalty: 'Лояльность и достижения', r: 'Фотоотчёты',
  };
  const title = pageTitles[page] ?? (
    page === 'q' ? (selected ? 'Обращение' : 'Вопросы клубу') :
    page === 'e' ? 'Подробности ночи' : page === 'n' ? (isCheckout ? 'Оформление' : 'Выбор стола') : home.name);
  const enhancedHome = page === 'home' && media;
  const liveHome = enhancedHome && !showcase;
  const hasPriorityCard = activeDraft || upcoming.length > 0;
  const homeClass = `${enhancedHome ? ' gs-home' : ''}${liveHome ? ' gs-live-home' : ''}${liveHome && hasPriorityCard ? ' gs-home-priority' : ''}`;
  return <>{station && <main className="gc-shell" lang="ru" data-theme={theme}>
    {overlayPassport ? <SeasonPassport credential={credential} root={root} club={home.name} request={request} enabled={enabled} back={closeStation}
      backLabel={isCheckout ? "К оформлению" : "Назад"} visits={() => { closeStation(); go("visits"); }} inner={closeAward} /> :
      <SeasonClaimCard key={station} club={home.name} ticket={station} root={root} request={request} enabled={enabled}
        back={closeStation} backLabel={isCheckout ? "К оформлению" : "Назад"} passport={() => {showPassport(true);window.scrollTo(0,0);}}/>}
  </main>}
  <div hidden={!!station}><main className={`gc-shell${homeClass}`}
    lang="ru" data-theme={theme} data-keyboard={keyboard}>
    {showcase && <div className="gs-demo-label"><FlaskConical aria-hidden="true" />Демо-витрина · вымышленные данные</div>}
    {owner && <WorkingModeSwitch current="guest" change={owner} />}
    {onManage && <WorkingModeSwitch manager current="guest" change={onManage} disabled={busy} />}
    {page !== 'b' && page !== 'confirmed' && !isCheckout && !(eventDetails && floorReady) && <header className="gc-header">
      {media && page === 'home' ? <ShowcaseClubHeading title={title} caption={showcase ? 'Ночной клуб' : undefined}
        cover={media.cover && <ShowcasePicture key={media.cover.src} image={media.cover} className="gs-cover" />}
        logo={media.logo && <ShowcasePicture key={media.logo.src} image={{ ...media.logo, alt: '' }}
          className={media.logoPresentation === 'WORDMARK' ? 'gs-wordmark' : 'gs-logo'} />}
      /> : <h1>{title}</h1>}
      {page === 'home' && (openCatalogue || openNetwork || changeClub) && <details className="gc-club-menu">
        <summary aria-label="Меню клуба"><MoreHorizontal aria-hidden="true" /></summary>
        <div>
          {changeClub && <button className="gc-link" onClick={changeClub}>К клубам</button>}
          {openNetwork && <button className="gc-link" onClick={openNetwork}>Заведения сети</button>}
          {openCatalogue && <button className="gc-link" onClick={openCatalogue}>Другие клубы Night Concierge</button>}
        </div>
      </details>}
      {page === 'home' && (home.address || description) && <div className="gc-club-info">
        {home.address && (showcase
          ? <p className="gc-address"><MapPin aria-hidden="true" />{home.address}</p>
          : <ClubAddress address={home.address} />)}
        {description && (media && !showcase
          ? <ShowcaseClubDescription key={description} text={description} />
          : <p className="gc-club-description">{description}</p>)}
      </div>}
    </header>}
    {error && <p role="alert" className="gc-error">{error}</p>}
    {unresolved && ['home', 'calendar', 'n', 'e'].includes(page) &&
      releaseReceipts(unresolved).map((receipt, index, receipts) => {
        const night = home.nights.find(n => n.id === receipt.nightId);
        return <section className="gc-card" key={receipt.holdKey}>
          <p role="status">Освобождение стола № {receipt.table.tableNumber} не подтверждено.
            Повторите запрос или дождитесь окончания удержания.</p>
          {night && (receipts.length > 1 || night.id !== selected) && <p className="gc-muted">{nightHours(night)}</p>}
          <button className="gc-link" disabled={busy}
            onClick={() => release(index === 0 ? unresolved : pendingRelease(receipts, index))}>
            Повторить освобождение
          </button>
        </section>;
      })}
    {page === 'home' && <>
      {resume}
      {upcoming[0] && <section className="gc-home-booking">
        <h2>Ближайшая бронь</h2>
        <BookingRow booking={upcoming[0]} open={() => go('b/' + upcoming[0].id)} />
      </section>}
      <ClubNights nights={home.nights} reserve={openNight} open={openDetails} calendar={() => go('calendar')} artwork={media?.nights}
        invitations={invitationUntil > now ? () => go('invitations') : undefined} contact={() => go('q')} hasDraft={Boolean(activeDraft)} />
      {photos && photos.length > 0 && <ShowcasePhotos photos={photos} registerViewer={registerPhoto} />}
    </>}
    {!showcase && (page === 'home' || page === 'r') && <PhotoReports root={root} clubId={home.clubId}
      credential={credential} page={page} reportId={page === 'r' ? selected : undefined}
      request={request} enabled={enabled} open={openReport} back={back} registerViewer={registerPhoto} />}
    {page === 'calendar' && <GuestCalendar nights={home.nights} open={openDetails} back={back} artwork={media?.nights} />}
    {(page === 'n' || page === 'e') && <>
      {!isCheckout && <div className="gc-event-links">
        {page === 'n' && hasEvent && <button className="gc-back" onClick={back}><ChevronLeft aria-hidden="true" />К событию</button>}
        <button className="gc-back" onClick={() => go('calendar')}><CalendarDays aria-hidden="true" />{showcase ? 'К ночам клуба' : 'К календарю'}</button>
      </div>}
      {activeDraft && !isCheckout && (activeDraft.nightId !== selected || !floorReady) && resume}
      {eventDetails && !isCheckout && floorReady && <ShowcaseNightDetails night={floorReady.night}
        title={floorReady.night.title ?? ''} summary={nightShowcase?.summary} secondary={Boolean(activeDraft && !eventCheckout)}
        checkout={eventCheckout ? <p className="gc-event-hold">
          <strong>Стол № {eventCheckout.table.tableNumber}</strong>
          <span>{eventCheckout.releasing ? 'Освобождение не подтверждено' : eventCheckout.uncertain ? 'Проверка брони'
            : remaining != null ? 'Осталось ' + holdTime(remaining) : 'Проверка удержания'}</span>
        </p> : page === 'e' && expiration}
        label={page === 'e' ? eventCheckout
          ? eventCheckout.releasing || eventCheckout.uncertain ? 'Проверить результат' : 'Продолжить оформление'
          : 'Выбрать стол' : 'К выбору стола'}
        reserve={() => {
          if (page === 'e') { openNight(floorReady.night.id); return; }
          tables.current?.focus({ preventScroll: true });
          tables.current?.scrollIntoView({ block: 'start' });
        }}
        poster={poster && <ShowcasePicture key={poster.src} image={poster} className="gs-poster" />}
      />}
      {page === 'n' && expiration}
      {changingTable && activeDraft && <ChangeTable draft={activeDraft} onCancel={() => setChanging(undefined)} onRelease={() => release(activeDraft)} />}
      {isCheckout && draft && <Checkout key={draft.holdKey} draft={draft} save={save} now={now} busy={busy} clubName={home.name}
        openEvent={hasEvent ? back : undefined}
        details={checkoutDetails?.nightId === draft.nightId ? checkoutDetails.value : emptyCheckout}
        setDetails={(value) => setCheckoutDetails({ nightId: draft.nightId, value })}
        onHold={() => void run(() => hold(draft))} onConfirm={(arrival, phone) => void confirm(arrival, phone)}
        onRecover={recover} onChangeTable={() => setChanging(draft.holdKey)} retryRelease={() => release(draft)} contact={() => contactClub(
          `Оформление стола № ${draft.table.tableNumber}${draft.hold ? ' · ' + nightHours(draft.hold.night) : ''}${draft.guests > 0 ? ' · гостей: ' + draft.guests : ''}`
        )} />}
      {floorReady && page === 'n'
        ? <div ref={tables} hidden={isCheckout} className={showcase ? 'gs-tables' : undefined} tabIndex={showcase ? -1 : undefined}>
          <GuestFloor key={selected} floor={floorReady} root={root} credential={credential} busy={busy || Boolean(activeDraft && !isCheckout)}
            view={floorView} setView={setFloorView}
            showNightHeading={!showcase} onSelect={(table) => {
          if (activeDraft) { go('n/' + activeDraft.nightId); return; }
          floorScroll.current = { nightId: floorReady.night.id, top: window.scrollY };
          const nightId = floorReady.night.id;
          if (selection.current?.nightId !== nightId) {
            selection.current = undefined;
            setCheckoutDetails(undefined);
          }
          const input = selection.current ?? { nightId, guests: 0, time: '', instant: '' };
          const hall = floorReady.halls.find(h => h.tables.some(t => t.id === table.id));
          const selectedView = floorView?.nightId === nightId && floorView.hallId === hall?.id
            ? floorView : hall && { nightId, hallId: hall.id, map: false, availableOnly: false };
          setFloorView(selectedView);
          const next: Draft = { ...input, table, holdKey: crypto.randomUUID(), confirmKey: crypto.randomUUID(),
            floorView: selectedView,
            pendingReleases: unresolved ? releaseReceipts(unresolved) : undefined,
            switched: Boolean(selection.current), uncertain: false };
          void run(() => hold(next));
        }} /></div>
        : !floorReady && !isCheckout && (error
          ? <button className="gc-secondary" onClick={() => { setError(''); reloadFloor((value) => value + 1); }}>Обновить</button>
          : <p role="status">Загружаем столы…</p>)}
    </>}
    {page === 'confirmed' && <section className="gc-card gc-confirmation" aria-labelledby="gc-confirmation-title">
      {booking?.status === 'BOOKED' ? <>
        <CheckCircle2 className="gc-confirmation-icon" aria-hidden="true" />
        <h1 id="gc-confirmation-title">Бронь подтверждена</h1>
        <p>{home.name} · стол № {booking.tableNumber}</p>
        <p className="gc-muted">{nightHours(booking)}</p>
        {booking.arrivalAt && <p><strong>Ваш приезд · {dates(booking.arrivalAt, booking.timezone)}</strong></p>}
        {booking.agreementMinor != null && <p>Депозит по брони · {money(booking.agreementMinor, true)}</p>}
        <p>На входе назовите имя в брони или номер стола.</p>
      </> : <h1 id="gc-confirmation-title">Мои брони</h1>}
      <button className="gc-primary" onClick={() => go('bookings')}>К моим броням</button>
    </section>}
    {page === 'bookings' && <section className="gc-card">
      {resume}
      <h3>Предстоящие</h3>
      {upcoming.map((item) => <BookingRow key={item.id} booking={item} open={() => go('b/' + item.id)} />)}
      {upcoming.length === 0 && <p>Предстоящих броней пока нет.</p>}
      <h3>История</h3>
      {home.bookings.filter((item) => !isUpcoming(item)).map((item) => <BookingRow key={item.id} booking={item} open={() => go('b/' + item.id)} />)}
      {home.bookings.every(isUpcoming) && <p>Здесь появятся прошлые и отменённые брони.</p>}
      <button className="gc-link" onClick={() => void run(refresh)}>Обновить</button>
    </section>}
    {page === 'b' && <>
      <div className="gc-booking-nav">
        <button className="gc-back" onClick={back}><ChevronLeft aria-hidden="true" />Мои брони</button>
      </div>
      {booking ? <BookingCard booking={booking} name={home.name} address={showcase ? null : home.address} now={now} busy={busy}
        cancelling={cancel} setCancelling={setCancel}
        contact={() => contactClub(`Бронь стола № ${booking.tableNumber} · ${nightHours(booking)}`)}
        confirmCancel={() => void run(async () => {
          await request(root + '/bookings/' + booking.id + '/cancel', { method: 'POST' });
          await refresh();
          setCancel(false);
        })} /> : <section className="gc-card"><h1>Бронь недоступна</h1></section>}
    </>}
    {(page === 'music' || page === 'm') && <GuestMusic clubId={home.clubId} itemId={page === 'm' ? selected : undefined}
      credential={credential} request={request} enabled={enabled} openPlaylists={() => go('playlists')} />}
    {(page === 'playlists' || page === 'pl') && <GuestPlaylists key={route} clubId={home.clubId}
      playlistId={page === 'pl' ? selected : undefined} credential={credential} request={request} enabled={enabled}
      open={id => go('pl/' + id)} back={back} />}
    {page === 'news' && <GuestClubNewsSettings rewards={home.rewardsAvailable} key={home.clubId + "/" + home.guestId} club={home.clubId} name={home.name} zone={home.timezone} request={request} enabled={enabled} back={back} />}
    {page === 'signup' && registrationToken && <GuestRegistration key={registrationToken} request={request}
      club={home.clubId} credential={credential} token={registrationToken} name={home.guestName ?? ''} enabled={enabled}
      invitations={() => go('invitations')} />}
    {page === 'invitations' && <>
      <div><button className="gc-back" onClick={back}><ChevronLeft aria-hidden="true" />На главную</button></div>
      <GuestInvitations now={now} clubId={home.clubId} credential={credential} token={pendingInvitationToken} enabled={enabled} />
    </>}
    {page === 'passport' && <SeasonPassport credential={credential} key={root} root={root} club={home.name} request={request} enabled={enabled} back={back} visits={() => go('visits')} inner={closePassport} />}
    {['visits', 'loyalty'].includes(page) && <>
      <div><button className="gc-back" onClick={back}><ChevronLeft aria-hidden="true" />К профилю</button></div>
      {page === 'visits' ? <GuestVisits root={root} request={request} enabled={enabled} /> : home.loyaltyAvailable
        ? <GuestLoyalty root={root} request={request} enabled={enabled} />
        : <section className="gc-card"><p>Программа клуба пока недоступна.</p></section>}
    </>}
    {page === 'q' && <GuestQuestions key={route} request={request} club={home.clubId} zone={home.timezone} enabled={enabled}
      context={contact?.context} ticket={selected} canCreate={home.supportReady}
      open={(ticket) => go('q/' + ticket)} back={back} />}
    {page === 'profile' && <section className="gc-card gc-profile">
      <div className="gc-identity">
        <span className="gc-avatar"><UserRound aria-hidden="true" /></span>
        <div><h2>{home.guestName || 'Аккаунт Telegram'}</h2>{home.username && <p className="gc-muted">@{home.username}</p>}</div>
      </div>
      <label>Тема оформления
        <select value={theme} onChange={(event) => {
          const value = event.target.value as Theme;
          setTheme(value);
          onTheme?.(value);
          try { localStorage.setItem(storageKey + '.theme', value); } catch { /* Current session still applies the theme. */ }
        }}><option value="auto">Как в Telegram</option><option value="light">Светлая</option><option value="dark">Тёмная</option></select>
      </label>
      <div className="gc-profile-actions">
        {!showcase && <button className="gc-contact-home" onClick={() => go('news')}><Bell aria-hidden="true" />Новости клуба<ChevronRight aria-hidden="true" /></button>}
        <button className="gc-contact-home" onClick={() => go('visits')}><CalendarDays aria-hidden="true" />Мои ночи<ChevronRight aria-hidden="true" /></button>
        {home.passportAvailable && <button className="gc-contact-home" onClick={() => go('passport')}><Award aria-hidden="true" />Паспорт сезона<ChevronRight aria-hidden="true" /></button>}
        {home.loyaltyAvailable && <button className="gc-contact-home" onClick={() => go('loyalty')}><Award aria-hidden="true" />Лояльность и достижения<ChevronRight aria-hidden="true" /></button>}
        <button className="gc-contact-home" onClick={() => go('q')}><MessageCircle aria-hidden="true" />Мои обращения<ChevronRight aria-hidden="true" /></button>
      </div>
    </section>}
    <nav className="gc-nav" aria-label="Разделы гостевого кабинета">
      <button aria-current={homeTab ? 'page' : undefined} onClick={() => go('home')}><HomeIcon />Главная</button>
      {home.bookingShortcut !== false && <button aria-current={['bookings', 'b', 'confirmed'].includes(page) ? 'page' : undefined} onClick={() => go('bookings')}><CalendarDays />Мои брони</button>}
      <button aria-current={['music', 'm', 'playlists', 'pl'].includes(page) ? 'page' : undefined} onClick={() => go('music')}><Music2 />Музыка</button>
      <button aria-current={['profile', 'passport', 'visits', 'loyalty', 'news'].includes(page) ? 'page' : undefined} onClick={() => go('profile')}><UserRound />Профиль</button>
    </nav>
  </main></div></>;
}

function savedTheme(key: string): Theme {
  try {
    const value = localStorage.getItem(key + '.theme');
    if (value === 'light' || value === 'dark') return value;
  } catch { /* Telegram theme is the default. */ }
  return 'auto';
}

function statusLabel(status: string) {
  const labels: Record<string, string> = { BOOKED: 'Подтверждена', SEATED: 'Гости за столом', RELEASED: 'Стол освобождён', NO_SHOW: 'Гости не пришли', CANCELLED: 'Отменена' };
  return labels[status] ?? 'Статус уточняется';
}

function BookingCard({ booking, name, address, now, busy, cancelling, setCancelling, confirmCancel, contact }: {
  booking: Booking;
  name: string;
  address: string | null;
  now: number;
  busy: boolean;
  cancelling: boolean;
  setCancelling: (value: boolean) => void;
  confirmCancel: () => void;
  contact: () => void;
}) {
  const { timezone, arrivalAt } = booking;
  const arrivalDate = arrivalAt && distinctDate(arrivalAt, booking.startsAt, timezone);
  const active = booking.upcoming && booking.status === 'BOOKED' && !booking.entryStatus;
  const hasMinimum = Number(booking.minDeposit) !== 0;
  return <article className="gc-card gc-booking">
    <div className="gc-booking-heading">
      <h1>{name}</h1>
      <span className="gc-status" data-confirmed={booking.status === 'BOOKED'}>{statusLabel(booking.status)}</span>
    </div>
    <p className="gc-night-hours gc-muted">{nightHours(booking)}</p>
    <dl className="gc-booking-facts">
      <div><dt>Стол</dt><dd>№ {booking.tableNumber}</dd></div>
      {booking.guests != null && <div><dt>Гостей</dt><dd>{booking.guests}</dd></div>}
      <div><dt>Приезд</dt><dd>{arrivalAt ? time(arrivalAt, timezone) : '—'}</dd>
        {arrivalDate && <dd className="gc-fact-date">{arrivalDate}</dd>}
      </div>
    </dl>
    {(booking.hallName || booking.bookingName) && <p className="gc-booking-meta">
      {[booking.hallName, booking.bookingName && `На имя: ${booking.bookingName}`].filter(Boolean).join(' · ')}
    </p>}
    <div className="gc-finance">
      {!booking.depositRule && !hasMinimum && <p>Без минимального депозита</p>}
      <dl>
        {booking.depositRule
          ? <div><dt>Условие депозита</dt><dd><DepositCondition rule={booking.depositRule} /></dd></div>
          : hasMinimum && <div><dt>Минимум за стол</dt><dd>{money(booking.minDeposit)}</dd></div>}
        {booking.agreementMinor != null && <div><dt>Депозит по брони</dt><dd>{money(booking.agreementMinor, true)}</dd></div>}
        <div><dt>Внесено</dt><dd>{money(booking.receivedMinor, true)}</dd></div>
      </dl>
    </div>
    {active && booking.retentionMinutes != null && booking.waitUntil && <WaitingNotice
      minutes={booking.retentionMinutes} zone={timezone} until={booking.waitUntil}
      arrival={arrivalAt} nightEnd={booking.endsAt} reference={booking.startsAt} contact={contact}
      extended={booking.waitExtended} expired={booking.waitingExpired || Date.parse(booking.waitUntil) <= now}
    />}
    {active && <p className="gc-entry-copy">На входе назовите имя в брони или номер стола.</p>}
    {booking.entryStatus === 'ARRIVED' && <p className="gc-entry-copy">Приход отмечен</p>}
    {booking.entryStatus === 'DENIED' && <p className="gc-entry-copy">Вход не подтверждён</p>}
    <div className="gc-booking-actions">
      {address && <a className="gc-secondary"
        href={'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(address)}
        target="_blank" rel="noopener noreferrer"><MapPin aria-hidden="true" />Как добраться</a>}
      <button className="gc-secondary" onClick={contact}><MessageCircle aria-hidden="true" />Связаться с клубом</button>
    </div>
    {booking.canCancel && <div className="gc-cancellation">{cancelling ? <>
      <p>Подтвердите отмену. Бронь будет снята со стола.</p>
      <button className="gc-primary" disabled={busy} onClick={confirmCancel}>Подтвердить отмену</button>
      <button className="gc-back" onClick={() => setCancelling(false)}>Оставить бронь</button>
    </> : <button className="gc-back" onClick={() => setCancelling(true)}>Отменить бронь</button>}</div>}
  </article>;
}

function BookingRow({ booking, open }: { booking: Booking; open: () => void }) {
  return <button className="gc-row" onClick={open}>
    <strong>Стол № {booking.tableNumber} · {statusLabel(booking.status)}</strong>
    <span>{dates(booking.arrivalAt ?? booking.startsAt, booking.timezone)}</span>
  </button>;
}
