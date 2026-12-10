import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { telegramTheme } from './telegram-theme';

type Club = { clubId: string; clientId: string; owner: string; guestA: string; guestB: string; observedUsername: string };
type Recipient = { id: string; revision: string; role: string };
type State = {
  version: string; status?: string; permissions: string[]; recipients: Recipient[];
  previewEntry?: string; welcome?: string; appearance?: string; menu?: string;
};
const api = '/api/client/clubs/';
const managed = (club: Club) => api + club.clubId + '/managed-bot';
const permissions = ['STATE', 'APPEARANCE', 'WELCOME', 'MENU', 'LINK'];

async function identity(request: APIRequestContext, actor: string, entry?: string): Promise<string> {
  const response = await request.get('/fixture/managed/identity/' + actor, { params: entry ? { entry } : undefined });
  expect(response.ok()).toBeTruthy();
  return (await response.json()).initData;
}
function launch(credential: string) {
  return '#' + new URLSearchParams({ tgWebAppData: credential, tgWebAppVersion: '7.10', tgWebAppPlatform: 'ios' });
}
const headers = (credential: string) => ({ 'X-Telegram-Init-Data': credential });
async function state(request: APIRequestContext, club: Club, credential: string): Promise<State> {
  const response = await request.get(managed(club), { headers: headers(credential) });
  expect(response.ok()).toBeTruthy();
  return response.json();
}
function command(
  request: APIRequestContext, club: Club, credential: string, action: string, expectedVersion: string,
  fields: Record<string, unknown> = {}, key = randomUUID(),
) {
  return request.post(managed(club) + '/commands', {
    headers: { ...headers(credential), 'Idempotency-Key': key },
    data: { action, expectedVersion, confirmed: true, ...fields },
  });
}
async function change(request: APIRequestContext, club: Club, owner: string, action: string, fields?: Record<string, unknown>) {
  const current = await state(request, club, owner);
  const response = await command(request, club, owner, action, current.version, fields);
  expect(response.ok(), await response.text()).toBeTruthy();
  const receipt = await response.json();
  expect(Object.keys(receipt)).toEqual(['version']);
  return receipt.version as string;
}
async function signIn(page: Page, club: Club, credential: string) {
  await page.goto('about:blank');
  await page.goto('/app?mode=client&screen=management&resource=' + club.clubId + launch(credential));
  await page.getByRole('button', { name: /Отдельный бот клуба/ }).click();
}
async function screenshot(page: Page, label: string, surface?: string) {
  const directory = process.env.CLB_MANAGED_JOINT_SCREENSHOTS;
  for (const [width, theme] of [[320, 'light'], [320, 'dark'], [390, 'light'], [390, 'dark']] as const) {
    await page.setViewportSize({ width, height: 844 });
    await telegramTheme(page, theme, surface ? page.locator(surface) : undefined);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if (directory) await page.screenshot({ path: join(directory, `${test.info().project.name}-${label}-${width}-${theme}.png`), fullPage: true });
  }
}

async function decodeQr(path: string): Promise<string> {
  const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  expect((await readFile(path)).subarray(0, pngSignature.length)).toEqual(pngSignature);
  const options = { timeout: 25_000 };
  const run = promisify(execFile);
  const decoded = process.platform === 'darwin'
    ? await run('/usr/bin/osascript', [
      '-l', 'JavaScript', fileURLToPath(new URL('./decode-managed-qr.jxa', import.meta.url)), path,
    ], options)
    : await run('zbarimg', ['--quiet', '--raw', path], options);
  return decoded.stdout.replace(/\r?\n$/, '');
}

