import type { BotState } from './managedBot.api';

const sections = ['appearance', 'welcome', 'menu'] as const;
export type SettingsField = typeof sections[number];
type Fields = Pick<BotState, SettingsField>;
export type SettingsReceipt = { previous: BotState; version: string; section: SettingsField; value: string; editedValue: string };
type Draft = { snapshot: BotState; baseline: Fields; fields: Fields; replaced: SettingsField[] };

function liveFields(state: BotState): Fields {
  const { appearance, welcome, menu, permissions } = state;
  return {
    appearance: permissions.includes('APPEARANCE') ? appearance : undefined,
    welcome: permissions.includes('WELCOME') ? welcome : undefined,
    menu: permissions.includes('MENU') ? menu : undefined,
  };
}

export function settingsBinding(state: BotState) {
  // Within V113, disconnect is terminal. Keep explicit binding identity when
  // supplied so a changed boot/connection cannot inherit an open editor.
  return JSON.stringify([state.clientId, state.clubId, state.actor, state.settingsIdentity ?? null]);
}

export function matchesSettingsReceipt(receipt: SettingsReceipt, state: BotState) {
  return receipt.version === state.version &&
    settingsBinding(receipt.previous) === settingsBinding(state) &&
    liveFields(state)[receipt.section] === receipt.value;
}

export function botDraft(snapshot: BotState): Draft {
  const baseline = liveFields(snapshot);
  return { snapshot, baseline, fields: { ...baseline }, replaced: [] };
}

export function reconcileBotDraft(draft: Draft, state: BotState, receipt?: SettingsReceipt): Draft {
  const next = botDraft(state);
  const sameBinding = settingsBinding(draft.snapshot) === settingsBinding(state);
  const saved = receipt && receipt.previous.version === draft.snapshot.version && matchesSettingsReceipt(receipt, state);
  const conflicts = new Set(draft.replaced);
  function carry<K extends SettingsField>(section: K) {
    const current = next.baseline[section];
    const local = draft.fields[section];
    if (current === undefined || local === undefined) {
      conflicts.delete(section);
      return;
    }
    if (saved && receipt.section === section && local === receipt.editedValue) {
      conflicts.delete(section);
      return;
    }
    if (local === draft.baseline[section] || local === current) return;
    if (sameBinding) next.fields[section] = local;
    if (!sameBinding || current !== draft.baseline[section]) conflicts.add(section);
  }
  sections.forEach(carry);
  next.replaced = [...conflicts];
  return next;
}
