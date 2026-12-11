import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { telegramTheme } from './telegram-theme';

type Club = { clubId: string; owner: string; guestA: string; guestB: string };
type Assignment = { id: string; version: string; role: string; rights: string[] };
type Connection = { version: string; rights: string[]; status?: string; guestEntry?: string;
  assignments?: Assignment[]; settings: { field: string; status: string; appliedValue?: string }[] };
const all = ['STATE', 'APPEARANCE', 'WELCOME', 'MENU', 'LINK'];
const headers = (credential: string) => ({ 'X-Telegram-Init-Data': credential });
const signed = (credential: string) =>
  '#' + new URLSearchParams({ tgWebAppData: credential, tgWebAppVersion: '7.10', tgWebAppPlatform: 'ios' });
async function identity(request: APIRequestContext, actor: string) {
  const result = await request.get('/fixture/managed/identity/' + actor);
  expect(result.ok()).toBeTruthy();
  return (await result.json()).initData as string;
}
async function enter(page: Page, club: Club, credential: string) {
  await page.goto('/app?mode=client&screen=management&resource=' + club.clubId + signed(credential));
  await page.getByRole('button', { name: /Отдельный бот клуба/ }).click();
}
async function photo(page: Page, name: string) {
  const directory = process.env.CLB_PILOT_SCREENSHOTS;
  for (const [width, theme] of [[320, 'light'], [390, 'dark']] as const) {
    await page.setViewportSize({ width, height: 844 });
    await telegramTheme(page, theme, page.locator(name === "guest" ? ".gc-shell" : ".client-cabinet"));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if (directory) await page.screenshot({ path: join(directory, test.info().project.name + '-' + name + '-' + width + '.png'), fullPage: true });
  }
}

