import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PromoterAnalytics, PromoterOutcomeMetrics } from './PromoterAnalytics';

vi.mock('../../app/providers/TelegramProvider', () => ({ useTelegram: () => ({}) }));

const base = { personal: 2, arrivals: 1 };
const bookings = { BOOKED: 1, CONFIRMED: 2, SEATED: 3, CANCELLED: 4, NO_SHOW: 5 };
const current = { ...base, bookings, creditedSeatings: { count: 7, partial: false } };

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function value(label: string) {
  return screen.getByText(label, { selector: 'dt' }).nextElementSibling?.textContent;
}

it('keeps the five booking statuses separate from credit including bookings on an older server', () => {
  const { rerender } = render(<PromoterOutcomeMetrics metrics={{ ...base, bookings }} />);
  expect(screen.getByText('Зачтённые посадки · нет данных')).toBeTruthy();
  expect(value('Всего')).toBe('15');
  rerender(<PromoterOutcomeMetrics metrics={current} />);
  expect(value('Зачтённые посадки')).toBe('7');
  expect(value('Брони с посадкой')).toBe('3');
  expect(value('Всего')).toBe('15');
});

it('shows the confirmed personal count without exposing either restricted family', () => {
  render(<PromoterOutcomeMetrics metrics={{ ...base, creditedSeatings: { count: 1, partial: false } }} />);
  expect(value('Зачтённые посадки')).toBe('1');
  expect(screen.queryByText('Добавлено вручную')).toBeNull();
  expect(screen.queryByText('Мои бронирования')).toBeNull();
  expect(screen.queryByText('Брони с посадкой')).toBeNull();
});

it('distinguishes a verified zero from an incomplete subtotal and an unavailable source', () => {
  const { rerender } = render(<PromoterOutcomeMetrics metrics={{ ...base, creditedSeatings: { count: 0, partial: false } }} />);
  expect(value('Зачтённые посадки')).toBe('0');
  expect(screen.queryByText(/неполные/)).toBeNull();
  rerender(<PromoterOutcomeMetrics metrics={{ ...base, creditedSeatings: { count: 0, partial: true } }} />);
  expect(value('Зачтённые посадки')).toBe('0');
  expect(screen.getByText(/Данные неполные/)).toBeTruthy();
  for (const credit of [null, { count: -1, partial: false }, { count: 0.5, partial: true }]) {
    rerender(<PromoterOutcomeMetrics metrics={{ ...base, creditedSeatings: credit }} />);
    expect(screen.getByText('Зачтённые посадки · недоступно')).toBeTruthy();
    expect(screen.queryByText('0')).toBeNull();
  }
});

it('drops the previous count and booking rows on foreground, including while the denial is pending', async () => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  let deny!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => { deny = resolve; });
  const fetch = vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json({ timezone: 'Europe/Moscow', totals: current, nights: [], partial: false }))
    .mockReturnValueOnce(pending);
  render(<PromoterAnalytics credential="synthetic" club="1" clubName="Полюс" leave={() => {}} />);
  await screen.findByText('7');
  fireEvent(window, new Event('focus'));
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(screen.queryByText('7')).toBeNull();
  await act(async () => deny(Response.json({ code: 'not_found' }, { status: 404 })));
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(screen.queryByText('Мои бронирования')).toBeNull();
  expect(screen.queryByText('7')).toBeNull();
});