test('closed individual bot through the real API', async ({ browser, page, context, request }, info) => {
  const seed = await request.get('/fixture/managed/seed/' + info.project.name);
  const [club, other]: Club[] = await seed.json();
  expect(club.clientId).not.toBe(other.clientId);
  const [owner, foreign, manager, floor, platformGuest] = await Promise.all(
    [club.owner, other.owner, 'manager', 'floor', 'guest-a'].map(actor => identity(request, actor)),
  );
  await signIn(page, club, owner);
  await screenshot(page, 'request');

  const create = page.getByRole('button', { name: /Подготовить создание|Создать заявку|Создать бота|Запросить подключение/ });
  const suggestion = page.getByRole('textbox', { name: /Предлагаемый username|Имя пользователя/i });
  await suggestion.fill('suggested_demo_bot');
  await create.click();
  await expect.poll(async () => (await state(request, club, owner)).status).toBe('REQUESTED');
  const proof = await request.post('/fixture/managed/candidate/' + club.clubId);
  expect(proof.ok()).toBeTruthy();
  const candidate = await state(request, club, owner);
  expect(candidate.status).toBe('CANDIDATE');
  expect((await command(request, club, foreign, 'CONFIRM', candidate.version)).status()).toBe(404);
  await page.getByRole('button', { name: /Проверить привязку/ }).or(page.getByRole('button', { name: /Проверить состояние/ })).first().click();
  await expect(page.getByText('@' + club.observedUsername)).toBeVisible();
  expect(club.observedUsername).not.toBe('suggested_demo_bot');
  const review = page.getByRole('button', { name: /Проверить привязку/ });
  if (await review.count()) await review.click();
  await page.getByRole('button', { name: 'Подтвердить привязку' }).click();
  await expect.poll(async () => (await state(request, club, owner)).status).toBe('CONNECTED');
  await screenshot(page, 'connected');

  await page.getByRole('button', { name: /Настройки бота/ }).click();
  await screenshot(page, 'settings');
  const welcome = page.getByLabel('Текст приветствия');
  await welcome.fill('  Локально сохранено  ');
  await page.getByRole('button', { name: /Сохранить приветствие/ }).click();
  await expect.poll(async () => (await state(request, club, owner)).welcome).toBe('Локально сохранено');

  await page.getByRole('textbox', { name: 'Метка оформления' }).fill('Ночной режим');
  await page.getByRole('button', { name: 'Сохранить метку' }).click();
  await expect.poll(async () => (await state(request, club, owner)).appearance).toBe('Ночной режим');
  await page.getByLabel('Разделы клуба').selectOption('CLUB_AND_BOOKINGS');
  await page.getByRole('button', { name: 'Сохранить меню' }).click();
  await expect.poll(async () => (await state(request, club, owner)).menu).toBe('CLUB_AND_BOOKINGS');
  const settings = await state(request, club, owner);
  expect(settings).toMatchObject({ welcome: 'Локально сохранено', appearance: 'Ночной режим', menu: 'CLUB_AND_BOOKINGS' });
  for (const invalid of [{}, { value: null }]) {
    expect((await command(request, club, owner, 'WELCOME', settings.version, invalid)).status()).toBe(400);
  }
  expect((await state(request, club, owner)).welcome).toBe(settings.welcome);

  await change(request, other, foreign, 'REQUEST');
  expect((await request.post('/fixture/managed/candidate/' + other.clubId)).ok()).toBeTruthy();
  await change(request, other, foreign, 'CONFIRM');
  await change(request, other, foreign, 'MENU', { value: 'CLUB_AND_BOOKINGS' });
  const otherState = await state(request, other, foreign);
  const entry = new URLSearchParams(settings.previewEntry?.split('?')[1]).get('entry')!;
  const otherEntry = new URLSearchParams(otherState.previewEntry?.split('?')[1]).get('entry')!;
  expect(entry).toMatch(/^[0-9a-f-]{36}$/);
  expect(otherEntry).not.toBe(entry);
  const guestA = await identity(request, 'guest-a', entry);
  const guestB = await identity(request, 'guest-b', entry);
  const secondGuestA = await identity(request, 'guest-a', otherEntry);
  const getGuest = (entry: string, credential: string, extra = '') =>
    request.get('/api/managed-guest/' + entry + extra, { headers: headers(credential) });
  const listed = async (id: string, credential: string) => {
    const response = await getGuest(id, credential);
    expect(response.ok()).toBeTruthy();
    return response.json();
  };
  expect(await listed(entry, guestA)).toMatchObject({ clubId: club.clubId, bookings: [{ id: club.guestA }] });
  expect(await listed(entry, guestB)).toMatchObject({ clubId: club.clubId, bookings: [{ id: club.guestB }] });
  expect(await listed(otherEntry, secondGuestA)).toMatchObject({ clubId: other.clubId, bookings: [{ id: other.guestA }] });
  const primary = await request.get('/api/guest-cabinet/entry', { headers: headers(platformGuest) });
  const catalogue = await primary.json();
  expect(catalogue.canBrowseCatalogue).toBe(true);
  expect(catalogue.clubs.find((item: { id: string }) => item.id === club.clubId).name)
    .toBe(catalogue.clubs.find((item: { id: string }) => item.id === other.clubId).name);
  expect((await getGuest(entry, secondGuestA)).status()).toBe(401);
  expect((await getGuest(entry, platformGuest)).status()).toBe(401);
  expect((await getGuest(entry, guestA, '?clubId=' + other.clubId)).status()).toBe(401);

  await signIn(page, club, owner);
  await page.getByRole('button', { name: 'Доступы к боту' }).click();
  const managerRecord = settings.recipients.find(row => row.role === 'CLUB_MANAGER')!;
  await page.getByLabel('Сотрудник').selectOption(managerRecord.id);
  await page.getByRole('checkbox', { name: /Приветствие/ }).check();
  await page.getByRole('checkbox', { name: /Ссылка и QR/ }).check();
  await page.getByRole('button', { name: 'Проверить изменения' }).click();
  await expect(page.getByRole('region', { name: 'Состав доступов' })).toBeVisible();
  await page.getByRole('button', { name: 'Подтвердить доступы' }).click();
  await expect.poll(async () => (await state(request, club, manager)).permissions.sort()).toEqual(['LINK', 'WELCOME']);

  // Each code is granted and revoked once per role on the real endpoint. Keep
  // only the necessary pair after that exhaustive round trip.
  for (const [role, credential] of [['CLUB_MANAGER', manager], ['FLOOR_MANAGER', floor]] as const) {
    const recipient = settings.recipients.find(row => row.role === role)!;
    const grant = (selected: string[], enabled: boolean) =>
      change(request, club, owner, 'GRANT', {
        assignmentId: recipient.id, expectedAssignmentVersion: recipient.revision,
        changes: selected.map(permission => ({ permission, enabled })),
      });
    await grant(permissions, true);
    expect((await state(request, club, credential)).permissions.sort()).toEqual([...permissions].sort());
    for (const permission of permissions) await grant([permission], false);
    expect((await request.get(managed(club), { headers: headers(credential) })).status()).toBe(404);
    await grant(role === 'CLUB_MANAGER' ? ['WELCOME', 'LINK'] : ['LINK'], true);
  }

  const guestPage = await context.newPage();
  const guestRequests: string[] = [];
  guestPage.on('request', request => guestRequests.push(new URL(request.url()).pathname));
  await guestPage.goto(settings.previewEntry! + launch(guestA));
  await expect(guestPage.getByText('Локально сохранено')).toBeVisible();
  await expect(guestPage.locator('[data-booking-id]')).toHaveCount(1);
  await expect(guestPage.locator('[data-booking-id]')).toHaveAttribute('data-booking-id', club.guestA);
  expect(guestRequests.filter(path => path === '/api/managed-guest/' + entry)).toHaveLength(1);
  expect(guestRequests.some(path => path.startsWith('/api/guest-cabinet'))).toBe(false);
  await screenshot(guestPage, 'guest', '.gc-shell');
  await guestPage.goto(settings.previewEntry! + '&clubId=' + other.clubId + launch(guestA));
  await expect(guestPage.getByRole('alert')).toHaveText('Проверьте ссылку предпросмотра.');
  await guestPage.goto(settings.previewEntry! + launch(guestA));
  await expect(guestPage.locator('[data-booking-id]')).toHaveCount(1);

  const delegate = await context.newPage();
  await signIn(delegate, club, manager);
  await delegate.getByRole('button', { name: /Настройки бота/ }).click();
  const editor = delegate.getByLabel('Текст приветствия');
  await editor.fill('Старый открытый редактор');
  const recipient = settings.recipients.find(row => row.role === 'CLUB_MANAGER')!;
  await change(request, club, owner, 'GRANT', {
    assignmentId: recipient.id, expectedAssignmentVersion: recipient.revision,
    changes: [{ permission: 'WELCOME', enabled: false }],
  });
  const stillAllowed = await state(request, club, manager);
  expect(stillAllowed.permissions).toEqual(['LINK']);
  expect(stillAllowed.status).toBeUndefined();
  expect(stillAllowed.previewEntry).toBe(settings.previewEntry);
  await delegate.getByRole('button', { name: /Сохранить приветствие/ }).click();
  await expect(editor).not.toBeVisible();
  await expect(delegate.getByRole('button', { name: /Скачать QR-код/ })).toBeVisible();
  const downloading = delegate.waitForEvent('download');
  await delegate.getByRole('button', { name: /Скачать QR-код/ }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('guest-preview-qr.png');
  const pngPath = info.outputPath('guest-preview-qr.png');
  await download.saveAs(pngPath);
  const scanned = await decodeQr(pngPath);
  const expectedLaunch = new URL(settings.previewEntry!, info.project.use.baseURL);
  expect(scanned).toBe(expectedLaunch.href);
  expect(await delegate.getByLabel('Ссылка на гостевой предпросмотр').inputValue()).toBe(scanned);
  expect(await delegate.getByRole('link', { name: 'Открыть гостевой предпросмотр' }).getAttribute('href')).toBe(scanned);
  const scan = new URL(scanned);
  expect(scan.origin + scan.pathname).toBe('http://127.0.0.1:54865/app');
  expect([...scan.searchParams]).toEqual([['mode', 'managed-guest'], ['entry', entry]]);
  expect([scan.hash, scan.username, scan.password]).toEqual(['', '', '']);

  const unsigned = await browser.newContext();
  try {
    const scannedPage = await unsigned.newPage();
    await scannedPage.goto(scanned);
    await expect(scannedPage.getByRole('alert').locator('p')).toHaveText('Откройте ссылку из тестового гостевого входа.');
    await expect(scannedPage.locator('[data-booking-id]')).toHaveCount(0);
  } finally {
    await unsigned.close();
  }
  expect((await request.get('/api/managed-guest/' + entry)).status()).toBe(401);
  await guestPage.goto('about:blank');
  await guestPage.goto(scanned + launch(guestA));
  await expect(guestPage.locator('[data-booking-id]')).toHaveCount(1);
  await expect(guestPage.locator('[data-booking-id]')).toHaveAttribute('data-booking-id', club.guestA);

  const fixtureAction = (action: string) => request.post('/fixture/managed/' + action + '/' + entry);
  const outbox = async () => (await request.get('/fixture/managed/outbox/' + entry)).json();
  expect((await fixtureAction('queue')).ok()).toBeTruthy();
  expect((await fixtureAction('send')).ok()).toBeTruthy();
  expect(await (await fixtureAction('send')).json()).toEqual({ performed: false });
  expect(await outbox()).toEqual(['UNKNOWN']);
  expect((await fixtureAction('queue')).ok()).toBeTruthy();
  await signIn(page, club, owner);
  await page.getByRole('button', { name: /^Отключить бота$/ }).click();
  await page.getByRole('button', { name: /Подтвердить отключение/ }).click();
  await expect.poll(async () => (await state(request, club, owner)).status).toBe('DISABLED');
  expect(await outbox()).toEqual(['UNKNOWN', 'CANCELLED']);
  expect((await fixtureAction('send')).status()).toBe(404);
  await guestPage.getByRole('button', { name: 'Обновить данные' }).click();
  await expect(guestPage.getByRole('alert').locator('p')).toHaveText('Предпросмотр недоступен для этого подключения.');
  await expect(guestPage.locator('[data-booking-id]')).toHaveCount(0);
  expect((await getGuest(entry, guestA)).status()).toBe(404);
  await guestPage.goto('about:blank');
  await guestPage.goto(scanned + launch(guestA));
  await expect(guestPage.getByRole('alert').locator('p')).toHaveText('Предпросмотр недоступен для этого подключения.');
  await expect(guestPage.locator('[data-booking-id]')).toHaveCount(0);
});
