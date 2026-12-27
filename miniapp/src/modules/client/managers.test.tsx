import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ClientAccess from './ClientAccess';

vi.mock('../../app/providers/TelegramProvider', () => ({
  useTelegram: () => ({}),
}));
vi.mock('../auth/hooks/useInitData', () => ({
  useInitData: () => ({ initData: 'synthetic-manager' }),
}));
beforeEach(() => {
  history.replaceState({}, '', '/app?mode=client&screen=managers&resource=42');
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const assignment = {
  id: '035e29a6-f687-412f-ab80-260326eab060',
  role: 'CLUB_MANAGER',
  userId: '391',
  displayName: 'Назначение клуба',
  version: '2',
  canRevoke: true,
};
const roster = {
  clubId: '42',
  clientId: '101',
  version: '7',
  canWrite: true,
  name: 'Тестовый клуб',
  roles: ['CLUB_MANAGER'],
  invitations: [],
  assignments: [assignment],
  legacyAssignments: [],
};

it('uses the availability of this source and does not offer to revoke a protected assignment', async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json({
      ...roster,
      assignments: [{ ...assignment, canRevoke: false }],
    }),
  );
  render(<ClientAccess initialToken={null} />);
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(assignment.displayName) }));
  const row = screen.getByRole('region', { name: 'Карточка сотрудника' });
  expect(
    within(row).queryByRole('button', { name: 'Отозвать назначение' }),
  ).toBeNull();
});

it('rechecks the roster after an operation is refused and keeps independently allowed actions in the open cabinet', async () => {
  let refused = false;
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (_url, options) => {
      if (options?.method === 'POST') {
        refused = true;
        return Response.json({ code: 'forbidden' }, { status: 403 });
      }
      return Response.json({
        ...roster,
        assignments: [{ ...assignment, canRevoke: !refused }],
      });
    });
  render(<ClientAccess initialToken={null} />);
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(assignment.displayName) }));
  fireEvent.click(screen.getByRole('button', { name: 'Отозвать назначение' }));
  fireEvent.change(screen.getByLabelText('Причина отзыва'), {
    target: { value: 'Отзыв' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Подтвердить отзыв' }));
  await waitFor(() =>
    expect(
      fetch.mock.calls.filter(([, options]) => options?.method === 'GET'),
    ).toHaveLength(2),
  );
  await screen.findByRole('button', { name: 'Пригласить управляющего' });
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(assignment.displayName) }));
  expect(
    screen.queryByRole('button', { name: 'Отозвать назначение' }),
  ).toBeNull();
  expect(screen.queryByText('Нужна авторизация в Telegram')).toBeNull();
  expect(screen.getByRole('alert').textContent).toMatch(/недоступн|не разреш/);
});

