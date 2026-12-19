import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ClubNights, consecutiveNights } from './GuestCalendar';
import type { Night } from './guest-api';

const dates = ['2028-02-28', '2028-02-29', '2028-03-01', '2028-03-02'];
const nights: Night[] = dates.map((businessDate, index) => ({
  id: String(index + 1), title: 'Вечер ' + (index + 1), businessDate, timezone: 'Asia/Tokyo',
  startsAt: businessDate + (index === 0 ? 'T15:30:00Z' : 'T13:00:00Z'),
  endsAt: businessDate + 'T20:00:00Z', cutoffAt: businessDate + 'T19:00:00Z',
}));

afterEach(cleanup);

it('uses adjacent business dates, including a leap day, even when local start dates coincide', () => {
  expect(consecutiveNights([])).toEqual([]);
  expect(consecutiveNights(nights)).toEqual(nights.slice(0, 3));
  expect(consecutiveNights([nights[0], ...nights.slice(2)])).toEqual([nights[0]]);
  expect(consecutiveNights([nights[0], nights[1], nights[3]])).toHaveLength(2);
});

it('routes each complete card to its own night, leaving later dates to the calendar and prioritizing checkout', () => {
  const reserve = vi.fn();
  const open = vi.fn();
  const calendar = vi.fn();
  render(<ClubNights nights={nights} hasDraft reserve={reserve} open={open} calendar={calendar} contact={vi.fn()} />);
  const cards = screen.getAllByRole('region');
  expect(cards).toHaveLength(3);
  expect(screen.queryByText(nights[3].title!)).toBeNull();
  cards.forEach((card, index) => {
    const actions = within(card);
    fireEvent.click(actions.getByText(nights[index].title!));
    expect(open).toHaveBeenLastCalledWith(nights[index].id);
    expect(reserve).toHaveBeenCalledTimes(index);
    const choose = actions.getByRole('button', { name: 'Выбрать стол' });
    expect(choose.className).toBe('gc-secondary');
    fireEvent.click(choose);
    expect(reserve).toHaveBeenLastCalledWith(nights[index].id);
  });
  fireEvent.click(screen.getByText('Все даты →'));
  expect(calendar).toHaveBeenCalledOnce();
});
