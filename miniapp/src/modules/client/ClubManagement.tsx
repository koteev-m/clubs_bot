import { Bot, Bell, Send, AlignLeft, ArrowLeft, Armchair, CalendarDays, BarChart3, ChevronRight, ClipboardList, Copy, Image, Images, Map, Music, Settings, Store, Users, Wallet } from 'lucide-react';
import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { businessRoleNames, type ClubProfile } from './onboarding.types';
import { WorkspaceNavigation, type WorkspaceLocation, type WorkspaceTab } from './ClubNightWorkspaceViews';
import { dateFormat } from './clubNightDesk.types';
import type { Section } from './ClubCabinet';

type Row = { section: Section; title: string; hint?: string; icon: ReactNode };

export function clubGuestLink(profile: ClubProfile) {
  return typeof profile.guestLink === 'string' &&
    /^https:\/\/t\.me\/[A-Za-z][A-Za-z0-9_]{4,31}\?startapp=gc_[1-9][0-9]{0,18}$/.test(profile.guestLink) &&
    profile.guestLink.endsWith('=gc_' + profile.id) ? profile.guestLink : undefined;
}

export function GuestLink({ link, busy }: { link: string; busy: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setNotice('Ссылка скопирована.');
    } catch {
      input.current?.focus();
      input.current?.select();
      setNotice('Скопируйте выделенную ссылку вручную.');
    }
  }
  return <section className="po-card ob-card club-ux-guest-link">
    <label className="ob-field">
      <span>Гостевая ссылка клуба</span>
      <input ref={input} readOnly value={link} />
    </label>
    <button type="button" className="ob-button" disabled={busy} onClick={() => void copy()}>
      <Copy size={16} aria-hidden="true" /> Скопировать ссылку
    </button>
    {notice && <p role="status">{notice}</p>}
  </section>;
}

