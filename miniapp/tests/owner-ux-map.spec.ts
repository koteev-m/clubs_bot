import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { join } from 'node:path';

const signed = new URLSearchParams({
  user: JSON.stringify({ id: 880062001, first_name: 'Synthetic' }),
  auth_date: '1',
  hash: 'synthetic',
}).toString();
const telegramHash =
  '#tgWebAppData=' +
  encodeURIComponent(signed) +
  '&tgWebAppVersion=7.10&tgWebAppPlatform=ios';
const client = {
  id: '20',
  name: 'Организация A',
  active: true,
  activeMembers: 0,
  archived: false,
  archivedAt: null,
  version: '1',
  archiveBlockers: [],
  availableActions: ['archive'],
  allowedClubs: 2,
  createdClubs: 0,
  availableClubs: 2,
  limitVersion: '1',
  members: [],
  clubs: [],
  invitations: [],
};
const profile = {
  id: '100',
  name: 'Первый клуб',
  clientId: '20',
  clientName: 'Организация A',
  permissions: ['client.club.read'],
  availableActions: [],
  description: '',
  timezone: 'Europe/Moscow',
  countryCode: 'RU',
  city: 'Москва',
  address: 'Улица 1',
  unit: '',
  version: '1',
  savedAt: '2026-11-02T12:00:00Z',
};

async function telegramEvent(page: Page, name: string, data = {}) {
  await page.evaluate(
    ({ name, data }) => {
      const telegram = window.Telegram as unknown as {
        WebView: { receiveEvent: (name: string, data: object) => void };
      };
      telegram.WebView.receiveEvent(name, data);
    },
    { name, data },
  );
}

test('distinct owner sections keep navigation inside mobile viewport through scroll and Telegram resize', async ({
  page,
}) => {
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    let json: unknown = { items: [], nextCursor: null };
    if (path.endsWith('/access')) json = { platformOwner: true };
    if (path.endsWith('/summary'))
      json = {
        clients: 50,
        archivedClients: 0,
        clubs: 50,
        activeMembers: 0,
        openInvitations: 0,
      };
    if (path.endsWith('/clubs/search'))
      json = {
        items: Array.from({ length: 50 }, (_, index) => ({
          id: String(100 + index),
          name: 'Клуб ' + index,
          clientId: '20',
          clientName: client.name,
          published: false,
          clientActive: true,
          clientArchived: false,
        })),
        nextCursor: null,
      };
    if (path.endsWith('/clients/search'))
      json = { items: [client], nextCursor: null };
    return route.fulfill({ json });
  });
  await page.goto('/app?mode=platform-owner' + telegramHash);
  await expect(page.getByText('Организации вне архива')).toBeVisible();
  await expect(page.getByRole('button', { name: /Настройки/ })).toHaveCount(
    0,
  );
  await page.getByRole('button', { name: 'Клубы', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Клуб 0', exact: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(/screen=clubs/);
  await page.evaluate(() => {
    document.documentElement.style.setProperty(
      '--tg-safe-area-inset-bottom',
      '34px',
    );
    document.documentElement.style.setProperty(
      '--tg-content-safe-area-inset-bottom',
      '12px',
    );
  });
  for (const [width, height] of [
    [390, 844],
    [320, 620],
    [430, 540],
  ]) {
    await page.setViewportSize({ width, height });
    await telegramEvent(page, 'viewport_changed', {
      height,
      is_state_stable: true,
      is_expanded: true,
    });
    await page.locator('.po-main').evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    await expect(
      page.getByRole('heading', { name: 'Клуб 49', exact: true }),
    ).toBeVisible();
    const nav = await page
      .getByRole('navigation', { name: 'Навигация платформы' })
      .boundingBox();
    expect(nav!.y + nav!.height).toBeLessThanOrEqual(height + 1);
    expect(nav!.y).toBeGreaterThan(0);
    const content = await page.locator('.po-main').boundingBox();
    expect(content!.y + content!.height).toBeLessThanOrEqual(nav!.y + 1);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await expect(
      page.getByRole('button', { name: 'Клиенты', exact: true }),
    ).toBeInViewport();
    expect(
      await page
        .locator('.po-nav')
        .evaluate((node) => parseFloat(getComputedStyle(node).paddingBottom)),
    ).toBeGreaterThanOrEqual(58);
  }
  await page.screenshot({
    path: test.info().outputPath('owner-clubs-safe-area.png'),
  });
  await page.getByRole('button', { name: 'Клиенты', exact: true }).click();
  await expect(page.getByLabel('Список организаций')).toBeVisible();
  await expect(page).toHaveURL(/screen=clients/);
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Управление платформой', exact: true })).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(/screen=clients/);
  await telegramEvent(page, 'back_button_pressed');
  await expect(page.getByRole('heading', { name: 'Управление платформой', exact: true })).toBeVisible();
});

