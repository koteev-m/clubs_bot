import { OnboardingError } from '../client/onboarding.api';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const username = /^[a-zA-Z][a-zA-Z0-9_]{4,31}$/;
const statuses = ['AWAITING_START', 'ARMED', 'EXPIRED', 'CANCELLED', 'AWAITING_PROVISIONING', 'REVIEW_REQUIRED'] as const;

type OpenPilot = {
  status: (typeof statuses)[number];
  intent: string;
  version: string;
  expiresAt: string;
  candidates: string[];
  managerStartUrl?: string;
  botId?: string;
  username?: string;
};
export type Pilot = { status: 'NOT_REQUESTED' } | OpenPilot;
export type Candidate = { intent: string; version: string; botId: string; username: string };
export const pilotPath = (club: string) => '/api/client/clubs/' + club + '/managed-bot-pilot';

function invalid(): never { throw new OnboardingError(502, 'invalid_response'); }
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}
function string(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && pattern.test(value);
}
function id(value: unknown): value is string {
  return string(value, /^[1-9][0-9]{0,18}$/) &&
    (value.length < 19 || value <= '9223372036854775807');
}
function managerLink(value: unknown, intent: string) {
  const match = typeof value === 'string' && /^https:\/\/t\.me\/([a-zA-Z][a-zA-Z0-9_]{4,31})\?start=(mb_[0-9a-f-]+)$/.exec(value);
  if (!match || match[2] !== 'mb_' + intent) invalid();
  return 'https://t.me/' + match[1] + '?start=' + match[2];
}
export function decodePilot(payload: unknown): Pilot {
  const data = object(payload);
  const { status, intent, version, expiresAt, candidates, botId, username: handle } = data;
  if (status === 'NOT_REQUESTED') {
    if (Object.keys(data).length !== 1) invalid();
    return { status };
  }
  const phase = statuses.find(phase => phase === status);
  if (!phase || !string(intent, uuid) || !id(version) || !string(expiresAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/) ||
    !Number.isFinite(Date.parse(expiresAt)) || !Array.isArray(candidates) || !candidates.every(id) ||
    new Set(candidates).size !== candidates.length) invalid();
  const identity = botId === undefined && handle === undefined
    ? undefined
    : id(botId) && string(handle, username) ? { botId, username: handle } : invalid();
  if (phase === 'AWAITING_PROVISIONING' && !identity) invalid();
  return { status: phase, intent, version, expiresAt, candidates, ...identity,
    ...((phase === 'AWAITING_START' || (phase === 'ARMED' && candidates.length === 0 && data.managerStartUrl !== undefined))
      ? { managerStartUrl: managerLink(data.managerStartUrl, intent) } : {}) };
}
export function candidateCurrent(candidate: Omit<Candidate, 'username'>, state: Pilot | undefined) {
  return state?.status === 'ARMED' && state.intent === candidate.intent && state.version === candidate.version &&
    Date.parse(state.expiresAt) > Date.now() && state.candidates.includes(candidate.botId);
}
export function decodeCandidate(payload: unknown, expected: Omit<Candidate, 'username'>): Candidate {
  const data = object(payload);
  if (data.intent !== expected.intent || data.version !== expected.version || data.botId !== expected.botId ||
    !string(data.username, username)) invalid();
  return { ...expected, username: data.username };
}
export function verifyConfirmation(payload: unknown, candidate: Candidate) {
  const state = decodePilot(payload);
  if (state.status !== 'AWAITING_PROVISIONING' || state.intent !== candidate.intent ||
    BigInt(state.version) <= BigInt(candidate.version) || state.botId !== candidate.botId ||
    state.username !== candidate.username) invalid();
}

