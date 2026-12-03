import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, CheckCircle2, FlaskConical, Home as HomeIcon, MapPin, MessageCircle, Music2, Award, UserRound } from 'lucide-react';
import { depositTotal } from '../../shared/bookingDeposit';
import WorkingModeSwitch from '../../app/WorkingModeSwitch';
import { useTelegram } from '../../app/providers/TelegramProvider';
import { useInitData } from '../auth/hooks/useInitData';
import { Checkout, DepositCondition, commandError, loadDraft, saveDraft, WaitingNotice, type CheckoutDetails, type Draft } from './GuestCheckout';
import { dates, distinctDate, money, nightHours, time } from './guest-format';
import { ClubAddress, ClubNights, GuestCalendar } from './GuestCalendar';
import { GuestFloor } from './GuestFloor';
import {
  publishedNight, publishedShowcase, ShowcaseClubDescription, ShowcaseClubHeading, ShowcaseNightDetails, ShowcasePhotos, ShowcasePicture,
  type ShowcaseMedia,
} from './GuestShowcaseMedia';
import { GuestQuestions } from './GuestQuestions';
import { GuestMusic } from './GuestMusic';
import { GuestInvitations, guestInvitationRoot, type GuestInvitationCard } from './GuestInvitations';
import { GuestLoyalty, GuestVisits } from './GuestVisits';
import { errorCode, errorStatus, guestApi, guestError, guestRoot, type Booking, type Floor, type GuestDirectory, type Hold, type Home } from './guest-api';
import './guest-cabinet.css';

type Theme = 'auto' | 'light' | 'dark';
const emptyCheckout: CheckoutDetails = { phone: '' };
const id = '[1-9][0-9]{0,18}';
const uuid = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const launchPattern = new RegExp(`^gc_(${id})(?:_(n|b|q)_([0-9a-f-]+))?$`);
const networkLaunchPattern = new RegExp(`^gn_(${id})$`);
const clubIdPattern = new RegExp(`^${id}$`);
const invitationLaunchPattern = new RegExp(`^gc_(${id})_i_([0-9a-f]{32})$`);
const routePattern = new RegExp(`^(?:home|calendar|bookings|profile|music|visits|loyalty|invitations|q|[enq]/${id}|(?:b|confirmed)/${uuid})$`);

function guestLaunch(start?: string): { club?: string; route?: string; token?: string; network?: string } {
  const network = start?.match(networkLaunchPattern);
  if (network) return { network: network[1] };
  const invitation = start?.match(invitationLaunchPattern);
  if (invitation) return { club: invitation[1], route: 'invitations', token: invitation[2] };
  const match = start?.match(launchPattern);
  if (!match) return {};
  return { club: match[1], route: match[2] ? `${match[2]}/${match[3]}` : 'home' };
}

export default function GuestCabinet({ start, onOwner }: { start?: string; onOwner: () => void }) {
  const { initData, refreshEpoch = 0 } = useInitData();
  if (!initData) return <main className="gc-shell"><p role="status">Откройте гостевой кабинет из Telegram.</p></main>;
  return <GuestAccess key={initData} credential={initData} epoch={refreshEpoch} start={start} onOwner={onOwner} />;
}

