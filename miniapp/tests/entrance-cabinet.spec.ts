import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { telegramTheme } from './telegram-theme';

const night = {
  id: '18', date: '2026-12-07', timezone: 'Europe/Moscow',
  startsAt: '2026-12-07T20:00:00Z', endsAt: '2026-12-08T03:00:00Z',
};
const name = 'Анна Константинопольская-Смирнова';
const id = randomUUID();
const inviteId = randomUUID();
const namesakeId = randomUUID();
const token = 'gc-invite:' + randomUUID();
const updatedAt = '2026-12-07T20:00:00Z';
const clubs = [{ id: '42', name: 'Клуб на набережной' }, { id: '43', name: 'Северный зал' }];
const root = '/api/guest-cabinet-invitations/staff/clubs/42/entrance';

async function launch(page: Page, multiple: boolean, loseScan = false) {
  let admitted = false;
  let admittedInvite = false;
  let attempts = 0;
  let inviteCommands = 0;
  const booking = () => ({
    id, name, table: '12', hall: 'Главный зал', updatedAt, attendanceVersion: null, arrived: admitted, canAdmit: !admitted,
    arrivedAt: admitted ? updatedAt : null,
  });
  const invite = () => ({
    id: inviteId, name: 'Алексей Волков', club: clubs[0].name, conditions: 'Вход через главный зал.',
    night, expiresAt: night.endsAt, updatedAt, attendanceVersion: null, arrived: admittedInvite,
    canAdmit: !admittedInvite, status: admittedInvite ? 'USED' : 'ACCEPTED',
    arrivedAt: admittedInvite ? updatedAt : null, issuer: 'Кира Орлова', issuedAt: updatedAt,
  });
  let firstKey: string | undefined;
  let scanKey: string | undefined;
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/platform/access') return route.fulfill({ status: 403 });
    if (path === '/api/client/context')
      return route.fulfill({ json: { clients: [{ id: '10', name: 'Группа Ночной причал', clubs: multiple ? clubs : [clubs[0]] }] } });
    const profile = clubs.find((item) => path === '/api/client/clubs/' + item.id + '/profile');
    if (profile) return route.fulfill({ json: {
      ...profile, clientId: '10', clientName: 'Группа Ночной причал', version: '1', availableActions: [],
      businessRole: 'ENTRANCE_MANAGER', entranceAssigned: true, permissions: ['client.club.read'], timezone: night.timezone,
    } });
    if (path === root) return route.fulfill({ json: { club: clubs[0].name, night } });
    if (path === root.replace('/42/', '/43/')) return route.fulfill({ json: { club: clubs[1].name } });
    if (path === root + '/search') {
      const search = route.request().postDataJSON();
      expect(search.nightId).toBe(night.id);
      return route.fulfill({ json: search.query === '12' ? { bookings: [booking()], invitations: [] } :
        { bookings: [], invitations: [invite(), { ...invite(), id: namesakeId, issuer: 'Илья Зорин' }] } });
    }
    if (path === root + '/scan') {
      expect(route.request().postDataJSON()).toEqual({ nightId: night.id, token });
      inviteCommands += 1;
      const already = admittedInvite;
      admittedInvite = true;
      if (loseScan && inviteCommands === 1) {
        scanKey = route.request().headers()['idempotency-key'];
        return route.abort('failed');
      }
      if (loseScan && inviteCommands === 2) expect(route.request().headers()['idempotency-key']).toBe(scanKey);
      return route.fulfill({ json: { already, invitation: invite() } });
    }
    if (path === root + '/invitations/' + namesakeId + '/arrive') {
      inviteCommands += 1;
      return route.fulfill({ json: { ...invite(), id: namesakeId, issuer: 'Илья Зорин', arrived: true, arrivedAt: updatedAt } });
    }
    if (path === root + '/bookings/' + id + '/arrive') {
      expect(route.request().postDataJSON()).toEqual({ nightId: night.id, expectedUpdatedAt: updatedAt, expectedAttendanceVersion: null });
      attempts += 1;
      if (attempts === 1) {
        firstKey = route.request().headers()['idempotency-key'];
        expect(firstKey).toBeTruthy();
        admitted = true;
        return route.abort('failed');
      }
      expect(route.request().headers()['idempotency-key']).toBe(firstKey);
      return route.fulfill({ json: booking() });
    }
    return route.fulfill({ status: 404 });
  });
  const params = new URLSearchParams({
    tgWebAppData: new URLSearchParams({ user: JSON.stringify({ id: 800001, first_name: 'Fixture' }), auth_date: '1', hash: 'fixture' }).toString(),
    tgWebAppVersion: '7.10',
    tgWebAppPlatform: 'ios',
  });
  await page.goto('/app?mode=client#' + params);
  return { attempts: () => attempts, inviteCommands: () => inviteCommands };
}

