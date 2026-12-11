import { OnboardingError } from '../client/onboarding.api';

export const botRights = {
  STATE: 'Просмотр состояния подключения',
  APPEARANCE: 'Оформление',
  WELCOME: 'Приветствие',
  MENU: 'Гостевое меню',
  LINK: 'Ссылка и QR-код',
} as const;
export type BotRight = keyof typeof botRights;
export const botMenus = { CLUB: 'Информация о клубе', CLUB_AND_BOOKINGS: 'Информация о клубе и мои брони' } as const;
export type BotMenu = keyof typeof botMenus;
export const botStatuses = {
  NOT_CONNECTED: 'Бот не подключён',
  REQUESTED: 'Ожидает подтверждения в Telegram',
  CANDIDATE: 'Бот создан · подтвердите привязку',
  CONNECTED: 'Бот подключён',
  DISABLED: 'Подключение отключено',
} as const;
type BotStatus = keyof typeof botStatuses;
export type BotAppearance = { name: string; description: string; avatar: string | null };
type Recipient = { id: string; revision: string; name: string; role: 'CLUB_MANAGER' | 'FLOOR_MANAGER'; permissions: BotRight[] };
type Action = BotCommand['action'];

export type BotState = {
  clubId: string; clientId: string; version: string; actor: 'OWNER' | 'DELEGATE'; preview: true; publiclyAvailable: false;
  status?: BotStatus; permissions: BotRight[]; actions: Action[]; usable?: boolean;
  expiresAt?: string | null; requestExpired?: boolean; username?: string | null; requestId?: string; settingsIdentity?: string;
  appearance?: string; welcome?: string; menu?: BotMenu; previewEntry?: string; qrPayload?: string;
  recipients?: Recipient[];
};

