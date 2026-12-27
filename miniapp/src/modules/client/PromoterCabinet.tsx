import { useCallback, useEffect, useState } from 'react';
import { CalendarDays, BarChart3, ClipboardList, Ticket, Users } from 'lucide-react';
import { GuestInvitationStaff } from '../guest-cabinet/GuestInvitationStaff';
import { nightHours } from '../guest-cabinet/guest-format';
import { PROMOTER_GUEST_LISTS_PERMISSION, PromoterGuestLists } from './PromoterGuestLists';
import { PromoterAnalytics } from './PromoterAnalytics';
import { WorkPage, WorkSearch, matchesWorkSearch } from './WorkPage';
import { CommandState, RemoteState } from './OnboardingShared';
import { endWorkingSession } from './onboarding.api';
import { useCommand, useRemote } from './onboarding.hooks';
import type { ClubProfile } from './onboarding.types';
import './promoter-cabinet.css';

export const PROMOTER_BOOKING_PERMISSION = 'client.club.promoter.booking';
const statuses: Record<string, string> = {
  BOOKED: 'Забронирован', CONFIRMED: 'Подтверждён', CANCELLED: 'Отменён',
  SEATED: 'Бронь с посадкой', NO_SHOW: 'Неявка',
};

type Night = { id: string; date: string; start: string; end: string };
type Table = { id: string; number: string; capacity: number; hall: string; available: boolean };
type Booking = { id: string; status: string; date: string; guestName: string; tableNumber: string };
type Workspace = { selfPromoterId?: string; canBook: boolean; timezone: string; nights: Night[]; bookings?: Booking[] };
type NightView = { sources?: {member:string;name:string}[]; personal?: boolean; night: Night; bookable: boolean; tables: Table[] };
type Section = 'home' | 'calendar' | 'bookings' | 'invitations' | 'guest-lists' | 'analytics';

export type PromoterSection = Exclude<Section, 'home'>;

