import type { MutableRefObject } from 'react';
import type { guestApi } from '../../guest-cabinet/guest-api';
import { conditions, dateLabel, type Kind } from '../season';

export type Api = ReturnType<typeof guestApi>;
export type RewardDeskState = 'menu' | 'issuing' | 'stopped';
export type Tracking = {
  reportDesk?: (state: RewardDeskState) => void;
  inner?: MutableRefObject<(() => boolean) | undefined>;
  reportDirty: (changed: boolean) => void;
  reportPending: (pending: boolean) => void;
  canLeave: () => boolean;
};
export type Role = 'issue' | 'manage' | 'review' | 'stock' | 'report' | 'owner';
export type Assignment = {
  id: string;
  role: string;
  name: string;
  grants: Role[];
};
export type Goal = {
  edition: number;
  name: string;
  kind: Kind;
  start: string;
  end: string;
  launch: string | null;
  repeat: boolean;
  source: string;
  cutoff: string | null;
  future: boolean;
  period: string;
  window: number;
  steps: { count: number; label: string }[];
  dates: string[];
};
export const kinds = {
  gift: 'Подарок',
  product: 'Продукция клуба',
  service: 'Услуга',
  privilege: 'Привилегия',
  invitation: 'Приглашение',
} as const;
export type Item = {
  name: string;
  kind: keyof typeof kinds;
  quantity: number | null;
};
export type Terms = {
  edition: number;
  step: number;
  name: string;
  description: string;
  items: Item[];
  days: number;
  reserveMinutes: number;
  perGuest: number;
  weekdays: number[];
  from: string;
  until: string;
  place: string;
  instructions: string;
  guarantee: number | null;
  image: string | null;
  handlers: string[];
};
export type Stock = {
  original: number | null;
  total: number | null;
  free: number | null;
  reserved: number;
  occupied: number;
  delivered: number;
  pledged: number;
  handing: number;
  review: number;
};
export type Offer = {
  id: string;
  revision: number;
  previous?: string;
  state: 'LIVE' | 'DRAFT' | 'PAUSED' | 'ENDED';
  starts?: string;
  terms: Terms;
  goal?: Goal;
  left: number | null;
  closed?: boolean;
  lines?: Stock[];
};
export const status = {
  OPEN: 'Задание выполнено',
  DEFERRED: 'Выбор отложен',
  CHOSEN: 'Выбрано',
  RESERVED: 'В резерве',
  HANDOFF: 'Передача начата',
  REVIEW: 'На сверке',
  DELIVERED: 'Вручено',
  EXPIRED: 'Срок вышел',
  VOID: 'Основание отменено',
};
export type Right = {
  id: string;
  offer: string;
  revision: number;
  reference: string;
  cycle: number;
  item?: number;
  state: keyof typeof status;
  date: string;
  earned: string;
  expires: string;
  soon: boolean;
  inHours: boolean;
  opens?: string;
  confirmed: boolean;
  reserved?: string;
  started?: string;
  delivered?: string;
  receipt?: string;
};
export type Ticket = {
  right: Right;
  handoffUntil?: string;
  kind?: Item['kind'];
  guest: string;
  reward: string;
  option: string;
  place: string;
  instruction: string;
  employee?: string;
  canResolve?: boolean;
};
export const inIssueQueue = (ticket: Ticket) =>
  ticket.right.state === 'HANDOFF' || (ticket.right.state === 'REVIEW' && !ticket.canResolve);
export type Presentation = {
  id: string;
  revision?: number;
  until: string;
  now: string;
  manual: string;
  visual: string;
};
export type Outcome = {
  status: string;
  id?: string;
  revision?: number;
  receipt?: string;
  delivered?: string;
};
export type Inspection =
  | { status: 'inspect'; check: string; case: Ticket }
  | { status: 'limited' | 'unavailable' };
export type Scope = {
  club: string;
  zone: string;
  now: string;
  paused: boolean;
  offers: Offer[];
};
export type Wallet = Scope & {
  rights: Right[];
  preferences: { revision: number; earned: boolean; ending: boolean };
  inbox: { id: string; kind: 'earned' | 'ending'; at: string }[];
};
export type Office = Scope & {
  goals?: Goal[];
  staff?: Assignment[];
  staffRevision?: number;
  images?: string[];
  permissions: Role[];
  cases: Ticket[];
};
export type Command = {
  action: string;
  id?: string;
  revision?: number;
  proof?: string;
  option?: number;
  total?: number;
  note?: string;
  terms?: Terms;
  previous?: string;
  grants?: string[];
  earned?: boolean;
  ending?: boolean;
};
export function ref(item: { id: string; revision: number }) {
  return { id: item.id, revision: item.revision };
}
export const upcoming = (right: Right) => !['DELIVERED', 'VOID', 'EXPIRED'].includes(right.state);
export const selectable = (right: Right) => ['OPEN', 'DEFERRED', 'CHOSEN'].includes(right.state);
export const limited = (item: Item) => item.kind === 'gift' || item.kind === 'product';
export const abbreviate = (id: string) => id.slice(0, 8).toUpperCase();
export const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
export const hours = (terms: Terms) =>
  (terms.weekdays.length === 7
    ? 'Ежедневно'
    : weekdays.filter((_, i) => terms.weekdays.includes(i + 1)).join(', ')) +
  (terms.from === terms.until
    ? ' · круглосуточно'
    : ' · ' + terms.from + '–' + terms.until + (terms.until < terms.from ? ' следующего дня' : ''));
