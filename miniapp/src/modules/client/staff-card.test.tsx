import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MyStaffCard } from './MyStaffCard';
import { StaffPortrait, useStaffThumbnails } from './StaffPortrait';

const ok = (body: object) => new Response(JSON.stringify(body), { status: 200 });
const card = {
  name: 'Анна',
  club: 'Полюс',
  version: '3',
  scope: 's',
  assignments: [{ role: 'FLOOR_MANAGER' }],
  image: 'AAAA',
};
const next = { ...card, club: 'Орбита', name: 'Лев', image: undefined };
function delayed() {
  let finish: (res: Response) => void = () => {};
  const promise = new Promise<Response>((resolve) => {
    finish = resolve;
  });
  return { promise, finish };
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('late photo cannot cross a club or an account switch', async () => {
  const old = delayed(),
    api = vi.fn().mockReturnValueOnce(old.promise).mockResolvedValueOnce(ok(next));
  vi.stubGlobal('fetch', api);
  const props = { reportPending: vi.fn(), back: { current: undefined } };
  const app = render(<MyStaffCard club="100" credential="one" {...props} />);
  app.rerender(<MyStaffCard club="101" credential="two" {...props} />);
  await screen.findByText('Лев');
  await act(async () => {
    old.finish(ok(card));
    await old.promise;
  });
  expect(screen.queryByText('Анна')).toBeNull();
  expect(app.container.querySelector('img')).toBeNull();
  expect(api.mock.calls[0][1].signal.aborted).toBe(true);
});
it('the same club and account lose their portrait upon loss of authority', async () => {
  const api = vi.fn().mockResolvedValueOnce(ok(card));
  vi.stubGlobal('fetch', api);
  const app = render(
    <MyStaffCard club="1" credential="one" reportPending={vi.fn()} back={{ current: undefined }} />,
  );
  await screen.findByText('Анна');
  expect(app.container.querySelector('img')).not.toBeNull();
  const lost = (credential: string) =>
    act(() => {
      window.dispatchEvent(new CustomEvent('client-authority-lost', { detail: { credential } }));
    });
  lost('two');
  expect(app.container.querySelector('img')).not.toBeNull();
  lost('one');
  expect(app.container.querySelector('img')).toBeNull();
  fireEvent(window, new Event('pageshow'));
  expect(api).toHaveBeenCalledTimes(1);
});
it('clears manager view on logout, even with a delayed response', async () => {
  const late = delayed();
  vi.stubGlobal('fetch', vi.fn().mockReturnValue(late.promise));
  const app = render(
    <StaffPortrait credential="one" club="1" name="Лев Петров" identity={{}} assignment="a" version="4" />,
  );
  fireEvent(window, new Event('pagehide'));
  await act(async () => {
    late.finish(ok({ image: 'AAAA', version: '4' }));
    await late.promise;
  });
  expect(app.container.querySelector('img')).toBeNull();
  expect(screen.getByText('ЛП')).toBeTruthy();
});
it('requests only a batch, no images when a card is not available', async () => {
  function List({ version }: { version?: string }) {
    const rows = useStaffThumbnails('one', '1', version);
    return <span>{Object.keys(rows ?? {}).length}</span>;
  }
  const api = vi.fn().mockResolvedValueOnce(ok({ a: { image: 'a' }, b: { image: 'b' } }));
  vi.stubGlobal('fetch', api);
  const view = render(<List />);
  expect(api).not.toHaveBeenCalled();
  view.rerender(<List version="1" />);
  await waitFor(() => expect(screen.getByText('2')).toBeTruthy());
  expect(JSON.parse(api.mock.calls[0][1].body)).toEqual({ action: 'list' });
  view.rerender(<List />);
  expect(screen.getByText('0')).toBeTruthy();
  expect(api).toHaveBeenCalledTimes(1);
});
it('rechecks a conflict and displays actual state instead of retrying', async () => {
  const api = vi
    .fn()
    .mockResolvedValueOnce(ok(card))
    .mockResolvedValueOnce(new Response('{}', { status: 409 }))
    .mockResolvedValueOnce(ok({ ...card, image: undefined }));
  vi.stubGlobal('fetch', api);
  const app = render(
    <MyStaffCard club="1" credential="one" reportPending={vi.fn()} back={{ current: undefined }} />,
  );
  fireEvent.click(await screen.findByText('Удалить'));
  fireEvent.click(await screen.findByText('Да, удалить фото'));
  await screen.findByText(/Карточка изменилась/);
  expect(app.container.querySelector('img')).toBeNull();
  expect(api.mock.calls.map(([, options]) => JSON.parse(options.body).action)).toEqual([
    'mine',
    'remove',
    'mine',
  ]);
});

it('uses the checked state after losing a removal acknowledgement and clears the notice on a new choice', async () => {
  const api = vi
    .fn()
    .mockResolvedValueOnce(ok(card))
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce(ok(card));
  vi.stubGlobal('fetch', api);
  render(<MyStaffCard club="1" credential="one" reportPending={vi.fn()} back={{ current: undefined }} />);
  fireEvent.click(await screen.findByText('Удалить'));
  fireEvent.click(await screen.findByText('Да, удалить фото'));
  await screen.findByText(/Ответ об удалении не получен/);
  await screen.findByText('Заменить фото');
  fireEvent.click(await screen.findByText('Удалить'));
  expect(screen.queryByText(/Ответ об удалении не получен/)).toBeNull();
  expect(api.mock.calls.map(([, options]) => JSON.parse(options.body).action)).toEqual([
    'mine',
    'remove',
    'mine',
  ]);
});

it('discards a whole thumbnail batch when the portrait version is no longer authorized', async () => {
  const unavailable = vi.fn();
  const api = vi.fn().mockResolvedValueOnce(new Response('{}', { status: 404 }));
  vi.stubGlobal('fetch', api);
  const view = render(
    <StaffPortrait
      identity={{}}
      name="Анна Соколова"
      club="10"
      credential="employee"
      assignment="a"
      version="9"
      onUnavailable={unavailable}
    />,
  );
  await waitFor(() => expect(unavailable).toHaveBeenCalledTimes(1));
  expect(view.container.querySelector('img')).toBeNull();
  expect(screen.getByText('АС')).toBeTruthy();
});
