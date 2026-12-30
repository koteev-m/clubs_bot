import { stationFragment, warmStation } from '../modules/season/launch';
import { PromoLaunch } from '../modules/client/PromoPanel';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import GuestShell from '../modules/guest/pages/GuestShell';
import EntryConsole from '../modules/entry/pages/EntryConsole';
import { telegramPresentationSubject } from '../modules/auth/telegramPresentationSubject';
import { useInitData } from '../modules/auth/hooks/useInitData';
import MyNights from '../modules/mynights/pages/MyNights';
import { setInitData } from '../shared/api/http';
import AdminShell from '../modules/admin/pages/AdminShell';
import PromoterShell from '../modules/promoter/pages/PromoterShell';
import SupportShell from '../modules/support/pages/SupportShell';
import GuestSupportShell from '../modules/guest/pages/GuestSupportShell';
import { resolvePlatformOwnerEntry } from '../modules/platform-owner/previewAccess';
import PlatformOwnerAccess from '../modules/platform-owner/PlatformOwnerAccess';
import ClientAccess from '../modules/client/ClientAccess';
import { readClientEntry, readStaffNoticeStart } from '../modules/client/clientEntry';
import { useTelegram } from './providers/TelegramProvider';
import CabinetEntry from './CabinetEntry';
import { noticeNavigation } from '../shared/noticeNavigation';
import { FilePickerSession } from '../shared/ui/FilePickerInput';

const ManagedPilotGuest = lazy(() => import('../modules/managed-bot/ManagedPilotGuest'));
const ManagedGuestPreview = lazy(() => import('../modules/managed-bot/ManagedGuestPreview'));
const GuestCabinet = lazy(() => import('../modules/guest-cabinet/GuestCabinet'));
const guestStart = /^(?:gc_catalog|gn_[1-9][0-9]{0,18}|gc_[1-9][0-9]{0,18}(?:_[nbqerm]_[a-z0-9-]{1,36}|_[isx]_[0-9a-f]{32})?)$/;

function guestQueryStart(params: URLSearchParams) {
  return [params.get('tgWebAppStartParam'), params.get('startapp')].find((value) => value && guestStart.test(value)) ?? undefined;
}

// Vite removes the unguarded preview entry from production builds.
const PlatformOwnerPreview = import.meta.env.DEV
  ? lazy(() => import('../modules/platform-owner/PlatformOwnerPreview'))
  : null;

type WorkingMode = 'platform-owner' | 'guest';

