import LeaderDesk,{type LeaderMemory,type ManagerPanel} from './LeaderDesk';
import type { ClientAuthorityFailure } from './onboarding.api';
import { IncludedActions } from './ManagerProfileEditor';
import { managerActions } from './managerCapabilities';
import { invitationRole, invitationScope } from './InvitationDelivery';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useInitData } from '../auth/hooks/useInitData';
import { useNoticeLeaveGuard } from '../../shared/noticeNavigation';
import { FilePickerSession } from '../../shared/ui/FilePickerInput';
import NewClub, { blankNewVenue } from './NewClub';
import { authorityLost, bindClientSession, endWorkingSession, trackWorkingActivity } from './onboarding.api';
import ClubProfile from './ClubProfile';
import ClubTemplates from './ClubTemplates';
import NetworkProfile from './NetworkProfile';
import ClubCabinet from './ClubCabinet';
import StaffNoticeLink from './StaffNoticeLink';
import type { WorkspaceLocation } from './ClubNightWorkspaceViews';
import ClubDepositSettings from './ClubDepositSettings';
import ClubFinancialReportAccess from './ClubFinancialReportAccess';
import ClubOperatingReports from './ClubOperatingReports';
import ClubCalendar from './ClubCalendar';
import ClubBookingRules from './ClubBookingRules';
import GuestBookingPreview from './GuestBookingPreview';
import ClubLayout from './ClubLayout';
import ClubFinance from './ClubFinance';
import ClubModules from './ClubModules';
import ClubTeam from './ClubTeam';
import ClubManagers from './ClubManagers';
import { scrubClientLaunchUrl, type InvitationKind } from './clientEntry';
import { useCommand, useRemote } from './onboarding.hooks';
import {
  ApplicationSummary,
  CommandState,
  RemoteState,
  Shell,
} from './OnboardingShared';
import {
  applicationLabels,
  ClientSummary,
  ClubApplication,
  ClubProfile as Profile,
  Invitation,
  invitationLabels,
  isManagerRole,
  OnboardingContext,
  Page,
  NewVenueFields,
} from './onboarding.types';

type Screen =
  | { type: 'home' }
  | { type: 'space'; id: string }
  | { type: 'network-profile'; id: string }
  | { type: 'templates'; id: string }
  | { type: 'application'; id: string }
  | { type: 'club'; id: string }
  | { type: 'profile'; id: string }
  | { type: 'table-conditions'; id: string }
  | { type: 'settings'; id: string }
  | { type: 'management' | 'management-reports'; id: string }
  | { type: 'deposit-configuration'; id: string }
  | { type: 'operational-reports'; id: string }
  | { type: 'financial-report-access' | 'closed-correction-access'; id: string }
  | { type: 'readiness'; id: string }
  | { type: 'preparation-choice'; id: string }
  | { type: 'calendar'; id: string }
  | { type: 'finance'; id: string }
  | { type: 'modules'; id: string }
  | { type: 'team'; id: string }
  | { type: 'managers'; id: string; invitationId?: string }
  | { type: 'invite-manager'; id: string }
  | { type: 'booking-rules'; id: string }
  | { type: 'booking-preview'; id: string }
  | { type: 'layout'; id: string; hallId?: string }
  | { type: 'new'; id: string; previous?: ClubApplication }
  | { type: 'invitation' | 'manager-invitation'; id?: string };
function savedScreen(): Screen {
  const params = new URLSearchParams(window.location.search);
  const id = params.get('resource');
  if (!id || !/^[1-9][0-9]*$/.test(id)) return { type: 'home' };
  if (params.get('screen') === 'client-space') return { type: 'space', id };
  if (params.get('screen') === 'application')
    return { type: 'application', id };
  if (params.get('screen') === 'invitation') return { type: 'invitation', id };
  if (params.get('screen') === 'new-club') return { type: 'new', id };
  if (params.get('screen') === 'layout') {
    const hallId = params.get('hall');
    return {
      type: 'layout',
      id,
      ...(hallId && /^[1-9][0-9]*$/.test(hallId) ? { hallId } : {}),
    };
  }
  if (params.get('screen') === 'booking-preview')
    return { type: 'booking-preview', id };
  if (params.get('screen') === 'booking-rules')
    return { type: 'booking-rules', id };
  if (params.get('screen') === 'finance') return { type: 'finance', id };
  if (params.get('screen') === 'manager-invitation')
    return { type: 'manager-invitation', id };
  if (params.get('screen') === 'invite-manager') return { type: 'invite-manager', id };
  if (params.get('screen') === 'managers') {
    const invitationId = params.get('invitation');
    return invitationId && /^[1-9]\d*$/.test(invitationId)
      ? { type: 'managers', id, invitationId }
      : { type: 'managers', id };
  }
  if (params.get('screen') === 'team') return { type: 'team', id };
  if (params.get('screen') === 'modules') return { type: 'modules', id };
  if (params.get('screen') === 'calendar') return { type: 'calendar', id };
  for (const type of [
    'profile',
    'network-profile',
    'templates',
    'settings',
    'table-conditions',
    'management',
    'management-reports',
    'readiness',
    'preparation-choice',
    'deposit-configuration',
    'operational-reports',
    'financial-report-access',
    'closed-correction-access',
  ] as const)
    if (params.get('screen') === type) return { type, id };
  if (params.get('screen') === 'club') return { type: 'club', id };
  return { type: 'home' };
}

// Keep the logical parent alongside the browser entry for Back and Forward.
function screenKey(screen: Screen): string {
  return [
    screen.type,
    'id' in screen ? screen.id : '',
    screen.type === 'layout' ? screen.hallId : screen.type === 'managers' ? screen.invitationId : '',
  ].join(':');
}

