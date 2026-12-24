import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';
import { telegramTheme } from './telegram-theme';

const root = '/api/client/clubs/1';
const pilot = root + '/managed-bot-pilot';
const conn = pilot + '/connection';
const club = 'Клуб Контур';
const profile = {
  id: '1', clientId: '7', clientName: 'Демо', name: club, description: 'Музыка на набережной',
  timezone: 'Europe/Moscow', businessRole: 'BUSINESS_OWNER', permissions: ['client.club.read', 'client.club.operations.read'],
  availableActions: [],
};
const intent = '00000000-0000-0000-0000-000000000015';
const botId = '9007199254740999';
const username = 'contour_example_bot';
const managerUrl = 'https://t.me/example_manager_bot?start=mb_' + intent;
const guestEntry = '/managed-bot-pilot/app?entry=' + intent + '&epoch=1';
const waiting = { intent, version: '1', status: 'AWAITING_START', expiresAt: '2030-01-01T00:00:00Z', candidates: [], managerStartUrl: managerUrl };
const candidate = { intent, version: '2', botId, username };
const armed = { ...waiting, version: candidate.version, status: 'ARMED', candidates: [botId], managerStartUrl: undefined };
const bound = { ...armed, status: 'AWAITING_PROVISIONING', version: '3', botId, username, candidates: [] };
const rights = ['STATE', 'APPEARANCE', 'WELCOME', 'MENU', 'LINK'];
const preparing = { botId, version: '0', status: 'AWAITING_PROVISIONING', rights, settings: [], actions: ['START'] };
const verifying = { ...preparing, version: '1', status: 'VERIFYING', actions: ['FINISH', 'DISABLE', 'SUSPEND'],
  guestEntry, verifiedUntil: '2030-01-01T00:00:00Z', webhookReady: true, signedEntry: true, replyProven: true };
const ready = { ...verifying, version: '2', status: 'CONNECTED', actions: ['ROTATE', 'DISABLE', 'SUSPEND'] };
const launch = new URLSearchParams({
  tgWebAppData: new URLSearchParams({ auth_date: '1', hash: 'fixture', user: JSON.stringify({ id: 184022 }) }).toString(),
  tgWebAppVersion: '7.10', tgWebAppPlatform: 'ios',
});
const clubPage = '/app?mode=client&screen=management&resource=1#' + launch;
function resume(page: Page) {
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
async function open(page: Page) {
  await page.goto(clubPage);
  await page.getByRole('button', { name: /Отдельный бот клуба/ }).click();
}
async function screen(page: Page, name: string) {
  const directory = process.env.CLB_MANAGED_PILOT_SCREENSHOTS;
  if (directory && test.info().project.name === 'chromium')
    await page.screenshot({ path: join(directory, name + '.png'), fullPage: true, animations: 'disabled' });
}
test('ordinary Night Concierge cabinet stays available when the club has no pilot', async ({ page }) => {
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === root + '/profile') return route.fulfill({ json: profile });
    if (path === pilot) return route.fulfill({ status: 404, json: { error: 'not_found' } });
    return route.fulfill({ json: {} });
  });
  const checked = page.waitForResponse(response => new URL(response.url()).pathname === pilot);
  await page.goto(clubPage);
  expect((await checked).status()).toBe(404);
  await expect(page.getByText(club, { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: /Отдельный бот клуба/ })).toHaveCount(0);
});

