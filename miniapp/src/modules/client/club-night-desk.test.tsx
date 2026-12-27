import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import ClubManagement from './ClubManagement';
import ClubNightDesk from './ClubNightDesk';
import type { Command, Desk, Table } from './clubNightDesk.types';
import { permissions } from './clubNightDesk.types';
import type { ClubProfile } from './onboarding.types';

vi.mock('../../app/providers/TelegramProvider', () => ({
  useTelegram: () => ({}),
}));

const profile: ClubProfile = {
  id: '42',
  clientId: '11',
  clientName: 'Организация',
  name: 'Синтетический клуб',
  description: '',
  timezone: 'Europe/Moscow',
  countryCode: 'RU',
  city: 'Москва',
  address: '',
  unit: '',
  version: '1',
  savedAt: null,
  permissions: ['client.club.read', ...Object.values(permissions)],
  availableActions: [],
};
const free: Table = {
  id: '1',
  number: 1,
  label: 'Стол 1',
  capacity: 6,
  status: 'free',
  sessionId: null,
  lastSessionId: null,
  bookingId: null,
};
const view = (): Desk => ({
  actorId: '99',
  clientId: '11',
  clubId: '42',
  permissions: Object.values(permissions),
  night: {
    id: '7',
    businessDate: '2026-11-27',
    opensAt: new Date(Date.now() - 3600000).toISOString(),
    closesAt: new Date(Date.now() + 3600000).toISOString(),
  },
  halls: [{ id: '5', name: 'Основной зал', tables: [structuredClone(free)] }],
  bookings: [],
  categories: {
    version: '3',
    primary: { id: '1', name: 'Бар' },
    extras: [{ id: '2', name: 'Шары' }],
  },
});
const response = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });
const receipt = (command: Command) => ({
  action: command.action,
  nightId: command.nightId,
  tableId: command.tableId,
  sessionId:
    command.action === 'seat' ||
    command.action === 'top_up' ||
    command.action === 'release'
      ? '57'
      : null,
  bookingId: command.bookingId ?? 'booking-created',
  operationId: command.amountMinor ? '15' : undefined,
  amountMinor: command.amountMinor,
  method: command.method,
  cashMinor: command.cashMinor,
  cardMinor:
    command.cashMinor && command.amountMinor
      ? (BigInt(command.amountMinor) - BigInt(command.cashMinor)).toString()
      : undefined,
});
const deferred = () => {
  let finish!: (value: Response) => void;
  return {
    promise: new Promise<Response>((resolve) => {
      finish = resolve;
    }),
    resolve: (value: Response) => finish(value),
  };
};
function mount(credential = 'synthetic') {
  return render(<ClubNightDesk profile={profile} credential={credential} />);
}
function useServer(
  get: () => Desk | Promise<Response>,
  onPost: (command: Command, key: string) => Response | Promise<Response>,
) {
  return vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (url, options) => {
      expect(String(url)).toBe('/api/client/clubs/42/operations');
      expect(options?.cache).toBe('no-store');
      if (options?.method === 'POST') {
        const key = (options.headers as Record<string, string>)[
          'Idempotency-Key'
        ];
        expect(key).toBeTruthy();
        return onPost(JSON.parse(String(options.body)), key);
      }
      const data = await get();
      return data instanceof Response ? data : response(data);
    });
}
function amount(form: HTMLElement, value: string) {
  fireEvent.change(within(form).getByLabelText('Фактически получено'), {
    target: { value },
  });
}
async function openTable() {
  fireEvent.click(await screen.findByRole('button', { name: 'Столы' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Стол 1' }));
}
async function openSeat() {
  await openTable();
  fireEvent.click(
    await screen.findByRole('button', { name: 'Посадить · Стол 1' }),
  );
  return screen.getByRole('form', { name: 'Посадка гостей' });
}
function submitDeposit(form: HTMLElement) {
  fireEvent.click(
    within(form).getByRole('button', { name: 'Посадить и записать оплату' }),
  );
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  sessionStorage.clear();
  vi.useRealTimers();
});

it('offers immediate walk-in seating and records cash with an exact automatic remainder', async () => {
  const current = view();
  const writes = vi.fn((command: Command) => {
    current.halls[0].tables[0] = {
      ...free,
      status: 'seated',
      sessionId: '57',
      lastSessionId: '57',
    };
    return response(receipt(command));
  });
  useServer(() => current, writes);
  mount();
  await screen.findByRole('button', { name: 'Посадить гостей' });
  const form = await openSeat();
  const confirm = within(form).getByRole('button', {
    name: 'Посадить и записать оплату',
  });
  amount(form, '15000');
  fireEvent.change(within(form).getByLabelText('Шары'), {
    target: { value: '17000' },
  });
  fireEvent.click(within(form).getByRole('radio', { name: 'Наличные' }));
  expect((confirm as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(within(form).getByLabelText('Шары'), {
    target: { value: '3000' },
  });
  expect(within(form).getByText(/12\s000,00/)).toBeTruthy();
  expect(within(form).getByText(/15\s000,00/)).toBeTruthy();
  submitDeposit(form);
  await screen.findByText('Стол 1 · гости посажены');
  expect(writes).toHaveBeenCalledWith(
    {
      action: 'seat',
      nightId: '7',
      tableId: '1',
      expectedLastSessionId: null,
      mode: 'DEPOSIT',
      amountMinor: '1500000',
      method: 'CASH',
      categoryVersion: '3',
      extras: { '2': '300000' },
    },
    expect.any(String),
  );
  await screen.findByText('Занят');
  expect(screen.getByText(/Записано .*Наличные/)).toBeTruthy();
  const tableCard = await screen.findByRole('region', { name: 'Карточка стола' });
  expect(within(tableCard).getByText('Занят')).toBeTruthy();
  fireEvent.click(within(tableCard).getByRole('button', { name: 'К столам' }));
  expect(screen.queryByRole('region', { name: 'Карточка стола' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Стол 1' })).toBeTruthy();
});

it('splits mixed tender independently of allocation and preserves the exact lost-response retry', async () => {
  const writes = vi.fn<[Command, string], Response>();
  writes.mockImplementationOnce(() => response({}, 503));
  writes.mockImplementation((command) => response(receipt(command)));
  useServer(view, writes);
  const initial = mount();
  const form = await openSeat();
  const confirm = within(form).getByRole('button', {
    name: 'Посадить и записать оплату',
  }) as HTMLButtonElement;
  amount(form, '15000');
  fireEvent.click(within(form).getByRole('radio', { name: 'Комбинированная' }));
  const cash = within(form).getByLabelText('Наличными');
  for (const invalid of ['0', '15000', '15001']) {
    fireEvent.change(cash, { target: { value: invalid } });
    expect(confirm.disabled).toBe(true);
  }
  fireEvent.change(cash, { target: { value: '5000' } });
  fireEvent.change(within(form).getByLabelText('Шары'), {
    target: { value: '3000' },
  });
  expect(within(form).getByText(/10\s000,00 ₽/)).toBeTruthy();
  expect(within(form).getByText(/12\s000,00/)).toBeTruthy();
  submitDeposit(form);
  expect(await screen.findByText(/Неизвестно, сохранена ли исходная запись/)).toBeTruthy();
  const [command, key] = writes.mock.calls[0];
  expect(command).toMatchObject({
    method: 'MIXED',
    amountMinor: '1500000',
    cashMinor: '500000',
    extras: { '2': '300000' },
  });
  initial.unmount();
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Проверить исходную запись' }));
  await screen.findByText('Стол 1 · гости посажены');
  expect(writes).toHaveBeenLastCalledWith(command, key);
  expect(screen.getByText(/наличными 5\s000,00 · картой 10\s000,00/)).toBeTruthy();
});

it('keeps the unknown seating receipt through a rejected credential and retries with the same key', async () => {
  const writes = vi.fn<[Command, string], Response>();
  writes.mockImplementationOnce(() => response({}, 503));
  writes.mockImplementation((command) => response(receipt(command)));
  let expired = false;
  useServer(() => expired ? Promise.resolve(response({ code: 'unauthorized' }, 401)) : view(), writes);
  const current = mount();
  const form = await openSeat();
  fireEvent.change(within(form).getByLabelText('Режим посадки'), { target: { value: 'BILL' } });
  fireEvent.click(within(form).getByRole('button', { name: 'Посадить гостей' }));
  await screen.findByRole('button', { name: 'Проверить исходную запись' });
  const [body, key] = writes.mock.calls[0];
  expired = true;
  fireEvent(window, new Event('focus'));
  await screen.findByText(/Нужна свежая авторизация/);
  current.unmount();

  expired = false;
  mount('synthetic-reopened');
  fireEvent.click(await screen.findByRole('button', { name: 'Проверить исходную запись' }));
  await screen.findByText('Стол 1 · гости посажены');
  expect(writes.mock.calls).toEqual([[body, key], [body, key]]);
});

it('offers an independent card top-up with all money in the main category', async () => {
  const current = view();
  current.halls[0].tables[0] = {
    ...free,
    status: 'seated',
    sessionId: '57',
    lastSessionId: '57',
    payments: [{ operationId: '2', amountMinor: '80000', method: 'CASH' }],
  };
  const writes = vi.fn((command: Command) => response(receipt(command)));
  useServer(() => current, writes);
  mount();
  await openTable();
  fireEvent.click(
    await screen.findByRole('button', { name: 'Внести доплату · Стол 1' }),
  );
  const form = screen.getByRole('form', { name: 'Доплата по посадке' });
  expect(within(form).getByText(/800,00 ₽ · Наличные/)).toBeTruthy();
  const cash = within(form).getByRole('radio', {
    name: 'Наличные',
  }) as HTMLInputElement;
  expect(cash.checked).toBe(false);
  amount(form, '20,75');
  fireEvent.click(within(form).getByRole('radio', { name: 'Карта' }));
  expect(within(form).getAllByText('20,75')).toHaveLength(2);
  fireEvent.click(
    within(form).getByRole('button', { name: 'Записать доплату' }),
  );
  await screen.findByText('Стол 1 · доплата записана');
  expect(writes).toHaveBeenCalledWith(
    {
      action: 'top_up',
      nightId: '7',
      tableId: '1',
      expectedLastSessionId: '57',
      sessionId: '57',
      amountMinor: '2075',
      method: 'CARD',
      categoryVersion: '3',
      extras: {},
    },
    expect.any(String),
  );
});

it.each([
  ['BOOKED', 'Подтверждена'],
  ['CONFIRMED', 'Подтверждена'],
  ['CANCELLED', 'Отменена'],
  ['NO_SHOW', 'Не пришли'],
])('shows the textual booking status %s separately in list and details', async (status, label) => {
  const current = view();
  current.bookings = [{
    id: 'book', tableId: '1', guestName: 'Гость', guests: 3, status,
    updatedAt: '2026-11-27T18:20:30Z',
  }];
  useServer(() => current, vi.fn());
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Брони' }));
  const row = screen.getByRole('button', { name: /Гость.*гостей: 3/ });
  expect(within(row).getByText(label).getAttribute('data-status')).toBe(status);
  fireEvent.click(row);
  const card = screen.getByRole('region', { name: 'Карточка брони' });
  expect(within(card).getByText(label).getAttribute('data-status')).toBe(status);
});

it('seats a prepaid guest as hall staff without amounts or payment controls', async () => {
  const current = view();
  current.permissions = [permissions.read, permissions.seat];
  current.halls[0].tables[0] = { ...free, status: 'reserved', bookingId: 'book', hasRecordedPayment: true };
  current.bookings = [{
    id: 'book', tableId: '1', guestName: 'Тестовый гость', guests: 3, status: 'BOOKED',
    source: 'CLUB', updatedAt: '2026-11-27T18:20:30Z',
  }];
  const writes = vi.fn((command: Command) => response(receipt(command)));
  useServer(() => current, writes);
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Брони' }));
  fireEvent.click(screen.getByRole('button', { name: /Тестовый гость/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Посадить по брони' }));
  const form = screen.getByRole('form', { name: 'Посадка гостей' });
  expect(within(form).getByText('Платёж по брони зарегистрирован. При посадке деньги повторно не записываются.')).toBeTruthy();
  expect(form.textContent).not.toMatch(/₽|доплату|Фактически получено/);
  fireEvent.click(within(form).getByRole('button', { name: 'Посадить гостей' }));
  await screen.findByText('Стол 1 · гости посажены');
  expect(writes).toHaveBeenCalledWith({
    action: 'seat', nightId: '7', tableId: '1', expectedLastSessionId: null, bookingId: 'book', mode: 'DEPOSIT',
  }, expect.any(String));
});

it('seats an existing booking using a recorded deposit without duplicating money or planned attendance', async () => {
  const current = view();
  current.halls[0].tables[0] = {
    ...free,
    status: 'reserved',
    bookingId: 'book',
    payments: [{ operationId: '2', amountMinor: '80000' }],
  };
  current.bookings = [
    {
      id: 'book',
      tableId: '1',
      guestName: 'Тестовый гость',
      guests: 3,
      status: 'BOOKED',
      phone: '+70000000000',
      username: 'guest',
      minDeposit: '500',
      source: 'CLUB',
      updatedAt: '2026-11-27T18:20:30Z',
    },
  ];
  const writes = vi.fn((command: Command) => response(receipt(command)));
  useServer(() => current, writes);
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Брони' }));
  fireEvent.change(screen.getByRole('searchbox', { name: 'Поиск брони' }), {
    target: { value: 'guest' },
  });
  fireEvent.click(screen.getByRole('button', { name: /Тестовый гость/ }));
  const card = screen.getByRole('region', { name: 'Карточка брони' });
  expect(within(card).getByText('Подтверждена')).toBeTruthy();
  const extra = within(card).getByText('Детали брони').closest('details')!;
  expect(extra.open).toBe(false);
  expect(within(extra).getByText('@guest')).toBeTruthy();
  expect(within(extra).getByText('Минимум за стол')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Посадить по брони' }));
  const form = screen.getByRole('form', { name: 'Посадка гостей' });
  expect(within(form).getByText(/Платёж по брони зарегистрирован/)).toBeTruthy();
  expect(within(form).queryByLabelText('Фактически получено')).toBeNull();
  fireEvent.click(
    within(form).getByRole('button', { name: 'Посадить гостей' }),
  );
  await screen.findByText('Стол 1 · гости посажены');
  expect(writes).toHaveBeenCalledWith(
    {
      action: 'seat',
      nightId: '7',
      tableId: '1',
      expectedLastSessionId: null,
      bookingId: 'book',
      mode: 'DEPOSIT',
    },
    expect.any(String),
  );
});

it('restores the immutable command after reopening and retries the same idempotency key', async () => {
  const current = view();
  const writes = vi.fn<[Command, string], Response>();
  writes.mockImplementationOnce(() => {
    throw new Error('connection was lost');
  });
  writes.mockImplementation((command) => response(receipt(command)));
  useServer(() => current, writes);
  const first = mount();
  const form = await openSeat();
  amount(form, '5');
  fireEvent.click(within(form).getByRole('radio', { name: 'Карта' }));
  submitDeposit(form);
  const lookup = 'Проверить исходную запись';
  await screen.findByRole('button', { name: lookup });
  first.unmount();
  expect(JSON.stringify(sessionStorage)).not.toContain('synthetic');
  mount('different signed update');
  fireEvent.click(await screen.findByRole('button', { name: lookup }));
  await screen.findByText('Стол 1 · гости посажены');
  expect(writes.mock.calls).toHaveLength(2);
  expect(writes.mock.calls[1]).toEqual(writes.mock.calls[0]);
  expect(sessionStorage.length).toBe(0);
});

it('opens the first table tap while a foreground read is pending and still waits before writing', async () => {
  const pending = deferred();
  let checking = false;
  let reads = 0;
  const post = vi.fn((command: Command) => response(receipt(command)));
  useServer(() => {
    reads++;
    return checking ? pending.promise : view();
  }, post);
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Посадить гостей' }));
  const tile = await screen.findByRole('button', { name: 'Стол 1' });
  checking = true;
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('pageshow'));
  });
  expect(reads).toBe(2);
  fireEvent.click(tile);
  const form = screen.getByRole('form', { name: 'Посадка гостей' });
  fireEvent.change(within(form).getByLabelText('Режим посадки'), { target: { value: 'BILL' } });
  const submit = within(form).getByRole('button', { name: 'Посадить гостей' }) as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  expect(post).not.toHaveBeenCalled();
  await act(async () => pending.resolve(response(view())));
  expect(submit.disabled).toBe(false);
});

it('keeps the original draft during revalidation and requires an explicit category refresh', async () => {
  const current = view();
  const wake = deferred();
  let reads = 0;
  const writes = vi.fn((command: Command) => response(receipt(command)));
  useServer(() => (++reads === 1 ? current : wake.promise), writes);
  mount();
  const form = await openSeat();
  amount(form, '15000');
  fireEvent.click(within(form).getByRole('radio', { name: 'Карта' }));
  act(() => window.dispatchEvent(new Event('focus')));
  await screen.findByText(/Проверяем доступ/);
  const money = within(form).getByLabelText(
    'Фактически получено',
  ) as HTMLInputElement;
  expect(money.value).toBe('15000');
  const confirm = within(form).getByRole('button', {
    name: 'Посадить и записать оплату',
  }) as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  await act(async () =>
    wake.resolve(
      response({
        ...current,
        categories: { ...current.categories, version: '4' },
      }),
    ),
  );
  expect(within(form).getByText(/Категории изменились/)).toBeTruthy();
  fireEvent.click(
    within(form).getByRole('button', {
      name: 'Загрузить актуальные категории',
    }),
  );
  submitDeposit(form);
  await screen.findByText('Стол 1 · гости посажены');
  expect(writes).toHaveBeenCalledWith(
    expect.objectContaining({ categoryVersion: '4', amountMinor: '1500000' }),
    expect.any(String),
  );
});

it.each([
  ['confirmed before expiry', 15_000, 'reserved', 'Забронировано'],
  ['expires before the next poll', 1000, 'free', 'Свободен'],
] as const)('refreshes an active hold when it %s', async (_description, delay, status, label) => {
  vi.useFakeTimers();
  const current = view();
  current.halls[0].tables[0] = {
    ...free,
    status: 'holding',
    holdExpiresAt: new Date(Date.now() + (status === 'free' ? delay : 60_000)).toISOString(),
  };
  const reads = vi.fn(() => current);
  const writes = vi.fn();
  useServer(reads, writes);
  await act(async () => { mount(); });
  fireEvent.click(screen.getByRole('button', { name: 'Столы' }));
  expect(screen.getByText('Оформляется')).toBeTruthy();
  current.halls[0].tables[0] = { ...free, status };
  await act(async () => { await vi.advanceTimersByTimeAsync(delay); });
  expect(screen.getByText(label)).toBeTruthy();
  expect(reads).toHaveBeenCalledTimes(2);
  expect(writes).not.toHaveBeenCalled();
});

it('drops private state after a wake-up denial and rejects a neighbouring club payload', async () => {
  const current = view();
  const denied = deferred();
  let reads = 0;
  const writes = vi.fn();
  useServer(() => (++reads === 1 ? current : denied.promise), writes);
  mount();
  const form = await openSeat();
  amount(form, '15');
  act(() => window.dispatchEvent(new Event('focus')));
  await act(async () => denied.resolve(response({ code: 'not_found' }, 404)));
  await screen.findByText(/Доступ утрачен/);
  expect(screen.queryByRole('form')).toBeNull();
  expect(writes).not.toHaveBeenCalled();
  cleanup();
  vi.restoreAllMocks();
  useServer(() => ({ ...current, clubId: '43' }), writes);
  mount();
  await screen.findByRole('button', { name: 'Повторить загрузку' });
  expect(
    screen.queryByRole('button', { name: 'Посадить · Стол 1' }),
  ).toBeNull();
});

it('shows a refreshed agreement during seating and preserves the actual amount entered', async () => {
  const current = view();
  current.halls[0].tables[0] = { ...free, status: 'reserved', bookingId: 'book' };
  current.bookings = [{
    id: 'book', tableId: '1', guestName: 'Гость', guests: 3, status: 'BOOKED',
    updatedAt: '2026-11-27T18:20:30Z', bookingDepositMinor: '3000000',
  }];
  useServer(() => current, vi.fn());
  mount();
  await openTable();
  fireEvent.click(await screen.findByRole('button', { name: 'Посадить · Стол 1' }));
  const form = screen.getByRole('form', { name: 'Посадка гостей' });
  expect(within(form).getByText(/Депозит по брони: 30\s000/)).toBeTruthy();
  amount(form, '35000');
  current.bookings = [{ ...current.bookings[0], bookingDepositMinor: '5000000' }];
  act(() => window.dispatchEvent(new Event('focus')));
  await within(form).findByText(/Депозит по брони: 50\s000/);
  await within(form).findByText(/Сумма по брони обновилась/);
  expect((within(form).getByLabelText(/Фактически получено/) as HTMLInputElement).value).toBe('35000');
});

it('sends manual booking and booking schedule changes for the exact nightly table', async () => {
  const current = view();
  current.night = {
    id: '7', businessDate: '2026-11-27',
    opensAt: '2026-11-27T21:00:00Z', closesAt: '2026-11-28T09:00:00Z',
  };
  const writes = vi.fn((command: Command) => response(receipt(command)));
  const recheck = deferred();
  let foregroundPending = false;
  useServer(() => foregroundPending ? recheck.promise : current, writes);
  mount();
  await openTable();
  fireEvent.click(
    await screen.findByRole('button', { name: 'Забронировать · Стол 1' }),
  );
  const form = screen.getByRole('form', { name: 'Создать бронь' });
  fireEvent.change(within(form).getByLabelText('Имя гостя'), {
    target: { value: 'Новый гость' },
  });
  fireEvent.change(within(form).getByLabelText('Плановое число гостей'), {
    target: { value: '3' },
  });
  fireEvent.change(within(form).getByLabelText(/Ожидаемый приход/), {
    target: { value: '01:30' },
  });
  const confirm = within(form).getByRole('button', { name: 'Создать бронь' }) as HTMLButtonElement;
  foregroundPending = true;
  fireEvent(window, new Event('focus'));
  expect(confirm.disabled).toBe(true);
  fireEvent.click(confirm);
  expect(writes).not.toHaveBeenCalled();
  foregroundPending = false;
  await act(async () => recheck.resolve(response(current)));
  expect(confirm.disabled).toBe(false);
  fireEvent.click(confirm);
  await screen.findByText('Стол 1 · бронь создана');
  expect(writes).toHaveBeenCalledWith(
    {
      action: 'create_booking',
      nightId: '7',
      tableId: '1',
      guestName: 'Новый гость',
      guests: 3,
      arrivalBy: '2026-11-27T22:30:00.000Z',
      bookingDepositMinor: '0',
    },
    expect.any(String),
  );

  current.bookings = [
    {
      id: 'book',
      tableId: '1',
      guestName: 'Новый гость',
      guests: 3,
      status: 'BOOKED',
      updatedAt: '2026-11-27T18:20:30Z',
    },
  ];
  fireEvent.blur(window);
  await act(async () => window.dispatchEvent(new Event('focus')));
  fireEvent.click(await screen.findByRole('button', { name: 'Брони' }));
  fireEvent.click(await screen.findByRole('button', { name: /Новый гость/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Изменить бронь' }));
  const edit = screen.getByRole('form', { name: 'Изменить бронь' });
  fireEvent.change(within(edit).getByLabelText('Плановое число гостей'), {
    target: { value: '4' },
  });
  fireEvent.change(within(edit).getByLabelText(/Депозит по брони, ₽/), { target: { value: '0' } });
  fireEvent.click(within(edit).getByRole('button', { name: 'Изменить бронь' }));
  await screen.findByText('Стол 1 · бронь обновлена');
  expect(writes).toHaveBeenCalledWith(
    {
      action: 'update_booking',
      nightId: '7',
      tableId: '1',
      bookingId: 'book',
      expectedUpdatedAt: '2026-11-27T18:20:30Z',
      guests: 4,
      guestName: 'Новый гость',
      bookingDepositMinor: '0',
    },
    expect.any(String),
  );
  await waitFor(() => expect(writes).toHaveBeenCalledTimes(2));
});

it('keeps an unsent deposit tied to its original table through a WebView reload', async () => {
  const current = view();
  const writes = vi.fn((command: Command) => response(receipt(command)));
  useServer(() => current, writes);
  const first = mount();
  const form = await openSeat();
  amount(form, '15000');
  fireEvent.click(within(form).getByRole('radio', { name: 'Карта' }));
  first.unmount();
  current.night = { ...current.night!, id: '8', businessDate: '2026-11-28' };
  mount('new signature for same user');
  const restored = await screen.findByRole('form', { name: 'Посадка гостей' });
  expect(within(restored).getByText(/Открыта другая ночь/)).toBeTruthy();
  expect(
    (within(restored).getByLabelText('Фактически получено') as HTMLInputElement)
      .value,
  ).toBe('15000');
  expect(
    (
      within(restored).getByRole('button', {
        name: 'Посадить и записать оплату',
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  expect(writes).not.toHaveBeenCalled();
  fireEvent.click(
    within(restored).getByRole('button', { name: 'Закрыть форму' }),
  );
  expect(sessionStorage.length).toBe(0);
});

it('submits no payment in a without-deposit seating mode', async () => {
  const current = view();
  const writes = vi.fn((command: Command) => response(receipt(command)));
  useServer(() => current, writes);
  mount();
  const form = await openSeat();
  fireEvent.change(within(form).getByLabelText('Режим посадки'), {
    target: { value: 'BILL' },
  });
  expect(within(form).queryByLabelText('Фактически получено')).toBeNull();
  fireEvent.click(
    within(form).getByRole('button', { name: 'Посадить гостей' }),
  );
  await screen.findByText('Стол 1 · гости посажены');
  expect(writes).toHaveBeenCalledWith(
    {
      action: 'seat',
      nightId: '7',
      tableId: '1',
      expectedLastSessionId: null,
      mode: 'BILL',
    },
    expect.any(String),
  );
});

it('asks for newly received money when a linked legacy deposit has a zero balance', async () => {
  const current = view();
  current.halls[0].tables[0] = {
    ...free,
    status: 'reserved',
    bookingId: 'book',
    payments: [{ operationId: 'legacy-zero', amountMinor: '0' }],
  };
  const writes = vi.fn((command: Command) => response(receipt(command)));
  useServer(() => current, writes);
  mount();
  const form = await openSeat();
  expect(within(form).queryByText(/Платёж по брони зарегистрирован/)).toBeNull();
  amount(form, '200');
  fireEvent.click(within(form).getByRole('radio', { name: 'Карта' }));
  submitDeposit(form);
  await screen.findByText('Стол 1 · гости посажены');
  expect(writes).toHaveBeenCalledWith(
    expect.objectContaining({
      action: 'seat',
      bookingId: 'book',
      amountMinor: '20000',
      method: 'CARD',
    }),
    expect.any(String),
  );
});

it('hides finances without the server table-money permission', async () => {
  const current = view();
  current.permissions = current.permissions.filter((permission) => permission !== permissions.payments);
  useServer(() => current, vi.fn());
  mount();
  await screen.findByRole('heading', { name: 'Смена' });
  expect(screen.queryByRole('button', { name: 'Финансы' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Брони' })).toBeTruthy();
});

it('cancels a reservation with a quick reason and opens a new walk-in on the freed table', async () => {
  const current = view();
  current.halls[0].tables[0] = { ...free, status: 'reserved', bookingId: 'book' };
  current.bookings = [{ id: 'book', tableId: '1', status: 'BOOKED',
    guestName: 'Старый гость', guests: 2, updatedAt: '2026-11-27T18:20:30Z' }];
  const writes = vi.fn((body: Command) => {
    if (body.action === 'cancel_booking') {
      current.bookings[0].status = 'CANCELLED';
      current.halls[0].tables[0] = free;
    }
    return response(receipt(body));
  });
  useServer(() => current, writes);
  mount();
  fireEvent.click(await screen.findByRole('button', { name: /Старый гость/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Отменить бронь' }));
  const cancellation = screen.getByRole('form', { name: 'Отменить бронь' });
  fireEvent.change(within(cancellation).getByLabelText('Причина отмены'), { target: { value: 'Не придёт' } });
  fireEvent.click(within(cancellation).getByRole('button', { name: 'Отменить бронь' }));
  expect(writes.mock.calls[0][0]).toMatchObject({ action: 'cancel_booking', bookingId: 'book', reason: 'Не придёт' });
  fireEvent.click(await screen.findByRole('button', { name: 'Посадить других гостей' }));
  const form = screen.getByRole('form', { name: 'Посадка гостей' });
  expect(within(form).getByText(/Стол 1/)).toBeTruthy();
  expect(within(form).queryByText('Старый гость')).toBeNull();
});

it('drops a remembered card when the server returns a closed work night', async () => {
  const closed = { ...view(), night: null, blocked: 'no_current_night' };
  const memory = new Map([['42', { tab: 'shift' as const, night: '', nights: {},
    search: '', filter: '', bookingId: 'obsolete-booking', tableMap: false }]]);
  useServer(() => closed, vi.fn());
  render(<ClubNightDesk profile={profile} credential="synthetic" workspaceMemory={memory} />);
  expect(await screen.findByRole('heading', { name: 'Смена' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Все брони' })).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'Карточка брони' })).toBeNull();
});


it('shows the relevant setup action and hides unavailable shift metrics', async () => {
  const current = view();
  current.night = {
    id: '7', businessDate: '2026-11-27',
    opensAt: '2026-11-27T21:00:00Z', closesAt: '2026-11-28T09:00:00Z',
  };
  current.blocked = 'working_layout_review_required';
  const openLayout = vi.fn();
  useServer(() => current, vi.fn());
  const desk = render(<ClubNightDesk profile={profile} credential="synthetic" />);
  const notice = await screen.findByRole('region', { name: 'Готовность рабочих операций' });
  expect(within(notice).getByText(/несовместимых настроек столов/)).toBeTruthy();
  expect(screen.getByText(/27\.11\.2026 · 28\.11\.2026, 00:00–12:00/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Свободны|Ждём брони|Посадить гостей/ })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Открыть залы и столы' })).toBeNull();
  desk.rerender(<ClubNightDesk profile={profile} credential="synthetic" openLayout={openLayout} />);
  fireEvent.click(screen.getByRole('button', { name: 'Открыть залы и столы' }));
  expect(openLayout).toHaveBeenCalledTimes(1);
});

const managerDesk = () =>
  render(
    <ClubNightDesk
      credential="synthetic"
      profile={{ ...profile, businessRole: 'CLUB_MANAGER' }}
      openManagement={vi.fn()}
    />,
  );
it('shows all attention cases including the sixth booking, without treating an unmarked arrival or a QR error as denial', async () => {
  const current = view();
  current.bookings = Array.from({ length: 7 }, (_, i) => ({
    id: String(i),
    guests: null,
    tableId: String(i),
    guestName: 'Гость ' + i,
    status: i === 6 ? 'NO_SHOW' : 'BOOKED',
    entryStatus: i === 5 ? 'DENIED' : i === 2 ? 'QR_ERROR' : null,
    updatedAt: '2026-11-27T18:20:30Z',
    waitUntil: i === 0 || i === 6 ? '2020-01-01T14:00:00Z' : null,
  }));
  useServer(() => current, vi.fn());
  managerDesk();
  const attention = await screen.findByRole('button', { name: 'Требуют внимания · 2' });
  expect(attention.textContent).toContain('Гость 5 · вход запрещён');
  expect(screen.queryByRole('button', { name: /Гость 5/ })).toBeNull();
  fireEvent.click(attention);
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
  expect(screen.getByText(/Срок ожидания истёк/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /Гость 5/ }));
  expect(screen.getByText(/Вход запрещён/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Посадить по брони' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
  fireEvent.click(screen.getByRole('button', { name: /Все брони/ }));
  fireEvent.change(screen.getByLabelText('Статус'), { target: { value: 'NO_SHOW' } });
  fireEvent.click(screen.getByRole('button', { name: /Гость 6/ }));
  expect(screen.getByText(/Неявка по данным клуба/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Отметить приход' })).toBeNull();
});
it('separates reserved and free tables, accepts a partial payment as recorded and never sends money again', async () => {
  const current = view();
  current.halls[0].tables.push({
    ...free,
    id: '2',
    number: 2,
    label: 'Стол 2',
    status: 'reserved',
    bookingId: 'b',
    payments: [{ operationId: '1', amountMinor: '15000', method: 'CARD' }],
  });
  current.bookings = [
    {
      id: 'b',
      guests: 2,
      tableId: '2',
      guestName: 'Анна',
      status: 'BOOKED',
      bookingDepositMinor: '90000',
      waitUntil: '2020-01-01T14:00:00Z',
      updatedAt: '2026-11-27T18:20:30Z',
    },
  ];
  const writes = vi.fn((command: Command) => response(receipt(command)));
  useServer(() => current, writes);
  managerDesk();
  fireEvent.click(await screen.findByRole('button', { name: 'Действия' }));
  fireEvent.click(screen.getByRole('button', { name: 'Посадить гостей' }));
  fireEvent.click(screen.getByRole('button', { name: 'Без брони · 1' }));
  expect(screen.getByRole('button', { name: 'Стол 1' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Анна/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'По брони · 1' }));
  fireEvent.click(screen.getByRole('button', { name: /Анна/ }));
  expect(screen.getByText(/Платёж по брони зарегистрирован/)).toBeTruthy();
  expect(screen.queryByLabelText(/Фактически получено/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Посадить гостей' }));
  await waitFor(() => expect(writes).toHaveBeenCalledTimes(1));
  expect(writes.mock.calls[0][0]).toEqual({
    action: 'seat',
    nightId: '7',
    tableId: '2',
    expectedLastSessionId: null,
    mode: 'DEPOSIT',
    bookingId: 'b',
  });
});
it('keeps independent task and guest-list links on a temporary desk failure', async () => {
  useServer(() => Promise.resolve(response({ code: 'server_error' }, 503)), vi.fn());
  const tasks = vi.fn(),
    lists = vi.fn();
  render(
    <ClubNightDesk
      credential="synthetic"
      profile={{ ...profile, businessRole: 'CLUB_MANAGER' }}
      managerShortcuts={{ tasks, lists }}
    />,
  );
  await screen.findByText('Данные ночи недоступны', {}, { timeout: 4500 });
  fireEvent.click(screen.getByRole('button', { name: 'Поручения' }));
  fireEvent.click(screen.getByRole('button', { name: 'Списки гостей' }));
  expect(tasks).toHaveBeenCalledOnce();
  expect(lists).toHaveBeenCalledWith(undefined);
  expect(screen.queryByRole('button', { name: 'Посадить гостей' })).toBeNull();
});

it('opens a direct link to a closed night in Finance and distinguishes a confirmed zero from missing money data', async () => {
  const href = window.location.href;
  try {
    window.history.replaceState({}, '', '/app?mode=client&screen=club&resource=42&night=7');
    const current = view();
    current.historical = true;
    current.tableMoney = [];
    current.permissions = [permissions.read, permissions.payments];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      expect(String(url)).toBe('/api/client/clubs/42/operations/nights/7');
      return response(current);
    });
    managerDesk();
    const receipts = await screen.findByRole('region', { name: 'Поступления по столам' });
    expect(within(receipts).getByText('Операций за эту ночь нет.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Финансы' }).getAttribute('aria-current')).toBe('page');
    delete current.tableMoney;
    fireEvent(window, new Event('focus'));
    await screen.findByText('Данные о поступлениях за эту ночь недоступны.');
    expect(screen.queryByText('Операций за эту ночь нет.')).toBeNull();
  } finally {
    window.history.replaceState({}, '', href);
  }
});

it('cannot regain the Finance tab from an old club workspace after revocation', () => {
  render(
    <ClubManagement
      profile={{ ...profile, businessRole: 'CLUB_MANAGER', permissions: [permissions.read] }}
      back={vi.fn()}
      busy={false}
      open={vi.fn()}
      selectTab={vi.fn()}
      workspace={{
        tab: 'shift',
        night: '',
        nights: {},
        search: '',
        filter: '',
        tableMap: false,
        finance: true,
      }}
    />,
  );
  expect(screen.getByRole('button', { name: 'Брони' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Финансы' })).toBeNull();
});

it('keeps manager controls in the shift menu and restores the selected set of halls on return', async () => {
  const current = view();
  const statuses = ['free', 'reserved', 'seated', 'holding', 'stopped', 'unavailable'] as const;
  current.halls = statuses.map((status, i) => ({
    id: String(i + 1),
    name: 'Зал ' + (i + 1),
    tables: [{ ...free, id: String(i + 1), label: 'Стол ' + (i + 1), status }],
  }));
  useServer(() => current, vi.fn());
  managerDesk();
  const actions = await screen.findByRole('button', { name: 'Действия' });
  expect(screen.queryByRole('button', { name: 'Новая бронь' })).toBeNull();
  fireEvent.click(actions);
  expect(screen.getByRole('button', { name: 'Новая бронь' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Посадить гостей' })).toBeTruthy();
  fireEvent.click(actions);
  for (const name of ['Свободно', 'В брони', 'Занято', 'Оформление', 'Стоп продаж', 'Недоступно']) {
    expect(screen.getByRole('button', { name: name + ' · все залы · 1' })).toBeTruthy();
  }
  fireEvent.click(screen.getByRole('button', { name: 'Следующие залы' }));
  fireEvent.click(screen.getByRole('button', { name: 'Зал 6 · Недоступно · 1' }));
  expect(screen.getByRole('button', { name: 'Стол 6' })).toBeTruthy();
  expect((screen.getByLabelText('Зал') as HTMLSelectElement).value).toBe('6');
  expect((screen.getByLabelText('Другие статусы столов') as HTMLSelectElement).value).toBe('unavailable');
  fireEvent.click(screen.getByRole('button', { name: 'Смена' }));
  fireEvent.click(screen.getByRole('button', { name: 'Зал 6 · Занято · 0' }));
  expect(screen.getByText('Подходящих столов нет.')).toBeTruthy();
});

it.each([0, 1, 2, 5, 11, 21])('keeps all %i warnings reachable with at most two previews', async (n) => {
  const current = view();
  current.bookings = Array.from({ length: n }, (_, i) => ({
    id: String(i),
    tableId: null,
    guests: null,
    guestName: 'Гость ' + i,
    status: 'BOOKED',
    entryStatus: 'DENIED',
    updatedAt: '2026-11-27T18:20:30Z',
  }));
  current.permissions = [permissions.read];
  useServer(() => current, vi.fn());
  managerDesk();
  await screen.findByRole('table');
  expect(screen.queryByRole('button', { name: 'Действия' })).toBeNull();
  const button = screen.queryByRole('button', { name: 'Требуют внимания · ' + n });
  if (!n) {
    expect(button).toBeNull();
    return;
  }
  expect(button?.querySelectorAll('small')).toHaveLength(Math.min(n, 2));
  const phrase = [1, 21].includes(n) ? 'бронь требует' : n === 2 ? 'брони требуют' : 'броней требуют';
  expect(button?.textContent).toContain(n + ' ' + phrase + ' внимания');
  fireEvent.click(button!);
  expect(screen.getAllByRole('listitem')).toHaveLength(n);
});

it('keeps capacity, local arrival date, planned guests and arrival independent of money access', async () => {
  const current = view();
  current.permissions = [permissions.read, permissions.seat];
  current.halls[0].tables[0] = { ...free, capacity: 4, recommendedCapacity: 3, staffCapacity: 6 };
  current.halls[0].tables.push({
    ...free,
    id: '2',
    label: 'Стол 2',
    number: 2,
    status: 'reserved',
    bookingId: 'b',
    hasRecordedPayment: true,
  });
  current.bookings = [
    {
      id: 'b',
      guests: 3,
      tableId: '2',
      guestName: 'Роман',
      status: 'BOOKED',
      arrivalBy: '2026-11-27T22:10:00Z',
      entryStatus: 'LATE',
      updatedAt: '2026-11-27T18:20:30Z',
    },
  ];
  useServer(() => current, vi.fn());
  managerDesk();
  fireEvent.click(await screen.findByRole('button', { name: 'Действия' }));
  expect(screen.queryByRole('button', { name: 'Новая бронь' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Посадить гостей' }));
  fireEvent.click(screen.getByRole('button', { name: 'Без брони · 1' }));
  const seat = screen.getByRole('button', { name: 'Стол 1' });
  expect(seat.textContent).toContain('До 4 чел.');
  fireEvent.click(seat);
  expect(screen.getByText('до 6')).toBeTruthy();
  expect(screen.getByText('до 4')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Закрыть форму' }));
  fireEvent.click(screen.getByRole('button', { name: 'По брони · 1' }));
  fireEvent.click(screen.getByRole('button', { name: /Роман/ }));
  const form = screen.getByRole('form', { name: 'Посадка гостей' });
  expect(form.textContent).toContain('28.11.2026 · 01:10');
  expect(form.textContent).toContain('3 чел.');
  expect(form.textContent).toContain('Вход зарегистрирован с опозданием');
  expect(form.textContent).toContain('Платёж по брони зарегистрирован');
  expect(form.textContent).not.toMatch(/₽|Фактически получено|Чей стол/);
});

it.each(['AUTO', 'CLUB', 'PROMOTER'] as const)('keeps the selected seating origin %s separate from prepayment and arrival', async kind=>{
  const current=view();
  current.permissions=[permissions.read,permissions.seat];
  current.seatingSourceSupported=true;
  current.promoters=[{id:'314',name:'Анна Орлова',username:'anna_north'},{id:'319',name:'Анна Орлова',username:'anna_south'}];
  current.halls[0].tables[0]={...free,status:'reserved',bookingId:'book',hasRecordedPayment:true};
  current.bookings=[{id:'book',tableId:'1',guestName:'Антон',guests:4,status:'BOOKED',source:'PROMOTER',
    promoterId:'314',autoSourceAvailable:true,updatedAt:'2026-11-27T18:20:30Z'}];
  const writes=vi.fn((body:Command)=>response({...receipt(body),initialSource:{kind,promoterId:kind==='AUTO'?'314':kind==='CLUB'?null:'319'}}));
  useServer(()=>current,writes);
  render(<ClubNightDesk credential="synthetic" entryTab="tables" profile={{...profile,businessRole:'FLOOR_MANAGER'}}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Стол 1'}));
  fireEvent.click(screen.getByRole('button',{name:'Посадить · Стол 1'}));
  const dialog=document.querySelector('dialog')!;
  dialog.showModal=()=>dialog.setAttribute('open','');
  dialog.close=()=>dialog.removeAttribute('open');
  fireEvent.click(screen.getByRole('button',{name:/Чей стол.*314/}));
  fireEvent.change(within(dialog).getByRole('searchbox'),{target:{value:'@anna_south'}});
  expect(within(dialog).queryByText(/№314/)).toBeNull();
  fireEvent.click(within(dialog).getByRole('button',{name:kind==='AUTO'?/Вернуться без выбора/:kind==='CLUB'?/^Клуб/:/319/}));
  const form=screen.getByRole('form',{name:'Посадка гостей'});
  expect(form.textContent).not.toMatch(/₽|Фактически получено/);
  fireEvent.click(within(form).getByRole('button',{name:'Посадить гостей'}));
  await screen.findByText('Стол 1 · гости посажены');
  expect(writes).toHaveBeenCalledTimes(1);
  expect(writes).toHaveBeenCalledWith({action:'seat',nightId:'7',tableId:'1',bookingId:'book',expectedLastSessionId:null,mode:'DEPOSIT',
    seatingSource:kind==='PROMOTER'?{kind,promoterId:'319'}:{kind},expectedBookingUpdatedAt:current.bookings[0].updatedAt},expect.any(String));
});

it.each([false, true])('reopens the exact seating after correction and reuse, source support %s', async (supported) => {
  const current = view();
  current.seatingSourceSupported = supported;
  current.canEditSeatings = true;
  current.promoters = [{ id: '319', name: 'Лев Петров' }];
  const writes = vi.fn<[Command, string], Response>();
  writes.mockImplementationOnce(() => { throw new Error('offline'); });
  writes.mockImplementation((body) => response({
    ...receipt(body), initialSource: supported ? { kind: 'AUTO', promoterId: null } : undefined,
  }));
  useServer(() => current, writes);
  mount();
  const form = await openSeat();
  amount(form, '25');
  fireEvent.click(within(form).getByRole('radio', { name: 'Карта' }));
  submitDeposit(form);
  const retry = await screen.findByRole('button', { name: 'Проверить исходную запись' });
  current.halls[0].tables[0] = { ...free, status: 'seated', sessionId: '58', lastSessionId: '58' };
  current.seatings = [{
    id: '57', status: 'CLOSED', openedAt: new Date().toISOString(), tableId: '1', tableNumber: 1,
    capacity: 6, bookingId: null, version: '1', canEdit: true, canCorrectMoney: false, corrections: [],
    details: { guests: null, note: null, promoterId: '319', sourceKind: 'PROMOTER' },
  }];
  fireEvent.click(retry);
  await screen.findByText(supported ? /Посадка №57 · при создании клуб/ : /Посадка №57 · первоначальный источник неизвестен/);
  const history = await screen.findByRole('region', { name: 'История посадок' });
  await within(history).findByText(/Чей стол · Лев Петров · №319/);
  expect(history.textContent).toContain('Завершена');
  expect(writes.mock.calls[1]).toEqual(writes.mock.calls[0]);
});

it.each([401, 403, 404])('requires reconciliation after retry denial %s with no browser storage', async (status) => {
  const current = view();
  current.actorId = '992';
  const writes = vi.fn<[Command, string], Response>();
  writes.mockImplementationOnce(() => { throw new Error('lost'); });
  writes.mockImplementationOnce(() => response({ code: status === 401 ? 'unauthorized' : 'not_found' }, status));
  useServer(() => current, writes);
  const storage = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('storage off'); });
  const instance = mount();
  const form = await openSeat();
  amount(form, '15');
  fireEvent.click(within(form).getByRole('radio', { name: 'Карта' }));
  submitDeposit(form);
  fireEvent.click(await screen.findByRole('button', { name: 'Проверить исходную запись' }));
  await screen.findByRole('button', { name: 'Результат проверен' });
  instance.unmount();
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Результат проверен' }));
  expect(writes.mock.calls[1]).toEqual(writes.mock.calls[0]);
  expect(writes).toHaveBeenCalledTimes(2);
  storage.mockRestore();
});

it.each([true, false])('distinguishes the original and new seat after a transfer, walk-in %s', async (walkIn) => {
  const current=view();
  const source={...free,id:'5',number:5,label:'Стол 5'};
  const destination={...free,id:'16',number:16,label:'Стол 16'};
  current.halls[0].tables=[{...source,status:'reserved',bookingId:'eva'},destination];
  current.bookings=[{id:'eva',guestName:'Ева Лесная',tableId:'5',status:'CONFIRMED',
    guests:5,bookingDepositMinor:'1200000',updatedAt:'2026-11-27T19:00:00Z'}];
  const writes=vi.fn((body:Command)=>{
    if(body.action==='move_booking'){
      current.bookings[0].tableId='16';
      current.halls[0].tables=[source,{...destination,status:'reserved',bookingId:'eva'}];
    }
    return response(receipt(body));
  });
  useServer(()=>current,writes);
  mount();
  fireEvent.click(await screen.findByRole('button',{name:/Ева Лесная/}));
  fireEvent.click(screen.getByRole('button',{name:'Перенести бронь'}));
  const move=within(screen.getByRole('form',{name:'Перенести бронь'}));
  fireEvent.change(move.getByLabelText('Новый стол'),{target:{value:'16'}});
  fireEvent.click(move.getByRole('button',{name:'Перенести бронь'}));
  expect(await screen.findByText('Стол №5 → №16 · бронь перенесена')).toBeTruthy();
  expect(writes.mock.calls[0][0]).toMatchObject({action:'move_booking',bookingId:'eva',tableId:'5',destinationTableId:'16'});
  const other=await screen.findByRole('button',{name:'Посадить других гостей · №5'});
  const booked=await screen.findByRole('button',{name:'Посадить по брони · №16'});
  fireEvent.click(walkIn?other:booked);
  const seating=within(screen.getByRole('form',{name:'Посадка гостей'}));
  expect(seating.getByText(walkIn?/Стол 5/:/Стол 16/)).toBeTruthy();
  expect(seating.getByText(walkIn?'Без брони':'По брони · Ева Лесная')).toBeTruthy();
  expect(writes).toHaveBeenCalledTimes(1);
});
