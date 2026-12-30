import axios from 'axios';
import type { DepositQuote, DepositRule } from '../../shared/bookingDeposit';

export const guestRoot = '/api/guest-cabinet';
export const supportRoot = '/api/guest-club-support';

export interface GuestDirectory {
  networkName?: string;
  clubs: { id: string; name: string; address: string | null }[];
  canBrowseCatalogue?: boolean;
  managedClubId?: string;
}

export interface GuestImageRef {
  url: string;
  width: number;
  height: number;
  alt: string;
  focusX?: number | null;
  focusY?: number | null;
}

export interface GuestImagePair {
  preview: GuestImageRef;
  full: GuestImageRef;
}

export interface Night {
  id: string;
  businessDate: string;
  timezone: string;
  title: string | null;
  startsAt: string;
  endsAt: string;
  cutoffAt: string;
  description?: string | null;
  poster?: GuestImagePair | null;
}

export interface Booking {
  id: string;
  nightId: string | null;
  businessDate: string | null;
  timezone: string;
  startsAt: string;
  endsAt: string;
  tableNumber: number;
  hallName: string | null;
  guests: number | null;
  status: string;
  upcoming: boolean;
  arrivalAt: string | null;
  waitUntil: string | null;
  retentionMinutes?: number | null;
  waitExtended?: boolean;
  waitingExpired?: boolean;
  bookingName?: string | null;
  entryStatus?: string | null;
  minDeposit: string;
  agreementMinor: string | null;
  depositRule?: DepositRule | null;
  receivedMinor: string;
  canCancel: boolean;
}

export interface Home {
  bookingShortcut?: boolean;
  clubId: string;
  name: string;
  description?: string | null;
  address: string | null;
  timezone: string;
  guestName: string | null;
  username: string | null;
  guestId: string;
  supportReady: boolean;
  passportAvailable?: boolean;
  rewardsAvailable?: boolean;
  loyaltyAvailable?: boolean;
  holdMinutes: number;
  retentionMinutes: number;
  nights: Night[];
  bookings: Booking[];
  media?: {
    logo?: GuestImageRef | null;
    logoPresentation?: 'MARK_AND_NAME' | 'WORDMARK';
    cover?: GuestImageRef | null;
    photos?: GuestImagePair[];
  } | null;
}

export interface Table {
  id: string;
  label: string;
  tableNumber: number;
  available: boolean;
  capacity: number;
  recommendedCapacity?: number;
  minDeposit: string;
  depositRule?: DepositQuote;
  hallName?: string;
  x: number | null;
  y: number | null;
}

export interface Hall {
  id: string;
  name: string;
  layoutRevision: string;
  plan: { sha256: string } | null;
  tables: Table[];
}

export interface Floor {
  night: Night;
  halls: Hall[];
}

export interface Hold {
  id: string;
  expiresAt: string;
  minDeposit: string;
  tableId: string;
  retentionMinutes: number;
  capacity: number;
  recommendedCapacity?: number;
  depositRule: DepositQuote;
  night: Night;
}

const transport = axios.create({ timeout: 12000 });
const launchPath = typeof window === 'undefined' ? '' : window.location.pathname;

export function guestUrl(url: string) {
  if (!launchPath.startsWith('/club-bot/')) return url;
  const entry = launchPath.match(/^\/club-bot\/([0-9a-f-]{36})$/)?.[1];
  if (!entry || !url.startsWith('/api/guest-') || url.includes('..') || url.includes('\\')) throw Error('Invalid club entry');
  return '/api/branded/' + entry + url.slice(4);
}
// Only the post-Start button carries this one-time visit marker. Never append it to an API URL.
const visit = launchPath.startsWith('/club-bot/') ? new URLSearchParams(window.location.hash.slice(1)).get('visit') : null;
transport.interceptors.request.use(config => {
  if (visit && /^[0-9a-f-]{36}$/.test(visit) && config.url?.split('?')[0] === '/api/guest-cabinet') {
    config.headers.set('X-Club-Visit', visit);
  }
  config.url = guestUrl(config.url ?? '');
  return config;
});
export function guestApi(credential: string) {
  return async function request<T>(
    url: string,
    options: {
      method?: 'POST' | 'PUT';
      data?: unknown;
      signal?: AbortSignal;
      key?: string;
    } = {},
  ): Promise<T> {
    const response = await transport.request<T>({
      url,
      method: options.method ?? 'GET',
      data: options.data,
      signal: options.signal,
      headers: {
        'X-Telegram-Init-Data': credential,
        ...(options.key ? { 'Idempotency-Key': options.key } : {}),
      },
    });
    return response.data;
  };
}