it('revokes only the selected historical club assignment and preserves the independent manager row for the same person', async () => {
  const source = {
    id: '83',
    role: 'CLUB_ADMIN',
    userId: assignment.userId,
    displayName: 'Прежний сотрудник',
    version: '5',
    canRevoke: true,
  };
  const writes: object[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, options) => {
    if (options?.method === 'POST')
      writes.push(JSON.parse(String(options.body)));
    return Response.json({
      ...roster,
      legacyAssignments: writes.length ? [] : [source],
    });
  });
  render(<ClientAccess initialToken={null} />);
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(source.displayName) }));
  const row = screen.getByRole('region', { name: 'Карточка сотрудника' });
  fireEvent.click(within(row).getByRole('button', { name: /Отозвать/ }));
  fireEvent.change(screen.getByLabelText('Причина отзыва'), {
    target: { value: 'Завершил работу' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Подтвердить отзыв' }));
  await waitFor(() =>
    expect(writes).toEqual([
      {
        action: 'revoke_legacy_assignment',
        expectedVersion: '7',
        assignmentId: '83',
        expectedAssignmentVersion: '5',
        confirmed: true,
        reason: 'Завершил работу',
      },
    ]),
  );
  await waitFor(() =>
    expect(screen.queryByText(source.displayName)).toBeNull(),
  );
  expect(screen.getByText(assignment.displayName)).toBeTruthy();
});

it('guards a role-only invitation draft until the sender discards it', async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json({
      ...roster,
      roles: ['CLUB_MANAGER', 'NETWORK_MANAGER'],
    }),
  );
  const discard = vi.spyOn(window, 'confirm').mockReturnValue(false);
  render(<ClientAccess initialToken={null} />);
  fireEvent.click(
    await screen.findByRole('button', { name: 'Пригласить управляющего' }),
  );
  fireEvent.change(await screen.findByLabelText('Роль управляющего'), {
    target: { value: 'NETWORK_MANAGER' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
  expect(discard).toHaveBeenCalledOnce();
  expect(
    (screen.getByLabelText('Роль управляющего') as HTMLSelectElement).value,
  ).toBe('NETWORK_MANAGER');
  discard.mockReturnValue(true);
  fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
  expect(
    await screen.findByRole('heading', { name: 'Управляющие' }),
  ).toBeTruthy();
});

it('replaces the sent manager form and opens its receipt on browser Forward without issuing another link', async () => {
  const link = 'https://t.me/TestBot?startapp=cm_' + 'a'.repeat(43);
  const invitation = { id: '18', clientId: roster.clientId, clubId: roster.clubId,
    role: 'CLUB_MANAGER', acceptanceMode: 'manager', status: 'issued',
    recipientLabel: 'Анна', availableActions: ['revoke'], expiresAt: '2026-12-01T12:00:00Z' };
  let writes = 0;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, options) => {
    if (options?.method === 'POST') writes++;
    return Response.json(writes ? { ...roster, version: '8', invitations: [invitation],
      createdInvitationId: '18', invitationLink: link } : roster);
  });
  render(<ClientAccess initialToken={null} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Пригласить управляющего' }));
  fireEvent.change(await screen.findByLabelText('Имя получателя'), { target: { value: 'Анна' } });
  fireEvent.click(screen.getByRole('button', { name: 'Создать приглашение' }));
  await screen.findByDisplayValue(link);
  expect(location.search).toContain('screen=managers&resource=42&invitation=18');
  fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
  await screen.findByRole('heading', { name: 'Управляющие' });
  act(() => history.forward());
  await screen.findByRole('heading', { name: 'Приглашение управляющего' });
  expect(location.search).toContain('invitation=18');
  expect(screen.queryByLabelText('Имя получателя')).toBeNull();
  expect(screen.queryByDisplayValue(link)).toBeNull();
  expect(writes).toBe(1);
});

it('returns from a directly opened receipt to the roster and then the club', async () => {
  history.replaceState({}, '', '/app?mode=client&screen=managers&resource=42&invitation=18');
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(roster));
  render(<ClientAccess initialToken={null} />);
  await screen.findByText(/Ссылка больше недоступна/);
  fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
  await screen.findByRole('heading', { name: 'Управляющие' });
  expect(location.search).toBe('?mode=client&screen=managers&resource=42');
  fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
  expect(location.search).toBe('?mode=client&screen=club&resource=42');
});