test('platform and client navigation group existing actions on mobile', async ({ page }) => {
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/access')) return route.fulfill({ json: { platformOwner: true } });
    if (path.endsWith('/summary'))
      return route.fulfill({ json: { clients: 1, archivedClients: 0, clubs: 1, activeMembers: 0, openInvitations: 0 } });
    if (path.endsWith('/clients/search')) return route.fulfill({ json: { items: [client], nextCursor: null } });
    if (path.endsWith('/clubs/search'))
      return route.fulfill({
        json: { items: [{ id: profile.id, name: profile.name, clientId: client.id, clientName: client.name,
          published: false, clientActive: true, clientArchived: false }], nextCursor: null },
      });
    if (path.endsWith('/clients/' + client.id)) return route.fulfill({ json: { ...client, clubs: [profile] } });
    return route.fulfill({ json: { items: [], nextCursor: null } });
  });
  const platform = page.getByRole('navigation', { name: 'Навигация платформы' });
  const sections = page.getByRole('navigation', { name: 'Разделы карточки клиента' });
  async function save(width: number, screen: string) {
    const name = width + '-' + screen + '.png';
    const exportDir = process.env.CLB_WORKSPACE_SCREENSHOTS;
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({
      path: exportDir
        ? join(exportDir, test.info().project.name + '-' + name)
        : test.info().outputPath(name),
    });
  }
  for (const [width, height] of [[320, 740], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await page.goto('/app?mode=platform-owner' + telegramHash);
    await expect(platform.getByRole('button')).toHaveText(['Обзор', 'Клиенты', 'Клубы', 'Заявки']);
    await expect(page.getByRole('button', { name: 'Пригласить клиента' })).toBeInViewport();
    await expect(page.getByText('Организации вне архива')).toBeVisible();
    await save(width, 'platform-overview');
    await platform.getByRole('button', { name: 'Клиенты' }).click();
    await page.getByRole('button', { name: /Организация A/ }).click();
    await expect(sections.getByRole('button')).toHaveText(['Обзор', 'Клубы', 'Люди и доступы', 'Приглашения']);
    await expect(page.getByText('Лимит заведений')).toBeVisible();
    await save(width, 'platform-client');
    await sections.getByRole('button', { name: 'Люди и доступы' }).click();
    await expect(page.getByText('Доступы ещё не выданы')).toBeVisible();
    await expect(page.getByText('Лимит заведений')).toHaveCount(0);
    await sections.getByRole('button', { name: 'Приглашения' }).click();
    await expect(page.getByText('Приглашений пока нет')).toBeVisible();
    await platform.getByRole('button', { name: 'Клубы' }).click();
    await expect(page.getByText('Для гостей', { exact: true })).toBeVisible();
    await expect(page.getByText('Не опубликован')).toBeVisible();
    await expect(page.getByText(/Готовность внутренних операций/)).toBeVisible();
    await save(width, 'platform-clubs');
    await page.getByRole('button', { name: /Клубы организации/ }).click();
    await expect(page).toHaveURL(/section=clubs/);
    await expect(page.getByText('Первый клуб')).toBeVisible();
    await platform.getByRole('button', { name: 'Заявки' }).click();
    await expect(page.getByRole('heading', { name: 'Заявки на подключение' })).toBeVisible();
  }
});