const actions = { REQUEST: 1, CONFIRM: 1, DISABLE: 1, APPEARANCE: 1, WELCOME: 1, MENU: 1, GRANT: 1 };
const settings = { APPEARANCE: 'appearance', WELCOME: 'welcome', MENU: 'menu' } as const;
const version = /^(?:0|[1-9][0-9]{0,18})$/;
const assignmentVersion = /^[1-9][0-9]{0,18}$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const previewLaunch = /^\/app\?mode=managed-guest&entry=[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const botUsername = /^[A-Za-z][A-Za-z0-9_]{4,31}$/;
const fits = (str: unknown, max: number): str is string => typeof str === 'string' && str.length <= max;
const obj = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
function allowedList(value: unknown, allowed: object): value is string[] {
  return Array.isArray(value) && new Set(value).size === value.length &&
    value.every(item => typeof item === 'string' && Object.hasOwn(allowed, item));
}
export function validAvatar(raw: unknown): raw is string {
  return typeof raw === 'string' && raw.length <= 355_000 &&
    /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(raw);
}
function validRecipient(value: unknown): value is Recipient {
  return obj(value) && typeof value.id === 'string' && uuid.test(value.id) &&
    typeof value.revision === 'string' && assignmentVersion.test(value.revision) &&
    fits(value.name, 255) && ['CLUB_MANAGER', 'FLOOR_MANAGER'].includes(String(value.role)) &&
    allowedList(value.permissions, botRights);
}
function invalidResponse(): never { throw new OnboardingError(502, 'invalid_response'); }

export function decodeBotState(value: unknown, scope: { id: string; clientId: string }): BotState {
  if (!obj(value) || value.clubId !== scope.id || value.clientId !== scope.clientId ||
    typeof value.version !== 'string' || !version.test(value.version) ||
    (value.actor !== 'OWNER' && value.actor !== 'DELEGATE') || value.preview !== true || value.publiclyAvailable !== false ||
    !allowedList(value.permissions, botRights) || !allowedList(value.actions, actions)) return invalidResponse();
  const state = value as BotState;
  if (state.actor === 'OWNER' || state.permissions.includes('STATE')) {
    if (typeof state.status !== 'string' || !Object.hasOwn(botStatuses, state.status) || typeof state.usable !== 'boolean' ||
      (state.username != null && (typeof state.username !== 'string' || !botUsername.test(state.username))) ||
      (state.usable && state.status !== 'CONNECTED')) return invalidResponse();
    const pending = state.status === 'REQUESTED' || state.status === 'CANDIDATE';
    if (pending ? (
      typeof state.expiresAt !== 'string' || !Number.isFinite(Date.parse(state.expiresAt)) ||
      typeof state.requestExpired !== 'boolean' ||
      (state.actions.includes('REQUEST') && !state.requestExpired) ||
      (state.actions.includes('CONFIRM') && state.requestExpired)
    ) : state.requestExpired !== undefined || state.expiresAt != null) return invalidResponse();
  } else if (state.status !== undefined || state.usable !== undefined || state.username !== undefined ||
    state.expiresAt !== undefined || state.requestExpired !== undefined) {
    return invalidResponse();
  }
  if (state.requestId !== undefined && (state.actor !== 'OWNER' || state.status !== 'REQUESTED' ||
    typeof state.requestId !== 'string' || !uuid.test(state.requestId))) return invalidResponse();
  if (state.settingsIdentity !== undefined && (typeof state.settingsIdentity !== 'string' ||
    !/^[a-f0-9]{64}$/.test(state.settingsIdentity))) return invalidResponse();
  if (state.recipients !== undefined && (state.actor !== 'OWNER' || !Array.isArray(state.recipients) ||
    !state.recipients.every(validRecipient) || new Set(state.recipients.map(item => item.id)).size !== state.recipients.length)) return invalidResponse();
  if (state.appearance !== undefined && !fits(state.appearance, 100)) return invalidResponse();
  if (state.welcome !== undefined && !fits(state.welcome, 500)) return invalidResponse();
  if (state.menu !== undefined && (typeof state.menu !== 'string' || !Object.hasOwn(botMenus, state.menu))) return invalidResponse();
  if (state.previewEntry !== undefined || state.qrPayload !== undefined) {
    if (!state.permissions.includes('LINK') || typeof state.previewEntry !== 'string' ||
      !previewLaunch.test(state.previewEntry) || state.previewEntry !== state.qrPayload) return invalidResponse();
  }
  for (const [permission, field] of Object.entries(settings)) {
    if (state[field] !== undefined && !state.permissions.includes(permission as BotRight)) return invalidResponse();
  }
  if (state.actor === 'DELEGATE' && state.actions.some(action => !Object.hasOwn(settings, action) ||
    !state.permissions.includes(action as BotRight))) return invalidResponse();
  return state;
}

export type BotCommand =
  | { action: 'REQUEST'; suggestedUsername?: string }
  | { action: 'CONFIRM' | 'DISABLE' }
  | { action: 'APPEARANCE' | 'WELCOME'; value: string }
  | { action: 'MENU'; value: BotMenu }
  | { action: 'GRANT'; assignmentId: string; expectedAssignmentVersion: string; changes: { permission: string; enabled: boolean }[] };

const read = (id: string) => '/api/client/clubs/' + id + '/managed-bot';

export const managedBotApi = {
  read,
  command(id: string, state: BotState, command: BotCommand) {
    if (state.clubId !== id || !permitsBotCommand(state, command)) return invalidResponse();
    return { path: read(id) + '/commands', body: { ...command, expectedVersion: state.version, confirmed: true } };
  },
};

export function decodeBotReceipt(value: unknown, expectedVersion: string): string {
  if (!obj(value) || Object.keys(value).length !== 1 || typeof value.version !== 'string' ||
    !version.test(value.version) || BigInt(value.version) <= BigInt(expectedVersion)) return invalidResponse();
  return value.version;
}

export function permitsBotCommand(state: BotState | undefined, command: BotCommand) {
  if (!state || !state.actions.includes(command.action)) return false;
  switch (command.action) {
    case 'REQUEST':
      return state.actor === 'OWNER' && (state.status === 'NOT_CONNECTED' || state.requestExpired === true) &&
        (command.suggestedUsername === undefined || (typeof command.suggestedUsername === 'string' && botUsername.test(command.suggestedUsername)));
    case 'CONFIRM':
      return state.actor === 'OWNER' && state.status === 'CANDIDATE' && state.requestExpired === false && Boolean(state.username);
    case 'DISABLE':
      return state.actor === 'OWNER' && state.status === 'CONNECTED' && state.usable === true;
    case 'GRANT':
      return state.actor === 'OWNER' && state.recipients?.some(item =>
        item.id === command.assignmentId && item.revision === command.expectedAssignmentVersion) === true &&
        Array.isArray(command.changes) && command.changes.length > 0 &&
        command.changes.every(item => obj(item) && typeof item.enabled === 'boolean') &&
        allowedList(command.changes.map(item => item.permission), botRights);
    case 'APPEARANCE':
      return state.permissions.includes('APPEARANCE') && state.appearance !== undefined && fits(command.value, 100);
    case 'WELCOME':
      return state.permissions.includes('WELCOME') && state.welcome !== undefined && fits(command.value, 500);
    case 'MENU':
      return state.permissions.includes('MENU') && state.menu !== undefined && typeof command.value === 'string' &&
        Object.hasOwn(botMenus, command.value);
  }
}