function screenUrl(next: Screen) {
  const url = new URL(window.location.href);
  if (url.searchParams.get('mode') !== 'cabinet') url.searchParams.set('mode', 'client');
  if (next.type !== 'club' || url.searchParams.get('screen') !== 'club' ||
      url.searchParams.get('resource') !== next.id) url.searchParams.delete('night');
  url.searchParams.delete('screen');
  url.searchParams.delete('resource');
  url.searchParams.delete('hall');
  url.searchParams.delete('invitation');
  if (next.type === 'layout' && next.hallId)
    url.searchParams.set('hall', next.hallId);
  if (next.type !== 'home') {
    url.searchParams.set(
      'screen',
      next.type === 'space'
        ? 'client-space'
        : next.type === 'new'
          ? 'new-club'
          : next.type,
    );
    if (next.id) url.searchParams.set('resource', next.id);
    if (next.type === 'managers' && next.invitationId)
      url.searchParams.set('invitation', next.invitationId);
  }
  return url;
}

const settingsSections = new Set<Screen['type']>([
  'profile', 'booking-rules', 'booking-preview', 'layout', 'calendar', 'finance', 'modules', 'deposit-configuration',
]);

export default function ClientAccess({
  initialToken,
  initialStaffNotice,
  onStaffNoticeClosed,
  initialClients,
  workspaceMemory,
  invitationKind,
  onTokenConsumed,
}: {
  initialToken: string | null;
  initialStaffNotice?: string;
  onStaffNoticeClosed?: () => void;
  initialClients?: ClientSummary[];
  workspaceMemory?: Map<string, WorkspaceLocation>;
  invitationKind?: InvitationKind | null;
  onTokenConsumed?: () => void;
}) {
  const { initData, refreshEpoch = 0, restoring = false, recoverable, isCredentialCurrent, retryAuthorization, closeMiniApp } = useInitData({ clientRecovery: true });
  const lastCredential = useRef(initData);
  if (initData || (!document.hidden && !restoring && !recoverable)) lastCredential.current = initData;
  const [denied, setDenied] = useState<ClientAuthorityFailure>();
  useEffect(() => {
    const lost = (event: Event) => {
      const failure = (event as CustomEvent<ClientAuthorityFailure>).detail;
      if (failure.credential === lastCredential.current) setDenied(failure);
    };
    window.addEventListener('client-authority-lost', lost);
    return () => window.removeEventListener('client-authority-lost', lost);
  }, []);
  const credential = initData || lastCredential.current;
  const previousInitData = useRef(initData);
  const [activeNotice, setActiveNotice] = useState(initialStaffNotice);
  useLayoutEffect(() => {
    if (credential && typeof isCredentialCurrent === 'function') {
      return bindClientSession(credential, () => isCredentialCurrent(credential));
    }
  }, [credential, isCredentialCurrent]);
  useEffect(() => {
    if (!previousInitData.current && initData) window.dispatchEvent(new Event('client-session-resumed'));
    previousInitData.current = initData;
  }, [initData]);
  useEffect(() => trackWorkingActivity(credential), [credential]);
  useEffect(() => scrubClientLaunchUrl(), []);
  if (denied && denied.credential === credential) {
    const expired = denied.error.status === 401;
    const ended = denied.error.code === 'work_session_ended';
    return (
      <Shell title={ended ? 'Рабочая сессия завершена' : expired ? 'Срок рабочей авторизации истёк' : 'Доступ утрачен'}>
        <p>{expired
          ? 'Откройте мини-приложение заново из Telegram.'
          : 'Рабочие назначения больше недоступны. Обратитесь к управляющему.'}</p>
        <button className="ob-button" type="button" onClick={closeMiniApp}>Закрыть мини-приложение</button>
      </Shell>
    );
  }
  if (!credential)
    return (
      <Shell title="Нужна авторизация в Telegram">
        <p>Откройте мини-приложение заново из Telegram.</p>
        <button className="ob-button" type="button" onClick={retryAuthorization}>Проверить доступ снова</button>
        <button className="ob-button" type="button" onClick={closeMiniApp}>Закрыть мини-приложение</button>
      </Shell>
    );
  return (
    <>
      {!initData && <div className="platform-owner client-cabinet" lang="ru">
        <main className="po-main">
          <p role="status" aria-busy={restoring}>{restoring
            ? 'Восстанавливаем доступ к кабинету…'
            : 'Telegram пока не вернул доступ. Несохранённые изменения остаются в этом окне.'}</p>
          <button className="ob-button" type="button" onClick={retryAuthorization}>Проверить доступ снова</button>
          <button className="ob-button" type="button" onClick={closeMiniApp}>Закрыть мини-приложение</button>
        </main>
      </div>}
      <div hidden={!initData}>
        <FilePickerSession.Provider value={{ ready: Boolean(initData), isCurrent: () => isCredentialCurrent(credential) }}>
          {activeNotice ? <StaffNoticeLink
            key={credential + ':' + activeNotice}
            credential={credential}
            notice={activeNotice}
            back={() => {
              setActiveNotice(undefined);
              onStaffNoticeClosed?.();
            }}
          /> : <ClientWorkspace
            key={credential}
            credential={credential}
            initialToken={initialToken}
            initialClients={initialClients}
            sessionEpoch={initData ? refreshEpoch : undefined}
            workspaceMemory={workspaceMemory}
            invitationKind={invitationKind}
            onTokenConsumed={onTokenConsumed}
          />}
        </FilePickerSession.Provider>
      </div>
    </>
  );
}