test('invitation retains its client parent and recovers from temporary failures', async ({ page }) => {
  let invitationUnavailable = true;
  let accessUnavailable = false;
  const invitation = {
    id: '9', clientId: client.id, clientName: client.name, recipientLabel: 'Получатель',
    status: 'issued', version: '1', availableActions: ['revoke'],
    expiresAt: '2027-01-01T00:00:00Z',
  };
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const unavailable = () => route.fulfill({ status: 503, json: { code: 'temporarily_unavailable' } });
    if (path.endsWith('/access')) {
      return accessUnavailable ? unavailable() : route.fulfill({ json: { platformOwner: true } });
    }
    if (path.endsWith('/clients/search')) return route.fulfill({ json: { items: [client], nextCursor: null } });
    if (path.endsWith('/clients/' + client.id)) return route.fulfill({ json: { ...client, invitations: [invitation] } });
    if (path.endsWith('/invitations/' + invitation.id)) {
      return invitationUnavailable ? unavailable() : route.fulfill({ json: invitation });
    }
    return route.fulfill({ json: { clients: 1, archivedClients: 0, clubs: 0, activeMembers: 0, openInvitations: 1 } });
  });
  await page.goto('/app?mode=platform-owner' + telegramHash);
  const navigation = page.getByRole('navigation', { name: 'Навигация платформы' });
  const sections = page.getByRole('navigation', { name: 'Разделы карточки клиента' });
  await navigation.getByRole('button', { name: 'Клиенты' }).click();
  await page.getByRole('button', { name: /Организация A/ }).click();
  await expect(page.getByRole('button', { name: 'Архивировать организацию' })).toBeVisible();
  await sections.getByRole('button', { name: 'Приглашения' }).click();
  const open = page.getByRole('button', { name: /Получатель/ });
  await open.click();
  await expect(page.getByRole('button', { name: 'Повторить загрузку' })).toBeVisible();
  await page.getByRole('button', { name: 'Назад', exact: true }).click();
  await expect(page).toHaveURL(/screen=client&resource=20&section=invitations/);
  await open.click();
  await expect(page.getByRole('button', { name: 'Повторить загрузку' })).toBeVisible();
  invitationUnavailable = false;
  await page.getByRole('button', { name: 'Повторить загрузку' }).click();
  const revoke = page.getByRole('button', { name: 'Отозвать приглашение' });
  await expect(revoke).toBeVisible();

  accessUnavailable = true;
  await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
  await expect(page.getByRole('heading', { name: 'Не удалось проверить доступ' })).toBeVisible();
  await expect(revoke).toHaveCount(0);
  accessUnavailable = false;
  await page.getByRole('button', { name: 'Повторить проверку' }).click();
  await expect(revoke).toBeVisible();
  await expect(page).toHaveURL(/screen=invitation&resource=9/);
  await telegramEvent(page, 'back_button_pressed');
  await expect(open).toBeVisible();
  await page.getByRole('button', { name: 'Назад', exact: true }).click();
  await expect(page).toHaveURL(/[?&]screen=clients(?:#|$)/);
  await page.getByRole('button', { name: 'Назад', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Пригласить клиента' })).toBeVisible();
});

test('archive is reversible, filtered and explains revoked access', async ({
  page,
}) => {
  let archived = false;
  const commands: { path: string; body: unknown; key: string }[] = [];
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith('/access'))
      return route.fulfill({ json: { platformOwner: true } });
    if (/\/(archive|restore)$/.test(path)) {
      commands.push({
        path,
        body: request.postDataJSON(),
        key: request.headers()['idempotency-key'],
      });
      archived = path.endsWith('/archive');
    }
    const current = {
      ...client,
      archived,
      version: archived ? '2' : commands.length ? '3' : '1',
      availableActions: [archived ? 'restore' : 'archive'],
    };
    if (path.endsWith('/clients/search'))
      return route.fulfill({
        json: {
          items:
            (request.postDataJSON().status === 'archived') === archived
              ? [current]
              : [],
          nextCursor: null,
        },
      });
    return route.fulfill({ json: current });
  });
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto('/app?mode=platform-owner&screen=clients' + telegramHash);
  await page.getByRole('button', { name: /Организация A/ }).click();
  await expect(page.getByText('Активных пользователей: 0')).toBeVisible();
  const sections = page.getByRole('navigation', { name: 'Разделы карточки клиента' });
  await sections.getByRole('button', { name: 'Люди и доступы' }).click();
  await expect(
    page.getByText(/Отзыв доступа отключает пользователя/),
  ).toBeVisible();
  await sections.getByRole('button', { name: 'Обзор' }).click();
  await page
    .getByRole('button', { name: 'Архивировать организацию' })
    .click();
  await expect(
    page.getByRole('button', { name: 'Восстановить организацию' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Назад', exact: true }).click();
  await expect(
    page.getByText('В этом списке организаций пока нет.'),
  ).toBeVisible();
  await page.getByLabel('Список организаций').selectOption('archived');
  await page.getByRole('button', { name: /Организация A/ }).click();
  await page
    .getByRole('button', { name: 'Восстановить организацию' })
    .click();
  await expect(
    page.getByRole('button', { name: 'Архивировать организацию' }),
  ).toBeVisible();
  expect(commands).toHaveLength(2);
  expect(commands.map((command) => command.body)).toEqual([
    { expectedVersion: '1' },
    { expectedVersion: '2' },
  ]);
  expect(commands.every((command) => command.key.length > 0)).toBe(true);
});

test('single club opens directly with organization path; multiple contexts keep selection', async ({
  page,
}) => {
  let multiple = false;
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/context'))
      return route.fulfill({
        json: {
          clients: [
            { ...client, clubs: [profile] },
            ...(multiple
              ? [{ ...client, id: '21', name: 'Организация B',
                clubs: [{ ...profile, id: '101', clientId: '21', name: 'Второй клуб' }],
              }]
              : []),
          ],
        },
      });
    if (path.endsWith('/profile')) return route.fulfill({ json: profile });
    if (path.endsWith('/preparation'))
      return route.fulfill({
        json: {
          clubId: profile.id,
          clientId: profile.clientId,
          name: profile.name,
          version: '1',
          status: 'unassigned',
          published: false,
          reason: null,
          assignee: null,
          invitation: null,
          canManage: true,
          canWrite: true,
          canSubmit: false,
          canInvite: false,
          configurationChanged: false,
        },
      });
    if (path.endsWith('/onboarding'))
      return route.fulfill({
        json: {
          ...client,
          permissions: ['client.application.manage'],
          canCreate: true,
          clubs: [profile],
        },
      });
    return route.fulfill({ json: { items: [], nextCursor: null } });
  });
  await page.goto('/app?mode=client' + telegramHash);
  await expect(
    page.getByRole('heading', { name: profile.name }),
  ).toBeVisible();
  await expect(page).toHaveURL(/screen=club&resource=100/);
  await expect(
    page.getByText('Не опубликован', { exact: true }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Открыть проверку готовности', exact: true })
    .click();
  await expect(
    page.getByText('Отдельный бот клуба', { exact: true }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Назад к клубу', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Организация и другие заведения' })
    .click();
  await expect(
    page.getByRole('button', { name: 'Создать заведение', exact: true }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: /Первый клуб.*Открыть клуб/ })
    .click();
  await expect(
    page.getByRole('heading', { name: profile.name }),
  ).toBeVisible();
  await page.goBack();
  await expect(
    page.getByText('Организация · клиентское пространство'),
  ).toBeVisible();
  await page.goForward();
  await expect(
    page.getByRole('heading', { name: profile.name }),
  ).toBeVisible();
  multiple = true;
  await page.goto('/app?mode=client' + telegramHash);
  await expect(
    page.getByRole('button', { name: /Организация B/ }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: profile.name })).toHaveCount(
    0,
  );
});

for (const [prefix, rawPrefix] of [['ci_', 'cm_'], ['cm_', 'ci_']]) {
  test('mobile launch keeps ' + prefix + ' invitation kind for a token starting with ' + rawPrefix, async ({page}) => {
    const raw = rawPrefix + 'F'.repeat(40);
    const paths: string[] = [];
    const base = prefix === 'ci_' ? '/api/client/invitations' : '/api/client/manager-invitations';
    await page.route('**/api/**', (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      paths.push(path);
      if (path !== base + '/resolve' && path !== base + '/21/claim')
        return route.fulfill({status:404,json:{code:'not_found'}});
      expect(req.postDataJSON().token).toBe(raw);
      return route.fulfill({json:{
        id:'21', clientId:'20', clientName:'Тест клиента', clubId:'100', clubName:'Тест клуба', role:'CLUB_MANAGER',
        acceptanceMode: prefix === 'ci_' ? 'direct' : 'manager', acceptanceFlow: 'direct', version:'1', status:'issued',
        expiresAt:'2026-12-01T00:00:00Z', availableActions:['claim'],
      }});
    });
    await page.goto('/app?startapp=' + prefix + raw + telegramHash);
    await page.getByRole('button', {name: 'Принять приглашение'}).click();
    await expect.poll(() => paths.includes(base + '/21/claim')).toBe(true);
    expect(paths.every((path) => path.startsWith(base + '/'))).toBe(true);
    expect(page.url()).not.toContain(raw);
    expect(await page.evaluate(() => JSON.stringify({...localStorage,...sessionStorage}))).not.toContain(raw);
  });
}

test('manager keeps roster access on mobile when a single revocation is forbidden', async ({page}) => {
  let writes = 0;
  const item = {id:'a906f2e6-76d7-40c7-8ba9-2310610e2589', role:'CLUB_MANAGER', userId:'51',
    displayName:'Сотрудник', version:'1', canRevoke:true};
  await page.route('**/api/client/clubs/100/managers', (route) => {
    if (route.request().method() === 'POST') {
      writes++;
      return route.fulfill({status:403,json:{code:'forbidden'}});
    }
    return route.fulfill({json:{clubId:'100',clientId:'20',name:'Клуб',version:'4',canWrite:true,
      roles:['CLUB_MANAGER'],invitations:[],legacyAssignments:[],
      assignments:[{...item,canRevoke:writes === 0}, {...item,id:'616e3b76-8c50-4b82-a391-7cb4687d27b5',
        userId:'50',displayName:'Собственное назначение',canRevoke:false}]}});
  });
  await page.goto('/app?mode=client&screen=managers&resource=100' + telegramHash);
  await page.getByRole('button', { name: /^Собственное назначение / }).click();
  await expect(page.getByRole('region', { name: 'Карточка сотрудника' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Отозвать назначение' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Назад', exact: true }).click();
  await page.getByRole('button', { name: /^Сотрудник / }).click();
  await page.getByRole('button', {name:'Отозвать назначение'}).click();
  await page.getByLabel('Причина отзыва').fill('Проверено');
  await page.getByRole('button', {name:'Подтвердить отзыв'}).click();
  await expect(page.getByText('Это действие недоступно.', {exact:false})).toBeVisible();
  await expect(page.getByRole('button', {name:'Пригласить управляющего'})).toBeVisible();
  await page.getByRole('button', { name: /^Сотрудник / }).click();
  await expect(page.getByRole('button', {name:'Отозвать назначение'})).toHaveCount(0);
  expect(writes).toBe(1);
});

test('iOS WebView invitation uses selected input copy and the Telegram share dialog', async ({ page }) => {
  const link = 'https://t.me/synthetic_bot?startapp=cm_' + 'a'.repeat(43);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
    document.addEventListener('copy', () => {
      const input = document.activeElement;
      if (input instanceof HTMLInputElement)
        document.body.dataset.copied = input.value.slice(input.selectionStart!, input.selectionEnd!);
    });
    Object.defineProperty(window, 'TelegramWebviewProxy', {
      value: { postEvent(name: string, data: string) {
        if (name === 'web_app_open_tg_link') document.body.dataset.shared = JSON.parse(data).path_full;
      } },
    });
  });
  const roster = {
    clubId: '100', clientId: '20', version: '1', name: 'Север', canWrite: true,
    roles: ['NETWORK_MANAGER', 'CLUB_MANAGER'], assignments: [], invitations: [],
    assignableClubs: [{ id: '100', name: 'Север' }, { id: '101', name: 'Юг' }],
  };
  await page.route('**/api/client/clubs/100/managers', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: roster });
    expect(route.request().postDataJSON()).toMatchObject({
      recipientLabel: 'Анна', role: 'NETWORK_MANAGER', clubIds: ['100', '101'],
    });
    return route.fulfill({ json: { ...roster, version: '2', createdInvitationId: '9', invitationLink: link,
      invitations: [{ id: '9', version: '1', clientId: '20', clubId: '100', clubName: 'Север',
        recipientLabel: 'Анна', role: 'NETWORK_MANAGER', acceptanceMode: 'manager', acceptanceFlow: 'direct',
        status: 'issued', availableActions: ['revoke'], expiresAt: '2026-12-01T00:00:00Z', clubs: roster.assignableClubs }],
    } });
  });
  await page.goto('/app?mode=client&screen=managers&resource=100' + telegramHash);
  await page.getByRole('button', { name: 'Пригласить управляющего', exact: true }).click();
  await page.getByLabel('Имя получателя').fill('Анна');
  await page.getByLabel('Роль управляющего').selectOption('NETWORK_MANAGER');
  await page.getByRole('checkbox', { name: 'Юг' }).check();
  await page.getByRole('button', { name: 'Создать приглашение', exact: true }).click();
  const receipt = page.getByRole('region', { name: 'Новое приглашение' });
  await expect(receipt.getByText('Получатель: Анна')).toBeVisible();
  await expect(receipt.getByText('Заведения: Север, Юг')).toBeVisible();
  await receipt.getByRole('button', { name: 'Скопировать ссылку' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-copied', link);
  await expect(receipt.getByRole('status')).toHaveText('Ссылка скопирована');
  await page.evaluate(() => Object.defineProperty(document, 'execCommand', { value: () => false }));
  await receipt.getByRole('button', { name: 'Скопировать ссылку' }).click();
  await expect(receipt.getByRole('status')).toHaveText(/Не удалось скопировать/);
  await expect(receipt.getByText('Ссылка скопирована', { exact: true })).toHaveCount(0);
  const selection = await receipt.getByLabel('Ссылка для управляющего').evaluate((element: HTMLInputElement) =>
    element.value.slice(element.selectionStart!, element.selectionEnd!),
  );
  expect(selection).toBe(link);
  await receipt.getByRole('button', { name: 'Отправить в Telegram' }).click();
  const sharePath = await page.locator('body').getAttribute('data-shared');
  const share = new URL(sharePath!, 'https://t.me');
  expect(share.pathname).toBe('/share/url');
  expect(share.searchParams.get('url')).toBe(link);
  expect(page.url()).not.toContain('startapp');
});

