import { expect, test, type Page } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const club = 'Клуб на набережной';
const token = randomBytes(16).toString('hex');
const night = {
  id: '18', date: '2026-12-04', title: 'Глубокий звук', timezone: 'Europe/Moscow',
  startsAt: '2026-12-04T20:00:00Z', endsAt: '2026-12-05T05:00:00Z',
};
const invitation = {
  id: 'd01602a7-524b-4893-a52c-d1c893d945f9', name: 'Анна Смирнова', club,
  conditions: 'Вход через главный зал.',
  status: 'ACCEPTED', expiresAt: night.endsAt, night, qr: 'cinv:demo-ticket',
};
const track = {
  id: '22', revision: '1', title: 'Глубокий звук', artist: 'DJ Severn', type: 'SET',
  nightDate: night.date, nightTitle: null, published: true, hasCover: true, hasAudio: true,
};
const published = '/api/guest-cabinet';
const invites = '/api/guest-cabinet-invitations/clubs/1';
const music = '/api/guest-club-music/1';

for (const variant of [{ width: 320, theme: 'dark' }, { width: 414, theme: 'light' }]) {
  test(`guest programme works at ${variant.width} in the ${variant.theme} theme`, async ({ page }) => {
    await page.setViewportSize({ width: variant.width, height: 800 });
    await page.addInitScript((theme) => localStorage.setItem('clubs.guest.1.11.theme', theme), variant.theme);
    const cover = await sampleCover(page);
    const audio = readFileSync(new URL('./fixtures/guest-program-silent.mp3', import.meta.url));
    const initData = new URLSearchParams({ start_param: 'gc_1_i_' + token, hash: 'fixture' }).toString();
    let accepted = false;
    let audioRequests = 0;
    await page.route('**/api/**', (route) => {
      const req = route.request();
      const { pathname } = new URL(req.url());
      expect(req.headers()['x-telegram-init-data']).toBe(initData);
      switch (pathname) {
        case '/api/platform/access': return route.fulfill({ status: 403 });
        case published: return route.fulfill({ json: {
          clubId: '1', name: club, address: 'Москва, Набережная, 3', description: 'Место встреч и музыки у воды.',
          guestId: '11', guestName: 'Анна Смирнова', username: 'anna', timezone: night.timezone,
          loyaltyAvailable: true, supportReady: true, holdMinutes: 10, retentionMinutes: 30,
          night, nights: [{
            ...night, businessDate: night.date, cutoffAt: night.endsAt,
          }], bookings: [],
        } });
        case invites: return route.fulfill({ json: { invitations: accepted ? [invitation] : [] } });
        case invites + '/resolve':
          expect(req.postDataJSON()).toEqual({ token });
          return route.fulfill({ json: accepted ? invitation : { ...invitation, status: 'ISSUED', qr: undefined } });
        case invites + '/accept':
          expect(req.postDataJSON()).toEqual({ token });
          accepted = true;
          return route.fulfill({ json: invitation });
        case music: return route.fulfill({ json: { items: [track], next: null } });
        case music + '/22/cover': return route.fulfill({ contentType: 'image/png', body: cover });
        case music + '/22/audio':
          audioRequests += 1;
          return route.fulfill({ contentType: 'audio/mpeg', body: audio });
        case published + '/clubs/1/visits': return route.fulfill({ json: { visits: [
          { id: '8', club, nightId: '14', businessDate: '2026-11-26', arrivedAt: '2026-11-26T20:10:00Z', timeZone: night.timezone },
          { id: '7', club, nightId: '12', businessDate: '2026-11-20', arrivedAt: '2026-11-20T20:15:00Z', timeZone: night.timezone },
        ] } });
        case published + '/clubs/1/loyalty': return route.fulfill({ json: {
          startsOn: '2026-11-01', stamps: 2, firstVisitOn: '2026-11-20', firstEarlyOn: '2026-11-26',
        } });
        default: return route.fulfill({ status: 404 });
      }
    });

    const launch = new URLSearchParams({
      tgWebAppData: initData, tgWebAppVersion: '7.10', tgWebAppPlatform: 'ios',
      tgWebAppStartParam: 'gc_1_i_' + token,
    });
    const nav = page.getByRole('navigation', { name: 'Разделы гостевого кабинета' });
    const capture = (name: string) => screenshot(page, name + '-' + variant.width + '-' + variant.theme);
    await page.goto('/app?mode=guest-cabinet#' + launch);
    await page.getByRole('button', { name: 'Принять приглашение' }).click();
    await expect(page.getByText('Принято', { exact: true })).toBeVisible();
    await expect(page.getByText(/Вход через главный зал/)).toBeVisible();
    await page.getByRole('button', { name: 'Показать QR для входа' }).click();
    await expect(page.locator('canvas')).toBeVisible();
    await capture('03-invitations');
    await nav.getByRole('button', { name: 'Главная' }).click();
    await expect(page.getByRole('button', { name: 'Приглашения' })).toBeVisible();
    await expect(nav.getByRole('button')).toHaveText(['Главная', 'Мои брони', 'Музыка', 'Профиль']);
    await capture('01-home');
    await nav.getByRole('button', { name: 'Музыка' }).click();
    await expect(page.getByText('DJ Severn')).toBeVisible();
    expect(audioRequests).toBe(0);
    await page.getByRole('button', { name: 'Слушать' }).click();
    const player = page.locator('audio');
    await expect(player).toHaveAttribute('src', /^blob:/);
    await expect.poll(() => player.evaluate((node: HTMLAudioElement) => node.readyState)).toBeGreaterThanOrEqual(2);
    await expect.poll(() => player.evaluate((node: HTMLAudioElement) => node.duration)).toBeGreaterThan(3);
    await player.evaluate((node: HTMLAudioElement) => node.pause());
    await expect(page.getByText(/донат|голосование/i)).toHaveCount(0);
    await capture('02-music');

    await nav.getByRole('button', { name: 'Профиль' }).click();
    await expect(page.getByText('@anna')).toBeVisible();
    await capture('04-profile');
    await page.getByRole('button', { name: 'Мои ночи' }).click();
    await expect(page.getByRole('list', { name: 'Подтверждённые посещения' }).getByRole('listitem')).toHaveCount(2);
    await expect(page.getByText(/26 ноября 2026/)).toBeVisible();
    await capture('05-nights');
    await page.getByRole('button', { name: 'К профилю' }).click();
    await page.getByRole('button', { name: 'Лояльность и достижения' }).click();
    await expect(page.getByText('Первый визит', { exact: true })).toBeVisible();
    await expect(page.getByText('Первый ранний приход')).toBeVisible();
    await expect(page.getByText(/обменять|скидка|подарок/i)).toHaveCount(0);
    await capture('06-loyalty');
    expect(audioRequests).toBe(1);
    expect(await page.locator('.gc-shell').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(variant.width);
  });
}

async function screenshot(page: Page, name: string) {
  const folder = process.env.CLB_GUEST_PROGRAM_SCREENSHOTS;
  if (folder && test.info().project.name === 'chromium') {
    if (name.includes('-staff-')) {
      await page.evaluate(() => {
        window.scrollTo(0, 0);
        for (const element of document.querySelectorAll('.platform-owner, .platform-owner main')) element.scrollTop = 0;
      });
    }
    await page.screenshot({ path: join(folder, name + '.png'), fullPage: true });
  }
}

async function sampleCover(page: Page) {
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 100;
    canvas.height = 100;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#33376b';
    ctx.fillRect(0, 0, 100, 100);
    for (const radius of [34, 26, 17]) {
      ctx.beginPath();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#d3a6f7';
      ctx.arc(50, 50, radius, 0, Math.PI * 2);
      ctx.stroke();
    }
    return canvas.toDataURL().split(',')[1];
  });
  return Buffer.from(png, 'base64');
}