function ClientWorkspace({
  credential,
  sessionEpoch,
  initialToken,
  initialClients,
  workspaceMemory,
  invitationKind,
  onTokenConsumed,
}: {
  credential: string;
  sessionEpoch?: number;
  initialToken: string | null;
  initialClients?: ClientSummary[];
  workspaceMemory?: Map<string, WorkspaceLocation>;
  invitationKind?: InvitationKind | null;
  onTokenConsumed?: () => void;
}) {
  const [token, setToken] = useState(initialToken);
  const [screen, setScreen] = useState<Screen>(() =>
    token
      ? { type: invitationKind === 'manager' ? 'manager-invitation' : 'invitation' }
      : savedScreen(),
  );
  const previouslyListedClubs = useRef(new Set<string>());
  const listedClubs = initialClients && new Set(initialClients.flatMap(({ clubs = [] }) => clubs.map(({ id }) => id)));
  const revokedClub = Boolean(listedClubs && 'id' in screen && screen.id &&
    !['space', 'network-profile', 'templates', 'new', 'application', 'invitation', 'manager-invitation'].includes(screen.type) &&
    previouslyListedClubs.current.has(screen.id) && !listedClubs.has(screen.id));
  listedClubs?.forEach((id) => previouslyListedClubs.current.add(id));
  const [draftClient, setDraftClient] = useState(
    screen.type === 'new' ? screen.id : '',
  );
  const [draft, setDraft] = useState<NewVenueFields>(blankNewVenue);
  const [previous, setPrevious] = useState<ClubApplication>();
  const createClub = useCommand<Profile>(credential);
  const commandClient = useRef(draftClient);
  useLayoutEffect(() => {
    if (commandClient.current === draftClient || createClub.blocked) return;
    commandClient.current = draftClient;
    if (createClub.error) createClub.reset();
  }, [draftClient, createClub]);
  const invitationCommand = useCommand<Invitation>(credential);
  const drafts = useRef(
    new Map<string, { fields: NewVenueFields; previous?: ClubApplication }>(),
  );
  if (draftClient) drafts.current.set(draftClient, { fields: draft, previous });
  const pendingClient = useRef('');
  pendingClient.current = createClub.blocked ? draftClient : '';
  const createSaving = useRef(false);
  createSaving.current = createClub.saving;
  const dirty = useRef(false);
  const leaders = useRef<LeaderMemory>({ views: new Map(), deniedFinance: new Set() });
  const managerPanel=useRef<{club:string;panel:ManagerPanel}>();
  const localWorkspaceMemory = useRef(new Map<string, WorkspaceLocation>());
  const offerInitialShortcut = useRef(screen.type === 'home');
  const approvedBack = useRef<number | null>(null);
  const sectionPending = useRef(false);
  useNoticeLeaveGuard(() => ({
    pending: sectionPending.current || createClub.blocked || invitationCommand.blocked,
    dirty: dirty.current,
  }));
  const reportSectionPending = useCallback((value: boolean) => {
    sectionPending.current = value;
  }, []);
  const position = useRef(
    Number.isSafeInteger(window.history.state?.clientPosition)
      ? Number(window.history.state.clientPosition)
      : 0,
  );
  const reportDirty = useCallback((value: boolean) => {
    dirty.current = value;
  }, []);
  const navigate = useCallback(
    (next: Screen, replace = false) => {
      if (
        next.type === 'new' &&
        createClub.blocked &&
        draftClient &&
        next.id !== draftClient
      )
        next = { type: 'new', id: draftClient };
      offerInitialShortcut.current = false;
      const currentKey = screenKey(savedScreen());
      if (!replace && currentKey === screenKey(next)) return;
      const trail: string[] = window.history.state?.clientTrail ?? [];
      const nextTrail = replace ? trail : [...trail, currentKey];
      // Shortcuts can bypass the settings hub. Give it one real entry so
      // browser Forward also opens the section the user just left.
      if (!replace && 'id' in next && next.id && settingsSections.has(next.type) &&
          savedScreen().type !== 'management' &&
          !(next.type === 'profile' && savedScreen().type === 'club') &&
          !(next.type === 'layout' && next.hallId)) {
        const settings: Screen = { type: 'settings', id: next.id };
        if (!nextTrail.includes(screenKey(settings))) {
          window.history.pushState({
            onboarding: true, clientPosition: ++position.current, clientTrail: [...nextTrail],
          }, '', screenUrl(settings));
          nextTrail.push(screenKey(settings));
        }
      }
      if (!replace) position.current += 1;
      const state = { onboarding: true, clientPosition: position.current, clientTrail: nextTrail };
      if (replace) window.history.replaceState(state, '', screenUrl(next));
      else window.history.pushState(state, '', screenUrl(next));
      if (
        next.type === 'new' &&
        (next.id !== draftClient ||
          (next.previous && next.previous.id !== previous?.id)) &&
        !createClub.blocked
      ) {
        setDraftClient(next.id);
        setDraft(
          next.previous
            ? {
                venueName: next.previous.venueName,
                countryCode: next.previous.countryCode,
                cityId: '',
                address: [next.previous.address, next.previous.unit]
                  .filter(Boolean)
                  .join(', '),
              }
            : (drafts.current.get(next.id)?.fields ?? blankNewVenue),
        );
        setPrevious(next.previous ?? drafts.current.get(next.id)?.previous);
      }
      setScreen(next);
    },
    [draftClient, createClub.blocked, previous?.id],
  );
  const goBack = (parent: Screen) => {
    if (approvedBack.current !== null) return;
    const trail: string[] = window.history.state?.clientTrail ?? [];
    const index = trail.lastIndexOf(screenKey(parent));
    if (index >= 0) {
      const distance = trail.length - index;
      approvedBack.current = position.current - distance;
      window.history.go(-distance);
    } else {
      // Deep links may start with no in-app parent entry.
      navigate(parent, true);
    }
  };
  useEffect(() => {
    window.history.replaceState(
      {
        ...window.history.state,
        onboarding: true,
        clientPosition: position.current,
      },
      '',
      window.location.href,
    );
    const pop = (event: PopStateEvent) => {
      const nextPosition = Number.isSafeInteger(event.state?.clientPosition)
        ? Number(event.state.clientPosition)
        : 0;
      if (nextPosition === position.current) return;
      const approved = approvedBack.current === nextPosition;
      approvedBack.current = null;
      if (!approved && (sectionPending.current || createSaving.current)) {
        window.history.go(position.current - nextPosition);
        return;
      }
      if (
        !approved &&
        dirty.current &&
        !window.confirm('Есть несохранённые изменения. Уйти без сохранения?')
      ) {
        window.history.go(position.current - nextPosition);
        return;
      }
      position.current = nextPosition;
      offerInitialShortcut.current = false;
      dirty.current = false;
      let next = savedScreen();
      if (next.type === 'new') {
        if (pendingClient.current && next.id !== pendingClient.current) {
          next = { type: 'new', id: pendingClient.current };
          const url = new URL(window.location.href);
          url.searchParams.set('resource', next.id);
          window.history.replaceState(event.state, '', url);
        }
        const retained = drafts.current.get(next.id);
        setDraftClient(next.id);
        setDraft(retained?.fields ?? blankNewVenue);
        setPrevious(retained?.previous);
      }
      setScreen(next);
    };
    window.addEventListener('popstate', pop);
    return () => window.removeEventListener('popstate', pop);
  }, []);
  const home = useCallback(() => {
    setToken(null);
    onTokenConsumed?.();
    navigate({ type: 'home' }, true);
    offerInitialShortcut.current = true;
  }, [navigate, onTokenConsumed]);
  const openAccepted = useCallback((invitation: Invitation) => {
    setToken(null);
    onTokenConsumed?.();
    if (invitation.clubId && (invitation.clubs?.length ?? 1) === 1)
      navigate({ type: 'club', id: invitation.clubId }, true);
    else navigate({ type: 'space', id: invitation.clientId }, true);
  }, [navigate, onTokenConsumed]);
  function directParent(id: string, fallback: 'club' | 'settings'): Screen {
    const trail: string[] = window.history.state?.clientTrail ?? [];
    for (const parent of ['management', 'management-reports', 'settings'] as const) {
      if (trail.at(-1) === screenKey({ type: parent, id })) return { type: parent, id };
    }
    return { type: fallback, id };
  }
  if (revokedClub) {
    const list = () => navigate({ type: 'home' }, true);
    return <Shell title="Доступ к клубу утрачен" back={list} backLabel="Мои заведения">
      <p>Этот клуб больше не входит в ваши рабочие назначения.</p>
      <button type="button" className="ob-button" onClick={list}>Открыть список заведений</button>
    </Shell>;
  }
  if (screen.type === 'invitation' || screen.type === 'manager-invitation')
    return (
      <InvitationScreen
        key={credential + ':' + (token ? 'token' : screen.id)}
        manager={screen.type === 'manager-invitation'}
        reportPending={reportSectionPending}
        command={invitationCommand}
        credential={credential}
        token={token}
        id={screen.id}
        home={home}
        openAccepted={openAccepted}
        resolved={(id) => navigate({ type: screen.type, id }, true)}
        claimed={() => {
          setToken(null);
          onTokenConsumed?.();
        }}
      />
    );
  if (screen.type === 'templates')
    return <ClubTemplates key={credential + ':' + screen.id} credential={credential} clientId={screen.id}
      back={() => {
        const parent=window.history.state?.clientTrail?.at(-1);
        const club=/^club:([1-9]\d*):$/.exec(parent??'');
        goBack(club?{type:'club',id:club[1]}:parent === 'new:' + screen.id + ':'
          ? { type: 'new', id: screen.id } : { type: 'space', id: screen.id });
      }}
      reportDirty={reportDirty} reportPending={reportSectionPending} />;
  if (screen.type === 'network-profile') {
    const parent = window.history.state?.clientTrail?.at(-1);
    const club = typeof parent === 'string' && /^club:([1-9]\d*):$/.exec(parent);
    return <NetworkProfile key={credential + ':' + screen.id} credential={credential} id={screen.id}
      back={() => goBack(club ? { type: 'club', id: club[1] } : { type: 'space', id: screen.id })}
      reportDirty={reportDirty} reportPending={reportSectionPending} />;
  }
  if (screen.type === 'space')
    return (
      <ClientSpace memory={leaders.current}
        returnToClub={(() => {
          const source=/^club:([1-9]\d*):$/.exec(window.history.state?.clientTrail?.at(-1)??'');
          return source?()=>goBack({type:'club',id:source[1]}):undefined;
        })()}
        key={screen.id}
        credential={credential}
        id={screen.id}
        back={() => goBack({ type: 'home' })}
        navigate={navigate}
      />
    );
  if (screen.type === 'new')
    return (
      <NewClub
        key={credential + ':' + screen.id}
        openTemplates={() => navigate({ type: 'templates', id: screen.id })}
        credential={credential}
        clientId={screen.id}
        value={draft}
        onChange={setDraft}
        previous={previous}
        command={createClub}
        back={() => goBack({ type: 'space', id: screen.id })}
        saved={(club) => {
          drafts.current.delete(screen.id);
          setDraft(blankNewVenue);
          setDraftClient('');
          setPrevious(undefined);
          navigate({ type: 'club', id: club.id }, true);
        }}
      />
    );
  if (screen.type === 'application')
    return (
      <ClientApplication
        key={screen.id}
        credential={credential}
        id={screen.id}
        back={(clientId) => goBack(clientId ? { type: 'space', id: clientId } : { type: 'home' })}
        navigate={navigate}
        reportDirty={reportDirty}
      />
    );
  if (screen.type === 'managers' || screen.type === 'invite-manager') {
    const inviting = screen.type === 'invite-manager';
    const receiptId = screen.type === 'managers' ? screen.invitationId : undefined;
    return (
      <ClubManagers initialPanel={managerPanel.current?.club===screen.id?managerPanel.current.panel:undefined}
        key={(inviting || receiptId ? 'manager-invite:' : 'managers:') + screen.id}
        credential={credential}
        id={screen.id}
        inviting={inviting}
        receiptId={receiptId}
        issued={(invitationId) => navigate({ type: 'managers', id: screen.id, invitationId }, true)}
        openInvite={() => navigate({ type: 'invite-manager', id: screen.id })}
        back={() => goBack(inviting || receiptId ? { type: 'managers', id: screen.id } : directParent(screen.id, 'club'))}
        reportDirty={reportDirty}
        reportPending={reportSectionPending}
      />
    );
  }
  if (screen.type === 'deposit-configuration')
    return (
      <ClubDepositSettings
        key={screen.id}
        credential={credential}
        id={screen.id}
        back={() => goBack(directParent(screen.id, 'settings'))}
        reportDirty={reportDirty}
        reportPending={reportSectionPending}
      />
    );
  if (screen.type === 'operational-reports')
    return (
      <ClubOperatingReports
        key={screen.id}
        credential={credential}
        id={screen.id}
        back={() => goBack(directParent(screen.id, 'club'))}
      />
    );
  if (screen.type === 'financial-report-access' || screen.type === 'closed-correction-access')
    return (
      <ClubFinancialReportAccess
        key={screen.type + screen.id}
        corrections={screen.type === 'closed-correction-access'}
        credential={credential}
        id={screen.id}
        back={() => goBack({ type: 'club', id: screen.id })}
        reportPending={reportSectionPending}
      />
    );
  if (screen.type === 'booking-preview')
    return (
      <GuestBookingPreview
        key={screen.id}
        credential={credential}
        id={screen.id}
        back={() => goBack(directParent(screen.id, 'settings'))}
        reportDirty={reportDirty}
      />
    );
  if (screen.type === 'booking-rules')
    return (
      <ClubBookingRules
        key={screen.id}
        credential={credential}
        id={screen.id}
        back={() => goBack(directParent(screen.id, 'settings'))}
        reportDirty={reportDirty}
        reportPending={reportSectionPending}
      />
    );
  if (
    screen.type === 'finance' ||
    screen.type === 'modules' ||
    screen.type === 'team'
  ) {
    const Component =
      screen.type === 'team'
          ? ClubTeam
          : screen.type === 'finance'
            ? ClubFinance
            : ClubModules;
    return (
      <Component
        key={screen.type + ':' + screen.id}
        credential={credential}
        id={screen.id}
        back={() => goBack(directParent(screen.id, screen.type === 'team' ? 'club' : 'settings'))}
        reportDirty={reportDirty}
        reportPending={reportSectionPending}
      />
    );
  }
  if (screen.type === 'calendar')
    return (
      <ClubCalendar
        key={screen.id}
        credential={credential}
        id={screen.id}
        back={() => goBack(directParent(screen.id, 'settings'))}
        reportDirty={reportDirty}
        reportPending={reportSectionPending}
      />
    );
  if (screen.type === 'layout')
    return (
      <ClubLayout
        key={screen.id}
        credential={credential}
        id={screen.id}
        hallId={screen.hallId}
        back={() =>
          goBack(
            screen.hallId
              ? { type: 'layout', id: screen.id }
              : directParent(screen.id, 'settings'),
          )
        }
        openHall={(hallId) =>
          navigate({ type: 'layout', id: screen.id, hallId })
        }
        reportDirty={reportDirty}
        reportPending={reportSectionPending}
      />
    );
  if (
    ['club', 'settings', 'table-conditions', 'management', 'management-reports', 'readiness', 'preparation-choice'].includes(
      screen.type,
    ) &&
    'id' in screen &&
    screen.id
  )
    return (
      <ClubCabinet leaderBack={()=>{
          const previous=/^(club|space):([1-9]\d*):$/.exec(window.history.state?.clientTrail?.at(-1)??'');
          goBack(previous?{type:previous[1]==='space'?'space':'club',id:previous[2]}:{type:'home'});
        }} leaderMemory={leaders.current}
        managers={(panel)=>{managerPanel.current={club:screen.id!,panel};navigate({type:'managers',id:screen.id!})}}
        openOrg={(type,id)=>navigate({type,id})}
        key={screen.type + ':' + screen.id}
        credential={credential}
        sessionEpoch={sessionEpoch}
        id={screen.id}
        mode={
          screen.type === 'settings' || screen.type === 'table-conditions'
            ? screen.type
            : screen.type === 'management' || screen.type === 'management-reports'
              ? screen.type
              : screen.type === 'readiness'
              ? 'readiness'
              : screen.type === 'preparation-choice'
                ? 'choice'
                : 'overview'
        }
        back={(clientId) =>
          goBack(
            screen.type === 'club'
              ? clientId
                ? { type: 'space', id: clientId }
                : { type: 'home' }
              : directParent(screen.id!, 'club'),
          )
        }
        open={(type) => navigate({ type, id: screen.id! })}
        leaveClub={() => goBack({ type: 'home' })}
        openClub={(id) => navigate({ type: 'club', id })}
        editNetwork={(id) => navigate({ type: 'network-profile', id })}
        workspaceMemory={workspaceMemory ?? localWorkspaceMemory.current}
        reportDirty={reportDirty}
        reportPending={reportSectionPending}
      />
    );
  if (screen.type === 'profile')
    return (
      <ClubProfile
        key={screen.id}
        credential={credential}
        id={screen.id}
        home={(clientId) =>
          goBack(clientId ? window.history.state?.clientTrail?.at(-1) === screenKey({ type: 'club', id: screen.id })
            ? { type: 'club', id: screen.id } : directParent(screen.id, 'settings') : { type: 'home' })
        }
        reportDirty={reportDirty}
        reportPending={reportSectionPending}
        openLayout={() => navigate({ type: 'layout', id: screen.id })}
        openFinance={() => navigate({ type: 'finance', id: screen.id })}
        openModules={() => navigate({ type: 'modules', id: screen.id })}
        openTeam={() => navigate({ type: 'team', id: screen.id })}
        openCalendar={() => navigate({ type: 'calendar', id: screen.id })}
        openBookingRules={() =>
          navigate({ type: 'booking-rules', id: screen.id })
        }
        openBookingPreview={() =>
          navigate({ type: 'booking-preview', id: screen.id })
        }
      />
    );
  return (
    <ClientHome
      credential={credential}
      navigate={navigate}
      offerShortcut={offerInitialShortcut.current}
      initialClients={initialClients}
    />
  );
}

