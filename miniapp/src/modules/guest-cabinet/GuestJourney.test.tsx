import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GuestFloor, type GuestFloorView } from './GuestFloor';
import { type Floor } from './guest-api';
import { GuestInvitations } from './GuestInvitations';
import { WaitingNotice } from './GuestCheckout';

const read = vi.hoisted(() => vi.fn());
vi.mock('./guest-api', async () => ({
  ...(await vi.importActual<typeof import('./guest-api')>('./guest-api')),
  guestApi: () => read,
}));

const night = {
  id: '15',
  title: 'Частота',
  timezone: 'Europe/Moscow',
  startsAt: '2026-12-25T20:00:00Z',
  endsAt: '2026-12-26T03:00:00Z',
  cutoffAt: '2026-12-26T02:00:00Z',
  businessDate: '2026-12-25',
};
const invite = {
  id: 'guest-one',
  name: 'Анна',
  club: 'Контур',
  night,
  conditions: 'До 01:00',
  status: 'ACCEPTED',
  expiresAt: '2026-12-25T22:00:00Z',
  qr: 'synthetic-demo',
};
const before = Date.parse('2026-12-25T21:58:00Z');
beforeEach(() => { read.mockReset(); });
afterEach(cleanup);

it('withdraws the invitation QR on expiry without inventing a door decision', async () => {
  read.mockResolvedValue({ invitations: [invite] });
  const props = { clubId: '1', credential: 'fixture' };
  const result = render(<GuestInvitations {...props} now={before} />);
  await screen.findByRole('button', { name: 'Показать QR для входа' });
  result.rerender(
    <GuestInvitations {...props} now={Date.parse(invite.expiresAt)} />,
  );
  expect(screen.queryByRole('button', { name: /Показать QR/ })).toBeNull();
  expect(screen.getByText(/Обновите статус или уточните/)).toBeTruthy();
  expect(screen.queryByText(/отказ|запре[тщ]|вход отмечен/i)).toBeNull();
});

it('clears the last QR and private detail when a new read loses access', async () => {
  read
    .mockResolvedValueOnce({ invitations: [invite] })
    .mockRejectedValueOnce({ response: { status: 403 } });
  render(<GuestInvitations clubId="1" credential="fixture" now={before} />);
  await screen.findByRole('button', { name: 'Показать QR для входа' });
  fireEvent.click(screen.getByRole('button', { name: 'Обновить статус' }));
  await screen.findByRole('alert');
  expect(screen.queryByText(invite.conditions)).toBeNull();
  expect(screen.queryByRole('button', { name: /Показать QR/ })).toBeNull();
});

it('keeps the club date visible when arrival and waiting both fall after midnight', () => {
  render(
    <WaitingNotice
      minutes={20}
      nightEnd={night.endsAt}
      zone={night.timezone}
      reference={night.startsAt}
      arrival="2026-12-25T21:20:00Z"
      until="2026-12-25T21:40:00Z"
      contact={vi.fn()}
    />,
  );
  expect(screen.getByText(/00:40 \(26 дек/)).toBeTruthy();
});

it('restores the hall filter only for the same night and still uses current availability', () => {
  const floor: Floor = {
    night,
    halls: ['Первый', 'Второй'].map((name, index) => ({
      name,
      id: String(index),
      plan: null,
      layoutRevision: '1',
      tables: Array.from({ length: 6 }, (_, i) => ({
        id: String(i + 10 * index),
        tableNumber: i + 10 * index,
        label: 'У окна',
        minDeposit: '5000',
        capacity: 4,
        x: null,
        y: null,
        available: i > 3,
      })),
    })),
  };
  const view: GuestFloorView = {
    nightId: night.id,
    hallId: '1',
    map: false,
    availableOnly: true,
  };
  const props = {
    root: '/',
    credential: 'guest',
    busy: false,
    onSelect: vi.fn(),
    setView: vi.fn(),
    view,
  };
  const result = render(<GuestFloor floor={floor} {...props} />);
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
  expect(screen.getByText('№ 15 · У окна')).toBeTruthy();
  const closed = {
    ...floor.halls[1],
    tables: floor.halls[1].tables.map((table) => ({
      ...table,
      available: false,
    })),
  };
  result.rerender(
    <GuestFloor floor={{ ...floor, halls: [closed] }} {...props} />,
  );
  expect(screen.queryByRole('listitem')).toBeNull();
  expect(screen.getByText(/нет свободных столов/)).toBeTruthy();
  result.rerender(
    <GuestFloor
      floor={{ ...floor, night: { ...night, id: '16' } }}
      {...props}
    />,
  );
  expect(screen.getAllByRole('listitem')).toHaveLength(6);
  expect(screen.getByText('№ 5 · У окна')).toBeTruthy();
  expect(screen.queryByText('№ 15 · У окна')).toBeNull();
});
