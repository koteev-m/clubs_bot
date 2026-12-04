import { AlignLeft, ArrowLeft, Armchair, CalendarDays, BarChart3, ChevronRight, ClipboardList, Image, Images, Map, Settings, Store, Users, Wallet } from 'lucide-react';
import type { ReactNode } from 'react';
import { businessRoleNames, type ClubProfile } from './onboarding.types';
import type { Section } from './ClubCabinet';

type Row = { section: Section; title: string; hint?: string; icon: ReactNode };

export default function ClubManagement({ profile, open, back, busy, guestProgram, showcase, photoReports }: {
  profile: ClubProfile; open: (section: Section) => void; back: () => void;
  busy: boolean; guestProgram?: () => void; showcase?: () => void; photoReports?: () => void;
}) {
  const can = (code: string) => profile.permissions.includes('client.club.' + code);
  const role = profile.businessRole;
  const floor = role === 'FLOOR_MANAGER';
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
    main.push({ section: 'management-reports', title: 'Показатели', hint: 'Загрузка, посещаемость и финансы', icon: <BarChart3 /> });
  if (basicRead || can('profile.write')) settings.push({ section: 'profile', title: 'Профиль клуба', icon: <Store /> });
  if (can('layout.write') || basicRead) settings.push({ section: 'layout', title: 'Залы и схемы', icon: <Map /> });
  if (can('booking_rules.write') || basicRead) settings.push({ section: 'booking-rules', title: 'Правила бронирования', icon: <ClipboardList /> });
  const depositSettings = can('operations.deposit_categories.write');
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
  return <section className="club-ux-management">
    <header className="club-ux-header">
      <div><p>NC · NIGHT CONCIERGE</p><h1>{profile.name}</h1><p>{role === 'CLUB_MANAGER' ? 'Управляющий клубом' : role ? businessRoleNames[role] : 'Кабинет клуба'}</p></div>
      <details className="club-ux-menu">
        <summary aria-label="Меню управления"><AlignLeft aria-hidden="true" /></summary>
        <div>
          <button type="button" disabled={busy} onClick={back}><ArrowLeft aria-hidden="true" />Назад к клубу</button>
          {basicRead &&
            <button type="button" disabled={busy} onClick={() => open('readiness')}>Проверка готовности</button>}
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
    {(main.length > 0 || showcase || photoReports) && <nav aria-label="Управление клубом" className="club-ux-main">
      {main.map(row)}
      {showcase && <button type="button" disabled={busy} className="club-ux-row" onClick={showcase}>
        <span className="club-ux-icon" aria-hidden="true"><Image /></span>
        <span><strong>Оформление клуба</strong><small>Логотип, обложка и фотографии</small></span>
        <ChevronRight className="club-ux-chevron" aria-hidden="true" />
      </button>}
      {photoReports && <button type="button" disabled={busy} className="club-ux-row" onClick={photoReports}>
        <span className="club-ux-icon" aria-hidden="true"><Images /></span>
        <span><strong>Фотоотчёты</strong><small>Альбомы прошедших вечеринок</small></span>
        <ChevronRight className="club-ux-chevron" aria-hidden="true" />
      </button>}
    </nav>}
    {settings.length > 0 && <nav aria-label="Настройки заведения" className="club-ux-settings">
      <h3>Настройки заведения</h3>
      {settings.map(row)}
    </nav>}
    {!main.length && !settings.length && !showcase && !photoReports && <p>Разделы настройки пока не делегированы.</p>}
  </section>;
}