export default function App() {
  const webApp = useTelegram();
  const { initData, restoring } = useInitData();
  const [workingOverride, setWorkingOverride] = useState<{ mode: WorkingMode; subject: string }>();
  // Internal screen navigation owns the address within a launch, not the root cabinet.
  const [launch] = useState(() => ({
    search: window.location.search,
    pathname: window.location.pathname,
    hash: window.location.hash,
    start: webApp.initDataUnsafe?.start_param,
  }));
  const workingMode = (initData && workingOverride?.subject === telegramPresentationSubject(initData)) || (!initData && (document.hidden || restoring))
    ? workingOverride?.mode
    : undefined;
  const setWorkingMode = useCallback((mode: WorkingMode) => {
    if (initData) setWorkingOverride({ mode, subject: telegramPresentationSubject(initData) });
  }, [initData]);
  const openGuest = useCallback(() => setWorkingMode('guest'), [setWorkingMode]);
  const { start } = launch;
  const search = new URLSearchParams(launch.search);
  const mode = search.get('mode');
  const branded = launch.pathname.startsWith('/club-bot/');
  const initialQueryStart = branded ? stationFragment(launch.hash) : guestQueryStart(search);
  const [guestIntent, setGuestIntent] = useState(() => ({ start: initialQueryStart ?? start, sequence: 0 }));
  const [clientEntry, setClientEntry] = useState(() =>
    readClientEntry(
      launch.search,
      launch.hash,
      start,
    ),
  );
  const [staffLaunch, setStaffLaunch] = useState(clientEntry.staffNotice);
  const observedStaffUrl = useRef(readClientEntry(launch.search, launch.hash).staffNotice);
  const observedGuestLaunch = useRef({ query: initialQueryStart, sdk: start });
  useEffect(() => {
    function observeGuestLaunch() {
      if (document.hidden) return;
      const params = new URLSearchParams(location.search);
      const query = branded ? stationFragment(location.hash) : guestQueryStart(params);
      const previous = observedGuestLaunch.current;
      const sdk = webApp.initData ? webApp.initDataUnsafe?.start_param : previous.sdk;
      const staffUrl = readClientEntry(location.search, location.hash).staffNotice;
      const staff = staffUrl && staffUrl !== observedStaffUrl.current
        ? staffUrl
        : sdk !== previous.sdk ? readStaffNoticeStart(sdk) : undefined;
      const explicit = query && query !== previous.query ? query : sdk && sdk !== previous.sdk ? sdk : undefined;
      const guest = explicit && guestStart.test(explicit) ? explicit : undefined;
      const decision = staff || guest ? noticeNavigation() : 'open';
      // Reconsider the same link on foreground after the original command has been resolved.
      if (decision === 'defer') return;
      observedGuestLaunch.current = { query, sdk };
      observedStaffUrl.current = staffUrl;
      if (decision === 'cancel') return;
      if (staff) {
        setStaffLaunch(staff);
        return;
      }
      if (guest) {
        if(warmStation(guest))return;
        setStaffLaunch(undefined);
        setGuestIntent((value) => ({ start: guest, sequence: value.sequence + 1 }));
      }
    }
    observeGuestLaunch();
    window.addEventListener('popstate', observeGuestLaunch);
    window.addEventListener('hashchange', observeGuestLaunch);
    window.addEventListener('pageshow', observeGuestLaunch);
    window.addEventListener('focus', observeGuestLaunch);
    document.addEventListener('visibilitychange', observeGuestLaunch);
    return () => {
      window.removeEventListener('popstate', observeGuestLaunch);
      window.removeEventListener('hashchange', observeGuestLaunch);
      window.removeEventListener('pageshow', observeGuestLaunch);
      window.removeEventListener('focus', observeGuestLaunch);
      document.removeEventListener('visibilitychange', observeGuestLaunch);
    };
  }, [webApp,branded]);
  const guestLaunch = guestIntent.start;
  const entry = resolvePlatformOwnerEntry({
    development: import.meta.env.DEV,
    hostname: window.location.hostname,
    pathname: launch.pathname,
    search: launch.search,
    baseUrl: import.meta.env.BASE_URL,
  });

  if (launch.pathname.startsWith('/club-bot/')) {
    if (!/^\/club-bot\/[0-9a-f-]{36}$/.test(launch.pathname) || launch.search) return <main>Ссылка недействительна</main>;
    return <Suspense fallback={<main lang="ru" aria-busy="true">Открываем клуб…</main>}>
      <GuestCabinet managed start={guestLaunch?.includes("_x_") ? guestLaunch : undefined} onOwner={() => undefined} />
    </Suspense>;
  }
  if (launch.pathname === '/managed-bot-pilot/app') {
    return <Suspense fallback={<main lang="ru" aria-busy="true">Проверяем пробный вход…</main>}>
      <ManagedPilotGuest search={launch.search} credential={initData} />
    </Suspense>;
  }
  if (mode === 'managed-guest') {
    return <Suspense fallback={<main lang="ru" aria-busy="true">Загружаем гостевой кабинет…</main>}>
      <ManagedGuestPreview search={search} credential={initData} />
    </Suspense>;
  }
  if (entry === 'preview' && PlatformOwnerPreview) {
    return (
      <Suspense
        fallback={<main aria-busy="true" aria-label="Загрузка предпросмотра" />}
      >
        <PlatformOwnerPreview />
      </Suspense>
    );
  }
  if (entry === 'unavailable') {
    return (
      <main
        className="min-h-screen bg-canvas p-6 flex items-center justify-center"
        lang="ru"
      >
        <div className="max-w-sm space-y-3">
          <h1 className="text-xl font-semibold">
            Доступ к управлению платформой не подключён
          </h1>
          <p>Необходимо серверное подтверждение доступа владельца платформы.</p>
        </div>
      </main>
    );
  }
  if (workingMode === 'platform-owner' || (entry === 'protected' && workingMode !== 'guest')) {
    return <PlatformOwnerAccess onGuest={openGuest} />;
  }
  const teamStart = /^pm_([1-9][0-9]*)_([0-9a-f]{32})$/.exec(start ?? search.get('tgWebAppStartParam') ?? search.get('startapp') ?? '');
  if (teamStart && initData) return <PromoLaunch key={teamStart[0]} credential={initData} club={teamStart[1]} code={teamStart[2]}/>;
  if (staffLaunch) {
    return <ClientAccess key={staffLaunch} initialToken={null} initialStaffNotice={staffLaunch}
      onStaffNoticeClosed={() => {
        observedStaffUrl.current = undefined;
        setStaffLaunch(undefined);
      }} />;
  }
  // A later notification can arrive while the WebView still has the initial staff cabinet URL.
  const warmGuestNotice = mode === 'client' && guestIntent.sequence > 0 && !clientEntry.token &&
    /^gc_[1-9][0-9]*_[bermx]_/.test(guestLaunch ?? '');
  if (workingMode === 'guest' || mode === 'guest-cabinet' ||
    ((!mode || mode === 'cabinet' || warmGuestNotice) && guestLaunch && guestStart.test(guestLaunch))) {
    return <Suspense fallback={<main lang="ru" aria-busy="true">Загружаем гостевой кабинет…</main>}>
      <GuestCabinet key={guestIntent.sequence} start={guestLaunch} onOwner={() => setWorkingMode('platform-owner')} />
    </Suspense>;
  }
  if (clientEntry.client)
    return (
      <ClientAccess
        initialToken={clientEntry.token}
        invitationKind={clientEntry.invitationKind}
        onTokenConsumed={() => setClientEntry({ client: true, invitationKind: null, token: null })}
      />
    );
  if (mode === 'cabinet')
    return <CabinetEntry onGuest={openGuest} />;
  return <ExistingApp />;
}