function GuestAccess({ credential, epoch, start, onOwner }: { credential: string; epoch: number; start?: string; onOwner: () => void }) {
  const launch = guestLaunch(start);
  const [selection, setSelection] = useState(() => {
    const query = new URLSearchParams(location.search);
    const saved = query.get('guestClub');
    if (query.get('guestDirectory') === '1') return { overridden: true, generation: 0 };
    if (saved && clubIdPattern.test(saved)) return { club: saved, overridden: true, generation: 0 };
    return { club: launch.club ?? query.get('club') ?? undefined, overridden: false, generation: 0 };
  });
  const request = useMemo(() => guestApi(credential), [credential]);
  const [directory, setDirectory] = useState<{ data: GuestDirectory; epoch: number }>();
  const [directoryError, setDirectoryError] = useState('');
  const [snapshot, setSnapshot] = useState<{ home: Home; epoch: number; club: string; generation: number }>();
  const [error, setError] = useState('');
  const [ownerEpoch, setOwnerEpoch] = useState<number>();
  const owner = ownerEpoch === epoch;
  const [attempt, retry] = useState(0);
  const clubs = directory?.epoch === epoch ? directory.data.clubs : undefined;
  const singleClub = clubs?.length === 1 ? clubs[0].id : undefined;
  const chosenClub = !launch.network || clubs?.some(({ id }) => id === selection.club) ? selection.club : undefined;
  const club = chosenClub ?? singleClub;
  const generation = selection.generation;
  const current = useRef({ club, epoch, generation });
  current.current = { club, epoch, generation };
  const acceptsResult = useCallback(() => current.current.epoch === epoch && current.current.club === club &&
    current.current.generation === generation, [club, epoch, generation]);
  const url = club ? `${guestRoot}?club=${encodeURIComponent(club)}` : undefined;
  const refresh = useCallback(async () => {
    if (!club || !url || !acceptsResult()) return;
    const home = await request<Home>(url);
    if (acceptsResult()) setSnapshot({ home, epoch, club, generation });
  }, [request, url, club, epoch, generation, acceptsResult]);

  useEffect(() => {
    const controller = new AbortController();
    setDirectoryError('');
    const endpoint = `${guestRoot}/entry` + (launch.network ? `?network=${launch.network}` : '');
    void request<GuestDirectory>(endpoint, { signal: controller.signal }).then(
      (data) => { if (!controller.signal.aborted) setDirectory({ data, epoch }); },
      (reason) => { if (!controller.signal.aborted) { setDirectory(undefined); setDirectoryError(guestError(reason)); } },
    );
    void request<{ platformOwner: boolean }>('/api/platform/access', { signal: controller.signal }).then(
      (access) => { if (!controller.signal.aborted) setOwnerEpoch(access.platformOwner ? epoch : undefined); },
      () => { if (!controller.signal.aborted) setOwnerEpoch(undefined); },
    );
    return () => controller.abort();
  }, [attempt, epoch, launch.network, request]);

  useEffect(() => {
    if (!club || !url) return;
    const controller = new AbortController();
    setError('');
    void request<Home>(url, { signal: controller.signal }).then(
      (home) => { if (!controller.signal.aborted && acceptsResult()) setSnapshot({ home, epoch, club, generation }); },
      (reason) => { if (!controller.signal.aborted && acceptsResult()) { setSnapshot(undefined); setError(guestError(reason)); } },
    );
    return () => controller.abort();
  }, [attempt, club, epoch, generation, request, url, acceptsResult]);

  function chooseClub(next?: string) {
    const address = new URL(location.href);
    address.searchParams.delete('ticket');
    address.searchParams.delete('guestClub');
    address.searchParams.delete('guestDirectory');
    address.searchParams.set(next ? 'guestClub' : 'guestDirectory', next ?? '1');
    // Preserve the Telegram fragment when it still holds launch data.
    if (routePattern.test(address.hash.slice(1))) address.hash = '';
    history.replaceState(null, '', address);
    setError('');
    const nextGeneration = current.current.generation + 1;
    current.current = { club: next, epoch, generation: nextGeneration };
    setSnapshot(undefined);
    setSelection({ club: next, overridden: true, generation: nextGeneration });
    window.scrollTo(0, 0);
  }

  const changeClub = clubs?.some(({ id }) => id !== club) ? () => chooseClub() : undefined;
  if (club && snapshot?.epoch === epoch && snapshot.club === club && snapshot.generation === generation) return <GuestSession
    key={club} credential={credential} request={request} home={snapshot.home}
    initialRoute={selection.overridden ? undefined : launch.route}
    invitationToken={selection.overridden ? undefined : launch.token} refresh={refresh}
    owner={owner ? onOwner : undefined} changeClub={changeClub}
  />;
  const failure = club ? error : directoryError;
  return <main className="gc-shell" lang="ru">
    <header className="gc-header"><h1>{club ? 'Гостевой кабинет' : launch.network ? 'Клубы сети' : 'Клубы'}</h1></header>
    {failure ? <><p role="alert">{failure}</p><button className="gc-link" onClick={() => retry((value) => value + 1)}>Повторить</button></>
      : !club && clubs ? (clubs.length ? <section aria-label="Опубликованные клубы">
        {clubs.map((item) => <button key={item.id} className="gc-row" onClick={() => chooseClub(item.id)}>
          <strong>{item.name}</strong>{item.address && <span>{item.address}</span>}
        </button>)}
      </section> : <p role="status">Пока нет доступных клубов.</p>) : <p role="status">Загружаем гостевой кабинет…</p>}
    {club && failure && changeClub && <button className="gc-link" onClick={() => chooseClub()}>К клубам</button>}
    {owner && <WorkingModeSwitch current="guest" change={onOwner} />}
  </main>;
}

