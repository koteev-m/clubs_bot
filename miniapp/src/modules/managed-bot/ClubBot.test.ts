import { describe, expect, it } from 'vitest';
import { creationLink, matchesReceipt } from './ClubBot';

describe('Club bot confirmation', () => {
  const state = { editorScope: 'a'.repeat(64), version: '3', settings: { WELCOME: 'Привет' }, permissions: ['WELCOME'], owner: false,
    applied: [], mode: 'self-service', manager: 'DemoManagerBot' } satisfies Parameters<typeof matchesReceipt>[2];
  const receipt = { version: '3', replay: false };
  const command = { action: 'SAVE', field: 'WELCOME', value: ' Привет ' };
  it('requires an owner publication receipt followed by the intermediate state without a guest link', () => {
    const next = { ...state, owner: true, status: 'PUBLISHING' as const };
    const publish = { action: 'PUBLISH' };
    expect(matchesReceipt('2', receipt, next, publish)).toBe(true);
    expect(matchesReceipt('2', receipt, { ...next, owner: false }, publish)).toBe(false);
    expect(matchesReceipt('2', receipt, { ...next, status: 'CHECK' }, publish)).toBe(false);
    expect(matchesReceipt('2', receipt, { ...next, link: 'old' }, publish)).toBe(false);
  });
  it('only sends the suggested name and handle to Telegram', () => {
    const link = new URL(creationLink('DemoManagerBot', 'ClubGuestBot', 'Микс & Ко'));
    expect(link.pathname).toBe('/newbot/DemoManagerBot/ClubGuestBot');
    expect([...link.searchParams.entries()]).toEqual([['name', 'Микс & Ко']]);
    expect(() => creationLink('DemoManagerBot', 'bad/clubBot', 'Club')).toThrow();
  });
  it('rejects a replay, a different value or a different revision even on successful responses', () => {
    expect(matchesReceipt('2', receipt, state, command)).toBe(true);
    expect(matchesReceipt('2', receipt, state, { ...command, value: 'другое' })).toBe(false);
    expect(matchesReceipt('2', { ...receipt, replay: true }, state, command)).toBe(false);
    expect(matchesReceipt('1', receipt, state, command)).toBe(false);
    expect(matchesReceipt('2', receipt, state, { ...command, value: null })).toBe(false);
  });
  it('does not accept partial delegations', () => {
    const item = { id: 'one', version: '6', role: 'FLOOR_MANAGER', permissions: state.permissions };
    const attempt = { action: 'GRANT', assignment: 'one', assignmentVersion: '6', permissions: ['WELCOME', 'LINK'] };
    expect(matchesReceipt('2', receipt, { ...state, team: [item] }, attempt)).toBe(false);
  });
});