function ClientHome({
  credential,
  navigate,
  offerShortcut,
  initialClients,
}: {
  credential: string;
  navigate: (screen: Screen, replace?: boolean) => void;
  offerShortcut: boolean;
  initialClients?: ClientSummary[];
}) {
  const entryContext = offerShortcut ? initialClients : undefined;
  const entryClubs = new Set(entryContext?.flatMap(({ clubs = [] }) => clubs.map(({ id }) => id)));
  const routedAtEntry = entryClubs.size === 1 || (entryClubs.size === 0 && entryContext?.length === 1);
  const remote = useRemote<{ clients: ClientSummary[] }>(
    credential,
    routedAtEntry ? null : '/api/client/context',
  );
  const clients = remote.data?.clients ?? entryContext;
  const operatingClubs = Array.from(new Map(
    clients?.flatMap(({ clubs = [] }) => clubs.map((club) => [club.id, club] as const)),
  ).values());
  const directClub = operatingClubs.length === 1 ? operatingClubs[0].id : undefined;
  const organisation=clients?.length===1?clients[0]:undefined;
  const identity=useRemote<OnboardingContext>(credential,offerShortcut&&organisation&&operatingClubs.length>1&&organisation.businessOwner===undefined?
    '/api/client/clients/'+organisation.id+'/onboarding':null);
  const directSpace = clients?.length === 1 && (operatingClubs.length === 0 || clients[0].businessOwner===true||(identity.data?.id===clients[0].id&&identity.data.businessOwner)) ? clients[0].id : undefined;
  useEffect(() => {
    if (!offerShortcut || savedScreen().type !== 'home') return;
    if (directClub) navigate({ type: 'club', id: directClub }, true);
    else if (directSpace) navigate({ type: 'space', id: directSpace }, true);
  }, [directClub, directSpace, navigate, offerShortcut]);
  if (offerShortcut && (directClub || directSpace || identity.loading || (!clients && !remote.error)))
    return <Shell title="Проверяем доступ к кабинету…" closeAtRoot>{null}</Shell>;
  return (
    <Shell
      title="Мои заведения"
      subtitle="Ваши клиентские пространства и разрешённые заведения."
      closeAtRoot
    >
      <RemoteState {...remote} />
      {clients?.length === 0 && (
        <section className="po-card po-empty">
          <h2>Нет доступных клиентских пространств</h2>
          <p>
            Откройте ссылку на приглашение, чтобы получить доступ.
          </p>
        </section>
      )}
      {operatingClubs.length > 0 && (
        <section aria-label="Доступные клубы" className="cm-actions">
          {operatingClubs.map((club) => (
            <button key={club.id} className="ob-button" onClick={() => navigate({ type: 'club', id: club.id })}>
              {club.name}
            </button>
          ))}
        </section>
      )}
      {clients?.map((client) => (
        <button
          key={client.id}
          className="po-card ob-card ob-row"
          onClick={() => navigate({ type: 'space', id: client.id })}
        >
          <strong>{client.name}</strong>
          <small>
            {client.clubs?.length ? 'Открыть заведения' : 'Клубов пока нет'}
          </small>
        </button>
      ))}
      <button className="ob-button" onClick={remote.refresh}>
        Обновить кабинет
      </button>
      <button type="button" className="ob-button" onClick={() => {
        if (window.confirm('Завершить рабочую сессию?')) {
          void endWorkingSession(credential).catch(() => window.alert('Не удалось завершить сессию. Повторите попытку.'));
        }
      }}>Завершить рабочую сессию</button>
      <p className="po-muted">
        Для повторного входа используйте Mini App или кнопку «Открыть кабинет»
        в меню бота.
      </p>
    </Shell>
  );
}