test('floor manager with LINK alone opens the bot from the ordinary work cabinet', async ({ page }) => {
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === root + '/profile') return route.fulfill({ json: { ...profile, businessRole: 'FLOOR_MANAGER' } });
    if (path === conn) return route.fulfill({ json: {
      rights: ['LINK'], settings: [], actions: [], version: '1', guestEntry,
      linkExpiresAt: '2030-01-01T00:00:00Z',
    } });
    return route.fulfill({ status: 404, json: { code: 'not_found' } });
  });
  await page.goto(clubPage.replace('screen=management', 'screen=club'));
  await expect(page.getByRole('button', { name: 'Управление клубом' })).toHaveCount(0);
  await page.getByRole('button', { name: /Отдельный бот клуба/ }).click();
  await expect(page.getByRole('button', { name: 'Скачать QR-код' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Оформление и меню' })).toHaveCount(0);
});

for (const width of [320, 390]) for (const theme of ['light', 'dark'] as const) {
  test(`private onboarding, connection and independent drafts at ${width} ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 820 });
    const writes: string[] = [];
    const pageErrors: string[] = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.route('https://t.me/**', route => route.abort());
    await page.addInitScript(() => {
      window.open = () => null;
      window.addEventListener('message', event => {
        if (typeof event.data === 'string' && event.data.includes('web_app_open_tg_link'))
          document.body.dataset.openedTelegram = event.data;
      });
    });
    let state: Record<string, unknown> = { status: 'NOT_REQUESTED' };
    let connection: Record<string, unknown> = preparing;
    let releaseConfirmRead: () => void = () => {};
    const confirmedRead = new Promise<void>(resolve => { releaseConfirmRead = resolve; });
    let confirmSent = false;
    await page.route('**/api/**', async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === root + '/profile') return route.fulfill({ json: profile });
      if (path === pilot) {
        if (confirmSent) await confirmedRead;
        return route.fulfill({ json: state });
      }
      if (path === conn) return route.fulfill({ json: connection });
      if (path === pilot + '/begin') {
        writes.push(path);
        expect(request.postDataJSON()).toEqual({});
        state = waiting;
        return route.fulfill({ json: waiting });
      }
      if (path === pilot + '/candidate') {
        expect(request.postDataJSON()).toEqual({ intent, version: '2', botId });
        return route.fulfill({ json: candidate });
      }
      if (path === pilot + '/confirm') {
        writes.push(path);
        expect(request.postDataJSON()).toEqual({ ...candidate, confirmed: true });
        confirmSent = true;
        state = bound;
        return route.fulfill({ json: bound });
      }
      if (path === conn + '/command') {
        writes.push(path);
        expect(request.headers()['idempotency-key']).toBeTruthy();
        const body = request.postDataJSON();
        expect(body).toMatchObject({ confirmed: true, version: connection.version });
        connection = body.action === 'START' ? verifying : ready;
        return route.fulfill({ json: { version: connection.version } });
      }
      if (path.startsWith(conn + '/settings/')) {
        const field = path.split('/').pop();
        const body = request.postDataJSON();
        expect(body).toMatchObject({ version: connection.version, confirmed: true });
        expect(request.headers()['idempotency-key']).toBeTruthy();
        writes.push(field ?? '');
        connection = { ...connection, version: String(Number(connection.version) + 1),
          settings: [...(connection.settings as object[]), { field, status: 'APPLIED', appliedValue: body.value }] };
        return route.fulfill({ json: connection });
      }
      return route.fulfill({ status: 404 });
    });
    await open(page);
    await telegramTheme(page, theme);
    await page.getByLabel('Предлагаемый username').fill('my_club_example_bot');
    await screen(page, `01-start-${width}-${theme}`);
    await page.getByRole('button', { name: 'Начать подключение' }).click();
    await expect(page.getByRole('heading', { name: 'Продолжите в Telegram' })).toBeVisible();
    await page.getByText('Подготовленные название и username').click();
    await expect(page.getByLabel('Предлагаемый username')).toHaveValue('my_club_example_bot');
    await screen(page, `02-telegram-${width}-${theme}`);
    await page.getByRole('button', { name: 'Перейти к созданию в Telegram' }).click();
    state = armed;
    await resume(page);
    await page.getByRole('button', { name: 'Проверить бота ' + botId }).click();
    await expect(page.getByText('ID ' + botId)).toBeVisible();
    await screen(page, `03-confirm-${width}-${theme}`);
    await page.getByRole('button', { name: 'Подтвердить привязку' }).click();
    await expect(page.getByRole('heading', { name: 'Проверяем состояние' })).toBeVisible();
    await expect(page.getByText('Привязка подтверждена.', { exact: false })).toHaveCount(0);
    releaseConfirmRead();
    await expect(page.getByRole('heading', { name: 'Привязка подтверждена. Подготавливаем вашего бота' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Скачать QR-код' })).toHaveCount(0);
    await screen(page, `04-preparing-${width}-${theme}`);
    await page.getByRole('button', { name: 'Начать закрытую проверку' }).click();
    await expect(page.getByRole('heading', { name: 'Идёт закрытая проверка бота' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Скачать QR-код' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Оформление и меню' }).click();
    await page.getByLabel('Название бота', { exact: true }).fill('Контур ночью');
    await page.getByRole('button', { name: 'Приветствие', exact: true }).click();
    await page.getByLabel('Текст приветствия').fill('Сегодня до утра');
    await page.getByRole('button', { name: 'Кнопка и меню' }).click();
    await page.getByLabel('Показывать «Мои брони» в гостевом меню').check();
    await page.getByRole('button', { name: 'Профиль', exact: true }).click();
    const avatar = page.getByLabel('Аватар · JPEG или PNG');
    await avatar.setInputFiles({ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('broken') });
    await expect(page.getByRole('alert')).toContainText('Не удалось открыть изображение');
    const png = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 192;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#162831';
      ctx.fillRect(0, 0, 192, 192);
      ctx.strokeStyle = '#c3eeac';
      ctx.lineWidth = 7;
      ctx.strokeRect(46, 46, 100, 100);
      ctx.strokeRect(66, 66, 60, 60);
      return canvas.toDataURL('image/png').split(',')[1];
    });
    await avatar.setInputFiles({ name: 'contour.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
    await expect(page.getByRole('img', { name: 'Аватар из черновика' })).toBeVisible();
    await screen(page, `05-settings-${width}-${theme}`);
    await page.getByRole('button', { name: 'Сохранить · Название бота' }).click();
    await expect(page.getByText('Применено в Telegram.')).toBeVisible();
    await page.getByRole('button', { name: 'Приветствие', exact: true }).click();
    await expect(page.getByLabel('Текст приветствия')).toHaveValue('Сегодня до утра');
    await page.getByRole('button', { name: 'Сохранить · Текст приветствия' }).click();
    await expect(page.getByText('Сохранено в настройках бота.')).toBeVisible();
    await page.getByRole('button', { name: 'Кнопка и меню' }).click();
    await expect(page.getByLabel('Показывать «Мои брони» в гостевом меню')).toBeChecked();
    await page.getByRole('button', { name: 'Сохранить · Показывать «Мои брони» в гостевом меню' }).click();
    await page.getByRole('button', { name: 'Предпросмотр' }).click();
    await expect(page.getByRole('paragraph').filter({ hasText: /^Сегодня до утра$/ })).toBeVisible();
    await expect(page.getByRole('img', { name: 'Аватар из черновика' })).toBeVisible();
    await screen(page, `06-preview-${width}-${theme}`);
    await telegramBack(page);
    await page.getByRole('button', { name: 'Завершить проверку' }).click();
    await expect(page.getByRole('heading', { name: 'Бот подключён для закрытой проверки' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Скачать QR-код' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Ссылка закрытой проверки' })).toHaveValue(new URL(guestEntry, page.url()).href);
    await screen(page, `07-closed-pilot-${width}-${theme}`);
    await page.getByRole('button', { name: 'Скачать QR-код' }).scrollIntoViewIfNeeded();
    await screen(page, `07-closed-qr-${width}-${theme}`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect(writes).toEqual([pilot + '/begin', pilot + '/confirm', conn + '/command', 'NAME', 'WELCOME', 'GUEST_MENU', conn + '/command']);
    expect(pageErrors).toEqual([]);
  });
}

test('obsolete confirmation is removed on fresh read and lost response requires explicit recovery', async ({ page }) => {
  let phase: Record<string, unknown> = armed;
  let fail = false;
  let confirmations = 0;
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === root + '/profile') return route.fulfill({ json: profile });
    if (path === pilot) return route.fulfill({ json: phase });
    if (path === pilot + '/candidate') return route.fulfill({ json: candidate });
    if (path === pilot + '/confirm') {
      confirmations++;
      return fail ? route.abort('failed') : route.fulfill({ status: 409 });
    }
    return route.fulfill({ status: 404 });
  });
  await open(page);
  await page.getByRole('button', { name: 'Проверить бота ' + botId }).click();
  await expect(page.getByRole('button', { name: 'Подтвердить привязку' })).toBeVisible();
  phase = { ...armed, status: 'EXPIRED', version: '4', candidates: [] };
  await resume(page);
  await expect(page.getByRole('heading', { name: 'Срок заявки истёк' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Подтвердить привязку' })).toHaveCount(0);
  await screen(page, '08-expired');
  phase = armed;
  fail = true;
  await resume(page);
  await page.getByRole('button', { name: 'Проверить бота ' + botId }).click();
  await page.getByRole('button', { name: 'Подтвердить привязку' }).click();
  await expect(page.getByRole('button', { name: 'Продолжить с текущим состоянием' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Подтвердить привязку' })).toHaveCount(0);
  expect(confirmations).toBe(1);
});

test('delegated access is scoped per section and revocation removes an open draft', async ({ page }) => {
  let rights = ['APPEARANCE', 'WELCOME'];
  let ownerCalls = 0;
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === root + '/profile') return route.fulfill({ json: { ...profile, businessRole: 'FLOOR_MANAGER' } });
    if (path === pilot) ownerCalls++;
    if (path === conn) return route.fulfill({ json: { rights, settings: [], actions: [], version: '2' } });
    return route.fulfill({ status: 404 });
  });
  await open(page);
  await page.getByRole('button', { name: 'Оформление и меню' }).click();
  await page.getByLabel('Название бота', { exact: true }).fill('Локальный черновик');
  await expect(page.getByRole('button', { name: 'Кнопка и меню' })).toHaveCount(0);
  rights = ['WELCOME'];
  await resume(page);
  await expect(page.getByLabel('Текст приветствия')).toBeVisible();
  await expect(page.getByLabel('Название бота', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Отключить бота' })).toHaveCount(0);
  await screen(page, '09-delegate-restricted');
  rights = ['APPEARANCE', 'WELCOME'];
  await resume(page);
  await expect(page.getByLabel('Название бота', { exact: true })).toHaveValue(club);
  expect(ownerCalls).toBe(0);
});

test('signed proof uses the pilot identity, with no platform catalogue fallback', async ({ page }) => {
  let accepted = false;
  let platformReads = 0;
  await page.route('**/api/**', route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/api/managed-bot-pilot/guest/' + intent + '/1') {
      expect(request.headers()['x-telegram-init-data']).toContain('hash=fixture');
      expect(request.url()).not.toContain('initData');
      return accepted ? route.fulfill({ json: { preview: true, publiclyAvailable: false, canBrowseCatalogue: false, clientId: '5', clubId: '1', clubName: 'Пилотный клуб', appearance: '', welcome: '', menu: 'CLUB' } }) : route.fulfill({ status: 404 });
    }
    if (path.startsWith('/api/guest-cabinet')) platformReads++;
    return route.fulfill({ status: 404 });
  });
  await page.goto(guestEntry + '#' + launch);
  await expect(page.getByRole('alert')).toContainText('Не удалось подтвердить');
  accepted = true;
  await page.getByRole('button', { name: 'Проверить снова' }).click();
  await expect(page.getByRole('heading', { name: 'Пилотный клуб' })).toBeVisible();
  expect(platformReads).toBe(0);
});

test('explicit cancellation is versioned and terminal on reopen', async ({ page }) => {
  let state: Record<string, unknown> = waiting;
  let saves = 0;
  await page.route('**/api/**', route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === root + '/profile') return route.fulfill({ json: profile });
    if (path === pilot) return route.fulfill({ json: state });
    if (path === pilot + '/cancel') {
      saves++;
      expect(request.postDataJSON()).toEqual({ intent, version: '1', confirmed: true });
      state = { ...armed, version: '2', status: 'CANCELLED', candidates: [] };
      return route.fulfill({ json: state });
    }
    return route.fulfill({ status: 404 });
  });
  await open(page);
  await page.getByRole('button', { name: 'Отменить заявку' }).click();
  expect(saves).toBe(0);
  await page.getByRole('button', { name: 'Подтвердить отмену заявки' }).click();
  await expect(page.getByRole('heading', { name: 'Заявка отменена' })).toBeVisible();
  await page.goto('about:blank');
  await open(page);
  await expect(page.getByRole('heading', { name: 'Заявка отменена' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Перейти к созданию в Telegram' })).toHaveCount(0);
  expect(saves).toBe(1);
});

test('an earlier ready connection cannot override a fresh request requiring review', async ({ page }) => {
  let state: Record<string, unknown> = bound;
  let connection: Record<string, unknown> = ready;
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === root + '/profile') return route.fulfill({ json: profile });
    if (path === pilot) return route.fulfill({ json: state });
    if (path === conn) return route.fulfill({ json: connection });
    return route.fulfill({ status: 404 });
  });
  await open(page);
  await expect(page.getByRole('button', { name: 'Скачать QR-код' })).toBeVisible();
  state = { ...bound, status: 'REVIEW_REQUIRED' };
  await resume(page);
  await expect(page.getByRole('heading', { name: 'Подключение требует внимания' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Скачать QR-код' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Оформление и меню' })).toHaveCount(0);
  connection = { ...ready, status: 'REVIEW_REQUIRED', actions: ['RESUME'] };
  await page.getByRole('button', { name: 'Проверить состояние' }).click();
  await expect(page.getByRole('button', { name: 'Возобновить проверку' })).toBeVisible();
});

test('an invalid connection read hides the editor until a good read and retains the same binding draft', async ({ page }) => {
  let broken = false;
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (path === root + '/profile') return route.fulfill({ json: profile });
    if (path === pilot) return route.fulfill({ json: bound });
    if (path === conn) return route.fulfill({ json: broken ? { ...ready, botId: '42' } : ready });
    return route.fulfill({ status: 404 });
  });
  await open(page);
  await page.getByRole('button', { name: 'Оформление и меню' }).click();
  await page.getByLabel('Название бота', { exact: true }).fill('Повторная проверка');
  broken = true;
  await resume(page);
  await expect(page.getByText('Настройки недоступны.')).toBeVisible();
  await expect(page.getByLabel('Название бота', { exact: true })).not.toBeVisible();
  broken = false;
  await page.getByRole('button', { name: 'Проверить состояние' }).click();
  await expect(page.getByLabel('Название бота', { exact: true })).toHaveValue('Повторная проверка');
});

test('unknown setting requests readback and expiry withdraws a previously issued QR', async ({ page }) => {
  const expiry = new Date(Date.now() + 8_000).toISOString();
  const state: Record<string, unknown> = { ...ready, verifiedUntil: expiry };
  let saves = 0;
  let readbacks = 0;
  let reads = 0;
  await page.route('**/api/**', route => {
    const issue = route.request();
    const path = new URL(issue.url()).pathname;
    if (path === root + '/profile') return route.fulfill({ json: profile });
    if (path === pilot) return route.fulfill({ json: bound });
    if (path === conn) {
      reads++;
      if (Date.now() >= Date.parse(expiry)) return route.fulfill({ json: { ...state, status: 'REVIEW_REQUIRED', actions: ['RESUME'], guestEntry: undefined } });
      return route.fulfill({ json: state });
    }
    if (path === conn + '/settings/NAME') {
      saves++;
      state.version = '3';
      state.settings = [{ field: 'NAME', status: 'UNKNOWN', appliedValue: 'Старое название' }];
      return route.fulfill({ json: state });
    }
    if (path === conn + '/settings/NAME/readback') {
      readbacks++;
      expect(issue.postDataJSON()).toEqual({});
      state.settings = [{ field: 'NAME', status: 'APPLIED', appliedValue: 'Новое название' }];
      return route.fulfill({ json: state });
    }
    return route.fulfill({ status: 404 });
  });
  await open(page);
  await expect(page.getByRole('button', { name: 'Скачать QR-код' })).toBeVisible();
  await page.getByRole('button', { name: 'Оформление и меню' }).click();
  await page.getByLabel('Название бота', { exact: true }).fill('Новое название');
  await page.getByRole('button', { name: 'Сохранить · Название бота' }).click();
  await expect(page.getByText('Результат применения не подтверждён.')).toBeVisible();
  await page.getByRole('button', { name: 'Проверить применение · Название бота' }).click();
  await expect(page.getByText('Применено в Telegram.')).toBeVisible();
  await telegramBack(page);
  expect(saves).toBe(1);
  expect(readbacks).toBe(1);
  const before = reads;
  await expect(page.getByRole('heading', { name: 'Подключение требует внимания' })).toBeVisible({ timeout: 10_000 });
  expect(reads).toBeGreaterThan(before);
  await expect(page.getByRole('button', { name: 'Скачать QR-код' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Приостановить' })).toHaveCount(0);
});

test('an armed request can reopen the same manager chat after the keyboard is lost', async ({ page }) => {
  const tracked: string[] = [];
  await page.route('**/api/**', route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'POST') tracked.push(path);
    if (path === root + '/profile') return route.fulfill({ json: profile });
    if (path === pilot) return route.fulfill({ json: { ...waiting, status: 'ARMED', version: '2' } });
    return route.fulfill({ status: 404 });
  });
  await open(page);
  await page.evaluate(() => {
    const target = (window as unknown as { Telegram: { WebApp: { openTelegramLink: (url: string) => void } } }).Telegram.WebApp;
    target.openTelegramLink = url => { document.body.dataset.openedTelegram = url; };
  });
  await expect(page.getByRole('button', { name: 'Начать подключение' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Получить кнопку создания снова' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-opened-telegram', managerUrl);
  expect(tracked.filter(path => path.startsWith(pilot))).toEqual([]);
});
