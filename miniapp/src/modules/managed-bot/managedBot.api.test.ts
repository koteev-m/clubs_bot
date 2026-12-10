import { describe, expect, it } from 'vitest';
import { decodeBotReceipt, decodeBotState, managedBotApi, permitsBotCommand } from './managedBot.api';

const scope = { id: '1', clientId: '7' };
const projection = { clubId: '1', clientId: '7', actor: 'OWNER', preview: true, publiclyAvailable: false };
const response = { ...projection, version: '0', status: 'NOT_CONNECTED', usable: false,
  permissions: ['STATE'], actions: ['REQUEST'] };
const pending = { expiresAt: '2030-01-01T00:00:00Z', requestExpired: false };
const launch = '/app?mode=managed-guest&entry=00000000-0000-0000-0000-000000000001';

describe('managed bot projection', () => {
  it('validates exact scope and initial version and rejects unsafe QR payloads', () => {
    expect(decodeBotState(response, scope).version).toBe('0');
    expect(() => decodeBotState(response, { ...scope, clientId: '8' })).toThrow();
    const delegate = { ...projection, actor: 'DELEGATE', version: '3', permissions: ['LINK'], actions: [] };
    expect(decodeBotState({ ...delegate, previewEntry: launch, qrPayload: launch }, scope).qrPayload).toBe(launch);
    for (const value of [launch + '&initData=x', 'https://t.me/demo_example_bot', '/api/managed-guest/internal']) {
      expect(() => decodeBotState({ ...delegate, previewEntry: value, qrPayload: value }, scope)).toThrow();
    }
    expect(() => decodeBotState({ ...delegate, previewEntry: launch, qrPayload: launch + '#token' }, scope)).toThrow();
  });

  it('fences binding and assignments, and decodes the write receipt separately', () => {
    const state = decodeBotState({ ...response, ...pending, version: '3', status: 'CANDIDATE', username: 'demo_example_bot',
      actions: ['CONFIRM'] }, scope);
    expect(permitsBotCommand(state, { action: 'CONFIRM' })).toBe(true);
    expect(permitsBotCommand({ ...state, username: undefined }, { action: 'CONFIRM' })).toBe(false);
    expect(managedBotApi.command('1', state, { action: 'CONFIRM' })).toEqual({
      path: '/api/client/clubs/1/managed-bot/commands', body: { action: 'CONFIRM', expectedVersion: '3', confirmed: true },
    });
    expect(() => managedBotApi.command('2', state, { action: 'CONFIRM' })).toThrow();
    expect(decodeBotReceipt({ version: '4' }, '3')).toBe('4');
    expect(() => decodeBotReceipt({ version: '2' }, '3')).toThrow();
    expect(() => decodeBotReceipt(state, '1')).toThrow();
    const grantState = decodeBotState({ ...response, version: '4', status: 'CONNECTED', usable: true, actions: ['GRANT'],
      recipients: [{ id: '00000000-0000-0000-0000-000000000002', revision: '4', name: 'Менеджер', role: 'FLOOR_MANAGER', permissions: [] }] }, scope);
    const command = { action: 'GRANT', assignmentId: grantState.recipients![0].id, expectedAssignmentVersion: '4',
      changes: [{ permission: 'MENU', enabled: true }] } as const;
    expect(permitsBotCommand(grantState, { ...command, changes: [...command.changes] })).toBe(true);
    expect(permitsBotCommand(grantState, { ...command, expectedAssignmentVersion: '3', changes: [...command.changes] })).toBe(false);
  });

  it('uses server expiry without turning expiry or status into permissions', () => {
    for (const status of ['REQUESTED', 'CANDIDATE']) {
      const expired = { ...response, ...pending, status, requestExpired: true };
      expect(permitsBotCommand(decodeBotState(expired, scope), { action: 'REQUEST' })).toBe(true);
      expect(permitsBotCommand(decodeBotState({ ...expired, actions: [] }, scope), { action: 'REQUEST' })).toBe(false);
      expect(() => decodeBotState({ ...expired, actions: ['CONFIRM'] }, scope)).toThrow();
      expect(() => decodeBotState({ ...expired, requestExpired: undefined }, scope)).toThrow();
    }
    const related = { ...projection, actor: 'DELEGATE', version: '3', permissions: ['LINK'], actions: [],
      previewEntry: launch, qrPayload: launch };
    expect(decodeBotState(related, scope).previewEntry).toBe(launch);
    expect(() => decodeBotState({ ...related, requestExpired: true }, scope)).toThrow();
  });

  it('keeps write authority separate and recognizes explicit empty text', () => {
    const delegate = { ...projection, actor: 'DELEGATE', version: '3', permissions: ['WELCOME'], actions: ['WELCOME'], welcome: 'Hi' };
    const state = decodeBotState(delegate, scope);
    expect(permitsBotCommand(state, { action: 'WELCOME', value: '' })).toBe(true);
    expect(permitsBotCommand(state, { action: 'MENU', value: 'CLUB' })).toBe(false);
    expect(permitsBotCommand(state, { action: 'DISABLE' })).toBe(false);
    expect(() => decodeBotState({ ...delegate, status: 'CONNECTED' }, scope)).toThrow();
    expect(() => decodeBotState({ ...delegate, menu: 'CLUB' }, scope)).toThrow();
    expect(() => decodeBotState({ ...delegate, actions: ['REQUEST'] }, scope)).toThrow();
  });
});