export default function ClubManagement({ profile, open, back, busy, guestProgram, showcase, photoReports, news, notices, music, managedBot, tasks, channels, promo, workspace, selectTab }: {
  tasks?:()=>void; channels?:()=>void; promo?:()=>void; workspace?:WorkspaceLocation; selectTab?:(tab:WorkspaceTab)=>void;
  profile: ClubProfile; open: (section: Section) => void; back: () => void;
  busy: boolean; guestProgram?: () => void; showcase?: () => void; photoReports?: () => void; news?: () => void; notices?: () => void; music?: () => void; managedBot?: () => void;
}) {
  const can = (code: string) => profile.permissions.includes('client.club.' + code);
  const role = profile.businessRole;
  const floor = role === 'FLOOR_MANAGER' || (profile.managerProfile && (role === 'ENTRANCE_MANAGER' || role === 'FINANCE_MANAGER'));
  const postersOnly = floor && !can('profile.write') && !can('showcase.write');
  const owner = role === 'BUSINESS_OWNER';
  const basicRead = !role || owner || role === 'CLUB_MANAGER' || role === 'NETWORK_MANAGER';
  const managerAssignment = profile.permissions.includes('client.staff.assign.club_manager');
  const report = can('operations.analytics.read') || can('operations.financial_reports.read') || can('reports.read');
  const main: Row[] = [];
  const settings: Row[] = [];
  if (can('calendar.write') || can('night.create') || basicRead)
    main.push({ section: 'calendar', title: 'Расписание и ночи', hint: 'Рабочие дни, праздники, особые условия', icon: <CalendarDays /> });
  if (can('layout.write'))
    main.push({ section: 'table-conditions', title: 'Условия столов', hint: 'Депозиты, вместимость, тарифы', icon: <Armchair /> });
  if (can('operations.team.manage') || can('team.manage') || managerAssignment)
    main.push({ section: can('operations.team.manage') || managerAssignment ? 'managers' : 'team',
      title: 'Команда', hint: 'Сотрудники, роли и полномочия', icon: <Users /> });
  if (report)
    main.push({ section: 'management-reports', title: 'Показатели', hint: floor ? 'Загрузка и посещаемость' : 'Загрузка, посещаемость и финансы', icon: <BarChart3 /> });
  if (basicRead)
    main.push({ section: 'readiness', title: 'Проверка готовности', icon: <ClipboardList /> });
  if (role === 'CLUB_MANAGER' && can('profile.write') && profile.availableActions?.includes('update'))
    main.unshift({ section: 'profile', title: 'Название и описание клуба', hint: 'Профиль на гостевой витрине', icon: <Store /> });
  else if (basicRead || can('profile.write')) settings.push({ section: 'profile', title: 'Профиль клуба', icon: <Store /> });
  if (can('layout.write') || basicRead) settings.push({ section: 'layout', title: 'Залы и схемы', icon: <Map /> });
  if (can('booking_rules.write') || basicRead) settings.push({ section: 'booking-rules', title: 'Правила бронирования', icon: <ClipboardList /> });
  const depositSettings = can('operations.deposit_categories.write');
  const guestLink = clubGuestLink(profile);
  const financeSettings = can('finance.read') && (!floor || can('finance.write'));
  if (financeSettings || depositSettings) settings.push({ section: financeSettings ? 'finance' : 'deposit-configuration', title: 'Финансовые настройки', icon: <Wallet /> });
  if (can('modules.read') && (!floor || can('modules.write'))) settings.push({ section: 'modules', title: 'Дополнительные модули', icon: <Settings /> });
  function row({ section, title, hint, icon }: Row) {
    return <button type="button" key={section} disabled={busy} className="club-ux-row" onClick={() => open(section)}>
      <span className="club-ux-icon" aria-hidden="true">{icon}</span>
      <span><strong>{title}</strong>{hint && <small>{hint}</small>}</span>
      <ChevronRight className="club-ux-chevron" aria-hidden="true" />
    </button>;
  }
  if (role === 'CLUB_MANAGER') {
    const link = (title: string, icon: ReactNode, run?: () => void, hint?: string) =>
      run && (
        <button type="button" disabled={busy} className="club-ux-row" onClick={run}>
          <span className="club-ux-icon" aria-hidden="true">
            {icon}
          </span>
          <span>
            <strong>{title}</strong>
            {hint && <small>{hint}</small>}
          </span>
          <ChevronRight className="club-ux-chevron" aria-hidden="true" />
        </button>
      );
    const rows = (...codes: Section[]) => main.filter((r) => codes.includes(r.section)).map(row);
    const finance =
      workspace?.finance !== false &&
      (can('operations.table_money.read') || can('operations.financial_reports.read'));
    return (
      <section className="night-workspace mn-desk mn-club">
        <header className="night-work-header">
          <div className="mn-line">
            <button type="button" disabled={busy} onClick={back}>
              <ArrowLeft size={17} />К работе
              {workspace?.businessDate ? ' · ' + dateFormat(workspace.businessDate) : ''}
            </button>
            <span>{profile.name}</span>
          </div>
          <h2>Управление клубом</h2>
          <small className="mn-role">{businessRoleNames[role]}</small>
        </header>
        <div className="night-work-content">
          <nav aria-label="Управление клубом">
            <div className="mn-pair">
              {rows('team', 'managers')}
              {link(
                'Поручения',
                <ClipboardList />,
                tasks,
                profile.staffTaskPendingCount
                  ? 'К принятию · ' + profile.staffTaskPendingCount
                  : 'Назначить и проверить',
              )}
            </div>
            <h3>Подготовка</h3>
            <div className="mn-links">
              {rows('calendar', 'table-conditions')}
              {link('Гостевые списки и промо-команды', <Users />, promo)}
              {rows('readiness')}
            </div>
            <h3>Заведение</h3>
            <div className="mn-links">
              {rows('management-reports')}
              {(showcase || photoReports || music || news || channels) && (
                <details>
                  <summary className="club-ux-row">
                    <span className="club-ux-icon">
                      <Image />
                    </span>
                    <strong>Оформление и контент</strong>
                    <ChevronRight className="club-ux-chevron" />
                  </summary>
                  {link('Оформление клуба', <Image />, showcase)}
                  {link('Фотоотчёты', <Images />, photoReports)}
                  {link('Музыка', <Music />, music)}
                  {link('Новости клуба', <Send />, news)}
                  {link('Публикации в каналах', <Send />, channels)}
                </details>
              )}
              {link('Отдельный бот клуба', <Bot />, managedBot)}
              {link('Рабочие уведомления', <Bell />, notices)}
              {link('Гостевая программа', <Users />, guestProgram)}
            </div>
          </nav>
          <details className="mn-links">
            <summary className="club-ux-row">
              <span className="club-ux-icon">
                <Settings />
              </span>
              <strong>Настройки заведения</strong>
              <ChevronRight className="club-ux-chevron" />
            </summary>
            {rows('profile')}
            {settings.map(row)}
            {financeSettings &&
              depositSettings &&
              link('Распределение депозита', <Wallet />, () => open('deposit-configuration'))}
          </details>
          {guestLink && <GuestLink key={guestLink} link={guestLink} busy={busy} />}
        </div>
        {selectTab && workspace && (
          <footer className="night-work-footer">
            <WorkspaceNavigation
              tab="club"
              select={selectTab}
              finance={finance}
              manage={() => document.querySelector('.mn-club .night-work-content')?.scrollTo({ top: 0 })}
            />
          </footer>
        )}
      </section>
    );
  }

  return <section className="club-ux-management">
    <header className="club-ux-header">
      <div><p>NC · NIGHT CONCIERGE</p><h1>{profile.name}</h1><p className="ma-position">{floor && profile.positionTitle ? 'Менеджер · ' + profile.positionTitle : role ? businessRoleNames[role] : 'Кабинет клуба'}</p></div>
      <details className="club-ux-menu">
        <summary aria-label="Меню управления"><AlignLeft aria-hidden="true" /></summary>
        <div>
          <button type="button" disabled={busy} onClick={back}><ArrowLeft aria-hidden="true" />Назад к клубу</button>
          {guestProgram && <button type="button" disabled={busy} onClick={guestProgram}>Гостевая программа</button>}
          {financeSettings && depositSettings &&
            <button type="button" disabled={busy} onClick={() => open('deposit-configuration')}>Распределение депозита</button>}
          {owner && <>
            <button type="button" disabled={busy} onClick={() => open('financial-report-access')}>Допуск к финансовым итогам</button>
            <button type="button" disabled={busy} onClick={() => open('closed-correction-access')}>Исправления закрытой смены</button>
          </>}
        </div>
      </details>
    </header>
    <h2>Управление клубом</h2>
    {(main.length > 0 || showcase || photoReports || notices || news || music || managedBot) && <nav aria-label="Управление клубом" className="club-ux-main">
      {main.map(row)}
      {managedBot && <button type="button" disabled={busy} className="club-ux-row" onClick={managedBot}>
        <span className="club-ux-icon" aria-hidden="true"><Bot /></span>
        <span><strong>Отдельный бот клуба</strong><small>Подключение, настройки и доступы</small></span>
        <ChevronRight className="club-ux-chevron" aria-hidden="true" />
      </button>}
      {showcase && <button type="button" disabled={busy} className="club-ux-row" onClick={showcase}>
        <span className="club-ux-icon" aria-hidden="true"><Image /></span>
        <span><strong>{postersOnly ? 'Афиши вечеринок' : 'Оформление клуба'}</strong>
          <small>{postersOnly ? 'Афиши и описание вечеринок' : can('posters.write') || can('calendar.write') ? 'Оформление витрины и вечеринок' : 'Логотип, обложка и фотографии'}</small></span>
        <ChevronRight className="club-ux-chevron" aria-hidden="true" />
      </button>}
      {photoReports && <button type="button" disabled={busy} className="club-ux-row" onClick={photoReports}>
        <span className="club-ux-icon" aria-hidden="true"><Images /></span>
        <span><strong>Фотоотчёты</strong><small>Альбомы прошедших вечеринок</small></span>
        <ChevronRight className="club-ux-chevron" aria-hidden="true" />
      </button>}
      {music && <button type="button" disabled={busy} className="club-ux-row" onClick={music}>
        <Music size={18} aria-hidden="true" /><span><strong>Музыка</strong><small>Треки и DJ-сеты</small></span>
        <ChevronRight size={17} aria-hidden="true" />
      </button>}
      {notices && <button type="button" disabled={busy} className="club-ux-row" onClick={notices}>
        <span className="club-ux-icon" aria-hidden="true"><Bell /></span>
        <span><strong>Рабочие уведомления</strong><small>Что получать в личный чат</small></span>
        <ChevronRight className="club-ux-chevron" aria-hidden="true" />
      </button>}
      {news && <button type="button" disabled={busy} className="club-ux-row" onClick={news}>
        <span className="club-ux-icon" aria-hidden="true"><Send /></span>
        <span><strong>Новости клуба</strong><small>Отправить новость подписчикам</small></span>
        <ChevronRight className="club-ux-chevron" aria-hidden="true" />
      </button>}
    </nav>}
    {guestLink && <GuestLink key={guestLink} link={guestLink} busy={busy} />}
    {settings.length > 0 && <nav aria-label="Настройки заведения" className="club-ux-settings">
      <h3>Настройки заведения</h3>
      {settings.map(row)}
    </nav>}
    {!main.length && !settings.length && !showcase && !photoReports && !notices && !news && !music && <p>Разделы настройки пока не делегированы.</p>}
  </section>;
}