test('closed lifecycle uses actual Ktor for owner, delegates and guest read', async ({ page, browser, request }, info) => {
  const [club, other] = await (await request.get('/fixture/managed/seed/' + info.project.name)).json() as Club[];
  const [owner, foreign, manager, floor] = await Promise.all([club.owner, other.owner, 'manager', 'floor'].map(p => identity(request, p)));
  const base = '/api/client/clubs/' + club.clubId + '/managed-bot-pilot';
  const conn = base + '/connection';
  const read = async (credential = owner): Promise<Connection> => {
    const res = await request.get(conn, { headers: headers(credential) });
    expect(res.ok(), await res.text()).toBeTruthy();
    return res.json();
  };
  const push = async (path: string, body: object, credential = owner, key = randomUUID()) =>
    request.post(conn + path, { headers: { ...headers(credential), 'Idempotency-Key': key }, data: body });
  await enter(page, club, owner);
  await page.getByRole('button', { name: 'Начать подключение' }).click();
  await expect(page.getByRole('button', { name: /Перейти к созданию в Telegram/ })).toBeVisible();
  const requestState = await (await request.get(base, { headers: headers(owner) })).json();
  expect((await request.get(base, { headers: headers(foreign) })).status()).toBe(404);
  expect((await request.post('/fixture/pilot/candidate/' + requestState.intent)).ok()).toBeTruthy();
  await page.getByRole('button', { name: 'Проверить состояние' }).click();
  await page.getByRole('button', { name: /Проверить бота / }).click();
  await page.getByRole('button', { name: 'Подтвердить привязку' }).click();
  await expect(page.getByRole('heading', { name: /Подготавливаем вашего бота/ })).toBeVisible();
  await photo(page, 'provisioning');
  await page.getByRole('button', { name: 'Начать закрытую проверку' }).click();
  await page.getByRole('button', { name: 'Подготовить пробный вход' }).click();
  await expect(page.getByText('Бот готов отвечать')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Скачать QR-код' })).toHaveCount(0);
  const entry = requestState.intent as string;
  const entryPath = '/managed-bot-pilot/app?entry=' + entry + '&epoch=1';
  const guestApi = '/api/managed-bot-pilot/guest/' + entry + '/1';
  const guest = await (await request.get('/fixture/pilot/identity/guest-a/' + entry + '/1')).json();
  const guestB = await (await request.get('/fixture/pilot/identity/guest-b/' + entry + '/1')).json();
  expect((await request.get(guestApi, { headers: headers(guestB.initData) })).status()).toBe(404);
  expect((await request.get(guestApi, { headers: headers(owner) })).status()).toBe(404);
  expect((await request.get(guestApi + '?clubId=' + other.clubId, { headers: headers(guest.initData) })).status()).toBe(404);
  const guestPage = await browser.newPage({ baseURL: 'http://127.0.0.1:54865' });
  await guestPage.goto(entryPath + signed(guest.initData));
  await expect(guestPage.locator('[data-booking-id="' + club.guestA + '"]')).toBeVisible();
  await expect(guestPage.locator('[data-booking-id="' + club.guestB + '"]')).toHaveCount(0);
  await expect(guestPage.locator('[data-booking-id="' + other.guestA + '"]')).toHaveCount(0);
  await photo(guestPage, 'guest');
  expect((await request.post('/fixture/pilot/reply/' + entry + '/1')).ok()).toBeTruthy();
  await page.getByRole('button', { name: 'Проверить состояние' }).click();
  await page.getByRole('button', { name: 'Завершить проверку' }).click();
  await expect(page.getByRole('button', { name: 'Доступы сотрудников' })).toBeVisible();
  await page.getByRole('button', { name: 'Оформление и меню' }).click();
  await page.getByLabel('Название бота', { exact: true }).fill('Индивидуальный бот');
  await page.getByRole('button', { name: 'Сохранить · Название бота' }).click();
  await expect.poll(async () => (await read()).settings.find(s => s.field === 'NAME')?.appliedValue).toBe('Индивидуальный бот');
  const namePath = '**/managed-bot-pilot/connection/settings/NAME';
  let writes = 0;
  await page.route(namePath, async route => {
    writes++;
    const upstream = await route.fetch();
    expect(upstream.ok()).toBeTruthy();
    await route.abort('connectionreset');
  });
  await page.getByLabel('Название бота', { exact: true }).fill('Применено без ответа');
  await page.getByRole('button', { name: 'Сохранить · Название бота' }).click();
  await expect(page.getByText('Ответ на действие не получен.', { exact: false })).toBeVisible();
  await expect.poll(async () => (await read()).settings.find(item => item.field === 'NAME')?.appliedValue).toBe('Применено без ответа');
  const reread = page.getByRole('button', { name: 'Проверить результат', exact: true });
  if (await reread.isVisible()) await reread.click();
  await page.getByRole('button', { name: 'Продолжить с текущим состоянием' }).click();
  await page.unroute(namePath);
  expect(writes).toBe(1);
  const sample = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 48;
    canvas.height = 48;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#337ab7';
    context.fillRect(0, 0, 48, 48);
    context.fillStyle = '#faf0de';
    context.fillRect(7, 9, 16, 23);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  const candidatePng = Buffer.from(sample, 'base64');
  await page.locator('input[type=file]').setInputFiles({ name: 'avatar.png', mimeType: 'image/png', buffer: candidatePng });
  await expect(page.getByAltText('Аватар из черновика').first()).toBeVisible();
  await page.getByRole('button', { name: 'Сохранить аватар' }).click();
  await expect.poll(async () => (await read()).settings.find(s => s.field === 'AVATAR')?.status).toBe('APPLIED');
  await expect(page.getByText(/Предыдущий аватар подтверждён/)).toBeVisible();
  await photo(page, 'avatar');
  await page.bringToFront();
  await expect(page.getByRole('button', { name: 'Назад', exact: true }).first()).toBeEnabled();
  await page.evaluate(() => {
    const tg = (window as unknown as { Telegram: { WebView: { receiveEvent: (event: string, data: object) => void } } }).Telegram;
    tg.WebView.receiveEvent('back_button_pressed', {});
  });
  await expect(page.getByRole('button', { name: 'Доступы сотрудников' })).toBeVisible();
  await page.getByRole('button', { name: 'Доступы сотрудников' }).click();
  const managerCard = page.locator('section').filter({ has: page.getByRole('heading', { name: /Управляющий ·/ }) });
  await managerCard.getByRole('button', { name: 'Выдать · Ссылка и QR' }).click();
  const grantResponse = page.waitForResponse(response => response.url().endsWith(conn + '/grants') &&
    response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Подтвердить право' }).click();
  const granted = await grantResponse;
  expect(granted.ok(), await granted.text()).toBeTruthy();
  expect((await read(manager)).rights).toEqual(['LINK']);
  const delegate = await browser.newPage({ baseURL: 'http://127.0.0.1:54865' });
  await enter(delegate, club, manager);
  await expect(delegate.getByLabel('Ссылка закрытой проверки')).toHaveValue(new RegExp(entryPath.replace(/[?]/g, '\\?') + '$'));
  await delegate.bringToFront();
  const dl = delegate.waitForEvent('download');
  await delegate.getByRole('button', { name: 'Скачать QR-код' }).click();
  expect((await dl).suggestedFilename()).toBe('telegram-bot-qr.png');
  expect((await read(manager)).status).toBeUndefined();
  await photo(page, 'access');

  async function change(recipient: Assignment, right: string, enabled: boolean) {
    const snapshot = await read();
    const result = await push('/grants', { version: snapshot.version, assignmentId: recipient.id,
      assignmentVersion: recipient.version, permission: right, enabled, confirmed: true });
    expect(result.ok(), await result.text()).toBeTruthy();
  }
  const staff = (await read()).assignments?.find(row => row.role === 'CLUB_MANAGER');
  expect(staff).toBeTruthy();
  await change(staff!, 'APPEARANCE', true);
  await delegate.getByRole('button', { name: 'Проверить состояние' }).click();
  await delegate.getByRole('button', { name: 'Оформление и меню' }).click();
  await expect(delegate.getByLabel('Название бота', { exact: true })).toBeVisible();
  await change(staff!, 'APPEARANCE', false);
  await delegate.evaluate(() => window.dispatchEvent(new Event('client-session-resumed')));
  await expect(delegate.getByLabel('Название бота', { exact: true })).toHaveCount(0);
  expect((await read(manager)).rights).toEqual(['LINK']);
  const recipients = (await read()).assignments ?? [];
  expect(recipients.map(x => x.role).sort()).toEqual(['CLUB_MANAGER', 'FLOOR_MANAGER']);
  for (const recipient of recipients) {
    const credential = recipient.role === 'CLUB_MANAGER' ? manager : floor;
    for (const right of all) await change(recipient, right, true);
    expect((await read(credential)).rights.sort()).toEqual([...all].sort());
    for (const right of all) await change(recipient, right, false);
    expect((await request.get(conn, { headers: headers(credential) })).status()).toBe(404);
  }
  await delegate.evaluate(() => window.dispatchEvent(new Event('client-session-resumed')));
  await expect(delegate.getByRole('button', { name: 'Скачать QR-код' })).toHaveCount(0);
  const assignedFloor = recipients.find(x => x.role === 'FLOOR_MANAGER')!;
  await change(assignedFloor, 'LINK', true);
  expect((await read(floor)).rights).toEqual(['LINK']);
  const roster = '/api/client/clubs/' + club.clubId + '/managers';
  const managerPost = (path: string, credential: string, data: object) =>
    request.post(path, { headers: { ...headers(credential), 'Idempotency-Key': randomUUID() }, data });
  const before = await (await request.get(roster, { headers: headers(manager) })).json();
  const revoked = await managerPost(roster, manager, {
    action: 'revoke_assignment', expectedVersion: before.version, assignmentId: assignedFloor.id,
    expectedAssignmentVersion: assignedFloor.version, reason: 'Синтетическая смена назначения', confirmed: true,
  });
  expect(revoked.ok(), await revoked.text()).toBeTruthy();
  expect((await request.get(conn, { headers: headers(floor) })).status()).toBe(404);
  const rosterVersion = (await (await request.get(roster, { headers: headers(manager) })).json()).version;
  const issued = await managerPost(roster, manager, {
    action: 'invite', expectedVersion: rosterVersion, role: 'FLOOR_MANAGER', recipientLabel: 'Синтетический менеджер',
  });
  expect(issued.ok(), await issued.text()).toBeTruthy();
  const { token } = await issued.json();
  const resolved = await (await managerPost('/api/client/manager-invitations/resolve', floor, { token })).json();
  const accepted = await managerPost('/api/client/manager-invitations/' + resolved.id + '/claim', floor, {
    token, expectedVersion: resolved.version,
  });
  expect(accepted.ok(), await accepted.text()).toBeTruthy();
  expect((await request.get(conn, { headers: headers(floor) })).status()).toBe(404);
  const currentFloor = (await read()).assignments?.find(row => row.role === 'FLOOR_MANAGER');
  expect(currentFloor?.id).not.toBe(assignedFloor.id);
  expect(currentFloor?.rights).toEqual([]);
  const stop = await push('/command', { action: 'SUSPEND', version: (await read()).version, confirmed: true });
  expect(stop.ok()).toBeTruthy();
  await guestPage.getByRole('button', { name: 'Обновить данные' }).click();
  await expect(guestPage.locator('[data-booking-id]')).toHaveCount(0);
  expect((await request.get(guestApi, { headers: headers(guest.initData) })).status()).toBe(404);
  const disable = await push('/command', { action: 'DISABLE', version: (await read()).version, confirmed: true });
  expect(disable.ok()).toBeTruthy();
  expect((await request.get(guestApi, { headers: headers(guest.initData) })).status()).toBe(404);
  await guestPage.close();
  await delegate.close();
});