function InvitationScreen({
  credential,
  token,
  manager,
  id,
  home,
  openAccepted,
  resolved,
  claimed,
  command,
  reportPending,
}: {
  credential: string;
  token: string | null;
  manager: boolean;
  id?: string;
  home: () => void;
  openAccepted: (invitation: Invitation) => void;
  resolved: (id: string) => void;
  claimed: () => void;
  command: ReturnType<typeof useCommand<Invitation>>;
  reportPending: (value: boolean) => void;
}) {
  const [current, setCurrent] = useState<Invitation>();
  const latest = useRef<Invitation>();
  const authority = useRef({ epoch: 0, denied: false });
  const cancel = useRef<() => void>(() => undefined);
  const readError = (error: unknown) => {
    if (!authorityLost(error)) return;
    authority.current = { epoch: authority.current.epoch + 1, denied: true };
    latest.current = undefined;
    setCurrent(undefined);
    cancel.current();
  };
  const base = manager
    ? '/api/client/manager-invitations'
    : '/api/client/invitations';
  const remote = useRemote<Invitation>(
    credential,
    token ? base + '/resolve' : base + '/' + id,
    token ? { token } : undefined,
    {
      onError: readError,
      onSuccess: (received) => {
        if (
          !/^[1-9][0-9]*$/.test(received.id) ||
          !/^[1-9][0-9]*$/.test(received.version) ||
          (id && received.id !== id) ||
          (manager &&
            (received.acceptanceMode !== 'manager' ||
              !isManagerRole(received.role)))
        )
          throw new Error('Invalid invitation response');
        authority.current = {
          epoch: authority.current.epoch + 1,
          denied: false,
        };
        if (
          !latest.current ||
          BigInt(received.version) >= BigInt(latest.current.version)
        ) {
          latest.current = received;
          setCurrent(received);
        }
      },
    },
  );
  cancel.current = remote.cancel;
  useEffect(() => {
    if (authorityLost(command.error)) readError(command.error);
  }, [command.error]);
  useEffect(() => {
    reportPending(command.blocked && !authority.current.denied);
    return () => reportPending(false);
  }, [command.blocked, current, reportPending]);
  useEffect(() => {
    if (remote.data && id !== remote.data.id) resolved(remote.data.id);
  }, [id, remote.data, resolved]);
  useEffect(() => {
    if (current?.status === 'accepted' && (current.acceptanceFlow === 'direct' || current.acceptanceMode === 'direct'))
      openAccepted(current);
  }, [current, openAccepted]);
  const refresh = () => {
    setCurrent(undefined);
    remote.refresh();
  };
  const accept = (result: Invitation, epoch: number) => {
    if (
      authority.current.denied ||
      authority.current.epoch !== epoch ||
      (latest.current &&
        BigInt(result.version) < BigInt(latest.current.version))
    ) {
      remote.refresh();
      return false;
    }
    latest.current = result;
    setCurrent(result);
    if (result.status === 'accepted' && (result.acceptanceFlow === 'direct' || result.acceptanceMode === 'direct'))
      openAccepted(result);
    else claimed();
    return true;
  };
  const invitation = current;
  const staff = invitation?.acceptanceMode === 'staff';
  const direct = invitation?.acceptanceFlow === 'direct' || invitation?.acceptanceMode === 'direct';
  const renew =
    !direct && manager &&
    invitation?.status === 'claimed' &&
    invitation.availableActions.includes('claim');
  const claim = () => {
    if (!invitation) return;
    const epoch = authority.current.epoch;
    command.run(
      base + '/' + invitation.id + '/claim',
      { ...(token ? { token } : {}), expectedVersion: invitation.version },
      (result) => accept(result, epoch),
    );
  };
  return (
    <Shell
      title={
        manager
          ? invitation?.role === 'CLUB_MANAGER' || invitation?.role === 'NETWORK_MANAGER'
            ? 'Приглашение управляющего'
            : 'Приглашение в команду'
          : staff
            ? 'Приглашение в команду'
            : 'Приглашение клиента'
      }
      back={() => {
        if (!command.blocked || authority.current.denied) home();
      }}
      backDisabled={command.blocked && !authority.current.denied}
    >
      <RemoteState {...remote} />
      {invitation && (
        <>
          <section className="po-card ob-card">
            <h2>{invitation.clientName}</h2>
            <p>{invitationLabels[invitation.status]}</p>
            <p>Роль: {invitationRole(invitation)}</p>
            {invitation.positionTitle && <p>Должность · {invitation.positionTitle}</p>}
            <p>Заведения: {invitationScope(invitation)}</p>
            {invitation.role && ['FLOOR_MANAGER', 'ENTRANCE_MANAGER', 'FINANCE_MANAGER'].includes(invitation.role) &&
              <details className="ma-invited" open={invitation.role !== 'FLOOR_MANAGER'}>
                <summary>Полномочия в приглашении</summary>
                {invitation.status === 'accepted' && <p>Здесь указан состав приглашения на момент выдачи.</p>}
                <p>Карточка клуба</p>
                {invitation.permissions?.filter(code => Object.hasOwn(managerActions, code)).map(code =>
                  <p key={code}>{managerActions[code]}</p>)}
                <IncludedActions actions={invitation.permissions ?? []} />
              </details>}
            <p className="po-muted">
              Принять до{' '}
              {new Date(invitation.expiresAt).toLocaleString('ru-RU')}
            </p>
          </section>
          {invitation.status === 'issued' && invitation.availableActions.includes('claim') && token && (
            <>
              <p>
                {direct
                  ? 'Примите приглашение, чтобы открыть свой кабинет.'
                  : 'Это прежнее приглашение. После принятия потребуется подтверждение отправителя.'}
              </p>
              <button
                className="po-primary"
                disabled={
                  command.blocked || remote.loading || remote.revalidating
                }
                onClick={claim}
              >
                {command.saving ? 'Принимаем…' : 'Принять приглашение'}
              </button>
            </>
          )}
          {invitation.status === 'claimed' && (
            <section className="po-card ob-card">
              <h2>
                {manager
                  ? 'Ожидаем подтверждения назначения'
                  : staff
                    ? 'Ожидаем подтверждение владельца клуба'
                    : 'Ожидаем подтверждение платформы'}
              </h2>
              {renew ? (
                <>
                  <p>
                    Срок кода истёк. Подтвердите аккаунт ещё раз и отправьте
                    новый код пригласившему вас человеку.
                  </p>
                  <button
                    className="po-primary"
                    disabled={
                      command.blocked || remote.loading || remote.revalidating
                    }
                    onClick={claim}
                  >
                    Обновить подтверждение
                  </button>
                </>
              ) : (
                invitation.verificationCode && (
                  <>
                    <p>
                      Сообщите этот одноразовый код отправителю в исходном
                      личном чате.
                    </p>
                    <p className="ob-code">{invitation.verificationCode}</p>
                    <p className="po-muted">
                      Код нужен для сверки человека. Сам по себе он не
                      предоставляет доступ.
                    </p>
                  </>
                )
              )}
              {staff && (
                <p>
                  Клубные разрешения пока не выданы. После подтверждения
                  откройте Mini App заново или обновите статус.
                </p>
              )}
            </section>
          )}
          {invitation.status === 'accepted' && (
            <button className="po-primary" onClick={() => openAccepted(invitation)}>
              Открыть кабинет
            </button>
          )}
          {['revoked', 'expired'].includes(invitation.status) && (
            <p className="po-notice">
              Обратитесь к отправителю за новым приглашением.
            </p>
          )}
          <button
            className="ob-button"
            disabled={command.saving}
            onClick={refresh}
          >
            Обновить статус
          </button>
        </>
      )}
      <CommandState
        command={{
          ...command,
          retry: () => {
            const epoch = authority.current.epoch;
            command.retryWith((result) => accept(result, epoch));
          },
        }}
        refresh={command.unknown ? undefined : refresh}
      />
    </Shell>
  );
}

