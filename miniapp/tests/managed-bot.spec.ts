import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';
import { telegramTheme } from './telegram-theme';

const club = 'Клуб Контур';
const root = '/api/client/clubs/1';
const connection = root + '/managed-bot';
const commands = connection + '/commands';
const guest = '/api/guest-cabinet';
const entry = '00000000-0000-0000-0000-000000000003';
const guestEntry = '/api/managed-guest/' + entry;
const link = '/app?mode=managed-guest&entry=' + entry;
const permissions = ['STATE', 'APPEARANCE', 'WELCOME', 'MENU', 'LINK'];
const candidate = { username: 'contour_example_bot' };
const recipient = { id: '00000000-0000-0000-0000-000000000001', revision: '2', name: 'Дарья', role: 'FLOOR_MANAGER', permissions: [] as string[] };
const managers = [recipient, { id: '00000000-0000-0000-0000-000000000002', revision: '1', name: 'Олег', role: 'CLUB_MANAGER', permissions: ['STATE'] }];
const flags = { preview: true, publiclyAvailable: false };
const guestPreview = { ...flags, clubId: '1', clientId: '7', clubName: club, appearance: '', welcome: '', menu: 'CLUB', canBrowseCatalogue: false };
const nightProfile = {
  id: '1', clientId: '7', clientName: 'Демо', name: club, description: 'Музыка на набережной',
  timezone: 'Europe/Moscow', businessRole: 'BUSINESS_OWNER', managedBotAccess: true,
  permissions: ['client.club.read', 'client.club.operations.read'], availableActions: [],
};
const launch = (telegramId = 184022) => new URLSearchParams({
  tgWebAppData: new URLSearchParams({ auth_date: '1', hash: 'fixture', user: JSON.stringify({ id: telegramId }) }).toString(),
  tgWebAppVersion: '7.10', tgWebAppPlatform: 'ios',
});
const staffHome = '/app?mode=client&screen=management&resource=1#';
const botEntry = /Отдельный бот клуба/;
const scope = { ...flags, clubId: '1', clientId: '7', version: '0', actor: 'OWNER', permissions, actions: ['REQUEST'], status: 'NOT_CONNECTED', usable: false };
const activeRequest = { expiresAt: '2030-01-01T00:00:00Z', requestExpired: false };
const accepting = { ...scope, ...activeRequest, version: '1', status: 'REQUESTED', actions: [], requestId: '00000000-0000-0000-0000-000000000004' };
const received = { ...scope, ...activeRequest, version: '2', status: 'CANDIDATE', actions: ['CONFIRM'], username: candidate.username };
const connected = {
  ...scope, version: '5', status: 'CONNECTED', usable: true,
  actions: ['DISABLE', 'APPEARANCE', 'WELCOME', 'MENU', 'GRANT'], recipients: managers,
  settingsIdentity: 'a'.repeat(64), appearance: 'Контур · Telegram', welcome: 'До встречи на танцполе', menu: 'CLUB',
  username: candidate.username, previewEntry: link, qrPayload: link,
};
const welcomeOnly = { ...flags, clubId: '1', clientId: '7', actor: 'DELEGATE', version: '6',
  permissions: ['WELCOME'], actions: ['WELCOME'], settingsIdentity: 'a'.repeat(64), welcome: 'Тест' };

function advance(page: Page) {
  return page.evaluate(() => {
    window.dispatchEvent(new Event('blur'));
    window.dispatchEvent(new Event('client-session-resumed'));
  });
}
function telegramBack(page: Page) {
  return page.evaluate(() => {
    const tg = (window as unknown as { Telegram: { WebView: { receiveEvent: (event: string, payload: object) => void } } }).Telegram;
    tg.WebView.receiveEvent('back_button_pressed', {});
  });
}
async function openBot(page: Page) {
  await page.goto(staffHome + launch());
  await page.getByRole('button', { name: botEntry }).click();
}
async function screenshot(page: Page, name: string) {
  const directory = process.env.CLB_MANAGED_BOT_SCREENSHOTS;
  if (directory && test.info().project.name === 'chromium')
    await page.screenshot({ path: join(directory, name + '.png'), fullPage: true, animations: 'disabled' });
}

