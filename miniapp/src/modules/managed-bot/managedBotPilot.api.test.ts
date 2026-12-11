import { describe, expect, it } from 'vitest';
import { activeClosedPilot, candidateCurrent, decodeCandidate, decodeConnection, decodePilot, parsePilotEntry, verifyConfirmation } from './managedBotPilot.api';

const intent = '00000000-0000-0000-0000-000000000015';
const botId = '9223372036854775807';
const base = { intent, version: '2', expiresAt: '2030-01-01T00:00:00Z', candidates: [botId] };
const manager = 'https://t.me/demo_manager_bot?start=mb_' + intent;
const identity = { botId, username: 'demo_child_bot' };
const selection = { intent, version: '2', ...identity };

describe('Managed Bot projected contracts', () => {
  it('limits the private Telegram link to the verified intent and rejects embedded extras', () => {
    const phase = { ...base, status: 'AWAITING_START' };
    expect(decodePilot({ ...phase, managerStartUrl: manager })).toHaveProperty('managerStartUrl', manager);
    for (const url of [manager + '&initData=ignored', manager.replace('t.me/', 't.me.invalid/'), manager.replace(intent, 'incorrect')])
      expect(() => decodePilot({ ...phase, managerStartUrl: url })).toThrow();
  });

  it('checks the scope, freshness and actual identity of confirmation', () => {
    const armed = decodePilot({ ...base, status: 'ARMED' });
    expect(candidateCurrent(selection, armed)).toBe(true);
    expect(candidateCurrent({ ...selection, version: '1' }, armed)).toBe(false);
    expect(decodeCandidate(selection, selection)).toEqual(selection);
    expect(() => decodeCandidate({ ...selection, botId: '45' }, selection)).toThrow();
    const bound = { ...base, ...identity, version: '3', status: 'AWAITING_PROVISIONING' };
    expect(() => verifyConfirmation(bound, selection)).not.toThrow();
    for (const different of [{ ...bound, botId: '45' }, { ...bound, version: '2' }, { ...bound, status: 'CONNECTED' }])
      expect(() => verifyConfirmation(different, selection)).toThrow();
  });

  it('preserves independent rights and requires fresh closed proof before exposing the link', () => {
    const guestEntry = '/managed-bot-pilot/app?entry=' + intent + '&epoch=8';
    const linkOnly = decodeConnection({ version: '4', rights: ['LINK'], actions: ['DISABLE'], settings: [], guestEntry });
    expect(linkOnly.actions).toEqual([]);
    expect(activeClosedPilot(linkOnly)).toBe(false);
    expect(() => decodeConnection({ ...linkOnly, settings: [{ field: 'WELCOME', status: 'APPLIED', appliedValue: 'private' }] })).toThrow();
    expect(parsePilotEntry(guestEntry)).toEqual({ entry: intent, epoch: '8' });
    expect(parsePilotEntry(guestEntry + '&mode=client')).toBeUndefined();
    const projection = { version: '4', rights: ['STATE', 'LINK'], actions: [], settings: [], guestEntry, botId,
      webhookReady: true, signedEntry: true, replyProven: true, verifiedUntil: '2030-01-01T00:00:00Z' };
    expect(activeClosedPilot(decodeConnection({ ...projection, status: 'VERIFYING' }, botId))).toBe(false);
    expect(activeClosedPilot(decodeConnection({ ...projection, status: 'CONNECTED' }, botId))).toBe(true);
    expect(activeClosedPilot(decodeConnection({ ...projection, status: 'CONNECTED', signedEntry: false }, botId))).toBe(false);
  });
});