export function PromoterCabinet({ initialNight, initialSection, credential, profile, leave, reportPending, reportDirty, staffTasks, backLabel = 'Другие кабинеты' }: {
  credential: string;
  profile: ClubProfile;
  leave: () => void;
  backLabel?: string;
  reportPending: (pending: boolean) => void;
  reportDirty: (dirty: boolean) => void;
  initialSection?: PromoterSection;
  initialNight?: string;
  staffTasks?: React.ReactNode;
}) {
  const [section, setSection] = useState<Section>(initialSection ?? 'home');
  const [night, setNight] = useState<Night>();
  const [table, setTable] = useState<Table>();
  const [query, setQuery] = useState('');
  const [availableOnly, showAvailable] = useState(false);
  const [invite, setInvite] = useState({busy:false,dirty:false});
  const onInvite = useCallback((busy:boolean,dirty:boolean)=>setInvite({busy,dirty}),[]);
  const [member,setMember] = useState('');
  const [guestName, setGuestName] = useState('');
  const [guests, setGuests] = useState('1');
  const [notice, setNotice] = useState('');
  const [sessionError, setSessionError] = useState('');
  const canBook = profile.permissions.includes(PROMOTER_BOOKING_PERMISSION);
  const canManageLists = profile.permissions.includes(PROMOTER_GUEST_LISTS_PERMISSION);
  const canInvite = profile.guestProgramPermissions?.includes('invitations.issue');
  const path = '/api/client/clubs/' + profile.id + '/promoter';
  const overview = useRemote<Workspace>(credential, section === 'calendar' || section === 'bookings' || section === 'home' ? path : null,
    undefined, { retainOnFailure: true, retainOnForeground: true });
  const availability = useRemote<NightView>(credential, section === 'calendar' && night && canBook ?
    path + '/nights/' + night.id : null, undefined, { retainOnFailure: true, retainOnForeground: true });
  const command = useCommand<{ bookingId: string }>(credential);
  const tables = availability.data?.night.id === night?.id ? availability.data : undefined;
  const origins = [...(tables && tables.personal!==false?[{member:'own',name:'Личная бронь'}]:[]),...(tables?.sources??[])];
  const origin = origins.find(o=>o.member===member);
  const tableAvailable = Boolean(tables?.bookable && tables.tables.some(item=>item.id===table?.id && item.available && item.capacity===table.capacity));
  const waiting = availability.loading || availability.stale || Boolean(availability.error);
  const draft = Boolean(guestName.trim() || guests !== '1' || invite.dirty);
  const pending = command.blocked || invite.busy;
  const visibleBookings = overview.data?.bookings?.filter(item=>matchesWorkSearch(query,item.guestName,String(item.tableNumber),item.date));
  const filteredTables = tables?.tables.filter(item=>!availableOnly || item.available);

  useEffect(() => {
    reportPending(pending);
    return () => reportPending(false);
  }, [pending, reportPending]);

  useEffect(() => {
    reportDirty(draft);
    return () => reportDirty(false);
  }, [draft, reportDirty]);

  function back() {
    if (pending || (invite.dirty && !window.confirm('Закрыть приглашение без сохранения?'))) return;
    if (table) {
      if (draft && !window.confirm('Отменить ввод данных для бронирования?')) return;
      setTable(undefined);
      setGuestName('');
      setGuests('1');
    } else if (section === 'calendar' && night) setNight(undefined);
    else if (!initialSection && section !== 'home') setSection('home');
    else leave();
  }

  function select(next: Section) {
    setNotice('');
    setSection(next);
  }

  const time = (item: Night, timezone = overview.data?.timezone ?? profile.timezone) =>
    nightHours({ startsAt: item.start, endsAt: item.end, timezone });
  const date = (day: string) => new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(day + 'T00:00:00Z'));

  useEffect(() => {
    if (!canManageLists && section === 'guest-lists') setSection('home');
  }, [canManageLists, section]);

  if (section === 'guest-lists' && canManageLists) {
    return <PromoterGuestLists initialNight={initialNight} credential={credential} club={profile.id} clubName={profile.name}
      leave={initialSection ? leave : () => select('home')} reportPending={reportPending} reportDirty={reportDirty} />;
  }
  if (section === 'analytics') {
    return <PromoterAnalytics key={`${canBook}:${canManageLists}`} credential={credential}
      club={profile.id} clubName={profile.name} leave={initialSection ? leave : () => select('home')} />;
  }

  return <WorkPage title={section === 'home' ? profile.name : section === 'invitations' ? 'Приглашения' :
    section === 'bookings' ? 'Мои бронирования' : table ? 'Подтверждение брони' : night ? 'Доступные столы' : 'Календарь ночей'}
    subtitle={section === 'home' ? 'Промоутер' : profile.name} back={back} backDisabled={pending}
    backLabel={section === 'home' ? backLabel : 'Назад'}>
    <div className="promoter-workspace">
      {section === 'home' && <>
        <nav className="promoter-menu" aria-label="Кабинет промоутера">
          {staffTasks}
          <button className="ob-button" onClick={() => select('calendar')}><CalendarDays size={20} aria-hidden />Календарь ночей</button>
          {canBook && <button className="ob-button" onClick={() => select('bookings')}><ClipboardList size={20} aria-hidden />Мои бронирования</button>}
          {canManageLists && <button className="ob-button" onClick={() => select('guest-lists')}><Users size={20} aria-hidden />Гостевые списки</button>}
          {canInvite && <button className="ob-button" onClick={() => select('invitations')}><Ticket size={20} aria-hidden />Приглашения</button>}
          <button className="ob-button" onClick={() => select('analytics')}><BarChart3 size={20} aria-hidden />Моя статистика</button>
        </nav>
        {!canBook && <p className="po-notice">Бронирование доступно после выдачи отдельного права управляющим клуба.</p>}
        <button className="ob-button" onClick={() => {
          if (window.confirm('Завершить рабочую сессию?'))
            void endWorkingSession(credential).catch(() => setSessionError('Не удалось завершить сессию. Повторите попытку.'));
        }}>Завершить рабочую сессию</button>
        {sessionError && <p role="alert">{sessionError}</p>}
      </>}
      {section==='home' && !overview.loading && !overview.stale && !overview.error && overview.data?.selfPromoterId && !night &&
        <p className="po-card ob-card">Мой номер в Night Concierge · <strong>{overview.data.selfPromoterId}</strong></p>}
      {((section === 'calendar' && !night) || (section === 'bookings' && canBook)) && <RemoteState {...overview} />}
      {section === 'calendar' && !night && overview.data && <section className="po-card ob-card">
        {overview.data.nights.length === 0 && <p>Предстоящих ночей пока нет.</p>}
        {!canBook && <p className="work-muted">Бронирование доступно только с отдельным разрешением.</p>}
        <ul className="promoter-list">{overview.data.nights.map((item) => <li key={item.id}>
          {canBook && overview.data?.canBook ?
            <button className="ob-button" onClick={() => {setMember('');setNight(item);}}>{time(item)}</button> :
            <span>{time(item)}</span>}
        </li>)}</ul>
      </section>}
      {section === 'calendar' && night && canBook && <>
        <p className="work-soft">{time(night)}</p>
        <RemoteState {...availability} />
        {notice && <p role="status" className="po-notice">{notice}</p>}
        {!table && tables && <section className="po-card ob-card">
          {!tables.bookable ? <p>Бронирование на эту ночь сейчас недоступно.</p> :
            tables.tables.length === 0 && <p>Нет подключённых к бронированию столов.</p>}
          {tables.bookable && tables.tables.length>0 && <div className="work-row">
            <strong>Свободно · {tables.tables.filter(t=>t.available).length} из {tables.tables.length}</strong>
            <button type="button" className="ob-button" aria-pressed={availableOnly} onClick={()=>showAvailable(!availableOnly)}>
              {availableOnly?'Все столы':'Только свободные'}</button></div>}
          <ul className="promoter-list promo-places">{filteredTables?.map((item) => <li key={item.id}>
            <button className="ob-button" disabled={!tables.bookable || !item.available || waiting} onClick={() => {
              setNotice('');
              setMember(origins.length===1 ? origins[0].member : '');
              setTable(item);
            }}>
              <strong>Стол {item.number} · {item.hall}</strong>
              <span>{item.capacity} мест · {item.available ? 'Свободен' : 'Недоступен'}</span>
            </button>
          </li>)}</ul>
        </section>}
        {table && <form className="po-card ob-card promoter-form" onSubmit={(event) => {
          event.preventDefault();
          if (!origin || waiting || command.blocked || !guestName.trim() || !tableAvailable) return;
          command.run(path + '/bookings', {
            action: 'promoter_create_booking', ...(origin.member==='own'?{}:{member:origin.member}), nightId: night.id, tableId: table.id,
            guestName: guestName.trim(), guests: Number(guests), confirmed: true,
          }, (result) => {
            if (!result.bookingId) return false;
            setTable(undefined);
            setGuestName('');
            setGuests('1');
            setNotice('Бронь создана. Она доступна в разделе «Мои бронирования».');
            availability.refresh();
            return true;
          });
        }}>
          <h2>Стол {table.number} · {table.hall}</h2>
          <p className="work-muted">Вместимость · {table.capacity}</p>
          <fieldset className="ob-fields" disabled={command.blocked}>
            {!waiting && !tableAvailable && <p role="alert">Условия изменились. Вернитесь к выбору стола.</p>}
            {!waiting && member && !origin && <p role="alert">Прежний источник брони недоступен. Выберите заново.</p>}
            {origins.length>0 && (origins.length>1 || !origin) && <label className="ob-field"><span>От чьего имени</span><select required value={origin?.member ?? ''} onChange={e=>setMember(e.target.value)}>
              <option value="">Выберите источник</option>{origins.map(o=><option key={o.member} value={o.member}>{o.name}</option>)}</select></label>}
            {origin && <p>{origin.member==='own' ? 'Личная бронь' : 'Команда · '+origin.name}</p>}
            <label className="ob-field"><span>Имя гостя</span><input value={guestName} onChange={(event) => setGuestName(event.target.value)} maxLength={160} required /></label>
            <label className="ob-field"><span>Количество гостей</span><input type="number" inputMode="numeric" value={guests} min={1} max={table.capacity}
              onChange={(event) => setGuests(event.target.value)} required /></label>
            <button className="ob-button po-primary" disabled={waiting || !origin || !tableAvailable}>
              Подтвердить бронирование
            </button>
          </fieldset>
          <CommandState command={command} />
          {Boolean(command.error) && !command.blocked && <button type="button" className="ob-button" onClick={availability.refresh}>Обновить столы</button>}
        </form>}
      </>}
      {section === 'bookings' && canBook && overview.data?.canBook && <section className="po-card ob-card">
        {!overview.data.bookings?.length && <p>У вас пока нет бронирований.</p>}
        {Boolean(overview.data.bookings?.length) && <>
          <WorkSearch query={query} setQuery={setQuery} label="Гость или стол" />
          <p className="work-muted">По загруженным броням · {visibleBookings?.length} из {overview.data.bookings?.length}</p>
        </>}
        <ul className="promoter-list">{visibleBookings?.map((booking) => <li key={booking.id} className="ob-team-row">
          <strong>{booking.guestName || 'Бронь'} · стол {booking.tableNumber}</strong>
          <span>{date(booking.date)} · {statuses[booking.status]}</span>
        </li>)}</ul>
      </section>}
      {section === 'invitations' && canInvite && <GuestInvitationStaff initialNight={initialNight} onState={onInvite} clubId={profile.id} credential={credential} promoterOnly />}
    </div>
  </WorkPage>;
}