for (const { width, theme } of [{ width: 320, theme: 'light' }, { width: 390, theme: 'dark' }] as const) {
  test(`owner creates, returns, confirms exact binding and configures bot at ${width} px ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 820 });
    let state: Record<string, unknown> = scope;
    const posts: string[] = [];
    await page.route('https://t.me/**', route => route.abort());
    await page.route('**/api/**', async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === root + '/profile') return route.fulfill({ json: nightProfile });
      if (path === connection) return route.fulfill({ json: state });
      if (path === commands && request.method() === 'POST') {
        expect(request.headers()['idempotency-key']).toBeTruthy();
        const body = request.postDataJSON();
        posts.push(body.action);
        if (body.action === 'REQUEST') {
          expect(body).toEqual({ action: 'REQUEST', suggestedUsername: 'proposed_example_bot', expectedVersion: '0', confirmed: true });
          state = accepting;
        } else if (body.action === 'CONFIRM') {
          expect(body).toEqual({ action: 'CONFIRM', expectedVersion: '2', confirmed: true });
          state = connected;
        } else if (body.action === 'APPEARANCE') {
          expect(body).toMatchObject({ action: 'APPEARANCE', expectedVersion: '5', value: 'Контур ночью' });
          state = { ...connected, version: '6', appearance: body.value };
        } else if (body.action === 'WELCOME') {
          expect(body).toMatchObject({ action: 'WELCOME', expectedVersion: '6', value: 'Сегодня играем до утра' });
          state = { ...state, version: '7', welcome: body.value };
        } else if (body.action === 'MENU') {
          expect(body).toMatchObject({ action: 'MENU', expectedVersion: '7', value: 'CLUB_AND_BOOKINGS' });
          state = { ...state, version: '8', menu: body.value };
        } else return route.fulfill({ status: 404 });
        return route.fulfill({ json: { version: state.version } });
      }
      return route.fulfill({ status: 404 });
    });
    await openBot(page);
    await telegramTheme(page, theme);
    await page.getByLabel('Предлагаемый username').fill('proposed_example_bot');
    await screenshot(page, '01-create-' + theme);
    await page.getByRole('button', { name: 'Подготовить создание' }).click();
    await expect(page.getByRole('heading', { name: 'Ожидает подтверждения в Telegram' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Скачать QR-код' })).toHaveCount(0);
    await expect(page.getByText('Предложенный username @proposed_example_bot')).toBeVisible();
    await screenshot(page, '02-awaiting-telegram-' + theme);
    state = received;
    await advance(page);
    await page.getByRole('button', { name: 'Проверить привязку' }).click();
    await expect(page.getByText(`Привязать @${candidate.username} к клубу «${club}»?`)).toBeVisible();
    await screenshot(page, '03-confirm-club-' + theme);
    await page.getByRole('button', { name: 'Подтвердить привязку' }).click();
    await expect(page.getByRole('heading', { name: 'Бот подключён' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Открыть гостевой предпросмотр' })).toHaveAttribute('href', new URL(link, page.url()).href);
    await expect(page.locator('canvas')).toBeVisible();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Скачать QR-код' }).click();
    expect((await download).suggestedFilename()).toBe('guest-preview-qr.png');
    await screenshot(page, '04-link-and-qr-' + theme);
    await page.getByRole('button', { name: 'Настройки бота' }).click();
    await page.getByLabel('Метка оформления').fill('  Контур ночью  ');
    await page.getByText('Название, описание и аватар', { exact: true }).click();
    await page.getByRole('button', { name: 'Подставить название и описание клуба' }).click();
    await page.getByLabel('Аватар PNG или JPEG').setInputFiles({
      name: 'test-avatar.png', mimeType: 'image/png',
      buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR42mP4DwQACfsD/fteaysAAAAASUVORK5CYII=', 'base64'),
    });
    await expect(page.getByRole('img', { name: 'Аватар бота' })).toBeVisible();
    const greeting = page.getByLabel('Текст приветствия');
    const menu = page.getByLabel('Разделы клуба');
    await greeting.fill('Сегодня играем до утра');
    await menu.selectOption('CLUB_AND_BOOKINGS');
    await page.getByRole('button', { name: 'Сохранить метку' }).click();
    await expect(page.getByText('Метка оформления сохранена.', { exact: true })).toBeVisible();
    await expect(greeting).toHaveValue('Сегодня играем до утра');
    await expect(menu).toHaveValue('CLUB_AND_BOOKINGS');
    expect(state.welcome).toBe(connected.welcome);
    expect(state.menu).toEqual(connected.menu);
    await menu.scrollIntoViewIfNeeded();
    await screenshot(page, '08-unsaved-greeting-and-menu-' + theme);
    await page.getByRole('button', { name: 'Сохранить приветствие' }).click();
    await expect(page.getByText('Приветствие сохранено.', { exact: true })).toBeVisible();
    await expect(menu).toHaveValue('CLUB_AND_BOOKINGS');
    expect(state.menu).toEqual(connected.menu);
    await page.getByRole('button', { name: 'Сохранить меню' }).click();
    await page.getByRole('button', { name: 'Предпросмотр бота' }).click();
    const preview = page.getByRole('region', { name: 'Предпросмотр бота' });
    await expect(preview).toContainText('Сегодня играем до утра');
    await preview.scrollIntoViewIfNeeded();
    await screenshot(page, '05-settings-preview-' + theme);
    await telegramBack(page);
    await expect(page.getByRole('heading', { name: 'Отдельный бот клуба' })).toBeVisible();
    await telegramBack(page);
    await expect(page.getByRole('button', { name: botEntry })).toBeVisible();
    expect(posts).toEqual(['REQUEST', 'CONFIRM', 'APPEARANCE', 'WELCOME', 'MENU']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}

test('owner confirms exact grants and an old assignment is rejected', async ({ page }) => {
  const attempts: { changes: { permission: string; enabled: boolean }[]; assignmentId: string; expectedAssignmentVersion: string }[] = [];
  let snapshot = connected;
  await page.route('**/api/**', route => {
    const req = route.request();
    switch (new URL(req.url()).pathname) {
      case root + '/profile': return route.fulfill({ json: nightProfile });
      case connection: return route.fulfill({ json: snapshot });
      case commands: {
        const body = req.postDataJSON();
        attempts.push(body);
        if (attempts.length === 2) {
          snapshot = { ...snapshot, version: '7', recipients: [managers[1]] };
          return route.fulfill({ status: 409, json: { code: 'version_conflict' } });
        }
        snapshot = { ...snapshot, version: '6', recipients: [{ ...recipient, permissions: ['WELCOME'] }, managers[1]] };
        return route.fulfill({ json: { version: snapshot.version } });
      }
      default: return route.fulfill({ status: 404 });
    }
  });
  await page.setViewportSize({ width: 320, height: 800 });
  await openBot(page);
  await page.getByRole('button', { name: 'Доступы к боту' }).click();
  await page.getByLabel('Сотрудник').selectOption(recipient.id);
  await page.getByRole('button', { name: 'Выбрать все доступные' }).click();
  await page.getByRole('button', { name: 'Проверить изменения' }).click();
  await expect(page.getByRole('region', { name: 'Состав доступов' }).getByRole('listitem')).toHaveCount(5);
  await page.getByRole('button', { name: 'Вернуться к выбору' }).click();
  for (const right of [/Просмотр состояния/, /Оформление/, /Гостевое меню/, /Ссылка и QR/]) {
    await page.getByRole('checkbox', { name: right }).uncheck();
  }
  expect(attempts).toHaveLength(0);
  await page.getByRole('button', { name: 'Проверить изменения' }).click();
  await expect(page.getByRole('region', { name: 'Состав доступов' })).toContainText('Приветствие');
  await screenshot(page, '06-review-access');
  await page.getByRole('button', { name: 'Подтвердить доступы' }).click();
  await expect.poll(() => attempts.length).toBe(1);
  await expect(page.getByLabel('Сотрудник')).toBeEnabled();
  expect(attempts[0]).toMatchObject({ assignmentId: recipient.id, expectedAssignmentVersion: '2',
    changes: [{ permission: 'WELCOME', enabled: true }] });
  await page.getByLabel('Сотрудник').selectOption(recipient.id);
  await page.getByRole('checkbox', { name: /Приветствие/ }).uncheck();
  await page.getByRole('button', { name: 'Проверить изменения' }).click();
  await page.getByRole('button', { name: 'Подтвердить доступы' }).click();
  await expect(page.getByRole('alert')).toContainText('Действие не подтверждено');
  await expect(page.getByLabel('Сотрудник').locator('option[value="' + recipient.id + '"]')).toHaveCount(0);
  expect(attempts[1]).toMatchObject({ expectedAssignmentVersion: '2', changes: [{ permission: 'WELCOME', enabled: false }] });
  await expect(page.getByLabel('Сотрудник').locator('option[value="' + managers[1].id + '"]')).toHaveCount(1);
});

test('delegate with one right loses the opened editor on revoke and cannot replay from a new launch', async ({ page }) => {
  let revoked = false;
  let writes = 0;
  await page.route('**/api/**', route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const account = new URLSearchParams(req.headers()['x-telegram-init-data']).get('user');
    const foreign = !account?.includes('184022');
    if (path === root + '/profile') return route.fulfill({ json: {
      ...nightProfile, businessRole: 'FLOOR_MANAGER', managedBotAccess: !revoked && !foreign,
    } });
    if (path === connection) return revoked || foreign
      ? route.fulfill({ status: 403, json: { code: 'forbidden' } })
      : route.fulfill({ json: welcomeOnly });
    if (req.method() === 'POST') writes++;
    return route.fulfill({ status: 404 });
  });
  await openBot(page);
  await expect(page.getByRole('heading', { name: 'Бот не подключён' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Доступы к боту' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Скачать QR-код' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Настройки бота' }).click();
  await page.getByLabel('Текст приветствия').fill('Локальный черновик');
  await expect(page.getByRole('button', { name: 'Сохранить метку' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Сохранить меню' })).toHaveCount(0);
  revoked = true;
  await advance(page);
  await expect(page.getByLabel('Текст приветствия')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Нет доступа к боту' })).toBeVisible();
  await telegramBack(page);
  await expect(page.getByRole('button', { name: botEntry })).toHaveCount(0);
  await page.goto(staffHome + launch(184099));
  await expect(page.getByRole('button', { name: botEntry })).toHaveCount(0);
  expect(writes).toBe(0);
});

test('unknown create outcome can retry with its original idempotency key', async ({ page }) => {
  const keys: string[] = [];
  let state = scope;
  await page.route('**/api/**', route => {
    const req = route.request();
    switch (new URL(req.url()).pathname) {
      case root + '/profile': return route.fulfill({ json: nightProfile });
      case connection: return route.fulfill({ json: state });
      case commands:
        keys.push(req.headers()['idempotency-key']);
        if (keys.length === 1) {
          state = accepting;
          return route.abort('failed');
        }
        expect(keys[1]).toBe(keys[0]);
        return route.fulfill({ json: { version: state.version } });
      default: return route.fulfill({ status: 404 });
    }
  });
  await openBot(page);
  await page.getByLabel('Предлагаемый username').fill(candidate.username);
  await page.getByRole('button', { name: 'Подготовить создание' }).click();
  await page.getByRole('button', { name: 'Повторить ту же команду' }).click();
  await expect(page.getByRole('heading', { name: 'Ожидает подтверждения в Telegram' })).toBeVisible();
  expect(keys).toHaveLength(2);
  expect(keys[0]).toBe(keys[1]);
});

test('managed entry uses only the server-bound club and does not fall back to platform catalogue', async ({ page }) => {
  const calls: string[] = [];
  let verified = true;
  await page.route('**/api/**', route => {
    const { pathname } = new URL(route.request().url());
    calls.push(pathname);
    if (pathname === guestEntry) return verified
      ? route.fulfill({ json: guestPreview })
      : route.fulfill({ status: 404, json: { code: 'not_found' } });
    if (pathname === guest + '/entry') return route.fulfill({ json: { canBrowseCatalogue: true,
      clubs: [{ id: '1', name: club, address: null }, { id: '2', name: 'Другой клуб', address: null }] } });
    return route.fulfill({ status: 404 });
  });
  await page.goto(link + '&club=2&startapp=gc_2_n_84#' + launch());
  await expect(page.getByRole('alert')).toContainText('Проверьте ссылку предпросмотра');
  expect(calls).toEqual([]);
  await page.goto(link + '#' + launch());
  await expect(page.getByRole('heading', { name: club })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Клубы', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Меню клуба')).toHaveCount(0);
  expect(calls).toEqual([guestEntry]);
  await screenshot(page, '07-managed-guest');
  verified = false;
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('Предпросмотр недоступен');
  expect(calls).toEqual([guestEntry, guestEntry]);
  await page.goto('/app?mode=guest-cabinet#' + launch());
  await expect(page.getByRole('heading', { name: 'Клубы', exact: true })).toBeVisible();
});

test('refresh hides a previously verified guest view until the same entry is checked again', async ({ page }) => {
  let entries = 0;
  let release: () => void = () => undefined;
  await page.route('**/api/**', async route => {
    if (new URL(route.request().url()).pathname === guestEntry) {
      entries++;
      if (entries > 1) await new Promise<void>(resolve => { release = resolve; });
      return route.fulfill({ json: { ...guestPreview, welcome: 'Добро пожаловать в проверенный клуб' } });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto(link + '#' + launch());
  const welcome = page.getByText('Добро пожаловать в проверенный клуб');
  await expect(welcome).toBeVisible();
  await page.getByRole('button', { name: 'Обновить данные' }).click();
  await expect.poll(() => entries).toBe(2);
  await expect(welcome).toHaveCount(0);
  release();
  await expect(welcome).toBeVisible();
});

test('normal build shows unavailable if the connection API has no route', async ({ page }) => {
  let writes = 0;
  await page.route('**/api/**', route => {
    const req = route.request();
    if (new URL(req.url()).pathname === root + '/profile') return route.fulfill({ json: nightProfile });
    if (req.method() !== 'GET') writes++;
    return route.fulfill({ status: 404 });
  });
  await openBot(page);
  await expect(page.getByRole('heading', { name: 'Проверка недоступна' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Подготовить создание' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Скачать QR-код' })).toHaveCount(0);
  expect(writes).toBe(0);
});

test('a denied delegated write leaves the club cabinet available', async ({ page }) => {
  let attempted = 0;
  await page.route('**/api/**', route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === root + '/profile') return route.fulfill({ json: { ...nightProfile, businessRole: 'CLUB_MANAGER', managedBotAccess: true } });
    if (path === connection)
      return route.fulfill({ json: welcomeOnly });
    if (path === commands) attempted++;
    return route.fulfill({ status: 404, json: { code: 'not_found' } });
  });
  await openBot(page);
  await page.getByRole('button', { name: 'Настройки бота' }).click();
  await page.getByLabel('Текст приветствия').fill('Изменение отозванного назначения');
  await page.getByRole('button', { name: 'Сохранить приветствие' }).click();
  await expect(page.getByRole('alert')).toContainText('Действие не подтверждено');
  expect(attempted).toBe(1);
  await telegramBack(page);
  await telegramBack(page);
  await expect(page.getByRole('button', { name: botEntry })).toBeVisible();
});

test('draft survives revalidation and an updated binding requires another review', async ({ page }) => {
  let state: Record<string, unknown> = scope;
  let reads = 0;
  let release: () => void = () => undefined;
  let delay = false;
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === root + '/profile') return route.fulfill({ json: nightProfile });
    if (path === connection) {
      reads++;
      if (delay) await new Promise<void>(resolve => { release = resolve; });
      return route.fulfill({ json: state });
    }
    return route.fulfill({ status: 404 });
  });
  await openBot(page);
  const name = page.getByLabel('Предлагаемый username');
  await name.fill('local_pending_bot');
  delay = true;
  await advance(page);
  await expect.poll(() => reads).toBeGreaterThan(1);
  await expect(name).toBeHidden();
  delay = false;
  release();
  await expect(name).toHaveValue('local_pending_bot');
  await expect(name).toBeVisible();

  state = received;
  await advance(page);
  await page.getByRole('button', { name: 'Проверить привязку' }).click();
  await expect(page.getByRole('button', { name: 'Подтвердить привязку' })).toBeVisible();
  state = { ...received, version: '4', username: 'updated_example_bot' };
  await advance(page);
  await expect(page.getByText('@updated_example_bot', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Подтвердить привязку' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Проверить привязку' }).click();
  await expect(page.getByText(/Привязать @updated_example_bot/)).toBeVisible();
});

test('projection from another club is discarded before rendering its content', async ({ page }) => {
  await page.route('**/api/**', route => {
    switch (new URL(route.request().url()).pathname) {
      case root + '/profile': return route.fulfill({ json: nightProfile });
      case connection: return route.fulfill({ json: { ...connected, clubId: '2' } });
      default: return route.fulfill({ status: 404 });
    }
  });
  await openBot(page);
  await expect(page.getByRole('heading', { name: 'Проверка недоступна' })).toBeVisible();
  await expect(page.getByText('@' + candidate.username, { exact: false })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Настройки бота' })).toHaveCount(0);
});


for (const managed of [false, true]) {
  test(`delayed guest entry issues exactly one home read (${managed ? 'managed' : 'platform'})`, async ({ page }) => {
    let releaseEntry: () => void = () => undefined;
    const entryGate = new Promise<void>(resolve => { releaseEntry = resolve; });
    let entries = 0;
    const homes: (string | null)[] = [];
    await page.route('**/api/**', async route => {
      const url = new URL(route.request().url());
      if (managed && url.pathname === guestEntry) {
        entries++;
        await entryGate;
        return route.fulfill({ json: { ...guestPreview, clubId: '9' } });
      }
      if (!managed && url.pathname === guest + '/entry') {
        entries++;
        await entryGate;
        return route.fulfill({ json: { canBrowseCatalogue: true, clubs: [{ id: '9', name: club, address: 'Набережная' }] } });
      }
      if (url.pathname === guest) {
        homes.push(url.searchParams.get('club'));
        return route.fulfill({ json: { clubId: '9', name: club, address: 'Набережная', timezone: 'Europe/Moscow',
          guestId: '22', holdMinutes: 5, retentionMinutes: 30, nights: [], bookings: [] } });
      }
      return route.fulfill({ status: 404 });
    });
    await page.goto((managed ? link : '/app?mode=guest-cabinet&startapp=gc_9') + '#' + launch());
    await expect.poll(() => entries).toBe(1);
    const heading = page.getByRole('heading', { name: club });
    if (managed) await expect(heading).toHaveCount(0);
    else {
      await expect(heading).toBeVisible();
      expect(homes).toEqual(['9']);
    }
    releaseEntry();
    await expect(heading).toBeVisible();
    if (!managed) await expect(page.getByLabel('Меню клуба')).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(entries).toBe(1);
    expect(homes).toEqual(managed ? [] : ['9']);
  });
}

test('owner grants and revokes each of the five rights independently for both staff roles', async ({ page, context }) => {
  const assignments = managers.map(item => ({ ...item, permissions: [] as string[] }));
  let version = 5;
  const actions: string[] = [];
  const owner = 184022;
  const floor = 184023;
  const manager = 184024;
  await context.route('**/api/**', route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const account = new URLSearchParams(req.headers()['x-telegram-init-data']).get('user');
    const actor = account ? JSON.parse(account).id as number : 0;
    const index = actor === floor ? 0 : actor === manager ? 1 : -1;
    const staff = assignments[index];
    const current = () => ({ ...connected, version: String(version), recipients: assignments });
    if (path === root + '/profile') {
      return route.fulfill({ json: { ...nightProfile,
        businessRole: staff?.role ?? 'BUSINESS_OWNER', managedBotAccess: !staff || Boolean(staff.permissions.length),
      } });
    }
    if (path === connection) {
      if (actor === owner) return route.fulfill({ json: current() });
      if (!staff?.permissions.length) return route.fulfill({ status: 404, json: { code: 'not_found' } });
      const allow = (name: string) => staff.permissions.includes(name);
      return route.fulfill({ json: {
        clubId: '1', clientId: '7', actor: 'DELEGATE', version: String(version), permissions: staff.permissions,
        actions: staff.permissions.filter(value => ['APPEARANCE', 'WELCOME', 'MENU'].includes(value)),
        ...flags,
        ...(allow('STATE') && { status: 'CONNECTED', usable: true }),
        ...(allow('APPEARANCE') && { appearance: connected.appearance, settingsIdentity: connected.settingsIdentity }),
        ...(allow('WELCOME') && { welcome: connected.welcome, settingsIdentity: connected.settingsIdentity }),
        ...(allow('MENU') && { menu: connected.menu, settingsIdentity: connected.settingsIdentity }),
        ...(allow('LINK') && { previewEntry: link, qrPayload: link }),
      } });
    }
    if (path === commands) {
      expect(actor).toBe(owner);
      const body = req.postDataJSON();
      const recipient = assignments.find(item => item.id === body.assignmentId)!;
      expect(body.expectedVersion).toBe(String(version));
      expect(body.expectedAssignmentVersion).toBe(recipient.revision);
      expect(body.confirmed).toBe(true);
      for (const change of body.changes) {
        expect(permissions).toContain(change.permission);
        recipient.permissions = change.enabled ? [...recipient.permissions, change.permission] :
          recipient.permissions.filter(code => code !== change.permission);
        actions.push([recipient.role, change.permission, change.enabled].join(':'));
      }
      version += body.changes.length;
      return route.fulfill({ json: { version: String(version) } });
    }
    return route.fulfill({ status: 404, json: { code: 'not_found' } });
  });
  await openBot(page);
  await page.getByRole('button', { name: 'Доступы к боту' }).click();
  const option = page.getByLabel('Сотрудник');
  const access = page.getByRole('group', { name: 'Доступы', exact: true });
  const confirm = async (count: number) => {
    await access.getByRole('button', { name: 'Проверить изменения' }).click();
    await access.getByRole('button', { name: 'Подтвердить доступы' }).click();
    await expect.poll(() => actions.length).toBe(count);
    await expect(option).toBeEnabled();
  };

  for (const [index, assignment] of assignments.entries()) {
    for (const [rightIndex, right] of permissions.entries()) {
      await option.selectOption(assignment.id);
      await access.getByRole('checkbox').nth(rightIndex).check();
      await confirm(index * permissions.length + rightIndex + 1);
      expect(assignment.permissions).toEqual(permissions.slice(0, rightIndex + 1));
      expect(actions.at(-1)).toBe([assignment.role, right, true].join(':'));
    }
    expect(assignments[1 - index].permissions).toEqual(index === 0 ? [] : permissions);
  }

  const delegated = await context.newPage();
  const reopen = async (id: number) => {
    await delegated.goto('about:blank');
    await delegated.goto(staffHome + launch(id));
  };
  for (const id of [floor, manager]) {
    await reopen(id);
    await delegated.getByRole('button', { name: botEntry }).click();
    await expect(delegated.getByRole('heading', { name: 'Бот подключён' })).toBeVisible();
    await expect(delegated.getByRole('button', { name: 'Скачать QR-код' })).toBeVisible();
    await expect(delegated.getByRole('button', { name: 'Доступы к боту' })).toHaveCount(0);
    await expect(delegated.getByRole('button', { name: /Подготовить создание|Подтвердить привязку|Отменить подключение/ })).toHaveCount(0);
    await delegated.getByRole('button', { name: 'Настройки бота' }).click();
    await expect(delegated.getByLabel('Метка оформления')).toBeVisible();
    await expect(delegated.getByLabel('Текст приветствия')).toBeVisible();
    await expect(delegated.getByLabel('Разделы клуба')).toBeVisible();
  }
  await delegated.getByLabel('Текст приветствия').fill('Локальный текст отозванного права');

  await option.selectOption(assignments[1].id);
  await access.getByRole('checkbox', { name: /Приветствие/ }).uncheck();
  await confirm(11);
  await advance(delegated);
  await expect(delegated.getByLabel('Текст приветствия')).toHaveCount(0);
  await expect(delegated.getByText('Локальный текст отозванного права')).toHaveCount(0);
  await expect(delegated.getByLabel('Метка оформления')).toBeEnabled();
  await expect(delegated.getByLabel('Разделы клуба')).toBeEnabled();
  expect(assignments[0].permissions).toEqual(permissions);
  expect(assignments[1].permissions).toEqual(permissions.filter(right => right !== 'WELCOME'));
  await screenshot(delegated, '09-partial-revocation');

  let changes = 11;
  for (const [index, accountId] of [[1, manager], [0, floor]]) {
    const assigned = [...assignments[index].permissions];
    for (const right of assigned) {
      await option.selectOption(assignments[index].id);
      await access.getByRole('checkbox').nth(permissions.indexOf(right)).uncheck();
      await confirm(++changes);
      expect(actions.at(-1)).toBe([assignments[index].role, right, false].join(':'));
    }
    expect(assignments[index].permissions).toEqual([]);
    await reopen(accountId);
    const cabinet = assignments[index].role === 'FLOOR_MANAGER'
      ? delegated.getByRole('region', { name: 'Рабочий кабинет' })
      : delegated.getByRole('heading', { name: 'Управление клубом' });
    await expect(cabinet).toBeVisible();
    await expect(delegated.getByRole('button', { name: botEntry })).toHaveCount(0);
  }
  for (const assignment of assignments) {
    expect(actions.filter(action => action.startsWith(assignment.role) && action.endsWith(':true'))).toHaveLength(5);
    expect(actions.filter(action => action.startsWith(assignment.role) && action.endsWith(':false'))).toHaveLength(5);
  }
});

test('a settings version conflict rereads the server without saving other drafts', async ({ page }) => {
  let snapshot = connected;
  const writes: string[] = [];
  await page.route('**/api/**', route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === root + '/profile') return route.fulfill({ json: nightProfile });
    if (path === connection) return route.fulfill({ json: snapshot });
    if (req.method() === 'POST') writes.push(path);
    if (path === commands) {
      snapshot = { ...snapshot, version: '6', welcome: 'Приветствие из другого сеанса' };
      return route.fulfill({ status: 409, json: { code: 'version_conflict' } });
    }
    return route.fulfill({ status: 404 });
  });
  await openBot(page);
  await page.getByRole('button', { name: 'Настройки бота' }).click();
  await page.getByLabel('Метка оформления').fill('Редактируемое название');
  await page.getByLabel('Текст приветствия').fill('Мой черновик');
  await page.getByLabel('Разделы клуба').selectOption('CLUB_AND_BOOKINGS');
  await page.getByRole('button', { name: 'Сохранить метку' }).click();
  await expect(page.getByRole('alert')).toContainText('Действие не подтверждено');
  await expect(page.getByLabel('Текст приветствия')).toHaveValue('Мой черновик');
  await expect(page.getByLabel('Разделы клуба')).toHaveValue('CLUB_AND_BOOKINGS');
  await expect(page.getByRole('status')).toContainText('Проверьте локальные правки');
  expect(writes).toEqual([commands]);
});

for (const { field, input, save, value, notice } of [
  { field: 'appearance', input: 'Метка оформления', save: 'Сохранить метку', value: 'Новая метка', notice: 'Метка оформления сохранена.' },
  { field: 'welcome', input: 'Текст приветствия', save: 'Сохранить приветствие', value: 'Новый текст', notice: 'Приветствие сохранено.' },
  { field: 'menu', input: 'Разделы клуба', save: 'Сохранить меню', value: 'CLUB_AND_BOOKINGS', notice: 'Меню сохранено.' },
]) {
  for (const staleReceipt of [true, false]) {
    test(`${field} save is unconfirmed with ${staleReceipt ? 'old receipt' : 'same revision but different value'}`, async ({ page }) => {
      let snapshot = connected;
      let writes = 0;
      await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (path === root + '/profile') return route.fulfill({ json: nightProfile });
        if (path === connection) return route.fulfill({ json: snapshot });
        if (path === commands) {
          writes++;
          expect(route.request().postDataJSON().value).toBe(value);
          if (!staleReceipt) snapshot = { ...snapshot, version: '6' };
          return route.fulfill({ json: { version: snapshot.version } });
        }
        return route.fulfill({ status: 404 });
      });
      await openBot(page);
      await page.getByRole('button', { name: 'Настройки бота' }).click();
      const editor = page.getByLabel(input);
      if (field === 'menu') await editor.selectOption(value);
      else await editor.fill(value);
      await page.getByRole('button', { name: save }).click();
      if (staleReceipt) await expect(page.getByRole('region', { name: 'Результат команды' })).toBeVisible();
      else await expect(page.getByText(/Сохранение не подтверждено текущими данными/)).toBeVisible();
      await expect(editor).toHaveValue(value);
      await expect(page.getByText(notice, { exact: true })).toHaveCount(0);
      expect(writes).toBe(1);
    });
  }
}

test('a read started before a successful write cannot resolve its settings receipt', async ({ page }) => {
  let state = connected;
  let holdOld = false;
  let oldStarted = false;
  let postStarted = false;
  let releaseOld = () => {};
  let releasePost = () => {};
  const oldGate = new Promise<void>(resolve => { releaseOld = resolve; });
  const postGate = new Promise<void>(resolve => { releasePost = resolve; });
  await page.route('**/api/**', async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === root + '/profile') return route.fulfill({ json: nightProfile });
    if (path === connection) {
      if (holdOld) {
        holdOld = false;
        oldStarted = true;
        await oldGate;
        await route.fulfill({ json: connected }).catch(() => { /* The superseded read can already be aborted. */ });
        return;
      }
      return route.fulfill({ json: state });
    }
    if (path === commands) {
      postStarted = true;
      await postGate;
      state = { ...state, version: '6', welcome: req.postDataJSON().value };
      return route.fulfill({ json: { version: state.version } });
    }
    return route.fulfill({ status: 404 });
  });
  await openBot(page);
  await page.getByRole('button', { name: 'Настройки бота' }).click();
  const menu = page.getByLabel('Разделы клуба');
  await menu.selectOption('CLUB_AND_BOOKINGS');
  await page.getByLabel('Текст приветствия').fill('Новое приветствие');
  await page.getByRole('button', { name: 'Сохранить приветствие' }).click();
  await expect.poll(() => postStarted).toBe(true);
  holdOld = true;
  await advance(page);
  await expect.poll(() => oldStarted).toBe(true);
  releasePost();
  await expect(page.getByText('Приветствие сохранено.', { exact: true })).toBeVisible();
  releaseOld();
  await expect(page.getByLabel('Текст приветствия')).toHaveValue('Новое приветствие');
  await expect(menu).toHaveValue('CLUB_AND_BOOKINGS');
  await expect(page.getByText(/Сохранение не подтверждено текущими данными/)).toHaveCount(0);
});

test('a fresh read after a lost reply unlocks an acknowledged result without discarding drafts', async ({ page }) => {
  let current = connected;
  let writes = 0;
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === root + '/profile') return route.fulfill({ json: nightProfile });
    if (path === connection) return route.fulfill({ json: current });
    if (path === commands) {
      writes++;
      current = { ...connected, version: '6', welcome: 'Отправленная версия' };
      return route.abort('failed');
    }
    return route.fulfill({ status: 404 });
  });
  await openBot(page);
  await page.getByRole('button', { name: 'Настройки бота' }).click();
  await page.getByLabel('Метка оформления').fill('Другой локальный черновик');
  await page.getByLabel('Текст приветствия').fill('Отправленная версия');
  await page.getByRole('button', { name: 'Сохранить приветствие' }).click();
  const result = page.getByRole('region', { name: 'Результат команды' });
  await result.getByRole('button', { name: 'Проверить состояние' }).click();
  await result.getByRole('button', { name: 'Продолжить с текущим состоянием' }).click();
  await expect(result).toHaveCount(0);
  await expect(page.getByText('Актуальное состояние загружено. Результат предыдущей команды не подтверждён.')).toBeVisible();
  await expect(page.getByLabel('Метка оформления')).toHaveValue('Другой локальный черновик');
  await expect(page.getByRole('button', { name: 'Сохранить метку' })).toBeEnabled();
  expect(writes).toBe(1);
});

test('an ordinary owner profile can check availability but never opens the preview without its capability', async ({ page }) => {
  let botReads = 0;
  let discovery = 0;
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === root + '/profile') return route.fulfill({ json: { ...nightProfile, managedBotAccess: undefined } });
    // V116 only offers navigation after successful discovery. Simulate withdrawal before opening.
    if (path === root + '/managed-bot-pilot' && ++discovery === 1)
      return route.fulfill({ json: { status: 'NOT_REQUESTED' } });
    if (path === connection) botReads++;
    return route.fulfill({ status: 404 });
  });
  await page.goto(staffHome + launch());
  await expect(page.getByText(club, { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: botEntry }).click();
  await expect(page.getByRole('heading', { name: 'Подключение пока недоступно' })).toBeVisible();
  expect(discovery).toBeGreaterThanOrEqual(2);
  expect(botReads).toBe(0);
});

test('expired requests and candidates are renewed without showing obsolete confirmation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 820 });
  let state: Record<string, unknown> = accepting;
  const posted: unknown[] = [];
  await page.route('**/api/**', async route => {
    switch (new URL(route.request().url()).pathname) {
      case root + '/profile': return route.fulfill({ json: nightProfile });
      case connection: return route.fulfill({ json: state });
      case commands:
        posted.push(route.request().postDataJSON());
        state = { ...accepting, version: '3' };
        return route.fulfill({ json: { version: '3' } });
      default: return route.fulfill({ status: 404 });
    }
  });
  await openBot(page);
  await expect(page.getByRole('heading', { name: 'Ожидает подтверждения в Telegram' })).toBeVisible();
  state = { ...accepting, requestExpired: true, actions: ['REQUEST'] };
  await page.getByRole('button', { name: 'Проверить состояние' }).click();
  await expect(page.getByRole('heading', { name: 'Срок заявки истёк' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Подать новую заявку' })).toBeVisible();
  await screenshot(page, 'status-expired-request');
  state = received;
  await advance(page);
  await page.getByRole('button', { name: 'Проверить привязку' }).click();
  await expect(page.getByRole('button', { name: 'Подтвердить привязку' })).toBeVisible();
  state = { ...received, requestExpired: true, actions: ['REQUEST'] };
  await advance(page);
  await expect(page.getByRole('heading', { name: 'Срок заявки истёк' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Подтвердить привязку' })).toHaveCount(0);
  await screenshot(page, 'status-expired-candidate');
  await page.getByRole('button', { name: 'Подать новую заявку' }).click();
  await expect(page.getByRole('heading', { name: 'Ожидает подтверждения в Telegram' })).toBeVisible();
  expect(posted).toEqual([{ action: 'REQUEST', expectedVersion: '2', confirmed: true }]);
});

test('live connection success disappears on refresh when the server can no longer confirm it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 820 });
  let state: Record<string, unknown> = received;
  let checkUnavailable = false;
  await page.route('**/api/**', async route => {
    switch (new URL(route.request().url()).pathname) {
      case root + '/profile': return route.fulfill({ json: nightProfile });
      case connection: return checkUnavailable ? route.fulfill({ status: 503 }) : route.fulfill({ json: state });
      case commands:
        state = connected;
        return route.fulfill({ json: { version: connected.version } });
      default: return route.fulfill({ status: 404 });
    }
  });
  await openBot(page);
  await page.getByRole('button', { name: 'Проверить привязку' }).click();
  await page.getByRole('button', { name: 'Подтвердить привязку' }).click();
  await expect(page.getByText('Привязка подтверждена.', { exact: true })).toBeVisible();
  state = { ...scope, version: connected.version, status: 'CONNECTED', usable: false, actions: [] };
  await advance(page);
  await expect(page.getByRole('heading', { name: 'Подключение недоступно' })).toBeVisible();
  await expect(page.getByText('Привязка подтверждена.', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Отключить бота' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Скачать QR-код' })).toHaveCount(0);
  await screenshot(page, 'status-connection-unavailable');
  checkUnavailable = true;
  await page.getByRole('button', { name: 'Проверить состояние' }).click();
  await expect(page.getByRole('heading', { name: 'Проверка недоступна' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Бот подключён', exact: true })).toHaveCount(0);
  checkUnavailable = false;
  state = connected;
  await page.getByRole('button', { name: 'Проверить снова' }).click();
  await expect(page.getByRole('heading', { name: 'Бот подключён', exact: true })).toBeVisible();
  await expect(page.getByText('Привязка подтверждена.', { exact: true })).toHaveCount(0);
});