export const pilotFields = ['NAME', 'SHORT_DESCRIPTION', 'DESCRIPTION', 'AVATAR', 'WELCOME', 'OPEN_BUTTON', 'GUEST_MENU'] as const;
export type PilotField = (typeof pilotFields)[number];
const rights = ['STATE', 'APPEARANCE', 'WELCOME', 'MENU', 'LINK'] as const;
export type PilotRight = (typeof rights)[number];
export const pilotActions = ['START', 'RESUME', 'ROTATE', 'SUSPEND', 'DISABLE', 'FINISH'] as const;
export type PilotAction = (typeof pilotActions)[number];
const connectionStatuses = ['AWAITING_PROVISIONING', 'VERIFYING', 'CONNECTED', 'SUSPENDED', 'DISABLED', 'REVIEW_REQUIRED'] as const;
type Receipt = { status: 'UNKNOWN' | 'APPLIED' | 'FAILED' | 'STALE'; appliedValue?: string };
export type Connection = {
  version: string;
  rights: PilotRight[];
  actions: PilotAction[];
  status?: (typeof connectionStatuses)[number];
  botId?: string;
  guestEntry?: string;
  linkExpiresAt?: number;
  nativeLaunch?: string;
  verifiedUntil?: number;
  webhookReady: boolean;
  signedEntry: boolean;
  replyProven: boolean;
  receipts: Partial<Record<PilotField, Receipt>>;
  assignments?: PilotAssignment[];
};
export type PilotAssignment = { id: string; version: string; name: string; role: 'CLUB_MANAGER' | 'FLOOR_MANAGER'; rights: PilotRight[] };
export const pilotRights = rights;
function readAssignments(value: unknown): PilotAssignment[] {
  if (!Array.isArray(value)) invalid();
  const seen = new Set<string>();
  return value.map(entry => {
    const row = object(entry);
    const { id: assignment, version, name, role, rights: permissions } = row;
    if (!string(assignment, uuid) || seen.has(assignment) || !id(version) || typeof name !== 'string' ||
      (role !== 'CLUB_MANAGER' && role !== 'FLOOR_MANAGER') || !Array.isArray(permissions) ||
      permissions.some(right => !rights.includes(right))) invalid();
    seen.add(assignment);
    return { id: assignment, version, name, role, rights: permissions };
  });
}
export const settingRights: Record<PilotField, PilotRight> = {
  NAME: 'APPEARANCE', SHORT_DESCRIPTION: 'APPEARANCE', DESCRIPTION: 'APPEARANCE', AVATAR: 'APPEARANCE',
  WELCOME: 'WELCOME', OPEN_BUTTON: 'MENU', GUEST_MENU: 'MENU',
};
export function parsePilotEntry(entry: unknown) {
  const match = typeof entry === 'string' && /^\/managed-bot-pilot\/app\?entry=([0-9a-f-]+)&epoch=([1-9][0-9]*)$/.exec(entry);
  return match && uuid.test(match[1]) && id(match[2]) ? { entry: match[1], epoch: match[2] } : undefined;
}
export function decodeConnection(payload: unknown, ownerBot?: string): Connection {
  const data = object(payload);
  const { version, botId, status, guestEntry, verifiedUntil } = data;
  if (!(version === '0' || id(version)) || !Array.isArray(data.rights) || !data.rights.length ||
    !data.rights.every(right => rights.some(item => item === right)) || !Array.isArray(data.actions) || !Array.isArray(data.settings)) invalid();
  const grants = data.rights as PilotRight[];
  const stage = connectionStatuses.find(item => item === status);
  if (grants.includes('STATE') ? !stage || !id(botId) : status !== undefined || botId !== undefined) invalid();
  if (ownerBot && (botId !== ownerBot || !stage)) invalid();
  const receipts: Connection['receipts'] = {};
  for (const item of data.settings) {
    const receipt = object(item);
    const field = pilotFields.find(field => field === receipt.field);
    const outcome = receipt.status;
    const value = receipt.appliedValue;
    if (!field || !grants.includes(settingRights[field]) || receipts[field] ||
      (outcome !== 'APPLIED' && outcome !== 'UNKNOWN' && outcome !== 'FAILED' && outcome !== 'STALE') ||
      (value != null && typeof value !== 'string') || (outcome === 'APPLIED' && typeof value !== 'string')) invalid();
    receipts[field] = { status: outcome, appliedValue: typeof value === 'string' ? value : undefined };
  }
  const launch = parsePilotEntry(guestEntry);
  const nativeLaunch = typeof data.nativeLaunch === 'string'
    ? /^https:\/\/t\.me\/[A-Za-z][A-Za-z0-9_]{4,31}\?start=pilot_([a-f0-9]{32})_([1-9][0-9]*)$/.exec(data.nativeLaunch) : null;
  if (data.nativeLaunch !== undefined && (!grants.includes('LINK') || !launch || nativeLaunch?.[1] !== launch.entry.replaceAll('-', '') || nativeLaunch?.[2] !== launch.epoch)) invalid();
  return {
    version, rights: grants, actions: ownerBot ? pilotActions.filter(action => (data.actions as unknown[]).includes(action)) : [],
    status: stage, botId: typeof botId === 'string' ? botId : undefined,
    guestEntry: grants.includes('LINK') && typeof guestEntry === 'string' && parsePilotEntry(guestEntry) ? guestEntry : undefined,
    nativeLaunch: nativeLaunch?.[0],
    linkExpiresAt: typeof data.linkExpiresAt === 'string' ? Date.parse(data.linkExpiresAt) : undefined,
    verifiedUntil: typeof verifiedUntil === 'string' ? Date.parse(verifiedUntil) : undefined,
    webhookReady: data.webhookReady === true, signedEntry: data.signedEntry === true, replyProven: data.replyProven === true,
    receipts,
    ...(ownerBot && data.assignments !== undefined ? { assignments: readAssignments(data.assignments) } : {}),
  };
}
export function activeClosedPilot(state: Connection | undefined) {
  return Boolean(state?.status === 'CONNECTED' && state.webhookReady && state.signedEntry && state.replyProven &&
    state.verifiedUntil && state.verifiedUntil > Date.now());
}