function ClientSpace({memory,returnToClub,
  credential,
  id,
  back,
  navigate,
}: {
  credential: string;
  id: string;
  back: () => void;
  memory:LeaderMemory;
  returnToClub?:()=>void;
  navigate: (screen: Screen) => void;
}) {
  const remote = useRemote<OnboardingContext>(
    credential,
    '/api/client/clients/' + id + '/onboarding',
  );
  const org=remote.data;
  if(org?.businessOwner&&org.id===id)return <LeaderDesk org={org} returnToClub={returnToClub} credential={credential}
    exit={()=>{if(window.confirm('Завершить рабочую сессию?'))void endWorkingSession(credential).catch(()=>window.alert('Не удалось завершить сессию. Повторите попытку.'))}}
    memory={memory} back={back} openClub={club=>navigate({type:'club',id:club})}
    openOrg={type=>navigate({type,id})}
    applications={org.permissions.includes('client.application.manage')&&
     <ApplicationList credential={credential} path={'/api/client/clients/'+id+'/applications/search'}
       open={app=>navigate({type:'application',id:app.id})}/>}/>;
  return (
    <Shell
      title={remote.data?.name ?? 'Клиентское пространство'}
      subtitle={
        remote.data?.businessOwner
          ? 'Кабинет владельца бизнеса'
          : 'Организация · клиентское пространство'
      }
      back={back}
    >
      <RemoteState {...remote} />
      {remote.data && (
        <>
          {remote.data.businessOwner && remote.data.nameVersion && remote.data.id === id && (
            <button className="ob-button" onClick={() => navigate({ type: 'network-profile', id })}>
              Изменить название сети
            </button>
          )}
          {remote.data.businessOwner && remote.data.id === id && (
            <button className="ob-button" onClick={() => navigate({ type: 'templates', id })}>
              Шаблоны заведений
            </button>
          )}
          {remote.data.businessOwnerRequired &&
            !remote.data.businessOwner &&
            remote.data.permissions.includes('client.application.manage') && (
              <p className="po-notice">
                Для создания нового заведения владелец платформы должен
                подтвердить владельца бизнеса.
              </p>
            )}
          {remote.data.showClubLimit !== false && (
            <section className="po-card ob-card">
              <p>
                Разрешено всего: {remote.data.allowedClubs ?? 'не настроено'}
              </p>
              <p>
                Создано: {remote.data.createdClubs ?? remote.data.clubs.length}
              </p>
              <p>Можно добавить: {remote.data.availableClubs ?? 0}</p>
              {remote.data.allowedClubs == null && (
                <p>
                  Для нового заведения владелец платформы должен установить
                  лимит. Существующие заведения доступны.
                </p>
              )}
              {remote.data.allowedClubs != null &&
                remote.data.availableClubs === 0 && (
                  <p>
                    Для дополнительного заведения согласуйте увеличение лимита с
                    владельцем платформы.
                  </p>
                )}
            </section>
          )}
          <section className="ob-section">
            <h2>Мои заведения</h2>
            {remote.data.clubs.length === 0 && (
              <p className="po-card ob-card">Клубов пока нет</p>
            )}
            {remote.data.clubs.map((club) => (
              <button
                key={club.id}
                className="po-card ob-card ob-row"
                onClick={() => navigate({ type: 'club', id: club.id })}
              >
                <strong>{club.name}</strong>
                <small>Открыть клуб</small>
              </button>
            ))}
          </section>
          {remote.data.canCreate === true && (
            <button
              className="po-primary"
              disabled={!remote.data.availableClubs}
              onClick={() => navigate({ type: 'new', id })}
            >
              Создать заведение
            </button>
          )}
          {remote.data.permissions.includes('client.application.manage') && (
            <ApplicationList
              credential={credential}
              path={'/api/client/clients/' + id + '/applications/search'}
              open={(app) => navigate({ type: 'application', id: app.id })}
            />
          )}
        </>
      )}
    </Shell>
  );
}