export function loadPlan(credential: string, url: string, signal: AbortSignal) {
  return transport.get<Blob>(url, {
    signal,
    responseType: 'blob',
    headers: { 'X-Telegram-Init-Data': credential },
  }).then(({ data }) => data);
}

const numericClubId = /^[1-9][0-9]{0,18}(?![\s\S])/;
const showcaseScope = /^(?:0|[1-9][0-9]{0,18})(?![\s\S])/;
const showcaseVariant = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/(?:preview|full)(?![\s\S])/;

export interface GuestImageAccess {
  clubId: string;
  scopeId: string;
  credential: string;
  photoReport?: boolean;
}

export async function loadShowcaseImage(access: GuestImageAccess, path: string, signal: AbortSignal) {
  const { clubId, scopeId, credential, photoReport } = access;
  const prefix = photoReport ? `${guestRoot}/clubs/${clubId}/photo-reports/${scopeId}/assets/` :
    `${guestRoot}/clubs/${clubId}/showcase/${scopeId}/`;
  const validScope = photoReport ? showcaseVariant.test(scopeId + '/preview') : showcaseScope.test(scopeId);
  if (!numericClubId.test(clubId) || !validScope ||
    !path.startsWith(prefix) || !showcaseVariant.test(path.slice(prefix.length))) {
    throw new Error('Invalid guest image reference');
  }
  const response = await fetch(guestUrl(path), {
    signal,
    mode: 'same-origin',
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    headers: { 'X-Telegram-Init-Data': credential },
  });
  const contentType = response.headers.get('content-type');
  if (!response.ok || (contentType !== 'image/jpeg' && contentType !== 'image/png' && contentType !== 'image/webp')) {
    throw new Error('Guest image unavailable');
  }
  return response.blob();
}

export function errorStatus(error: unknown) {
  return axios.isAxiosError(error) ? error.response?.status : undefined;
}

export function errorCode(error: unknown): string | undefined {
  if (!axios.isAxiosError(error)) return undefined;
  const data = error.response?.data;
  return data?.code ?? data?.error?.code;
}

export function guestError(error: unknown): string {
  switch (errorCode(error)) {
    case 'hold_expired': return 'Время оформления истекло. Выберите стол снова.';
    case 'active_hold': return 'У вас уже есть удержание. Вернитесь к оформлению или дождитесь окончания его срока.';
    case 'capacity_exceeded': return 'За этим столом не поместится столько гостей.';
    case 'outside_arrival_window': return 'Выберите будущее время в пределах этой ночи.';
    case 'deposit_changed': return 'Условия бронирования изменились. Проверьте число гостей и сумму, затем подтвердите бронь ещё раз.';
    case 'table_not_available': return 'Стол или условия брони изменились. Обновите список столов.';
    case 'arrival_correction_required': return 'Эта отметка исправлена. Восстановление доступно через историю посещений.';
    case 'version_conflict': return 'Данные изменились. Обновите раздел перед повторным действием.';
    case 'invalid_state': return 'Действие больше недоступно. Откройте актуальные данные.';
    case 'validation_error': return 'Проверьте введённые данные.';
    case 'support_ticket_closed': return 'Обращение закрыто. Для нового вопроса создайте обращение.';
  }
  switch (errorStatus(error)) {
    case 401: return 'Откройте мини-приложение заново из Telegram.';
    case 403: return 'Действие недоступно.';
    case 404: return 'Клуб, ночь или запись недоступны.';
    default: return 'Не удалось получить ответ. Проверьте связь и повторите.';
  }
}