test('platform keeps directory filters, page and scroll on return and drops the session on denied access', async ({ page }) => {
  const directory = Array.from({ length: 50 }, (_, i) => ({
    id: String(100 + i),
    name: 'Зал ' + i,
    clientId: client.id,
    clientName: client.name,
    published: i % 2 === 0,
    clientActive: false,
    clientArchived: true,
  }));
  let allowed = true;
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (!allowed) return route.fulfill({ status: 403, json: { code: 'forbidden' } });
    if (path.endsWith('/access')) return route.fulfill({ json: { platformOwner: true } });
    if (path.endsWith('/clubs/search')) {
      const body = request.postDataJSON();
      expect(body).toEqual(body.cursor ? { limit: 50, cursor: 'next' } : { limit: 50 });
      return route.fulfill({ json: body.cursor
        ? { items: directory, nextCursor: null }
        : { items: [{ ...directory[0], id: '99', name: 'Первая площадка' }], nextCursor: 'next' } });
    }
    if (path.endsWith('/clients/' + client.id)) {
      return route.fulfill({ json: { ...client, active: false, archived: true, availableActions: [] } });
    }
    return route.fulfill({ status: 404, json: { code: 'not_found' } });
  });
  await page.goto('/app?mode=platform-owner&screen=clubs' + telegramHash);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await expect(page.getByText('Опубликован', { exact: true })).toBeVisible();
  await expect(page.getByText('Организация в архиве')).toBeVisible();
  await button('Следующая страница').click();
  const published = page.getByLabel('Публикация на странице');
  const search = page.getByLabel('Поиск на странице');
  await published.selectOption('no');
  await search.fill('зал');
  await expect(page.getByRole('status')).toHaveText('Страница 2 · 50 на странице · найдено 25');
  await expect(page.getByText('Опубликован', { exact: true })).toHaveCount(0);
  const open = page.getByRole('button', { name: /Клубы организации/ }).nth(19);
  await open.scrollIntoViewIfNeeded();
  const offset = () => page.locator('.po-main').evaluate((node) => node.scrollTop);
  const previous = await offset();
  expect(previous).toBeGreaterThan(100);
  await open.click();
  await expect(page.getByRole('heading', { name: 'Клубы клиента' })).toBeVisible();
  await telegramEvent(page, 'back_button_pressed');
  await expect(published).toHaveValue('no');
  await expect(search).toHaveValue('зал');
  await expect(page.getByRole('status')).toHaveText('Страница 2 · 50 на странице · найдено 25');
  await expect.poll(async () => Math.abs((await offset()) - previous)).toBeLessThan(4);
  allowed = false;
  await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
  await expect(page.getByRole('heading', { name: 'Нет доступа к управлению платформой' })).toBeVisible();
  await expect(page.getByText('Зал 39')).toHaveCount(0);
});
