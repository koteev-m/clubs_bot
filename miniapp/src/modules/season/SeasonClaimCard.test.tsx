import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import SeasonClaimCard from './SeasonClaimCard';
import { seasonEvent, seasonStart, stationFragment, warmStation } from './launch';
import { withoutLaunchCredentials } from '../../shared/telegramLaunchPrivacy';

const ticket = '4'.repeat(32);
const launch = 'gc_84_x_' + ticket;
const root = '/api/guest-cabinet/clubs/84';
const preview = { state: 'preview', method: 'NFC', poster: true, event: 'Заря', confirmation: 'synthetic' };
function form(request: React.ComponentProps<typeof SeasonClaimCard>['request']) {
  const back = vi.fn(),
    passport = vi.fn();
  return {
    back,
    passport,
    ...render(
      <SeasonClaimCard
        root={root}
        club="Полюс"
        ticket={ticket}
        request={request}
        enabled
        back={back}
        backLabel="В клуб"
        passport={passport}
      />,
    ),
  };
}
const action = (name: string) => screen.findByRole('button', { name });
const commands = (request: ReturnType<typeof vi.fn>) => request.mock.calls.map(([, o]) => o.data.action);
afterEach(cleanup);

it('accepts a single scoped handoff and never persists launch credentials', () => {
  expect(seasonStart(launch)).toEqual({ club: '84', ticket });
  expect(stationFragment('#season=' + launch + '&tgWebAppVersion=8.0')).toBe(launch);
  expect(stationFragment('#season=' + launch + '&season=' + launch)).toBeUndefined();
  for (const other of [
    launch + 'x',
    launch.replace('_84_', '_0_'),
    launch.replace('_x_', '_i_'),
    launch.slice(1),
  ]) {
    expect(seasonStart(other)).toBeUndefined();
  }
  expect(warmStation(launch)).toBe(false);
  const on = (event: Event) => event.preventDefault();
  window.addEventListener(seasonEvent, on, { once: true });
  expect(warmStation(launch)).toBe(true);
  expect(
    JSON.parse(
      withoutLaunchCredentials(
        JSON.stringify({
          season: launch,
          tgWebAppData: 'discard',
          tgWebAppStartParam: launch,
          tgWebAppPlatform: 'ios',
        }),
      ),
    ),
  ).toEqual({ tgWebAppPlatform: 'ios' });
});
it('reads only on open and cancel, confirms once, then asks for status after response loss', async () => {
  const request = vi.fn().mockResolvedValueOnce(preview);
  const first = form(request);
  fireEvent.click(await action('Отменить'));
  expect(first.back).toHaveBeenCalledOnce();
  expect(commands(request)).toEqual(['preview']);
  first.unmount();
  request
    .mockResolvedValueOnce(preview)
    .mockRejectedValueOnce(new Error('lost'))
    .mockResolvedValueOnce({ ...preview, state: 'added' });
  const { passport } = form(request);
  const button = await action('Забрать афишу');
  fireEvent.click(button);
  fireEvent.click(button);
  const status = await action('Проверить результат');
  expect(request.mock.calls[2][1].data).toEqual({ action: 'confirm', confirmation: 'synthetic', ticket });
  fireEvent.click(status);
  await screen.findByText('Афиша добавлена в коллекцию');
  expect(commands(request)).toEqual(['preview', 'preview', 'confirm', 'status']);
  fireEvent.click(await action('Открыть паспорт'));
  expect(passport).toHaveBeenCalledOnce();
});
it('automatic credit goes straight to the passport unless a distinct task needs a mark', async () => {
  const request = vi.fn().mockResolvedValue({ ...preview, already: true });
  const view = form(request);
  fireEvent.click(await action('Открыть паспорт'));
  expect(view.passport).toHaveBeenCalledOnce();
  expect(screen.queryByText('Забрать афишу')).toBeNull();
  expect(commands(request)).toEqual(['preview']);
  view.unmount();
  request
    .mockResolvedValueOnce({
      ...preview,
      already: true,
      extraGoal: true,
      title: 'Сияние',
      deadline: '2026-12-26T00:00:00Z',
      zone: 'Europe/Moscow',
    })
    .mockResolvedValueOnce({ ...preview, state: 'collected' });
  form(request);
  fireEvent.click(await action('Подтвердить отметку'));
  await screen.findByText('Отметка сохранена');
  expect(screen.getByText(/учтено время подтверждения/)).toBeTruthy();
});
it('shows a timed task, does not invent a poster, rechecks consent after a lost write', async () => {
  const timed = {
    ...preview,
    title: 'Ритм',
    poster: false,
    zone: 'Europe/Moscow',
    deadline: '2026-12-26T00:00:00Z',
  };
  const request = vi
    .fn()
    .mockResolvedValueOnce(timed)
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce({ state: 'unconfirmed' })
    .mockResolvedValueOnce(timed);
  form(request);
  await screen.findByText(/03:00 включительно/);
  fireEvent.click(await action('Подтвердить отметку'));
  fireEvent.click(await action('Проверить результат'));
  await action('Подтвердить отметку');
  expect(screen.queryByText(/афиш/i)).toBeNull();
  expect(commands(request)).toEqual(['preview', 'confirm', 'status', 'preview']);
});
it('withdraws former guest data after access loss and blocks confirmation after a state change', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(preview)
    .mockRejectedValueOnce({ isAxiosError: true, response: { status: 409 } })
    .mockRejectedValueOnce({ isAxiosError: true, response: { status: 403 } });
  form(request);
  fireEvent.click(await action('Забрать афишу'));
  fireEvent.click(await action('Обновить условия'));
  await waitFor(() => expect(screen.getByText('Паспорт недоступен')).toBeTruthy());
  expect(screen.queryByText('Заря')).toBeNull();
  expect(screen.queryByText('Забрать афишу')).toBeNull();
  expect(commands(request)).toEqual(['preview', 'confirm', 'preview']);
});
it('offers a current passport when a tablet is gone without directing anyone to a stopped device', async () => {
  form(vi.fn().mockResolvedValue({ state: 'expired', method: 'SCREEN' }));
  await action('Открыть паспорт');
  expect(screen.queryByText(/планшет|сканир/i)).toBeNull();
});