for (const [theme, width] of [['light', 390], ['dark', 320]] as const) {
  test(`mobile entrance ${theme} confirms arrival and reconciles a lost response`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 });
    const counters = await launch(page, theme === 'dark');
    if (theme === 'dark') {
      await page.getByRole('button', { name: clubs[1].name }).click();
      await expect(page.getByText('Текущая ночь недоступна')).toBeVisible();
      await page.getByRole('button', { name: 'Другие кабинеты' }).click();
      await page.getByRole('button', { name: clubs[0].name }).click();
    }
    await expect(page.getByRole('heading', { name: 'Кабинет входа' })).toBeVisible();
    await expect(page.getByText(clubs[0].name, { exact: true })).toBeVisible();
    await telegramTheme(page, theme);
    await page.getByRole('textbox', { name: 'Найти гостя' }).fill('12');
    await page.getByRole('button', { name: 'Найти', exact: true }).click();
    await expect(page.getByRole('heading', { name })).toBeVisible();
    await page.getByRole('button', { name: /^Выбрать / }).click();
    await expect(page.getByRole('button', { name: 'Гость пришёл' })).toBeVisible();
    expect(counters.attempts()).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const evidence = process.env.CLB_ENTRANCE_EVIDENCE;
    if (evidence && info.project.name === 'webkit') {
      await mkdir(evidence, { recursive: true });
      await page.screenshot({ path: join(evidence, `entrance-${theme}-${width}.png`), fullPage: true });
    }
    await page.getByRole('button', { name: 'Гость пришёл' }).click();
    await expect(page.getByRole('heading', { name: 'Результат операции пока неизвестен' })).toBeVisible();
    await page.getByRole('button', { name: 'Повторить ту же операцию' }).click();
    await expect(page.getByRole('article').getByText('Уже пришёл')).toBeVisible();
    expect(counters.attempts()).toBe(2);
    await expect(page.getByRole('button', { name: 'Гость пришёл' })).toHaveCount(0);
    const endSession = page.getByRole('button', { name: 'Завершить рабочую сессию' });
    await endSession.scrollIntoViewIfNeeded();
    await expect(endSession).toBeInViewport();
  });
}

async function scan(page: Page) {
  await page.getByRole('button', { name: 'Сканировать QR' }).click();
  await page.evaluate((data) => {
    const telegram = window as unknown as {
      Telegram: { WebView: { receiveEvent: (event: string, payload: unknown) => void } };
    };
    telegram.Telegram.WebView.receiveEvent('qr_text_received', { data });
  }, token);
}

test('Telegram QR registers immediately and a repeat shows the recorded arrival', async ({ page }, info) => {
  const counters = await launch(page, false);
  await telegramTheme(page, 'light');
  await scan(page);
  const result = page.getByRole('status').filter({ hasText: 'Алексей Волков' });
  await expect(result).toContainText('Приход отмечен');
  await expect(result).toContainText('Кира Орлова');
  await expect(result).toContainText('23:00');
  expect(counters.inviteCommands()).toBe(1);
  const evidence = process.env.CLB_ENTRANCE_EVIDENCE;
  if (evidence && info.project.name === 'webkit') {
    await mkdir(evidence, { recursive: true });
    await page.screenshot({ path: join(evidence, 'entrance-qr-light-390.png'), fullPage: true });
  }
  await scan(page);
  await expect(result).toContainText('Уже пришёл');
  expect(counters.inviteCommands()).toBe(2);
});

test('lost QR response stays uncertain until the same scan returns the saved arrival', async ({ page }) => {
  const counters = await launch(page, false, true);
  await scan(page);
  await expect(page.getByText('Результат операции пока неизвестен')).toBeVisible();
  await expect(page.getByText('Приход отмечен', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Повторить ту же операцию' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Алексей Волков' })).toContainText('Уже пришёл');
  expect(counters.inviteCommands()).toBe(2);
});

