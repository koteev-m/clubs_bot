import { describe, expect, it } from 'vitest';
import { actionCondition, coveredBy, desk, managerActions, presets, sections, selectAction } from './managerCapabilities';

const operations = 'client.club.operations.';
const money = operations + 'table_money.read';
const seat = operations + 'seat';
const deposit = operations + 'deposit.record';
const topUp = operations + 'top_up.record';

describe('individual manager access', () => {
  it('labels every action exactly once and keeps presets within offered actions', () => {
    const shown = sections.flatMap(([, codes]) => codes);
    expect(shown.sort()).toEqual(Object.keys(managerActions).sort());
    for (const { codes } of presets) {
      expect(new Set(codes).size).toBe(codes.length);
      expect(codes.every(code => shown.includes(code))).toBe(true);
      expect(codes).not.toContain('club.news.send');
      expect(codes).not.toContain(deposit);
      expect(codes).not.toContain(topUp);
    }
  });

  it('does not describe an isolated support or news grant as usable', () => {
    expect(actionCondition('support.reply', [])).toBeTruthy();
    expect(actionCondition('support.reply', ['support.view'])).toBeUndefined();
    expect(actionCondition('club.news.send', ['support.view'])).toBeTruthy();
    expect(actionCondition('club.news.send', ['client.club.calendar.write'])).toBeUndefined();
  });

  it('requires an explicit close grant and preserves the entrance on withdrawal of finance', () => {
    const manage = 'client.club.finance.shift.manage';
    const close = 'client.club.finance.shift.close';
    const entry = 'client.club.entrance.work';
    expect(presets.find(p => p.title === 'Финансы')?.codes).toEqual([manage]);
    expect(presets.every(p => !p.codes.includes(close))).toBe(true);
    const selected = selectAction([entry], close, true);
    expect(selected).toContain(manage);
    expect(selectAction(selected, manage, false)).toEqual([entry]);
    expect(selectAction(selected, close, false)).toEqual([entry, manage]);
  });

  it('restricts advertising to showcase and curated material', () => {
    expect(presets[0].codes).toEqual([
      'client.club.showcase.write', 'client.club.posters.write',
      'photo.reports.prepare', 'photo.reports.publish', 'music.playlists.prepare', 'music.playlists.publish',
    ]);
    expect(presets[1].codes).toContain(seat);
    expect(presets[1].codes).not.toContain(operations + 'booking.write');
    expect(presets[2].codes).toContain(operations + 'booking.write');
    expect(presets[2].codes).not.toContain(seat);
    expect(presets[3].codes).toContain(operations + 'analytics.read');
  });

  it('distinguishes a separate right from an action still enabled by a broad grant', () => {
    const calendar = 'client.club.calendar.write';
    const profile = 'client.club.profile.write';
    const posters = 'client.club.posters.write';
    const remaining = selectAction(presets[3].codes, posters, false);
    expect(coveredBy(posters, remaining)).toBe('изменение расписания');
    expect(coveredBy(posters, selectAction(remaining, calendar, false))).toBeUndefined();
    for (const code of ['client.club.showcase.write', 'photo.reports.prepare', 'photo.reports.publish']) {
      expect(coveredBy(code, [profile])).toBe('изменение профиля клуба');
      expect(coveredBy(code, [calendar])).toBeUndefined();
    }
  });

  it('selects explicit prerequisites and clears dependent actions on withdrawal', () => {
    const selected = selectAction(['support.view'], deposit, true);
    expect(new Set(selected)).toEqual(new Set(['support.view', desk, deposit, money, seat]));
    const both = selectAction(selected, topUp, true);
    expect(selectAction(both, desk, false)).toEqual(['support.view']);
    expect(selectAction(both, money, false).sort()).toEqual(['support.view', desk, seat].sort());
    expect(selectAction(both, seat, false)).not.toContain(deposit);
    expect(selectAction(both, seat, false)).toContain(topUp);
    expect(selectAction([], 'support.reply', true)).toEqual(['support.reply']);
  });
});
