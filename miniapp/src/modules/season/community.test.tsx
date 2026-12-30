import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ClubTitle } from './ClubTitle';
import { CommunityEditor } from './CommunityEditor';
import { warning, checkPolicies } from './community';

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const group = { name: 'Волна', mark: '01', stamp: 'one', discussion: true, channel: 'Афиша' };
const title = 'Главный тусовщик';
const now = '2026-12-26T02:00:00Z';
const until = '2026-12-28T02:00:00Z';
const item = { title, achievement: title, renewable: true, until, zone: 'Europe/Moscow', id: 'offer' };
const hidden = {
  club: 'Орбита',
  group,
  revision: 3,
  link: 'old',
  state: 'HIDDEN',
  wanted: false,
  now,
  offers: [item],
  previous: [],
};
const current = {
  ...hidden,
  state: 'SHOWN',
  title,
  wanted: true,
  until: '2026-12-27T02:00:00Z',
  zone: item.zone,
};
const click = async (name: string | RegExp) => fireEvent.click(await screen.findByRole('button', { name }));
const refresh = () =>
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });

it('validates public names in full', () => {
  const rule = { source: '1:1', title, renew: true, days: 1 };
  expect(title).toHaveLength(16);
  expect(checkPolicies([rule])).toBe('');
  for (const name of [title + 'я', 'Дома🥳', 'А\nБ', '  ', 'Админ\u200d'])
    expect(checkPolicies([{ ...rule, title: name }])).not.toBe('');
  expect(checkPolicies([rule, { ...rule, source: '1:2' }])).not.toBe('');
});

it.each([hidden, current, { ...current, title: 'Летний гость' }])(
  'discussion preview and safe back',
  async (value) => {
    const inner: { current: (() => void) | undefined } = { current: undefined };
    const api = vi.fn().mockResolvedValue(value);
    render(<ClubTitle request={api} url="/test" back={vi.fn()} inner={inner} />);
    await click(/Главный тусовщик/);
    const alert = await screen.findByText(warning);
    const confirm = await screen.findByRole('button', { name: 'Подтверждаю показ' });
    expect(alert.compareDocumentPosition(confirm) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    act(() => inner.current?.());
    expect(screen.queryByText(warning)).toBeNull();
    expect(api).toHaveBeenCalledTimes(1);
  },
);

it('never submits an expired approval when a link changes', async () => {
  const api = vi
    .fn()
    .mockResolvedValueOnce(hidden)
    .mockResolvedValue({ ...hidden, link: 'new', group: { ...group, name: 'Другая' } });
  render(<ClubTitle request={api} url="/test" back={vi.fn()} inner={{ current: undefined }} />);
  await click(/Главный тусовщик/);
  refresh();
  await screen.findByText('Другая');
  expect(screen.queryByText('Подтверждаю показ')).toBeNull();
  expect(api.mock.calls.every(([, req]) => !req.method)).toBe(true);
});

it('a lost hide response is not confirmation and never triggers an automatic write', async () => {
  const api = vi
    .fn()
    .mockResolvedValueOnce(current)
    .mockRejectedValueOnce(new Error())
    .mockResolvedValue(hidden);
  render(<ClubTitle request={api} url="/test" back={vi.fn()} inner={{ current: undefined }} />);
  await click('Скрыть титул');
  await screen.findByText(/Отзыв согласия не подтверждён сервером/);
  await click('Проверить состояние');
  await screen.findByText('Без титула');
  expect(api.mock.calls.filter(([, r]) => r.method === 'POST')).toHaveLength(1);
});

it('a service destination stops guest actions without asking the guest to choose a group', async () => {
  const api = vi.fn().mockResolvedValue({
    ...current,
    wanted: false,
    state: 'FOREIGN',
    reason: 'staff',
    offers: [],
  });
  render(<ClubTitle request={api} url="/test" back={vi.fn()} inner={{ current: undefined }} />);
  await screen.findByText('Показ недоступен. Достижения сохранены.');
  expect(screen.getByText(/Согласие отозвано. Снятие не подтверждено/)).toBeTruthy();
  expect(screen.getByText(/Проверьте подпись в группе/)).toBeTruthy();
  expect(screen.queryByText(/Выберите гостевую группу/)).toBeNull();
  expect(screen.queryByRole('button', { name: /Скрыть титул|Главный тусовщик/ })).toBeNull();
  expect(api).toHaveBeenCalledTimes(1);
});

it('keeps changing a protected destination next to its reason and before the saved titles', async () => {
  const api = vi.fn().mockResolvedValue({
    club: 'Орбита',
    active: group,
    reason: 'staff',
    policies: [{ source: '1:1', title, renew: true, days: 2 }],
    sources: [],
    previous: [],
    options: [],
  });
  render(<CommunityEditor request={api} url="/test" close={vi.fn()} />);
  const note = await screen.findByText(/Служебная группа или канал/);
  const edit = screen.getByRole('button', { name: 'Изменить подключение' });
  expect(note.nextElementSibling).toBe(edit);
  expect(edit.compareDocumentPosition(screen.getByText(title)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(edit);
  expect(screen.getByText('Выберите группу')).toBeTruthy();
  expect(api).toHaveBeenCalledTimes(1);
});

it('disconnect also requires the originally reviewed group', async () => {
  const config = {
    club: 'Орбита',
    revision: 2,
    active: group,
    policies: [],
    options: [],
    sources: [],
    previous: [],
  };
  const api = vi
    .fn()
    .mockResolvedValueOnce(config)
    .mockResolvedValue({ ...config, revision: 4, active: { ...group, name: 'Соседи' } });
  render(<CommunityEditor request={api} url="/test" close={vi.fn()} />);
  await click('Отключить группу');
  expect(screen.getByText('Отозвать показ и отключить')).toBeTruthy();
  refresh();
  await waitFor(() => expect(screen.queryByText('Отозвать показ и отключить')).toBeNull());
  expect(await screen.findByText('Соседи')).toBeTruthy();
  expect(api.mock.calls.every(([, req]) => !req.method)).toBe(true);
});