function initialRoute(value?: string) {
  const hash = location.hash.slice(1).split('?')[0];
  if (routePattern.test(hash)) return hash;
  const ticket = new URLSearchParams(location.search).get('ticket');
  if (ticket && routePattern.test('q/' + ticket)) return 'q/' + ticket;
  return value && routePattern.test(value) ? value : 'home';
}

export function GuestSession({
  credential, request, home, initialRoute: first, invitationToken, refresh, owner, changeClub, showcase,
}: {
  credential: string;
  request: ReturnType<typeof guestApi>;
  home: Home;
  initialRoute?: string;
  invitationToken?: string;
  refresh: () => Promise<void>;
  owner?: () => void;
  changeClub?: () => void;
  showcase?: ShowcaseMedia;
}) {
  const webApp = useTelegram();
  const storageKey = `clubs.guest.${home.clubId}.${home.guestId}`;
  const draftKey = storageKey + '.checkout';
  const [draft, setDraft] = useState(() => loadDraft(draftKey));
  const [route, setRoute] = useState(() => initialRoute(first));
  const [pendingInvitationToken, setPendingInvitationToken] = useState(invitationToken);
  const [theme, setTheme] = useState<Theme>(() => savedTheme(storageKey));
  const [floor, setFloor] = useState<Floor>();
  const tables = useRef<HTMLDivElement>(null);
  const [revision, reloadFloor] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [invitationUntil, setInvitationUntil] = useState(0);
  const [keyboard, setKeyboard] = useState(false);
  const [cancel, setCancel] = useState(false);
  const [contact, setContact] = useState<{ from: string; context: string }>();
  const [checkoutDetails, setCheckoutDetails] = useState<{ key: string; value: CheckoutDetails }>();
  const lock = useRef(false);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const root = `${guestRoot}/clubs/${home.clubId}`;
  const [page, selected] = route.split('/');
  const media = useMemo(() => showcase ?? publishedShowcase(home, credential), [showcase, home, credential]);
  const isCheckout = Boolean(draft && page === 'n' && draft.nightId === selected);
  const booking = home.bookings.find((item) => item.id === selected);

  const save = useCallback((next: Draft | null) => {
    if (!active.current) return;
    saveDraft(draftKey, next);
    setDraft(next);
    if (!next) setCheckoutDetails(undefined);
  }, [draftKey]);

  const go = useCallback((next: string) => {
    if (!active.current) return;
    setCancel(false);
    setError('');
    if (next.startsWith('e/')) setFloor(undefined);
    if (next !== 'q' && !next.startsWith('q/')) setContact(undefined);
    if (next !== 'invitations') setPendingInvitationToken(undefined);
    setRoute(next);
    history.replaceState(null, '', '#' + next);
    window.scrollTo(0, 0);
  }, []);

  const back = useCallback(() => {
    if (page === 'b' || page === 'confirmed') go('bookings');
    else if (page === 'n' || page === 'e') go('calendar');
    else if (page === 'loyalty' || page === 'visits') go('profile');
    else if (page === 'q' && selected) go('q');
    else if (page === 'q' && contact) go(contact.from);
    else if (page === 'home' && changeClub) changeClub();
    else go('home');
  }, [changeClub, contact, go, page, selected]);

  function contactClub(context: string) {
    setContact({ from: route, context });
    go('q');
  }

  useEffect(() => {
    const hash = () => {
      const next = initialRoute(first);
      if (next.startsWith('e/')) setFloor(undefined);
      setError('');
      setCancel(false);
      setRoute(next);
    };
    window.addEventListener('hashchange', hash);
    return () => window.removeEventListener('hashchange', hash);
  }, [first]);

  useEffect(() => {
    if (!(page === 'home' && changeClub) && !['calendar', 'e', 'n', 'b', 'confirmed', 'q', 'loyalty', 'visits', 'invitations'].includes(page)) return;
    webApp.BackButton?.show();
    webApp.BackButton?.onClick(back);
    return () => { webApp.BackButton?.offClick(back); webApp.BackButton?.hide(); };
  }, [webApp, page, back, changeClub]);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    let tallest = viewport.height;
    const resize = () => {
      tallest = Math.max(tallest, viewport.height);
      const editable = document.activeElement?.matches('input:not([type="checkbox"]), textarea, select');
      setKeyboard(Boolean(editable && viewport.scale === 1 && tallest - viewport.height > 120));
    };
    viewport.addEventListener('resize', resize);
    return () => viewport.removeEventListener('resize', resize);
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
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
  }, [home.clubId, page, request]);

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
    if ((page !== 'n' && page !== 'e') || isCheckout) return;
    const controller = new AbortController();
    setFloor((current) => current?.night.id === selected ? current : undefined);
    void request<Floor>(`${root}/nights/${selected}`, { signal: controller.signal }).then(
      (value) => { if (!controller.signal.aborted) setFloor(value); },
      (reason) => { if (!controller.signal.aborted) setError(guestError(reason)); },
    );
    return () => controller.abort();
  }, [isCheckout, page, request, revision, root, selected]);

  async function run(action: () => Promise<void>) {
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

  async function hold(next: Draft) {
    save(next);
    try {
      const result = await request<Hold>(root + '/holds', {
        method: 'POST', key: next.holdKey, data: { nightId: next.nightId, tableId: next.table.id },
      });
      setNow(Date.now());
      save({ ...next, hold: result });
    } catch (reason) {
      if ([400, 403, 404, 409].includes(errorStatus(reason) ?? 0)) { save(null); reloadFloor((value) => value + 1); }
      throw reason;
    }
  }

  async function finishBooking(result: Booking) {
    if (!active.current) return;
    await refresh();
    if (!active.current) return;
    save(null);
    go((result.status === 'BOOKED' ? 'confirmed/' : 'b/') + result.id);
  }

  async function confirm(arrival: string, phone: string) {
    if (!draft?.hold?.depositRule) return;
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
        if (['deposit_changed', 'capacity_exceeded'].includes(errorCode(reason) ?? '')) {
          await hold({ ...current, uncertain: false });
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

  function release() {
    if (!draft) return;
    void run(async () => {
      // Recover a lost HOLD response using the original key before abandoning it.
      let current = draft.hold;
      if (!current) {
        try {
          current = await request<Hold>(root + '/holds', {
            method: 'POST', key: draft.holdKey, data: { nightId: draft.nightId, tableId: draft.table.id },
          });
        } catch (reason) {
          if (![400, 404, 409].includes(errorStatus(reason) ?? 0)) throw reason;
        }
      }
      if (current) await request(root + '/holds/' + current.id + '/release', { method: 'POST' });
      save(null);
      reloadFloor((value) => value + 1);
    });
  }

  const isUpcoming = (item: Booking) => item.upcoming && Date.parse(item.endsAt) > now;
  const upcoming = home.bookings.filter(isUpcoming).sort((a, b) => Date.parse(a.arrivalAt ?? a.startsAt) - Date.parse(b.arrivalAt ?? b.startsAt));
  const remaining = draft?.hold ? Math.max(0, Math.ceil((Date.parse(draft.hold.expiresAt) - now) / 1000)) : null;
  const activeDraft = draft && (remaining == null || remaining > 0 || draft.uncertain) ? draft : null;
  const resume = activeDraft && <section className="gc-card gc-resume">
    <h2>Активное оформление</h2>
    <p>Стол № {activeDraft.table.tableNumber}{remaining != null && remaining > 0
      && ` · осталось ${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`}</p>
    <button className="gc-primary" onClick={() => go('n/' + activeDraft.nightId)}>Продолжить оформление</button>
  </section>;
  const description = home.description?.trim();
  const photos = media?.photos;
  const floorReady = floor?.night.id === selected ? floor : undefined;
  const nightShowcase = !floorReady ? undefined : showcase
    ? showcase.nights[floorReady.night.id]
    : publishedNight(floorReady.night, { clubId: home.clubId, credential });
  const poster = nightShowcase?.poster;
  const homeTab = ['home', 'calendar', 'e', 'n', 'q', 'invitations'].includes(page);
  const openNight = (nightId: string) => go('n/' + nightId);
  const openDetails = (nightId: string) => {
    const hasTitle = home.nights.find(({ id }) => id === nightId)?.title?.trim();
    if (!showcase && (hasTitle || media?.nights[nightId])) go('e/' + nightId);
    else openNight(nightId);
  };
  const eventDetails = page === 'e' || Boolean(showcase && page === 'n');
  const pageTitles: Record<string, string> = {
    profile: 'Профиль', bookings: 'Мои брони', calendar: 'Календарь', music: 'Музыка',
    invitations: 'Приглашения', visits: 'Мои ночи', loyalty: 'Лояльность и достижения',
  };
  const title = pageTitles[page] ?? (
    page === 'q' ? (selected ? 'Обращение' : 'Вопросы клубу') :
    page === 'e' ? 'Подробности ночи' : page === 'n' ? (isCheckout ? 'Оформление' : 'Выбор стола') : home.name);
  const enhancedHome = page === 'home' && media;
  const liveHome = enhancedHome && !showcase;
  const hasPriorityCard = activeDraft || upcoming.length > 0;
  const homeClass = `${enhancedHome ? ' gs-home' : ''}${liveHome ? ' gs-live-home' : ''}${liveHome && hasPriorityCard ? ' gs-home-priority' : ''}`;
  return <main className={`gc-shell${homeClass}`}
    lang="ru" data-theme={theme} data-keyboard={keyboard}>
    {showcase && <div className="gs-demo-label"><FlaskConical aria-hidden="true" />Демо-витрина · вымышленные данные</div>}
    {owner && <WorkingModeSwitch current="guest" change={owner} />}
    {page !== 'b' && page !== 'confirmed' && !isCheckout && !(eventDetails && floorReady) && <header className="gc-header">
      {media && page === 'home' ? <ShowcaseClubHeading title={title} caption={showcase ? 'Ночной клуб' : undefined}
        logo={media.logo && <ShowcasePicture key={media.logo.src} image={{ ...media.logo, alt: '' }} className="gs-logo" />}
      /> : <h1>{title}</h1>}
      {page === 'home' && changeClub && <button className="gc-link" onClick={changeClub}>К клубам</button>}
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
    {page === 'home' && <>
      {resume}
      {upcoming[0] && <section className="gc-home-booking">
        <h2>Ближайшая бронь</h2>
        <BookingRow booking={upcoming[0]} open={() => go('b/' + upcoming[0].id)} />
      </section>}
      {media?.cover && <ShowcasePicture key={media.cover.src} image={media.cover} className="gs-cover" />}
      <ClubNights nights={home.nights} reserve={openNight} open={openDetails} calendar={() => go('calendar')} artwork={media?.nights}
        invitations={invitationUntil > now ? () => go('invitations') : undefined} contact={() => go('q')} hasDraft={Boolean(activeDraft)} />
      {photos && photos.length > 0 && <ShowcasePhotos photos={photos} />}
    </>}
    {page === 'calendar' && <GuestCalendar nights={home.nights} open={openDetails} back={back} artwork={media?.nights} />}
    {(page === 'n' || page === 'e') && <>
      {!isCheckout && <div><button className="gc-back" onClick={back}><ChevronLeft aria-hidden="true" />{showcase ? 'К ночам клуба' : 'К календарю'}</button></div>}
      {eventDetails && !isCheckout && floorReady && <ShowcaseNightDetails night={floorReady.night}
        title={floorReady.night.title ?? ''} summary={nightShowcase?.summary} secondary={Boolean(activeDraft)}
        label={page === 'e' ? 'Выбрать стол' : 'К выбору стола'}
        reserve={() => {
          if (page === 'e') { openNight(floorReady.night.id); return; }
          tables.current?.focus({ preventScroll: true });
          tables.current?.scrollIntoView({ block: 'start' });
        }}
        poster={poster && <ShowcasePicture key={poster.src} image={poster} className="gs-poster" />}
      />}
      {isCheckout && draft && <Checkout key={draft.holdKey} draft={draft} save={save} now={now} busy={busy} clubName={home.name}
        details={checkoutDetails?.key === draft.holdKey ? checkoutDetails.value : emptyCheckout}
        setDetails={(value) => setCheckoutDetails({ key: draft.holdKey, value })}
        onHold={() => void run(() => hold(draft))} onConfirm={(arrival, phone) => void confirm(arrival, phone)}
        onRecover={recover} onRelease={release} contact={() => contactClub(
          `Оформление стола № ${draft.table.tableNumber}${draft.hold ? ' · ' + nightHours(draft.hold.night) : ''}${draft.guests > 0 ? ' · гостей: ' + draft.guests : ''}`
        )} />}
      {floorReady && page === 'n'
        ? <div ref={tables} hidden={isCheckout} className={showcase ? 'gs-tables' : undefined} tabIndex={showcase ? -1 : undefined}>
          <GuestFloor key={selected} floor={floorReady} root={root} credential={credential} busy={busy}
            showNightHeading={!showcase} onSelect={(table) => {
          if (activeDraft) { go('n/' + activeDraft.nightId); return; }
          setCheckoutDetails(undefined);
          const next: Draft = { nightId: floorReady.night.id, table, holdKey: crypto.randomUUID(), confirmKey: crypto.randomUUID(), guests: 0, time: '', instant: '', uncertain: false };
          void run(() => hold(next));
        }} /></div>
        : !floorReady && !isCheckout && (error
          ? <button onClick={() => { setError(''); reloadFloor((value) => value + 1); }}>Обновить</button>
          : <p role="status">Загружаем столы…</p>)}
    </>}
    {page === 'confirmed' && <section className="gc-card gc-confirmation" aria-labelledby="gc-confirmation-title">
      {booking?.status === 'BOOKED' ? <>
        <CheckCircle2 className="gc-confirmation-icon" aria-hidden="true" />
        <h1 id="gc-confirmation-title">Бронь подтверждена</h1>
        <p>{home.name} · стол № {booking.tableNumber}</p>
        <p className="gc-muted">{nightHours(booking)}</p>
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
    {page === 'music' && <GuestMusic clubId={home.clubId} credential={credential} request={request} />}
    {page === 'invitations' && <>
      <div><button className="gc-back" onClick={back}><ChevronLeft aria-hidden="true" />На главную</button></div>
      <GuestInvitations clubId={home.clubId} credential={credential} token={pendingInvitationToken} />
    </>}
    {['visits', 'loyalty'].includes(page) && <>
      <div><button className="gc-back" onClick={back}><ChevronLeft aria-hidden="true" />К профилю</button></div>
      {page === 'visits' ? <GuestVisits root={root} request={request} /> : home.loyaltyAvailable
        ? <GuestLoyalty root={root} request={request} />
        : <section className="gc-card"><p>Программа клуба пока недоступна.</p></section>}
    </>}
    {page === 'q' && <GuestQuestions key={route} request={request} club={home.clubId} zone={home.timezone}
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
          try { localStorage.setItem(storageKey + '.theme', value); } catch { /* Current session still applies the theme. */ }
        }}><option value="auto">Как в Telegram</option><option value="light">Светлая</option><option value="dark">Тёмная</option></select>
      </label>
      <div className="gc-profile-actions">
        <button className="gc-contact-home" onClick={() => go('visits')}><CalendarDays aria-hidden="true" />Мои ночи<ChevronRight aria-hidden="true" /></button>
        {home.loyaltyAvailable && <button className="gc-contact-home" onClick={() => go('loyalty')}><Award aria-hidden="true" />Лояльность и достижения<ChevronRight aria-hidden="true" /></button>}
        <button className="gc-contact-home" onClick={() => go('q')}><MessageCircle aria-hidden="true" />Мои обращения<ChevronRight aria-hidden="true" /></button>
      </div>
    </section>}
    <nav className="gc-nav" aria-label="Разделы гостевого кабинета">
      <button aria-current={homeTab ? 'page' : undefined} onClick={() => go('home')}><HomeIcon />Главная</button>
      <button aria-current={['bookings', 'b', 'confirmed'].includes(page) ? 'page' : undefined} onClick={() => go('bookings')}><CalendarDays />Мои брони</button>
      <button aria-current={page === 'music' ? 'page' : undefined} onClick={() => go('music')}><Music2 />Музыка</button>
      <button aria-current={['profile', 'visits', 'loyalty'].includes(page) ? 'page' : undefined} onClick={() => go('profile')}><UserRound />Профиль</button>
    </nav>
  </main>;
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
    {booking.entryStatus && <p className="gc-entry-copy">{booking.entryStatus === 'DENIED' ? 'Вход не подтверждён' : 'Приход отмечен'}</p>}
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