export function ruleText(goal: Goal, step: number) {
  const base =
    conditions[goal.kind] +
    (goal.kind === 'early'
      ? goal.cutoff
        ? ' до ' + goal.cutoff + ' включительно'
        : ' по границе клуба'
      : '');
  const period =
    goal.period === 'rolling'
      ? 'Любая серия за ' + goal.window + ' дн.'
      : goal.period === 'window'
        ? goal.window + ' дн. с первого зачёта'
        : dateLabel(goal.start) + ' – ' + dateLabel(goal.end);
  return [base, 'порог ' + step, period].join(' · ');
}
export function offerState(offer: Offer, now: string) {
  if (offer.state === 'PAUSED') return 'На паузе';
  if (offer.state === 'DRAFT') return 'Черновик';
  if (offer.state === 'ENDED' || offer.closed) return 'Завершено';
  if (offer.left === 0) return 'Лимит прав исчерпан';
  if (offer.starts && Date.parse(offer.starts) > Date.parse(now))
    return 'С ' + dateLabel(offer.goal?.launch ?? '');
  return 'Действует';
}
export const isGift = (kind?: Item['kind']) => !kind || kind === 'gift' || kind === 'product';

export function confirmedResult(kind?: Item['kind']) {
  switch (kind) {
    case 'service':
      return 'Услуга оказана';
    case 'privilege':
      return 'Доступ предоставлен';
    case 'invitation':
      return 'Приглашение выдано';
    default:
      return 'Вручение подтверждено';
  }
}

export const confirmationOrder =
  'Если несколько результатов пришли вместе, преимущество у того, кто раньше выполнил задание. Открывать паспорт первым не нужно.';

export function guarantee(terms: Terms) {
  if (terms.guarantee !== null) {
    const gift = isGift(terms.items[0]?.kind);
    const first =
      terms.guarantee === 1
        ? (gift ? 'Один подарок. Он обеспечен' : 'Одно место. Оно гарантировано') +
          ' тому, чей результат по заданию подтвердится первым.'
        : (gift ? 'Подарков по гарантии · ' : 'Мест по гарантии · ') +
          terms.guarantee +
          '. Закрепляем их в порядке подтверждения задания.' +
          (terms.perGuest > 1
            ? ' Каждый новый цикл занимает одно место в пределах лимита на гостя.'
            : ' По одному на гостя.');
    return first + ' ' + confirmationOrder;
  }
  const alternatives = terms.items.filter((i) => i.quantity === null).map((i) => '«' + i.name + '»');
  if (alternatives.length === terms.items.length)
    return alternatives.length > 1
      ? 'Выберите один вариант. Количество не ограничено.'
      : 'Количество не ограничено.';
  return (
    'Тираж ограничен. При отсутствии подарка гарантирован выбор из доступных вариантов — ' +
    alternatives.join(', ') +
    '. Только с вашего согласия.'
  );
}
export function problem(terms: Terms, goal?: Goal): string {
  if (!goal || !goal.future) return 'Сначала опубликуйте задание с предстоящей первой ночью.';
  if (goal.source !== 'visit')
    return 'Эта цель допускает игровые отметки. Выберите задание только с личным входом.';
  if (!terms.name.trim() || !terms.place.trim() || !terms.instructions.trim())
    return 'Укажите название, место и способ получения.';
  if (!goal.steps.some((s) => s.count === terms.step)) return 'Выберите ступень задания.';
  if (!terms.items.length || terms.items.some((i) => !i.name.trim())) return 'Назовите каждый вариант.';
  if (new Set(terms.items.map((i) => i.name.toLowerCase().trim())).size !== terms.items.length)
    return 'У вариантов должны быть разные названия.';
  if (
    terms.items.some((i) =>
      i.quantity === null ? limited(i) : i.quantity < 1 || !Number.isInteger(i.quantity),
    )
  )
    return 'Для каждого предмета нужен положительный тираж.';
  if (terms.guarantee !== null) {
    if (terms.guarantee < 1 || terms.items.length !== 1 || terms.guarantee > (terms.items[0].quantity ?? 0))
      return 'Гарантия требует одного приза и тиража на каждое обещанное право.';
  } else if (!terms.items.some((i) => i.quantity === null))
    return 'Добавьте обеспеченную альтернативу без лимита либо обеспечьте гарантию конкретного подарка.';
  if (!terms.weekdays.length || !terms.from || !terms.until) return 'Укажите доступные дни и часы.';
  if (
    terms.days < 1 ||
    terms.days > 3650 ||
    terms.reserveMinutes < 1 ||
    terms.reserveMinutes > 10080 ||
    terms.perGuest < 1 ||
    terms.perGuest > 366
  )
    return 'Проверьте срок, резерв и лимит на гостя.';
  return '';
}
