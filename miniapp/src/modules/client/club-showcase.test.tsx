import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ClubCabinet from './ClubCabinet';
import ClubCalendar from './ClubCalendar';
import ClubShowcaseImage from './ClubShowcaseImage';
import { type ShowcaseDraft, type ShowcaseSnapshot } from './clubShowcase.types';
import { clubToday } from './calendar';
import { FilePickerSession } from '../../shared/ui/FilePickerInput';

vi.mock('../../app/providers/TelegramProvider', () => ({
  useTelegram: () => ({}),
}));

const root = '/api/client/clubs/42/showcase';
const credential = 'synthetic-showcase-editor';
const club = { id: '42', clientId: '1', clientName: 'Организация', name: 'Пример', timezone: 'UTC' };
const profile = { ...club, permissions: ['client.club.read', 'client.club.profile.write'] };
const draft: ShowcaseDraft = { photos: [] };
const initial: ShowcaseSnapshot = { version: '1', publishedVersion: null, club, draft, assets: {} };
const assetId = 'f4eee720-584c-4c05-a3dd-2c57119d54a9';
const apiImage = (variant: string) => ({ width: 640, height: 400, url: root + '/assets/' + assetId + '/' + variant });
const asset = { preview: apiImage('preview'), full: apiImage('full') };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const client = (permissions = profile.permissions) => ({ ...profile, permissions });

function management() {
  return render(<ClubCabinet id="42" credential={credential} mode="management"
    open={vi.fn()} back={vi.fn()} reportDirty={vi.fn()} reportPending={vi.fn()} />);
}

beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined); });
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('opens from management and separates scoped upload, saved draft and confirmed publication with an identical retry', async () => {
  let state = initial;
  const saves: unknown[] = [];
  const publishes: Array<{ key?: string; body: unknown }> = [];
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, request) => {
    const path = String(input);
    const headers = request?.headers as Record<string, string>;
    expect(headers['X-Telegram-Init-Data']).toBe(credential);
    if (path.endsWith('/profile')) return json(profile);
    if (path === root) return json(state);
    if (path === root + '/upload') {
      expect(headers['Idempotency-Key']).toMatch(/^[a-f\d-]{36}$/);
      expect(headers['Content-Type']).toBeUndefined();
      expect((request?.body as FormData).get('file')).toBeInstanceOf(File);
      return json({ assetId, ...asset });
    }
    if (path === asset.preview.url) {
      expect(request?.redirect).toBe('error');
      expect(request?.cache).toBe('no-store');
      return new Response(null, { status: 404 });
    }
    const payload = JSON.parse(String(request?.body));
    if (path === root + '/draft') {
      saves.push(payload);
      state = { ...state, version: '2', draft: payload.draft, assets: { [assetId]: asset } };
      return json(state);
    }
    if (path === root + '/publish') {
      publishes.push({ key: headers['Idempotency-Key'], body: payload });
      if (publishes.length === 1) throw new Error('synthetic connection loss');
      state = { ...state, publishedVersion: '2' };
      return json(state);
    }
    throw new Error('Unexpected path ' + path);
  });

  management();
  fireEvent.click(await screen.findByRole('button', { name: /Оформление клуба/ }));
  fireEvent.change(await screen.findByLabelText('Загрузить · Обложка'), {
    target: { files: [new File([Uint8Array.from([
      137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1,
    ])], 'cover.png', { type: 'image/png' })] },
  });
  const cover = await screen.findByRole('region', { name: 'Обложка' });
  fireEvent.change(await within(cover).findByLabelText('Описание изображения · Обложка'), { target: { value: 'Свет в зале' } });
  fireEvent.change(within(cover).getByLabelText('По горизонтали'), { target: { value: '30' } });
  expect(screen.getByText('Есть несохранённые изменения.')).toBeTruthy();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Опубликовать' }).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить черновик' }));
  await screen.findByText('Черновик сохранён');
  expect(screen.getByText('Сохранены неопубликованные изменения')).toBeTruthy();
  expect(screen.queryByText('Есть несохранённые изменения.')).toBeNull();
  expect(saves).toEqual([{ expectedVersion: '1', draft: {
    logo: null, logoPresentation: 'MARK_AND_NAME',
    cover: { assetId, alt: 'Свет в зале', focusX: 0.3, focusY: 0.5 }, photos: [],
  } }]);
  expect(publishes).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Опубликовать' }));
  expect(publishes).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Подтвердить' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Повторить ту же операцию' }));
  await screen.findByText('Оформление опубликовано');
  expect(publishes).toEqual([
    { key: publishes[0].key, body: { expectedVersion: '2' } },
    { key: publishes[0].key, body: { expectedVersion: '2' } },
  ]);
  expect(fetch.mock.calls.some(([url]) => url === asset.preview.url)).toBe(true);
});

