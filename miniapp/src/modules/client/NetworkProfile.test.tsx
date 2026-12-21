import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import NetworkProfile from './NetworkProfile';

vi.mock('../../app/providers/TelegramProvider', () => ({
  useTelegram: () => ({}),
}));

const space = {
  id: '10',
  name: 'Контур',
  nameVersion: '1',
  businessOwner: true,
};
const props = {
  credential: 'synthetic',
  id: '10',
  reportDirty: vi.fn(),
  reportPending: vi.fn(),
  back: vi.fn(),
};
const save = async () => {
  fireEvent.change(await screen.findByLabelText('Название сети'), {
    target: { value: 'Линия' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить название' }));
};
beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it.each([{ businessOwner: false }, { id: '11' }, { nameVersion: undefined }])(
  'does not show network details without the matching owner and version %o',
  async (change) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({ ...space, ...change }),
    );
    render(<NetworkProfile {...props} />);
    await screen.findByText(/только действующий владелец/);
    expect(screen.queryByLabelText('Название сети')).toBeNull();
    expect(screen.queryByText(space.name)).toBeNull();
  },
);

it('keeps the original retry after a response loss even when a fresh read sees the new version', async () => {
  const writes: RequestInit[] = [];
  let current = space;
  const reads: string[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (path, options) => {
    if (options?.method === 'PATCH') {
      writes.push(options);
      current = { ...space, name: 'Линия', nameVersion: '2' };
      if (writes.length === 1) throw new TypeError('Network offline');
    } else {
      reads.push(String(path));
    }
    return Response.json(current);
  });
  render(<NetworkProfile {...props} />);
  await save();
  const retry = 'Повторить ту же операцию';
  await screen.findByText(retry);
  fireEvent.focus(window);
  await waitFor(() => expect(reads.length).toBeGreaterThan(1));
  expect(writes).toHaveLength(1);
  fireEvent.click(await screen.findByText(retry));
  await screen.findByText('Сохранено');
  expect(writes).toHaveLength(2);
  expect(JSON.parse(String(writes[0].body))).toEqual({
    name: 'Линия',
    expectedVersion: '1',
  });
  expect(writes[1].body).toEqual(writes[0].body);
  const keys = writes.map((w) => new Headers(w.headers).get('Idempotency-Key'));
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
});

it('requires an explicit reload after a stale edit and never writes the new version automatically', async () => {
  let writes = 0;
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_path, options) => {
    if (options?.method === 'PATCH') {
      writes++;
      return Response.json({ code: 'version_conflict' }, { status: 409 });
    }
    return Response.json(
      writes ? { ...space, name: 'Океан', nameVersion: '2' } : space,
    );
  });
  render(<NetworkProfile {...props} />);
  await save();
  fireEvent.click(await screen.findByText('Загрузить актуальное название'));
  await screen.findByDisplayValue('Океан');
  expect(writes).toBe(1);
});

it('requires an explicit save before showing the original company label to guests', async () => {
  const writes: unknown[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_path, options) => {
    if (options?.method === 'PATCH')
      writes.push(JSON.parse(String(options.body)));
    return Response.json({ ...space, nameVersion: writes.length ? '2' : '1' });
  });
  render(<NetworkProfile {...props} />);
  const saveName = await screen.findByRole('button', {
    name: 'Сохранить название',
  });
  expect(writes).toHaveLength(0);
  fireEvent.click(saveName);
  await screen.findByText('Сохранено');
  expect(writes).toEqual([{ name: space.name, expectedVersion: '1' }]);
  expect(saveName.hasAttribute('disabled')).toBe(true);
});