it('confirms only the selected configuration section and shows the package when inviting a manager', async () => {
  const permission = 'client.club.night.create';
  const writing = 'client.club.operations.deposit.record';
  const writes: object[] = [];
  const team = {
    ...roster,
    roles: ['FLOOR_MANAGER', 'ENTRANCE_MANAGER', 'FINANCE_MANAGER', 'PROMOTER'],
    rolePermissions: { FLOOR_MANAGER: [writing] },
    delegablePermissions: ['client.club.calendar.write', permission],
  };
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, options) => {
    if (options?.method === 'POST')
      writes.push(JSON.parse(String(options.body)));
    return Response.json({
      ...team,
      version: writes.length ? '8' : '7',
      assignments: [
        {
          ...assignment,
          role: 'FLOOR_MANAGER',
          delegations: writes.length ? [{ id: 'grant-1', version: '1', permission }] : [],
        },
      ],
    });
  });

  render(<ClientAccess initialToken={null} />);
  await screen.findByRole('heading', { name: 'Команда клуба' });
  fireEvent.click(screen.getByRole('button', { name: new RegExp(assignment.displayName) }));
  fireEvent.click(screen.getByRole('button', { name: /Выдать доступ.*Формирование операционной ночи/ }));
  await screen.findByRole('button', { name: /Отозвать доступ.*Формирование операционной ночи/ });
  expect(writes).toEqual([{
    action: 'delegate',
    expectedVersion: '7',
    assignmentId: assignment.id,
    expectedAssignmentVersion: assignment.version,
    confirmed: true,
    permission,
  }]);
  expect(screen.getByRole('button', { name: /Выдать доступ.*Календарь и расписание/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
  fireEvent.click(screen.getByRole('button', { name: 'Пригласить сотрудника' }));
  await screen.findByText('Запись полученного депозита');
  expect((screen.getByLabelText('Роль сотрудника') as HTMLSelectElement).value).toBe('FLOOR_MANAGER');
});

it.each(['fresh', 'changed-source', 'conflict', 'unknown-changed', 'forbidden'])(
  'groups distinct manager sources separately from the promoter · %s',
  async (scenario) => {
    const roles = ['FLOOR_MANAGER', 'ENTRANCE_MANAGER', 'FINANCE_MANAGER', 'PROMOTER'];
    const permission = 'client.club.operations.seat';
    const assignments = roles.map((role, i) => ({
      ...assignment,
      id: 'item' + i,
      role,
      version: String(1 + i),
      accessOptions: i < 3 ? [{ permission, enabled: i === 0 }] : undefined,
      permissions: [i === 3 ? 'client.club.promoter.booking' : permission],
    }));
    let changed = false,
      written = false;
    const posts: object[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
      if (String(url).endsWith('/staff-tasks'))
        return Response.json({ recipients: [], mine: [], issued: [] });
      if (String(url).includes('/promo')) return Response.json({ code: 'not_found' }, { status: 404 });
      if (changed && scenario === 'forbidden') return Response.json({ code: 'not_found' }, { status: 404 });
      if (options?.method === 'POST') {
        posts.push(JSON.parse(String(options.body)));
        if (scenario === 'conflict') return Response.json({ code: 'version_conflict' }, { status: 409 });
        written = true;
        if (scenario === 'unknown-changed') return Response.json({ code: 'unavailable' }, { status: 503 });
      }
      return Response.json({
        ...roster,
        roles,
        managerOptions: [permission],
        version: written ? '8' : '7',
        assignments: written
          ? [assignments[3]]
          : assignments.map((a, i) =>
              changed && scenario === 'changed-source' && i === 2 ? { ...a, version: '4' } : a,
            ),
      });
    });
    render(<ClientAccess initialToken={null} />);
    fireEvent.click(await screen.findByRole('button', { name: /Назначение клуба/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Открыть · Менеджер' }));
    const button = () =>
      screen.getByRole('button', { name: 'Отозвать 3 назначения менеджера' }) as HTMLButtonElement;
    changed = true;
    fireEvent.click(button());
    if (scenario === 'forbidden') {
      await waitFor(() => expect(screen.queryByText('Подтверждение отзыва')).toBeNull());
      expect(screen.queryByLabelText('Причина отзыва')).toBeNull();
      expect(posts).toEqual([]);
      return;
    }
    fireEvent.change(screen.getByLabelText('Причина отзыва'), { target: { value: 'Перевод' } });
    expect(screen.getByText('Сохранится другое назначение')).toBeTruthy();
    expect(screen.getByText(/Бронирование столов промоутером/)).toBeTruthy();
    if (scenario === 'changed-source') {
      await screen.findByText(/Список обновился/);
      expect(screen.queryByRole('button', { name: 'Проверить отзыв' })).toBeNull();
      expect(screen.queryByText('Сохранится другое назначение')).toBeNull();
      expect(posts).toEqual([]);
      return;
    }
    const check = screen.getByRole('button', { name: 'Проверить отзыв' }) as HTMLButtonElement;
    await waitFor(() => expect(check.disabled).toBe(false));
    fireEvent.click(check);
    await waitFor(() => expect(button().disabled).toBe(false));
    fireEvent.click(button());
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({
      action: 'revoke_assignment',
      confirmed: true,
      expectedVersion: '7',
      assignmentId: 'item0',
      expectedAssignmentVersion: '1',
      managerSources: { item0: '1', item1: '2', item2: '3' },
      reason: 'Перевод',
    });
    if (scenario === 'unknown-changed') {
      fireEvent.click(await screen.findByRole('button', { name: 'Проверить состояние' }));
      await screen.findByText('Результат отзыва неизвестен');
      expect(screen.queryByRole('button', { name: 'Повторить ту же операцию' })).toBeNull();
      expect(screen.queryByText('Отзыв остановлен')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'К списку сотрудников' }));
      await screen.findByRole('button', { name: /Назначение клуба/ });
      expect(screen.queryByText('Результат отзыва неизвестен')).toBeNull();
      expect(posts).toHaveLength(1);
    } else if (scenario === 'conflict') {
      await screen.findByText(/Список обновился/);
      expect(screen.queryByRole('button', { name: /Отозвать 3/ })).toBeNull();
      expect(screen.getByRole('button', { name: 'Заново открыть карточку' })).toBeTruthy();
    } else await waitFor(() => expect(screen.queryByLabelText('Причина отзыва')).toBeNull());
  },
);

it('addresses only the employee and current permitted assignment, keeps a draft and returns to that card', async () => {
  const assignments = ['FLOOR_MANAGER', 'PROMOTER'].map((role, i) => ({
    ...assignment,
    id: 'item' + i,
    role,
  }));
  let revoked = false;
  const writes: object[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
    if (String(url).endsWith('/staff-tasks/42'))
      return Response.json({ code: 'not_found' }, { status: 404 });
    if (String(url).endsWith('/staff-tasks')) {
      if (options?.method === 'POST') {
        writes.push(JSON.parse(String(options.body)));
        return Response.json({ id: '42', version: '1' });
      }
      return Response.json({
        mine: [],
        issued: [],
        timezone: 'Europe/Moscow',
        recipients: [
          { id: '391', role: 'FLOOR_MANAGER', name: 'Тёзка' },
          ...(!revoked ? [{ id: '391', role: 'PROMOTER', name: 'Тёзка' }] : []),
          { id: '777', role: 'PROMOTER', name: 'Тёзка' },
        ],
      });
    }
    return Response.json({ ...roster, roles: ['FLOOR_MANAGER', 'PROMOTER'], assignments });
  });
  render(<ClientAccess initialToken={null} />);
  fireEvent.click(await screen.findByRole('button', { name: /Назначение клуба/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Поставить поручение' }));
  const field = () => screen.getByRole('combobox', { name: /Назначение сотрудника/ }) as HTMLSelectElement;
  await screen.findByText('Назначение клуба · Тестовый клуб');
  await screen.findByRole('combobox');
  expect([...field().options].map((o) => o.value)).toEqual(['', '391:FLOOR_MANAGER', '391:PROMOTER']);
  fireEvent.change(field(), { target: { value: '391:PROMOTER' } });
  fireEvent.change(screen.getByLabelText('Название'), { target: { value: 'Проверка' } });
  fireEvent.change(screen.getByLabelText('Ожидаемый результат'), { target: { value: 'Готово' } });
  vi.spyOn(window, 'confirm').mockReturnValue(false);
  fireEvent.click(screen.getByRole('button', { name: 'К сотруднику' }));
  revoked = true;
  act(() => window.dispatchEvent(new Event('client-session-resumed')));
  await waitFor(() => expect(field().options.length).toBe(2));
  expect(field().value).toBe('');
  expect((screen.getByLabelText('Название') as HTMLInputElement).value).toBe('Проверка');
  expect((screen.getByRole('button', { name: 'Поставить поручение' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  fireEvent.change(field(), { target: { value: '391:FLOOR_MANAGER' } });
  fireEvent.click(screen.getByRole('button', { name: 'Поставить поручение' }));
  await waitFor(() =>
    expect(writes).toEqual([
      {
        action: 'create',
        title: 'Проверка',
        description: 'Готово',
        assignee: '391',
        role: 'FLOOR_MANAGER',
      },
    ]),
  );
  await screen.findByRole('heading', { name: 'Поручение' });
  fireEvent.click(screen.getByRole('button', { name: 'К сотруднику' }));
  await screen.findByRole('region', { name: 'Карточка сотрудника' });
});

it('retains a draft and retries only the original employee assignment after a lost response', async () => {
  let roles = ['FLOOR_MANAGER'];
  const posts: { body: string; key: string | null }[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
    if (String(url).endsWith('/staff-tasks/42'))
      return Response.json({ code: 'not_found' }, { status: 404 });
    if (String(url).endsWith('/staff-tasks')) {
      if (options?.method === 'POST') {
        posts.push({
          body: String(options.body),
          key: new Headers(options.headers).get('Idempotency-Key'),
        });
        return posts.length === 1
          ? Response.json({ code: 'unavailable' }, { status: 503 })
          : Response.json({ id: '42', version: '1' });
      }
      return Response.json({
        mine: [],
        issued: [],
        timezone: 'Europe/Moscow',
        recipients: roles.map((role) => ({ id: '391', role, name: 'Сотрудник' })),
      });
    }
    return Response.json({
      ...roster,
      roles: ['FLOOR_MANAGER', 'PROMOTER'],
      assignments: ['FLOOR_MANAGER', 'PROMOTER'].map((role) => ({ ...assignment, role, id: role })),
    });
  });
  render(<ClientAccess initialToken={null} />);
  fireEvent.click(await screen.findByRole('button', { name: /Назначение клуба/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Поставить поручение' }));
  const refresh = () =>
    act(() => {
      window.dispatchEvent(new Event('blur'));
      window.dispatchEvent(new Event('client-session-resumed'));
    });
  const role = () => screen.getByRole('combobox') as HTMLSelectElement;
  fireEvent.change(await screen.findByLabelText('Название'), { target: { value: 'Проверка' } });
  fireEvent.change(screen.getByLabelText('Ожидаемый результат'), { target: { value: 'Готово' } });
  roles = [];
  refresh();
  await screen.findByText('Нет доступных назначений для этого поручения.');
  expect((screen.getByLabelText('Название') as HTMLInputElement).value).toBe('Проверка');
  roles = ['FLOOR_MANAGER'];
  refresh();
  await waitFor(() => expect(role().options.length).toBe(2));
  expect(role().value).toBe('');
  fireEvent.change(role(), { target: { value: '391:FLOOR_MANAGER' } });
  fireEvent.click(screen.getByRole('button', { name: 'Поставить поручение' }));
  const retry = 'Повторить ту же операцию';
  await screen.findByRole('button', { name: retry });
  roles = ['PROMOTER'];
  refresh();
  await waitFor(() => expect(role().options[1].value).toBe('391:PROMOTER'));
  expect(screen.queryByRole('button', { name: retry })).toBeNull();
  expect(posts).toHaveLength(1);
  roles = ['PROMOTER', 'FLOOR_MANAGER'];
  fireEvent.click(screen.getByRole('button', { name: 'Проверить состояние' }));
  fireEvent.click(await screen.findByRole('button', { name: retry }));
  await screen.findByRole('heading', { name: 'Поручение' });
  expect(posts).toHaveLength(2);
  expect(JSON.parse(posts[1].body).role).toBe('FLOOR_MANAGER');
  expect(posts[1].body).toBe(posts[0].body);
  expect(Boolean(posts[0].key) && posts[0].key === posts[1].key).toBe(true);
});