it('keeps appearance out of management for a read-only assignment', async () => {
  const read = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(client(['client.club.read'])));
  management();
  await screen.findByText('Управление клубом', { selector: 'h2' });
  expect(screen.queryByRole('button', { name: /Оформление клуба/ })).toBeNull();
  expect(read.mock.calls.every(([url]) => String(url).endsWith('/profile'))).toBe(true);
});

it('does not start a prepared upload if Telegram authorization became unavailable', async () => {
  let signed = true;
  const requests = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) =>
    json(String(input).endsWith('/profile') ? profile : initial));
  render(<FilePickerSession.Provider value={{ ready: true, isCurrent: () => signed }}>
    <ClubCabinet id="42" credential={credential} mode="management"
      open={vi.fn()} back={vi.fn()} reportDirty={vi.fn()} reportPending={vi.fn()} />
  </FilePickerSession.Provider>);
  fireEvent.click(await screen.findByRole('button', { name: /Оформление клуба/ }));
  const field = await screen.findByLabelText<HTMLInputElement>('Загрузить · Обложка');
  const file = new File([Uint8Array.from([
    137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1,
  ])], 'cover.png', { type: 'image/png' });
  fireEvent.change(field, { target: { files: [file] } });
  signed = false;
  await screen.findByText(/Загрузка приостановлена/);
  expect(requests.mock.calls.some(([url]) => String(url).endsWith('/upload'))).toBe(false);
  expect(field.closest('fieldset')?.disabled).toBe(false);
});

it('opens the same editor from a canonical night and hides edit access for preview dates', async () => {
  const number = '55';
  const night = {
    id: number, title: 'Исходное название', timezone: 'UTC',
    startsAt: '2027-01-02T21:00:00Z', endsAt: '2027-01-03T05:00:00Z',
  };
  const savedNight = { businessDate: '2027-01-02', nightId: number, source: 'WEEKEND_RULE', opensAt: night.startsAt, closesAt: night.endsAt };
  const requests: string[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const path = String(input);
    requests.push(path);
    if (path.endsWith('/calendar')) return json({
      clubId: '42', name: 'Пример', timezone: 'UTC', version: '1', canWrite: true,
      weekly: [], holidays: [], exceptions: [], invalidDates: [],
      reconciliation: { businessDate: clubToday('UTC'), storedDates: [] },
      nights: [savedNight, { ...savedNight, businessDate: '2027-01-09', nightId: null }],
    });
    if (path === root + '/nights/' + number) return json({ ...initial, night });
    throw new Error('Unexpected path ' + path);
  });
  render(<ClubCalendar id="42" credential={credential} back={vi.fn()} reportDirty={vi.fn()} reportPending={vi.fn()} />);
  await screen.findByText('Номер ночи: 55.', { exact: false });
  const options = screen.getAllByText('Оформление ночи', { selector: 'button' });
  expect(options).toHaveLength(1);
  fireEvent.click(options[0]);
  await screen.findByRole('heading', { name: 'Оформление ночи' });
  await screen.findByLabelText('Название ночи');
  expect(requests).toContain(root + '/nights/55');
});

it('never sends credentials for an image outside the current club and editor scope', async () => {
  const request = vi.spyOn(globalThis, 'fetch');
  render(<ClubShowcaseImage access={{ credential, path: root }}
    reference={{ assetId, alt: 'Закрытый снимок', focusX: 0.5, focusY: 0.5 }}
    image={{ ...asset.preview, url: asset.preview.url.replace('/42/', '/43/') }}
    variant="preview" className="gs-cover" />);
  await waitFor(() => expect(screen.getByRole('img', { name: 'Закрытый снимок' })).toBeTruthy());
  expect(request).not.toHaveBeenCalled();
});

it('dismisses a publication confirmation if another employee replaces the saved version', async () => {
  let state = { ...initial, version: '3', publishedVersion: '2' };
  const publish = vi.fn();
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const path = String(input);
    if (path.endsWith('/profile')) return json(profile);
    if (path === root) return json(state);
    if (path.endsWith('/publish')) publish();
    return json({}, 404);
  });
  management();
  fireEvent.click(await screen.findByRole('button', { name: /Оформление клуба/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Опубликовать' }));
  await screen.findByRole('button', { name: 'Подтвердить' });
  state = { ...state, version: '4' };
  fireEvent(window, new Event('client-session-resumed'));
  await screen.findByText(/Версия изменилась/);
  expect(screen.queryByRole('button', { name: 'Подтвердить' })).toBeNull();
  expect(screen.getByText(/Для гостей опубликована версия 2/)).toBeTruthy();
  expect(publish).not.toHaveBeenCalled();
});