test('manager reaches the four programme tools from the club cabinet', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 840 });
  const credential = new URLSearchParams({
    user: JSON.stringify({ id: 880011, first_name: 'Ирина' }), auth_date: '1', hash: 'fixture',
  }).toString();
  const permissions = ['music.upload', 'music.publish', 'invitations.issue', 'invitations.manage',
    'invitations.checkin', 'visits.correct', 'loyalty.manage'];
  const profile = {
    id: '1', clientId: '7', clientName: 'Тестовое заведение', name: club,
    description: '', timezone: night.timezone, countryCode: 'RU', city: 'Москва', address: 'Набережная, 3', unit: '',
    version: '1', savedAt: night.startsAt, businessRole: 'CLUB_MANAGER',
    permissions: ['client.club.read', 'client.club.operations.read'], guestProgramPermissions: permissions,
    availableActions: [],
  };
  const staff = '/api/guest-program/staff/clubs/1';
  const inviteStaff = '/api/guest-cabinet-invitations/staff/clubs/1';
  let release = { ...track, published: false, hasCover: false, hasAudio: true };
  let voided = false;
  let launchDate = '2026-11-01';
  await page.route('**/api/**', (route) => {
    const req = route.request();
    const { pathname } = new URL(req.url());
    if ([staff, music, inviteStaff].some((prefix) => pathname.startsWith(prefix))) {
      expect(req.headers()['x-telegram-init-data']).toBe(credential);
    }
    switch (pathname) {
      case '/api/client/clubs/1/profile': return route.fulfill({ json: profile });
      case '/api/client/clubs/1/operations': return route.fulfill({ json: { clubId: '1', clientId: '7', blocked: 'no_current_night' } });
      case music + '/staff': return route.fulfill({ json: {
        upload: true, publish: true, catalogue: { items: [release], next: null }, nights: [{ id: night.id, date: night.date, title: night.title }],
      } });
      case music + '/staff/22/cover': {
        if (req.method() === 'GET') return route.fulfill({ status: 404 });
        expect(req.headers()['content-type']).toMatch(/^multipart\/form-data/);
        release = { ...release, hasCover: true };
        return route.fulfill({ json: release });
      }
      case music + '/staff/22/publication':
        expect(req.postDataJSON()).toMatchObject({ publish: true, rightsConfirmed: true });
        release = { ...release, published: true };
        return route.fulfill({ json: release });
      case inviteStaff:
        if (req.method() === 'POST') {
          expect(req.headers()['idempotency-key']).toBeTruthy();
          expect(req.postDataJSON()).toMatchObject({ name: 'Анна Смирнова', nightId: night.id });
          return route.fulfill({ json: { invitation, link: 'https://t.me/example_bot?startapp=gc_1_i_' + token } });
        }
        return route.fulfill({ json: {
          canIssue: true, canDeliver: false, canAdmit: true, nights: [night], invitations: [invitation],
        } });
      case staff + '/visits': return route.fulfill({ json: { visits: [{
        id: '9', version: voided ? '2' : '1', club, name: 'Анна Смирнова', nightId: night.id, businessDate: night.date,
        arrivedAt: night.startsAt, timeZone: night.timezone, early: true, voided,
      }] } });
      case staff + '/visits/9/correction':
        expect(req.postDataJSON()).toEqual({ action: 'void', version: '1', reason: 'Сверили отметку на входе' });
        voided = true;
        return route.fulfill({ json: { id: '9', version: '2' } });
      case staff + '/loyalty':
        if (req.method() === 'POST') {
          expect(req.postDataJSON()).toEqual({ startsOn: '2026-11-20', expectedStartsOn: launchDate });
          launchDate = '2026-11-20';
        }
        return route.fulfill({ json: { startsOn: launchDate } });
      default: return route.fulfill({ status: 404, json: { code: 'not_found' } });
    }
  });
  const launch = new URLSearchParams({
    tgWebAppData: credential, tgWebAppVersion: '7.10', tgWebAppPlatform: 'ios',
  });
  await page.goto('/app?mode=client&screen=management&resource=1#' + launch);
  await page.getByRole('button', { name: 'Гостевая программа', exact: true }).click();
  const tabs = page.getByRole('navigation', { name: 'Настройки гостевой программы' });
  await expect(page.getByText('Черновик', { exact: true })).toBeVisible();
  await screenshot(page, '07-staff-music');
  await page.getByLabel(/Добавить обложку/).setInputFiles({ name: 'sample.png', mimeType: 'image/png', buffer: await sampleCover(page) });
  await page.getByRole('checkbox', { name: /Подтверждаю права/ }).check();
  await page.getByRole('button', { name: 'Опубликовать', exact: true }).click();
  await expect(page.getByText('Опубликовано', { exact: true })).toBeVisible();

  await tabs.getByRole('button', { name: 'Приглашения и вход' }).click();
  await page.getByRole('combobox', { name: 'Ночь', exact: true }).selectOption(night.id);
  await page.getByLabel('ФИО гостя', { exact: true }).fill('Анна Смирнова');
  await page.getByRole('button', { name: 'Создать приглашение' }).click();
  await expect(page.getByText('Приглашение создано', { exact: true })).toBeVisible();
  await screenshot(page, '08-staff-invitations');

  await tabs.getByRole('button', { name: 'История входа' }).click();
  await page.getByRole('button', { name: 'Исправить отметку' }).click();
  await page.getByLabel('Причина исправления').fill('Сверили отметку на входе');
  await page.getByRole('button', { name: 'Сохранить исправление' }).click();
  await expect(page.getByText(/Отметка аннулирована/)).toBeVisible();
  await screenshot(page, '09-staff-visits');

  await tabs.getByRole('button', { name: 'Лояльность', exact: true }).click();
  await page.getByLabel('Дата запуска').fill('2026-11-20');
  await page.getByRole('button', { name: 'Сохранить дату' }).click();
  await expect(page.getByRole('button', { name: 'Сохранить дату' })).toBeDisabled();
  expect(launchDate).toBe('2026-11-20');
  await screenshot(page, '10-staff-loyalty');
});