/**
 * Root application component deciding between Guest and Entry modes.
 */
function ExistingApp() {
  const { initData, isCredentialCurrent } = useInitData();
  const [installedInitData, setInstalledInitData] = useState<string | null>(
    null,
  );
  const lastCredential = useRef('');
  if (initData && installedInitData === initData) lastCredential.current = initData;
  const mode = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    const value = params.get('mode');
    if (value === 'admin') return 'admin';
    if (value === 'support' || value === 'guest-cabinet-support') return 'support';
    if (value === 'guest-support') return 'guest-support';
    if (value === 'promoter') return 'promoter';
    if (value === 'entry') return 'entry';
    if (value === 'my-nights') return 'my-nights';
    return 'guest';
  }, []);

  useEffect(() => {
    setInitData(initData);
    setInstalledInitData(initData);
  }, [initData]);

  if (mode === 'entry') {
    return <EntryConsole />;
  }
  if (mode === 'my-nights') {
    return <MyNights />;
  }
  if (mode === 'admin') {
    const ready = Boolean(initData) && installedInitData === initData;
    if (!lastCredential.current && initData && !ready) return <main aria-busy="true" />;
    return <FilePickerSession.Provider value={{ ready, isCurrent: () => ready && isCredentialCurrent(initData) }}>
      <AdminShell key={lastCredential.current} />
    </FilePickerSession.Provider>;
  }
  if (mode === 'support' || mode === 'guest-support') {
    if (installedInitData !== initData) {
      return <main aria-busy="true" aria-label="Loading support access" />;
    }
    return mode === 'support' ? <SupportShell /> : <GuestSupportShell />;
  }
  if (mode === 'promoter') {
    return <PromoterShell />;
  }
  return <GuestShell />;
}
