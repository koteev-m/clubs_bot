import { describe, expect, it } from 'vitest';
import type { BotState } from './managedBot.api';
import { botDraft, matchesSettingsReceipt, reconcileBotDraft, type SettingsField } from './managedBot.drafts';

const snapshot: BotState = {
  clubId: '1', clientId: '7', version: '5', actor: 'OWNER', status: 'CONNECTED', usable: true,
  preview: true, publiclyAvailable: false, settingsIdentity: 'a'.repeat(64),
  permissions: ['APPEARANCE', 'WELCOME', 'MENU'], actions: [],
  appearance: 'Контур', welcome: 'Привет', menu: 'CLUB',
};
function editing() {
  const draft = botDraft(snapshot);
  return { ...draft, fields: { appearance: '  Контур ночью  ', welcome: 'Новый текст', menu: 'CLUB_AND_BOOKINGS' as const } };
}

describe('managed bot settings drafts', () => {
  it('normalizes the saved value and carries other edits across a verified save', () => {
    const saved = { ...snapshot, version: '6', appearance: 'Контур ночью' };
    const next = reconcileBotDraft(editing(), saved, {
      previous: snapshot, version: saved.version, section: 'appearance', value: 'Контур ночью', editedValue: '  Контур ночью  ',
    });
    expect(next.fields).toEqual({ appearance: saved.appearance, welcome: 'Новый текст', menu: 'CLUB_AND_BOOKINGS' });
    expect(reconcileBotDraft(next, { ...saved }).fields).toEqual(next.fields);
  });

  it.each([
    ['appearance', 'Другая метка'], ['welcome', ''], ['menu', 'CLUB_AND_BOOKINGS'],
  ] as const)('requires the value sent for %s even at the exact receipt revision', (section, value) => {
    const receipt = { previous: snapshot, version: '6', section, value, editedValue: value };
    expect(matchesSettingsReceipt(receipt, { ...snapshot, version: '6' })).toBe(false);
    expect(matchesSettingsReceipt(receipt, { ...snapshot, version: '6', [section]: value })).toBe(true);
    expect(matchesSettingsReceipt(receipt, { ...snapshot, version: '7', [section]: value })).toBe(false);
  });

  it('keeps local edits with a conflict notice and discards them across a different binding', () => {
    const draft = editing();
    const different = { ...snapshot, version: '6', welcome: 'Из другого сеанса' };
    const reconciled = reconcileBotDraft(draft, different);
    expect(reconciled.fields).toEqual(draft.fields);
    expect(reconciled.replaced).toEqual(['welcome'] satisfies SettingsField[]);
    for (const context of [{ settingsIdentity: 'b'.repeat(64) }, { clubId: '2' }]) {
      const changed = { ...different, ...context };
      expect(reconcileBotDraft(draft, changed).fields).toEqual(botDraft(changed).fields);
    }
  });

  it('drops the revoked field and never restores it from a local draft after regrant', () => {
    const partial: BotState = { ...snapshot, version: '7', permissions: ['APPEARANCE', 'MENU'], welcome: undefined };
    const revoked = reconcileBotDraft(editing(), partial);
    expect(revoked.fields.welcome).toBeUndefined();
    expect(revoked.fields.menu).toBe('CLUB_AND_BOOKINGS');
    expect(reconcileBotDraft(revoked, snapshot).fields.welcome).toBe(snapshot.welcome);
  });
});