export function ApplicationList({
  credential,
  path,
  open,
  owner = false,
}: {
  credential: string;
  path: string;
  open: (application: ClubApplication) => void;
  owner?: boolean;
}) {
  const [cursor, setCursor] = useState<string>();
  const remote = useRemote<Page<ClubApplication>>(credential, path, {
    limit: 50,
    ...(cursor ? { cursor } : {}),
  });
  return (
    <section className="ob-section">
      <h2>{owner ? 'История заявок' : 'Сохранённые заявки'}</h2>
      <RemoteState {...remote} />
      {remote.data?.items.length === 0 && (
        <p className="po-card ob-card">Заявок пока нет</p>
      )}
      {remote.data?.items.map((application) => (
        <button
          className="po-card ob-card ob-row"
          key={application.id}
          onClick={() => open(application)}
        >
          <strong>{application.venueName || 'Черновик без названия'}</strong>
          <small>
            {applicationLabels[application.status]} · {application.clientName}
          </small>
        </button>
      ))}
      {cursor && (
        <button className="ob-button" onClick={() => setCursor(undefined)}>
          В начало списка
        </button>
      )}
      {remote.data?.nextCursor && (
        <button
          className="ob-button"
          onClick={() => setCursor(remote.data?.nextCursor ?? undefined)}
        >
          Следующая страница
        </button>
      )}
    </section>
  );
}