test('staff pick a specific invitation when guests have the same name', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 844 });
  const counters = await launch(page, false);
  await telegramTheme(page, 'dark');
  await page.getByRole('textbox', { name: 'Найти гостя' }).fill('Алексей Волков');
  await page.getByRole('button', { name: 'Найти', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Алексей Волков' })).toHaveCount(2);
  const selected = page.getByRole('article').filter({ hasText: 'Илья Зорин' });
  await selected.getByRole('button', { name: /^Выбрать / }).click();
  expect(counters.inviteCommands()).toBe(0);
  const evidence = process.env.CLB_ENTRANCE_EVIDENCE;
  if (evidence && info.project.name === 'webkit') {
    await mkdir(evidence, { recursive: true });
    await page.screenshot({ path: join(evidence, 'entrance-namesakes-dark-320.png'), fullPage: true });
  }
  await selected.getByRole('button', { name: 'Гость пришёл' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Приход отмечен' })).toContainText('Илья Зорин');
  expect(counters.inviteCommands()).toBe(1);
});

test('manual list matches remain distinct and report the selected arrival', async ({ page }) => {
  await launch(page, false);
  let arrived = false;
  const guest = (id: string, list: string, promoter: string) => ({
    id, name: 'Алексей Волков', list, promoter, updatedAt, attendanceVersion: null,
    invitationUpdatedAt: null, arrived: id === '18' && arrived, canAdmit: !(id === '18' && arrived),
    arrivedAt: id === '18' && arrived ? updatedAt : null,
  });
  await page.route('**' + root + '/search', (route) => route.fulfill({ json: {
    guests: [guest('17', 'Набережная', 'Кира Орлова'), guest('18', 'Главный зал', 'Илья Зорин')],
    bookings: [], invitations: [],
  } }));
  await page.route('**' + root + '/guests/18/arrive', (route) => {
    expect(route.request().postDataJSON()).toEqual({
      nightId: night.id, expectedUpdatedAt: updatedAt, expectedAttendanceVersion: null,
      expectedInvitationUpdatedAt: null,
    });
    arrived = true;
    return route.fulfill({ json: guest('18', 'Главный зал', 'Илья Зорин') });
  });
  await page.getByRole('textbox', { name: 'Найти гостя' }).fill('Алексей Волков');
  await page.getByRole('button', { name: 'Найти', exact: true }).click();
  const chosen = page.getByRole('article').filter({ hasText: 'Главный зал' });
  await chosen.getByRole('button', { name: /^Выбрать / }).click();
  await chosen.getByRole('button', { name: 'Гость пришёл' }).click();
  await expect(chosen).toContainText('Уже пришёл · 23:00');
  await expect(page.getByRole('article').filter({ hasText: 'Набережная' })).toContainText('Приход не отмечен');
});

test('denied arrival clears private results even when the next overview read fails', async ({ page }) => {
  await launch(page, false);
  await page.getByRole('textbox', { name: 'Найти гостя' }).fill('12');
  await page.getByRole('button', { name: 'Найти', exact: true }).click();
  await page.getByRole('button', { name: /^Выбрать / }).click();
  await page.route('**' + root, (route) => route.fulfill({ status: 503 }));
  await page.route('**' + root + '/bookings/' + id + '/arrive', (route) => route.fulfill({
    status: 404, json: { code: 'not_found' },
  }));
  await page.getByRole('button', { name: 'Гость пришёл' }).click();
  await expect(page.getByText(name, { exact: true })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Найти гостя' })).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Гость пришёл' })).toHaveCount(0);
});

test('a late QR receipt cannot repopulate names after search access is lost', async ({ page }) => {
  await launch(page, false);
  await page.getByRole('textbox', { name: 'Найти гостя' }).fill('Алексей Волков');
  await page.getByRole('button', { name: 'Найти', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Алексей Волков' })).toHaveCount(2);
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**' + root + '/scan', async (route) => {
    await held;
    await route.fulfill({ json: {
      already: false,
      invitation: { id: inviteId, name: 'Алексей Волков', status: 'USED', arrived: true, arrivedAt: updatedAt },
    } });
  });
  await page.route('**' + root, (route) => route.fulfill({ status: 503 }));
  await page.route('**' + root + '/search', (route) => route.fulfill({ status: 404, json: { code: 'not_found' } }));
  await scan(page);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.getByRole('heading', { name: 'Алексей Волков' })).toHaveCount(0);
  release();
  await expect(page.getByRole('button', { name: 'Другие кабинеты' })).toBeEnabled();
  await expect(page.getByText('Алексей Волков', { exact: true })).toHaveCount(0);
});
