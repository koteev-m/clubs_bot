import {
  Armchair, ArrowLeft, ArrowUpRight, BadgeCheck, BarChart3, Bell, Bot, CalendarDays, CalendarRange,
  ClipboardList, Clock, DoorOpen, Image, Images, ListChecks, ListMusic, LogOut, Map, Megaphone,
  MessageCircle, Moon, Music, Newspaper, PieChart, Receipt, Settings, Star, Store, Table2,
  Ticket, UserCheck, Users, Wallet, type LucideIcon,
} from 'lucide-react';
import type { ClubProfile } from './onboarding.types';
import type { Section } from './ClubCabinet';
import { PROMOTER_BOOKING_PERMISSION, type PromoterSection } from './PromoterCabinet';
import { PROMOTER_GUEST_LISTS_PERMISSION } from './PromoterGuestLists';
import type { WorkspaceTab } from './ClubNightWorkspaceViews';
import './employee-workspace.css';

export type EmployeePage =
  | { kind: 'desk'; tab: WorkspaceTab }
  | { kind: 'promoter'; section: PromoterSection }
  | { kind: 'guest'; section: 'invitations' | 'visits' | 'loyalty' }
  | { kind: 'showcase' | 'posters' | 'music' | 'playlists' | 'link' };

type Options = {
  brand: boolean;
  posters: boolean;
  photos: boolean;
  releases: boolean;
  playlists: boolean;
  news: boolean;
  channels: boolean;
  bot: boolean;
  guestLink?: string;
};

type Local = 'promo' | 'tasks' | 'notices' | 'channels' | 'bot' | 'entrance' | 'shift' | 'support' | 'photos' | 'news';
type Destination = EmployeePage | { kind: 'local'; action: Local } | { kind: 'route'; route: Section };
type Card = { name: string; icon: LucideIcon; destination: Destination; subtitle?: string; count?: number };
type Group = { label: string; cards: Card[] };

export function employeeGroups(profile: ClubProfile, access: Options): Group[] {
  const groups: Group[] = [];
  const club = (right: string) => profile.permissions.includes('client.club.' + right);
  const operations = (right: string) => club('operations.' + right);
  const program = (code: string) => profile.guestProgramPermissions?.includes(code);
  const promoter = profile.businessRole === 'PROMOTER' || profile.promoterAssigned === true;
  const group = (label: string) => {
    const cards: Card[] = [];
    groups.push({ label, cards });
    return (name: string, icon: LucideIcon, destination: Destination, subtitle?: string, count?: number) =>
      cards.push({ name, icon, destination, subtitle, count });
  };
  const local = (action: Local): Destination => ({ kind: 'local', action });
  const route = (page: Section): Destination => ({ kind: 'route', route: page });
  const hall = group('Работа клуба');
  if (operations('read')) {
    hall('Брони клуба', CalendarDays, { kind: 'desk', tab: 'bookings' }, 'Все источники');
    hall('Столы', Armchair, { kind: 'desk', tab: 'tables' }, operations('seat') ? 'Зал и посадка' : 'Схема зала');
    hall('Смена', Moon, { kind: 'desk', tab: 'shift' }, 'Обзор ночи');
  }
  if (profile.entranceAssigned) hall('Входная группа', DoorOpen, local('entrance'));
  if (profile.canViewSupport) hall('Обращения гостей', MessageCircle, local('support'));

  const promo = group(profile.businessRole === 'PROMOTER' ? 'Мои гости' : 'Промоутер');
  if (promoter) {
    const book = profile.permissions.includes(PROMOTER_BOOKING_PERMISSION);
    if (book) promo('Мои бронирования', ClipboardList, { kind: 'promoter', section: 'bookings' }, 'Только мои гости');
    promo('Календарь ночей', CalendarRange, { kind: 'promoter', section: 'calendar' }, book ? 'Создать бронь' : undefined);
    if (!profile.promoDesk && profile.permissions.includes(PROMOTER_GUEST_LISTS_PERMISSION))
      promo('Гостевые списки', Users, { kind: 'promoter', section: 'guest-lists' });
    if (!profile.promoDesk && program('invitations.issue')) promo('Приглашения', Ticket, { kind: 'promoter', section: 'invitations' });
    promo('Моя статистика', BarChart3, { kind: 'promoter', section: 'analytics' });
  }

  const content = group('Контент и реклама');
  if (access.brand) content('Оформление клуба', Image, { kind: 'showcase' }, 'Витрина и фото');
  if (access.posters) content('Афиши вечеринок', CalendarDays, { kind: 'posters' }, 'Обложки и описания');
  if (access.photos) content('Фотоотчёты', Images, local('photos'), 'Альбомы вечеринок');
  if (access.playlists) content('Подборки клуба', ListMusic, { kind: 'playlists' }, 'Плейлисты');
  if (access.releases) content('Музыка', Music, { kind: 'music' });
  if (access.channels) content('Публикации в каналах', Megaphone, local('channels'));
  if (access.news) content('Новости клуба', Newspaper, local('news'));

  const guests = group('Работа с гостями');
  // Promoter invitations are always scoped to their issuer. Admission at the door is a separate operation.
  if ((!promoter && program('invitations.issue')) || program('invitations.manage') ||
    (program('invitations.deliver') && program('invitations.issue')) || (!profile.entranceAssigned && program('invitations.checkin')))
    guests('Приглашения клуба', BadgeCheck, { kind: 'guest', section: 'invitations' });
  if (program('visits.correct')) guests('История входа', Clock, { kind: 'guest', section: 'visits' });
  if (program('loyalty.manage')) guests('Лояльность', Star, { kind: 'guest', section: 'loyalty' });

  const finance = group('Финансы и отчёты');
  if (club('finance.shift.manage')) finance('Финансовая смена', Wallet, local('shift'));
  if (operations('read') && operations('table_money.read')) finance('Поступления по столам', Receipt, { kind: 'desk', tab: 'finance' });
  if (operations('analytics.read')) finance('Операционные показатели', BarChart3, route('operational-reports'));
  if (operations('financial_reports.read') || club('reports.read')) finance('Финансовые итоги', PieChart, route('management-reports'));

  const work = group('Моя работа');
  if (typeof profile.staffTaskPendingCount === 'number')
    work('Поручения', ListChecks, local('tasks'), undefined, profile.staffTaskPendingCount);
  if (profile.staffNoticeCategories?.length) work('Рабочие уведомления', Bell, local('notices'));

  const settings = group('Управление клубом');
  if (club('profile.write')) settings('Профиль клуба', Store, route('profile'));
  if (club('calendar.write') || club('night.create')) settings('Расписание и ночи', CalendarRange, route('calendar'));
  if (club('layout.write')) {
    settings('Залы и схемы', Map, route('layout'));
    settings('Условия столов', Table2, route('table-conditions'));
  }
  if (club('booking_rules.write')) settings('Правила бронирования', ClipboardList, route('booking-rules'));
  if (operations('team.manage') || club('team.manage')) settings('Команда', Users, route(operations('team.manage') ? 'managers' : 'team'));
  if (club('finance.read') && club('finance.write')) settings('Финансовые настройки', Wallet, route('finance'));
  if (operations('deposit_categories.write')) settings('Распределение депозита', Receipt, route('deposit-configuration'));
  if (club('modules.read') && club('modules.write')) settings('Дополнительные модули', Settings, route('modules'));
  if (access.bot) settings('Отдельный бот клуба', Bot, local('bot'));
  if (access.guestLink) settings('Гостевая ссылка', UserCheck, { kind: 'link' });
  return groups.filter(({ cards }) => cards.length > 0);
}