function ClientApplication({
  credential,
  id,
  back,
  navigate,
}: {
  credential: string;
  id: string;
  back: (clientId?: string) => void;
  navigate: (screen: Screen) => void;
  reportDirty: (dirty: boolean) => void;
}) {
  const remote = useRemote<ClubApplication>(
    credential,
    '/api/client/applications/' + id,
  );
  return (
    <Shell title="Сохранённая заявка" back={() => back(remote.data?.clientId)}>
      <RemoteState {...remote} />
      {remote.data && (
        <>
          <ApplicationSummary application={remote.data} />
          <p className="po-notice">
            Заявка сохранена как история. Подтверждённый владелец бизнеса может
            использовать её данные для создания заведения в пределах лимита.
          </p>
          {remote.data.createdClubId &&
          remote.data.availableActions.includes('openClub') ? (
            <button
              className="po-primary"
              onClick={() =>
                navigate({ type: 'club', id: remote.data!.createdClubId! })
              }
            >
              Открыть клуб
            </button>
          ) : !remote.data.createdClubId ? (
            <CreateFromApplication credential={credential} application={remote.data} navigate={navigate} />
          ) : null}
        </>
      )}
    </Shell>
  );
}


function CreateFromApplication({
  credential,
  application,
  navigate,
}: {
  credential: string;
  application: ClubApplication;
  navigate: (screen: Screen) => void;
}) {
  const context = useRemote<OnboardingContext>(
    credential, '/api/client/clients/' + application.clientId + '/onboarding',
  );
  if (!context.data) return <RemoteState {...context} />;
  if (context.data.canCreate !== true) return null;
  return (
    <button className="po-primary" onClick={() => navigate({ type: 'new', id: application.clientId, previous: application })}>
      Использовать данные для создания
    </button>
  );
}