test('guest programme recovers from an error and shows empty states', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 790 });
  let attempt = 0;
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === published) return route.fulfill({ json: {
      clubId: '1', name: club, guestId: '11', guestName: 'Анна', timezone: night.timezone,
      loyaltyAvailable: false, supportReady: true, holdMinutes: 10, retentionMinutes: 30,
      nights: [], bookings: [],
    } });
    if (path === music) {
      attempt += 1;
      return attempt === 1 ? route.fulfill({ status: 503 }) : route.fulfill({ json: { items: [], next: null } });
    }
    if (path === invites) return route.fulfill({ json: { invitations: [] } });
    if (path === published + '/clubs/1/visits') return route.fulfill({ json: { visits: [] } });
    return route.fulfill({ status: 404 });
  });
  await page.goto('/app?mode=guest-cabinet#' + new URLSearchParams({
    tgWebAppData: 'synthetic-empty', tgWebAppVersion: '7.10', tgWebAppPlatform: 'ios',
  }));
  await page.getByRole('button', { name: 'Музыка' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByRole('button', { name: 'Повторить' }).click();
  await expect(page.getByText(/нет опубликованных треков/)).toBeVisible();
  await page.getByRole('button', { name: 'Главная', exact: true }).click();
  await page.getByRole('button', { name: 'Приглашения' }).click();
  await expect(page.getByText('Своих приглашений пока нет')).toBeVisible();
  await page.getByRole('button', { name: 'Профиль', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Лояльность и достижения' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Мои ночи' }).click();
  await expect(page.getByText(/Здесь появятся подтверждённые посещения/)).toBeVisible();
});