it('explains what is saved if a QR adds a separate fact to an existing poster', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce({ ...preview, method: 'SCREEN', already: true })
    .mockResolvedValueOnce({ ...preview, method: 'SCREEN', state: 'collected' });
  form(request);
  await screen.findByText(/Для афиши повтор не нужен/);
  fireEvent.click(await action('Сохранить игровую отметку отдельно'));
  await screen.findByText(/Игровая отметка сохранена/);
  expect(screen.getByText('Афиша уже в коллекции')).toBeTruthy();
  expect(commands(request)).toEqual(['preview', 'confirm']);
});

it('shows only the elapsed deadlines in club time alongside an independent open task', async () => {
  const req = vi.fn().mockResolvedValue({
    ...preview,
    already: true,
    extraGoal: true,
    title: 'Утро',
    deadline: '2026-12-26T02:00:00Z',
    now: '2026-12-26T00:20:00Z',
    zone: 'Europe/Moscow',
    missed: [{ title: 'Ночная волна', deadline: '2026-12-26T00:00:00Z' }],
  });
  form(req);
  await action('Подтвердить отметку');
  expect(screen.getByText(/Ночная волна.*03:00/)).toBeTruthy();
  expect(screen.getByText(/05:00/)).toBeTruthy();
  expect(screen.getByText(/Утро/)).toBeTruthy();
  expect(commands(req)).toEqual(['preview']);
});

it.each([undefined, 'Unknown/Place'])(
  'does not guess a deadline when club time cannot be verified (%s)',
  async (zone) => {
    form(
      vi.fn().mockResolvedValue({
        ...preview,
        already: true,
        now: '2026-12-26T00:20:00Z',
        zone,
        missed: [{ title: 'Ночная волна', deadline: '2026-12-26T00:00:00Z' }],
      }),
    );
    await action('Сохранить игровую отметку отдельно');
    expect(screen.queryByText(/истёк|Ночная волна/)).toBeNull();
  },
);

it('respects server deadline classification within a single millisecond', async () => {
  form(
    vi
      .fn()
      .mockResolvedValue({
        ...preview,
        already: true,
        zone: 'Europe/Moscow',
        now: '2026-12-26T00:00:00.000001Z',
        missed: [{ title: 'Ночная волна', deadline: '2026-12-26T00:00:00Z' }],
      }),
  );
  await action('Сохранить игровую отметку отдельно');
  expect(screen.getByText(/Ночная волна.*03:00/)).toBeTruthy();
});