export function availablePage(groups: Group[], page?: EmployeePage) {
  if (!page) return undefined;
  const allowed = groups.some(group => group.cards.some(({ destination }) => {
    if (destination.kind === 'desk') return page.kind === 'desk' && page.tab === destination.tab;
    if (destination.kind === 'guest' || destination.kind === 'promoter')
      return page.kind === destination.kind && page.section === destination.section;
    return page.kind === destination.kind;
  }));
  return allowed ? page : undefined;
}

export function EmployeeWorkspace({ feature, profile, groups, disabled, open, back, logout }: {
  feature?: React.ReactNode;
  profile: ClubProfile;
  groups: Group[];
  disabled: boolean;
  open: (destination: Destination) => void;
  back: () => void;
  logout: () => void;
}) {
  const manager = profile.businessRole !== 'PROMOTER';
  return <section className="employee-home" aria-label="Рабочий кабинет">
    <header>
      <button type="button" aria-label="Другие кабинеты" onClick={back}><ArrowLeft /></button>
      <span>Рабочий кабинет</span>
      <button type="button" aria-label="Завершить рабочую сессию" onClick={logout}><LogOut /></button>
    </header>
    <div className="employee-identity">
      <h1>{profile.name}</h1>
      <p>{manager ? profile.positionTitle || 'Менеджер' : 'Промоутер'}
        {manager && profile.promoterAssigned && <span>Промоутер</span>}</p>
    </div>
    {feature}
    {groups.map(({ label, cards }) => <nav key={label} aria-label={label}>
      <h2>{label}</h2>
      <div className="employee-grid">{cards.map(({ name, icon: Icon, destination, subtitle, count }) =>
        <button className="employee-card" type="button" key={name} onClick={() => open(destination)} disabled={disabled}
          aria-label={count ? name + ' · Ожидают принятия: ' + count : name}>
          <span className="employee-icon"><Icon aria-hidden /></span>
          {count ? <strong className="employee-count">{count}</strong> : <ArrowUpRight className="employee-arrow" aria-hidden />}
          <span className="employee-caption">{name}{subtitle && <small>{subtitle}</small>}</span>
        </button>)}</div>
    </nav>)}
    {!groups.length && <p className="po-muted">В этом клубе пока нет доступных разделов.</p>}
  </section>;
}
