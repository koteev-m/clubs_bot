import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GuestMusic, type Release } from './GuestMusic';
import { GuestMusicStaff } from './GuestMusicStaff';

const request = vi.hoisted(() => vi.fn());
vi.mock('./guest-api', async () => ({
  ...(await vi.importActual<typeof import('./guest-api')>('./guest-api')), guestApi: () => request,
}));

const item: Release = {
  id: '12', title: 'До рассвета', artist: 'Резидент клуба', type: 'SET', revision: '3',
  hasCover: true, hasAudio: true, nightDate: '2026-11-28', nightTitle: 'Суббота', published: true,
};
const base = '/api/guest-club-music/7';
const credential = 'test-session';
const revoke = vi.fn();
beforeEach(() => {
  request.mockReset();
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: (blob: Blob) => 'blob:' + blob.type });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revoke });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  vi.stubGlobal('fetch', vi.fn(async (path: string) => ({
    ok: true, blob: async () => new Blob(['fixture'], { type: path.includes('/audio') ? 'audio/mpeg' : 'image/png' }),
  })));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('loads the club cover and loads authenticated audio only when the guest listens', async () => {
  request.mockResolvedValue({ items: [item], next: null });
  const view = render(<GuestMusic credential={credential} clubId="7" />);
  expect(await screen.findByText('28 ноября 2026 г. · Суббота')).toBeTruthy();
  await waitFor(() => expect(fetch).toHaveBeenCalledWith(base + '/12/cover?v=3', expect.objectContaining({
    headers: { 'X-Telegram-Init-Data': credential },
  })));
  expect(vi.mocked(fetch).mock.calls).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Слушать' }));
  const player = await screen.findByLabelText(item.title);
  expect(player.tagName).toBe('AUDIO');
  expect(player.getAttribute('src')).toBe('blob:audio/mpeg');
  view.unmount();
  expect(revoke).toHaveBeenCalledWith('blob:audio/mpeg');
  expect(revoke).toHaveBeenCalledWith('blob:image/png');
});

it('distinguishes a failed catalogue response from a successful empty club', async () => {
  request.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ items: [], next: null });
  render(<GuestMusic credential={credential} clubId="7" />);
  await screen.findByRole('alert');
  expect(screen.queryByText(/пока нет опубликованных/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  await screen.findByText(/пока нет опубликованных/);
});

it('a publication-only employee approves the displayed revision and cannot upload', async () => {
  request.mockResolvedValueOnce({ upload: false, publish: true, nights: [], catalogue: { items: [{ ...item, published: false }], next: null } })
    .mockResolvedValueOnce({ ...item, published: true, revision: '4' });
  render(<GuestMusicStaff credential={credential} clubId="7" />);
  const publish = await screen.findByRole('button', { name: 'Опубликовать' }) as HTMLButtonElement;
  expect(publish.disabled).toBe(true);
  expect(screen.queryByText('Добавить трек или DJ-сет')).toBeNull();
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(publish);
  await screen.findByRole('button', { name: 'Снять с публикации' });
  expect(request).toHaveBeenCalledWith(base + '/staff/12/publication', {
    method: 'POST', data: { publish: true, rightsConfirmed: true, revision: '3' }, signal: expect.any(AbortSignal),
  });
});

it('reads persisted favourites after a lost write response without replaying the write', async () => {
  request.mockResolvedValueOnce({ items: [{ ...item, favourite: false }], next: null })
    .mockRejectedValueOnce(new Error('response lost'))
    .mockResolvedValueOnce({ items: [{ ...item, favourite: true }], next: null })
    .mockResolvedValueOnce({ items: [{ ...item, favourite: true }], next: null })
    .mockResolvedValueOnce({ favourite: false });
  render(<GuestMusic credential={credential} clubId="7" />);
  fireEvent.click(await screen.findByRole('button', { name: 'В избранное' }));
  await screen.findByText(/Изменение не подтверждено/);
  expect(screen.queryByRole('button', { name: 'Убрать из избранного' })).toBeNull();
  expect(request.mock.calls.filter(([, options]) => options.method === 'PUT')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Обновить' }));
  await screen.findByRole('button', { name: 'Убрать из избранного' });
  fireEvent.click(screen.getByRole('button', { name: /^Избранное$/ }));
  await waitFor(() => expect(request).toHaveBeenCalledWith(base + '/favourites', expect.anything()));
  fireEvent.click(await screen.findByRole('button', { name: 'Убрать из избранного' }));
  await screen.findByText(/В избранном пока нет/);
});

it('discards delayed favourites and mutations after the account or club changes', async () => {
  let late: (result: unknown) => void = () => {};
  request.mockResolvedValueOnce({ items: [{ ...item, favourite: false }], next: null })
    .mockImplementationOnce(() => new Promise(resolve => { late = resolve; }))
    .mockResolvedValueOnce({ items: [], next: null });
  const view = render(<GuestMusic credential={credential} clubId="7" />);
  fireEvent.click(await screen.findByRole('button', { name: 'В избранное' }));
  view.rerender(<GuestMusic credential="another-account" clubId="8" />);
  await screen.findByText(/пока нет опубликованных/);
  await act(async () => late({ favourite: true }));
  expect(screen.queryByText(item.title)).toBeNull();
});

it('discards a catalogue response from a tab the guest already left', async () => {
  let late: (result: unknown) => void = () => {};
  request.mockImplementationOnce(() => new Promise(resolve => { late = resolve; }))
    .mockResolvedValueOnce({ items: [], next: null });
  render(<GuestMusic credential={credential} clubId="7" />);
  await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole('button', { name: /^Избранное$/ }));
  await screen.findByText(/В избранном пока нет/);
  await act(async () => late({ items: [{ ...item, favourite: false }], next: null }));
  expect(screen.queryByText(item.title)).toBeNull();
});
