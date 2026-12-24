export const entrance = 'client.club.entrance.work';
export const shift = 'client.club.finance.shift.manage';
export const closeShift = 'client.club.finance.shift.close';
const operations = 'client.club.operations.';
export const desk = operations + 'read';
const booking = operations + 'booking.write';
const seat = operations + 'seat';
const release = operations + 'release';
const money = operations + 'table_money.read';
const deposit = operations + 'deposit.record';
const topUp = operations + 'top_up.record';
const report = operations + 'analytics.read';
const tasks = 'client.club.tasks.receive';
const notices = 'client.club.notices.personal';
const showcase = 'client.club.showcase.write';
const posters = 'client.club.posters.write';
const photo = 'photo.reports.prepare';
const playlists = 'music.playlists.prepare';

export const managerActions: Record<string, string> = {
  [showcase]: 'Оформлять и публиковать витрину клуба',
  [posters]: 'Оформлять и публиковать афиши вечеринок',
  [photo]: 'Готовить фотоотчёты',
  'photo.reports.publish': 'Публиковать и скрывать фотоотчёты',
  [playlists]: 'Готовить подборки музыки',
  'music.playlists.publish': 'Публиковать и скрывать подборки',
  'music.upload': 'Загружать музыку',
  'music.publish': 'Публиковать музыку и подтверждать права',
  'club.news.send': 'Отправлять новости подписчикам клуба',
  'client.club.profile.write': 'Изменять профиль, витрину и фотоотчёты',
  'client.club.layout.write': 'Настраивать залы, столы и их условия',
  'client.club.calendar.write': 'Изменять расписание и оформление вечеринок',
  'client.club.night.create': 'Формировать рабочие ночи',
  'client.club.booking_rules.write': 'Настраивать правила бронирования',
  [desk]: 'Видеть брони, контакты гостей и столы',
  [booking]: 'Вести брони и их статусы, отмечать приход и неявку, продлевать ожидание, останавливать и возобновлять продажи столов',
  [seat]: 'Размещать гостей и исправлять посадку',
  [release]: 'Освобождать столы',
  [money]: 'Видеть поступления по столам',
  [deposit]: 'Записывать депозит при посадке',
  [topUp]: 'Записывать доплаты и исправлять платежи',
  [report]: 'Смотреть показатели работы клуба',
  'support.view': 'Читать обращения гостей',
  'support.reply': 'Отвечать гостям',
  'support.status.manage': 'Менять статус обращения',
  'invitations.issue': 'Создавать приглашения для гостей',
  'invitations.deliver': 'Доставлять приглашения через Telegram',
  'invitations.checkin': 'Отмечать вход по приглашениям',
  'visits.correct': 'Исправлять отметки входа',
  [entrance]: 'Вести входную группу и проверять приглашения',
  [shift]: 'Вести финансовую смену и сверять поступления',
  [closeShift]: 'Закрывать финансовую смену',
  [tasks]: 'Получать и выполнять поручения',
  [notices]: 'Настраивать личные рабочие уведомления',
};

export const sections: [string, string[]][] = [
  ['Витрина и контент', [showcase, posters, photo, 'photo.reports.publish', playlists, 'music.playlists.publish', 'music.upload', 'music.publish']],
  ['Новости и каналы', ['club.news.send']],
  ['Бронирования и зал', [desk, booking, seat, release]],
  ['Входная группа', [entrance]],
  ['Финансовая смена', [shift, closeShift]],
  ['Депозиты и показатели', [money, deposit, topUp, report]],
  ['Настройки клуба', ['client.club.profile.write', 'client.club.layout.write', 'client.club.calendar.write', 'client.club.night.create', 'client.club.booking_rules.write']],
  ['Работа с гостями', ['support.view', 'support.reply', 'support.status.manage', 'invitations.issue', 'invitations.deliver', 'invitations.checkin', 'visits.correct']],
  ['Работа в команде', [tasks, notices]],
];

export const presets = [
  { title: 'Реклама и контент', help: 'Добавляет витрину, афиши, фотоотчёты и подборки. Ранее выданные права на брони и деньги сохраняются.', codes: [showcase, posters, photo, 'photo.reports.publish', playlists, 'music.playlists.publish'] },
  { title: 'Зал и посадка', help: 'Брони, посадка, освобождение столов и поручения. Приём депозитов включается отдельно.', codes: [desk, seat, release, tasks, notices] },
  { title: 'Бронирования', help: 'Брони, статусы гостей и управление продажами столов. Поручения и личные уведомления.', codes: [desk, booking, tasks, notices] },
  { title: 'Старший менеджер', help: 'Контент, зал, продажи столов, настройки и показатели. Денежные операции и рассылки включаются отдельно.', codes: [desk, booking, seat, release, report, tasks, notices, showcase, posters, photo, 'photo.reports.publish', playlists, 'music.playlists.publish', 'client.club.layout.write', 'client.club.calendar.write', 'client.club.night.create', 'client.club.booking_rules.write'] },
  { title: 'Входная группа', help: 'Регистрация входа и проверка приглашений.', codes: [entrance] },
  { title: 'Финансы', help: 'Ведение смены и сверка. Закрытие смены и финансовые отчёты требуют отдельных прав.', codes: [shift] },
];

export function actionCondition(code: string, actions: string[]): string | undefined {
  if ((code === 'support.reply' || code === 'support.status.manage') && !actions.includes('support.view')) {
    return 'Нужно право читать обращения';
  }
  if (code === 'club.news.send' && ![posters, 'photo.reports.publish', 'music.publish'].some(
    right => actions.includes(right) || coveredBy(right, actions))) {
    return 'Нужно право публиковать выбранный материал';
  }
}

// Existing broad grants remain independent of the new narrow permissions.
export function coveredBy(code: string, actions: string[]): string | undefined {
  if (code === 'invitations.checkin' && actions.includes(entrance)) return 'работу на входе';
  if (code === posters && actions.includes('client.club.calendar.write')) return 'изменение расписания';
  if ([showcase, photo, 'photo.reports.publish'].includes(code) && actions.includes('client.club.profile.write')) {
    return 'изменение профиля клуба';
  }
}

const prerequisites: Record<string, string[]> = {
  [closeShift]: [shift],
  [booking]: [desk], [seat]: [desk], [release]: [desk], [money]: [desk],
  [deposit]: [desk, seat, money], [topUp]: [desk, money],
};

export function selectAction(actions: string[], code: string, enabled: boolean) {
  const next = new Set(actions);
  if (enabled) {
    next.add(code);
    for (const required of prerequisites[code] ?? []) next.add(required);
  } else {
    next.delete(code);
    for (const [child, required] of Object.entries(prerequisites)) {
      if (required.includes(code)) next.delete(child);
    }
  }
  return Array.from(next);
}
