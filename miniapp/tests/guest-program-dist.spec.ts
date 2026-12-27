import { expect, test, type Page } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { musicUploadServer } from './music-upload-server';
import { contrast, telegramTheme } from './telegram-theme';

async function openClubMusic(page: Page) {
  await page.getByText('Оформление и контент', { exact: true }).click();
  await page.getByRole('button', { name: 'Музыка', exact: true }).click();
}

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
    await page.clock.setFixedTime(new Date('2026-12-01T12:00:00Z'));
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
    await page.goto('/app?mode=guest-cabinet&club=1#' + launch);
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

test('home invitation shortcut disappears on expiry even when other invitations remain', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  const checkpoint = new Date('2026-12-01T12:00:00Z');
  await page.clock.setFixedTime(checkpoint);
  const expiry = new Date(checkpoint.getTime() + 1000);
  await page.route('**/api/**', (route) => {
    switch (new URL(route.request().url()).pathname) {
      case published: return route.fulfill({ json: {
        clubId: '1', name: club, address: 'Москва, Набережная, 3', description: '   ',
        guestId: '11', guestName: 'Анна', timezone: night.timezone, nights: [], bookings: [],
      } });
      case invites: return route.fulfill({ json: { invitations: [
        { ...invitation, status: 'REVOKED' }, { ...invitation, status: 'USED' },
        { ...invitation, status: 'ACCEPTED', expiresAt: expiry.toISOString() },
      ] } });
      default: return route.fulfill({ status: 404 });
    }
  });
  await page.goto('/app?mode=guest-cabinet&club=1#' + new URLSearchParams({
    tgWebAppData: 'synthetic-guest', tgWebAppVersion: '7.10', tgWebAppPlatform: 'ios',
  }));
  await expect(page.getByRole('button', { name: 'Приглашения' })).toBeVisible();
  await page.clock.setFixedTime(expiry);
  await expect(page.locator('.gc-home-shortcuts button')).toHaveText(['Связаться с клубом']);
  await expect(page.locator('.gc-club-description')).toHaveCount(0);
});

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
  let release = { ...track, published: false, hasCover: false, hasAudio: false };
  let coverUploads = 0;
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
        coverUploads++;
        if (coverUploads === 1) return route.fulfill({ status: 415, json: { code: 'invalid_file' } });
        release = { ...release, hasCover: true };
        return route.fulfill({ json: release });
      }
      case music + '/staff/22/audio':
        expect(req.headers()['content-type']).toMatch(/^multipart\/form-data/);
        release = { ...release, hasAudio: true };
        return route.fulfill({ json: release });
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
  // Both the alternate programme tab and Telegram Back must protect the same draft.
  await page.getByRole('button', { name: 'Добавить трек или DJ-сет' }).click();
  await page.getByLabel('Название', { exact: true }).fill('Оставить в редакторе');
  const dismissed: string[] = [];
  page.on('dialog', dismissLeave);
  async function dismissLeave(dialog: import('@playwright/test').Dialog) {
    dismissed.push(dialog.message());
    await dialog.dismiss();
  }
  await tabs.getByRole('button', { name: 'История входа' }).click();
  await expect(page.getByLabel('Название', { exact: true })).toHaveValue('Оставить в редакторе');
  await page.evaluate(() => {
    const bridge = (window as unknown as { Telegram: { WebView: { receiveEvent: (name: string, value: object) => void } } }).Telegram.WebView;
    bridge.receiveEvent('back_button_pressed', {});
  });
  await expect(page.getByLabel('Название', { exact: true })).toHaveValue('Оставить в редакторе');
  expect(dismissed).toHaveLength(2);
  page.off('dialog', dismissLeave);
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Закрыть форму' }).click();
  await page.getByLabel(/Добавить аудио/).setInputFiles({
    name: 'synthetic.mp3', mimeType: 'audio/mpeg', buffer: readFileSync(new URL('./fixtures/guest-program-silent.mp3', import.meta.url)),
  });
  await expect(page.getByLabel(/Заменить аудио/)).toBeEnabled();
  const cover = page.getByLabel(/Добавить обложку/);
  const file = { name: 'sample.png', mimeType: 'image/png', buffer: await sampleCover(page) };
  await cover.setInputFiles({ ...file, buffer: Buffer.from('broken image') });
  await expect(page.getByRole('alert')).toContainText('Не удалось открыть обложку');
  expect(coverUploads).toBe(0);
  await cover.setInputFiles(file);
  await expect(page.getByRole('alert')).toContainText('Этот формат файла не поддерживается.');
  await expect(cover).toBeEnabled();
  await cover.setInputFiles(file);
  await expect(page.getByLabel(/Заменить обложку/)).toBeEnabled();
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
  await expect.poll(() => launchDate).toBe('2026-11-20');
  await screenshot(page, '10-staff-loyalty');
});

test('guest programme recovers from an error and shows empty states', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 790 });
  let attempt = 0;
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === published + '/entry') return route.fulfill({ json: { clubs: [{ id: '1', name: club, address: null }] } });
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
  await page.goto('/app?mode=guest-cabinet&club=1#' + new URLSearchParams({
    tgWebAppData: 'synthetic-empty', tgWebAppVersion: '7.10', tgWebAppPlatform: 'ios',
  }));
  await page.getByRole('button', { name: 'Музыка' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await page.getByRole('button', { name: 'Повторить' }).click();
  await expect(page.getByText(/нет опубликованных треков/)).toBeVisible();
  await page.getByRole('button', { name: 'Главная', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Приглашения' })).toHaveCount(0);
  await expect(page.locator('.gc-club-info')).toHaveCount(0);
  await expect(page.locator('.gc-home-shortcuts button')).toHaveText(['Связаться с клубом']);
  await expect(page.getByRole('button', { name: 'Связаться с клубом' })).toHaveClass('gc-secondary');
  await page.evaluate(() => { location.hash = 'invitations'; });
  await expect(page.getByText('Своих приглашений пока нет')).toBeVisible();
  await page.getByRole('button', { name: 'Профиль', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Лояльность и достижения' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Мои ночи' }).click();
  await expect(page.getByText(/Здесь появятся подтверждённые посещения/)).toBeVisible();
});

test('a readmitted promoter opens the club and issues invitations without fetching calendar or desk', async ({ page }) => {
  const credential = 'signed-readmitted-promoter';
  const startParam = 'cm_' + 'a'.repeat(43);
  const launch = new URLSearchParams({
    tgWebAppData: credential, tgWebAppVersion: '7.10', tgWebAppPlatform: 'ios',
    tgWebAppStartParam: startParam,
  });
  const admission = {
    id: '41', clubId: '1', clientId: '11', clientName: 'Клиент', clubName: club,
    acceptanceMode: 'manager', acceptanceFlow: 'direct', role: 'PROMOTER', version: '2',
    status: 'accepted', availableActions: [], permissions: ['client.club.read'],
    clubs: [{ id: '1', name: club }],
  };
  let claimed = false;
  const forbidden: string[] = [];
  const staffInvites = invites.replace('/clubs/', '/staff/clubs/');
  await page.route('**/api/**', (route) => {
    const req = route.request();
    expect(req.headers()['x-telegram-init-data']).toBe(credential);
    const path = new URL(req.url()).pathname;
    if (path === '/api/client/manager-invitations/resolve') {
      expect(req.postDataJSON()).toEqual({ token: 'a'.repeat(43) });
      return route.fulfill({ json: claimed ? admission : {
        ...admission, status: 'issued', version: '1', availableActions: ['claim'],
        expiresAt: '2035-01-01T00:00:00Z',
      } });
    }
    if (path === '/api/client/manager-invitations/41/claim') {
      claimed = true;
      return route.fulfill({ json: admission });
    }
    if (path === '/api/client/clubs/1/profile' && claimed) return route.fulfill({ json: {
      id: '1', clientId: '11', clientName: 'Клиент', name: club, description: '', timezone: night.timezone,
      businessRole: 'PROMOTER', permissions: ['client.club.read'], guestProgramPermissions: ['invitations.issue'],
    } });
    if (path === staffInvites) {
      return req.method() === 'POST' ? route.fulfill({ json: { invitation, link: 'https://t.me/example_bot?startapp=gc_1_i_' + token } })
        : route.fulfill({ json: { canIssue: true, canDeliver: false, canAdmit: false, nights: [night], invitations: [] } });
    }
    if (/\/(calendar|operations|preparation|booking-rules|layout)$/.test(path)) forbidden.push(path);
    return route.fulfill({ status: 404, json: { code: 'not_found' } });
  });
  const invitationUrl = '/app?mode=client#' + launch;
  await page.goto(invitationUrl);
  await page.getByRole('button', { name: 'Принять приглашение' }).click();
  await expect(page.getByRole('heading', { name: club, exact: true })).toBeVisible();
  await expect(page.getByText('Промоутер', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /настройкам|проверку готовности/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Приглашения', exact: true }).click();
  await page.getByRole('combobox', { name: 'Ночь', exact: true }).selectOption(night.id);
  await expect(page.getByRole('checkbox', { name: 'Доставить в Telegram' })).toHaveCount(0);
  await page.getByLabel('ФИО гостя').fill('Гость клуба');
  await page.getByRole('button', { name: 'Создать приглашение' }).click();
  await expect(page.getByRole('button', { name: 'Скопировать ссылку' })).toBeVisible();
  await page.goto('about:blank');
  await page.goto(invitationUrl);
  await expect(page.getByRole('heading', { name: club, exact: true })).toBeVisible();
  expect(forbidden).toEqual([]);
});

test('compact team keeps eighteen active staff, invitations and history distinct', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 735 });
  const assignments = Array.from({ length: 18 }, (_, i) => ({
    id: String(i + 100), recipientLabel: 'Имя в приглашении ' + (i + 1), displayName: 'Подписанное имя ' + (i + 1),
    username: 'member_' + (i + 1), telegramUserId: String(920000 + i), userId: String(200 + i),
    role: 'FLOOR_MANAGER', version: '1', canRevoke: true, supportPermissions: i === 0 ? ['support.view'] : [],
  }));
  let didRevoke = false;
  await page.route('**/api/**', (route) => {
    const req = route.request();
    if (new URL(req.url()).pathname !== '/api/client/clubs/1/managers') return route.fulfill({ status: 404 });
    if (req.method() === 'POST') {
      expect(req.postDataJSON()).toMatchObject({
        action: 'revoke_assignment', assignmentId: '100', reason: 'Завершил работу', confirmed: true,
      });
      didRevoke = true;
    }
    return route.fulfill({ json: {
      clubId: '1', clientId: '11', name: club, canWrite: true, roles: ['FLOOR_MANAGER', 'PROMOTER'],
      version: didRevoke ? '8' : '7', assignments: didRevoke ? assignments.slice(1) : assignments,
      invitations: [{
        id: '71', acceptanceMode: 'manager', clubId: '1', clientId: '11', version: '1',
        role: 'PROMOTER', status: 'issued', recipientLabel: 'Ждём принятия', availableActions: ['revoke'],
      }],
      revokedAssignments: didRevoke ? [{ ...assignments[0], revokedAt: '2026-11-30T09:00:00Z' }] : [],
    } });
  });
  await page.goto('/app?mode=client&screen=managers&resource=1#' + new URLSearchParams({
    tgWebAppData: 'synthetic-team', tgWebAppVersion: '7.10', tgWebAppPlatform: 'ios',
  }));
  const list = page.getByRole('region', { name: 'Действующие сотрудники' });
  await expect(list.getByRole('button')).toHaveCount(18);
  await expect(page.getByText('Ждём принятия')).toHaveCount(0);
  await screenshot(page, 'team-01-roster-320');
  expect(await list.evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(320);
  await list.getByRole('button', { name: /Имя в приглашении 1 Менеджер/ }).click();
  const staffCard = page.getByRole('region', { name: 'Карточка сотрудника' });
  await expect(staffCard.getByText('Имя в приглашении 1', { exact: true })).toBeVisible();
  await expect(staffCard.getByText('Подписанное имя 1')).toBeVisible();
  await expect(staffCard.getByText('@member_1')).toBeVisible();
  await expect(staffCard.getByText(/Telegram ID|920000/)).toHaveCount(0);
  await expect(staffCard.getByLabel('Telegram ID')).toHaveCount(0);
  await expect(staffCard.getByRole('button', { name: 'Копировать ID' })).toHaveCount(0);
  await screenshot(page, 'team-02-member-320');
  await page.getByRole('button', { name: 'Отозвать назначение' }).click();
  await page.getByLabel('Причина отзыва').fill('Завершил работу');
  await page.getByRole('button', { name: 'Проверить отзыв' }).click();
  await expect(page.getByText('Завершил работу', { exact: false }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Отозвать назначение', exact: true }).click();
  await expect(list.getByRole('button')).toHaveCount(17);
  await page.getByRole('button', { name: 'Приглашения · 1' }).click();
  await expect(page.getByText('Ждём принятия')).toBeVisible();
  await page.getByRole('button', { name: 'Отозваны · 1' }).click();
  await expect(page.getByRole('heading', { name: 'Отозванные назначения' })).toBeVisible();
  await expect(page.getByText('Имя в приглашении 1', { exact: true })).toBeVisible();
});

for (const { width, theme } of [{ width: 320, theme: 'dark' }, { width: 390, theme: 'light' }] as const) {
  test(`promoter cabinet recovers reads and booking receipt at ${width} px in ${theme}`, async ({ page }, info) => {
    const root = '/api/client/clubs/1';
    const scope = root + '/promoter';
    const permission = 'client.club.promoter.booking';
    const slot = { id: night.id, date: night.date, start: night.startsAt, end: night.endsAt };
    const table = { id: '12', number: '6', hall: 'Основной зал', capacity: 4, available: true };
    const credential = 'synthetic-promoter-credential';
    let reads = 0;
    let booked = false;
    let bookingAllowed = true;
    const writes: { key: string; body: unknown }[] = [];
    const forbidden: string[] = [];
    const snapshots = process.env.CLB_PROMOTER_SCREENSHOTS;
    const shot = async (name: string) => {
      expect(await page.locator('body').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(width);
      if (snapshots) await page.screenshot({ path: join(snapshots, `${info.project.name}-${width}-${theme}-${name}.png`) });
    };
    await page.setViewportSize({ width, height: 790 });
    await page.route('**/api/**', (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      switch (path) {
        case '/api/platform/access': return route.fulfill({ status: 403, json: { code: 'forbidden' } });
        case '/api/client/context': return route.fulfill({ json: {
          clients: [{ id: '11', name: 'Группа клубов', clubs: [{ id: '1', name: club }, ...(width === 390 ? [{ id: '2', name: 'Второй клуб' }] : [])] }],
        } });
        case root + '/profile': return route.fulfill({ json: {
          id: '1', clientId: '11', name: club, timezone: night.timezone,
          businessRole: 'PROMOTER', permissions: ['client.club.read', ...(bookingAllowed ? [permission] : [])], guestProgramPermissions: ['invitations.issue'],
        } });
        case scope:
          if (reads++ === 0) return route.fulfill({ status: 503, json: { code: 'unavailable' } });
          return route.fulfill({ json: { canBook: bookingAllowed, timezone: night.timezone, nights: [slot],
            bookings: booked ? [{ id: 'demo-booking', date: night.date, status: 'BOOKED', guestName: 'Анна Смирнова', tableNumber: '6' }] : [],
          } });
        case scope + '/nights/18': return route.fulfill({ json: { night: slot, bookable: true, tables: [{ ...table, available: !booked }, { ...table, id: '13', number: '7' }] } });
        case scope + '/bookings':
          writes.push({ key: req.headers()['idempotency-key'], body: req.postDataJSON() });
          if (writes.length === 3) return route.abort('connectionreset');
          if (!bookingAllowed) return route.fulfill({ status: 404, json: { code: 'not_found' } });
          booked = true;
          return writes.length === 1 ? route.abort('connectionreset') : route.fulfill({ json: { bookingId: 'demo-booking' } });
        case '/api/guest-cabinet-invitations/staff/clubs/1': return route.fulfill({ json: {
          canIssue: true, canDeliver: false, canAdmit: false, nights: [night], invitations: [],
        } });
        default:
          if (path.startsWith(root + '/')) forbidden.push(path);
          return route.fulfill({ status: 404, json: { code: 'not_found' } });
      }
    });
    await page.goto('/app?mode=cabinet#' + new URLSearchParams({
      tgWebAppData: credential, tgWebAppVersion: '7.10', tgWebAppPlatform: 'ios',
    }));
    if (width === 390) {
      await expect(page.getByRole('button', { name: /Второй клуб/ })).toBeVisible();
      await page.getByRole('button', { name: club, exact: true }).click();
    }
    await expect(page.getByRole('heading', { name: club, exact: true })).toBeVisible();
    await telegramTheme(page, theme);
    await shot('home');
    await expect(page.getByRole('button', { name: /Финансы|Команда|Посадка/ })).toHaveCount(0);
    await page.getByRole('button', { name: 'Календарь ночей' }).click();
    const slotButton = page.getByRole('button', { name: /23:00/ });
    await expect(slotButton).toBeVisible();
    expect(reads).toBeGreaterThan(1);
    await shot('calendar');
    await slotButton.click();
    await page.getByRole('button', { name: /Стол 6/ }).click();
    await page.getByLabel('Имя гостя').fill('Анна Смирнова');
    await page.getByLabel('Количество гостей').fill('3');
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(page.getByLabel('Имя гостя')).toHaveValue('Анна Смирнова');
    await shot('confirm');
    await page.getByRole('button', { name: 'Подтвердить бронирование' }).click();
    await expect(page.getByText('Результат операции пока неизвестен')).toBeVisible();
    await shot('recover');
    await page.getByRole('button', { name: 'Повторить ту же операцию' }).click();
    await expect(page.getByText('Бронь создана.', { exact: false })).toBeVisible();
    expect(writes).toHaveLength(2);
    expect(writes[0].key).toBeTruthy();
    expect(writes[1]).toEqual(writes[0]);
    expect(writes[0].body).toMatchObject({ confirmed: true, guests: 3, nightId: '18', tableId: '12' });
    await page.getByRole('button', { name: 'Назад', exact: true }).click();
    await page.getByRole('button', { name: 'Назад', exact: true }).click();
    await page.getByRole('button', { name: 'Мои бронирования', exact: true }).click();
    await expect(page.getByText('Анна Смирнова · стол 6')).toBeVisible();
    await shot('bookings');
    await page.getByRole('button', { name: 'Назад', exact: true }).click();
    await page.getByRole('button', { name: 'Приглашения', exact: true }).click();
    await expect(page.getByLabel('ФИО гостя')).toBeVisible();
    await shot('invitations');
    await page.getByRole('button', { name: 'Назад', exact: true }).click();
    await page.getByRole('button', { name: 'Календарь ночей' }).click();
    await slotButton.click();
    await page.getByRole('button', { name: /Стол 7/ }).click();
    await page.getByLabel('Имя гостя').fill('Ещё один гость');
    await page.getByRole('button', { name: 'Подтвердить бронирование' }).click();
    await expect(page.getByText('Результат операции пока неизвестен')).toBeVisible();
    bookingAllowed = false;
    await page.getByRole('button', { name: 'Повторить ту же операцию' }).click();
    await expect(page.getByRole('heading', { name: 'Календарь ночей' })).toBeVisible();
    await expect(page.getByText(/23:00/)).toBeVisible();
    await expect(slotButton).toHaveCount(0);
    await page.getByRole('button', { name: 'Назад', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Другие кабинеты' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Мои бронирования' })).toHaveCount(0);
    expect(writes).toHaveLength(4);
    expect(writes[2]).toEqual(writes[3]);
    expect(forbidden).toEqual([]);
  });
}

test.describe('promoter guest lists', () => {
  const root = '/api/client/clubs/1';
  const path = root + '/promoter/guest-lists';
  const permission = 'client.club.promoter.guest_lists';
  const night = { id: '19', date: '2026-12-12', start: '2026-12-12T20:00:00Z', end: '2026-12-13T04:00:00Z' };
  const newList = { id: '5', nightId: '19', title: 'Суббота · друзья клуба', date: night.date, editable: true, version: '1', entries: [] };

  for (const { width, theme } of [{ width: 320, theme: 'dark' }, { width: 390, theme: 'light' }] as const) {
    test(`promoter creates and reviews a mass list (${width}px, ${theme})`, async ({ page }, info) => {
      let created = false;
      let denied = false;
      let registration: { id?: string; link?: string; conditions?: string } = {};
      let details = newList as Omit<typeof newList, 'entries'> & {
        entries: { id: string; name: string; status: string; editable: boolean }[];
      };
      const commits: { key: string; body: unknown }[] = [];
      const screens = process.env.CLB_GUEST_LIST_SCREENS;
      const shot = async (screen: string) => {
        expect(await page.locator('body').evaluate((body) => body.scrollWidth)).toBeLessThanOrEqual(width);
        if (screens) await page.screenshot({ path: join(screens, `${info.project.name}-${width}-${theme}-${screen}.png`) });
      };

      await page.setViewportSize({ width, height: 844 });
      await page.route('**/api/**', (route) => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.pathname === '/api/platform/access') return route.fulfill({ status: 403 });
        if (url.pathname === '/api/client/context') return route.fulfill({ json: {
          clients: [{ id: '11', name: 'Группа клубов', clubs: [{ id: '1', name: 'Клуб на набережной' }] }],
        } });
        if (url.pathname === root + '/profile') return route.fulfill({ json: {
          id: '1', clientId: '11', name: 'Клуб на набережной', timezone: 'Europe/Moscow',
          businessRole: 'PROMOTER', permissions: ['client.club.read', ...(denied ? [] : [permission])],
        } });
        if (url.pathname === path && req.method() === 'GET') return route.fulfill({ json: {
          timezone: 'Europe/Moscow', nights: [night], lists: created ? [details] : [],
        } });
        if (url.pathname === path + '/5') return route.fulfill({ json: details });
        if (url.pathname === path + '/5/registration') {
          if (req.method() === 'POST') {
            const body = req.postDataJSON();
            registration = body.action === 'open' ? {
              id: '241401cc-e2e4-4f8d-9e54-e7557c4e0ed1',
              link: 'https://t.me/synthetic_bot?startapp=gc_1_s_' + '7'.repeat(32),
              conditions: body.conditions,
            } : {};
          }
          return route.fulfill({ json: registration });
        }
        if (url.pathname === path && req.method() === 'POST') {
          const body = req.postDataJSON();
          if (body.action === 'create') {
            created = true;
            return route.fulfill({ json: details });
          }
          commits.push({ key: req.headers()['idempotency-key'], body });
          if (commits.length === 1) {
            details = {
              ...newList, version: '2', entries: [
                { id: '4', name: 'Анна Смирнова', status: 'ARRIVED', editable: false },
                { id: '5', name: 'Анна Смирнова', status: 'ADDED', editable: true },
              ],
            };
            return route.abort('connectionreset');
          }
          return route.fulfill({ json: details });
        }
        return route.fulfill({ status: 404, json: { code: 'not_found' } });
      });
      await page.goto('/app?mode=cabinet#' + new URLSearchParams({
        tgWebAppData: 'fake-promoter-guest-lists', tgWebAppVersion: '7.10', tgWebAppPlatform: 'ios',
      }));
      await expect(page.getByRole('button', { name: 'Гостевые списки' })).toBeVisible();
      await telegramTheme(page, theme);
      await page.getByRole('button', { name: 'Гостевые списки' }).click();
      const nightSelect = page.getByRole('combobox', { name: 'Операционная ночь' });
      await expect(nightSelect.locator('option[value="19"]')).toHaveText('12.12 23:00–13.12 07:00');
      await nightSelect.selectOption('19');
      await expect(nightSelect).toHaveAccessibleDescription('12 дек., 23:00 — 13 дек., 07:00');
      await expect(page.getByText('12 дек., 23:00 — 13 дек., 07:00', { exact: true })).toBeVisible();
      await page.getByLabel('Название списка').fill(newList.title);
      await shot('create');
      await page.getByRole('button', { name: 'Создать список' }).click();
      await expect(page.getByRole('heading', { name: newList.title })).toBeVisible();
      await page.getByRole('button', { name: 'Вставить список ФИО' }).click();
      const input = page.getByRole('textbox', { name: 'По одному гостю на строку' });
      await input.fill('А'.repeat(5001));
      await page.getByRole('button', { name: 'Проверить список' }).click();
      await expect(page.getByText('Текст слишком длинный.', { exact: false })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Добавить выбранных' })).toBeDisabled();
      await expect(input).toHaveValue('А'.repeat(5001));
      await input.fill('Анна Смирнова\nАнна  Смирнова');
      await page.getByRole('button', { name: 'Проверить список' }).click();
      await expect(page.getByText('Возможное совпадение')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Добавить выбранных' })).toBeDisabled();
      expect(commits).toHaveLength(0);
      await page.getByLabel('Сохранить совпадающие имена отдельно').check();
      await page.getByRole('button', { name: 'Добавить выбранных' }).scrollIntoViewIfNeeded();
      await shot('preview');
      await page.getByRole('button', { name: 'Добавить выбранных' }).click();
      const outcome = page.getByText('Результат операции пока неизвестен');
      await expect(outcome).toBeVisible();
      await expect(outcome.locator('xpath=ancestor::div[@tabindex=-1]')).toBeFocused();
      await page.getByRole('button', { name: 'Повторить ту же операцию' }).click();
      await expect(page.getByText('Гости добавлены.')).toBeVisible();
      expect(commits).toHaveLength(2);
      expect(commits[1]).toEqual(commits[0]);
      expect(commits[0].body).toMatchObject({ names: ['Анна Смирнова', 'Анна Смирнова'], allowDuplicates: true });
      await expect(page.getByText('Пришёл', { exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Изменить Анна Смирнова' })).toHaveCount(1);
      const lookup = page.getByLabel('Найти гостя по имени или фамилии');
      await lookup.fill('Орлова');
      await expect(page.getByText('Такого имени в списке нет.')).toBeVisible();
      await lookup.fill('Смирнова Анна');
      await expect(page.locator('.promoter-guest')).toHaveCount(2);
      await lookup.clear();
      await shot('entries');
      await page.getByLabel('Условия входа').fill('Вход по имени после 23:00');
      await page.getByRole('button', { name: 'Создать ссылку' }).click();
      await expect(page.getByLabel('Ссылка для гостей')).toHaveValue(registration.link!);
      await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
        configurable: true, value: { writeText: async (value: string) => sessionStorage.setItem('copied-link', value) },
      }));
      await page.getByRole('button', { name: 'Скопировать ссылку' }).click();
      await expect(page.getByText('Ссылка скопирована.')).toBeVisible();
      expect(await page.evaluate(() => sessionStorage.getItem('copied-link'))).toBe(registration.link);
      const registrationScreen = process.env.CLB_REGISTRATION_SCREENS;
      if (registrationScreen) {
        await page.getByRole('heading', { name: 'Самостоятельная запись' }).scrollIntoViewIfNeeded();
        await page.screenshot({ path: join(registrationScreen, `${info.project.name}-${width}-${theme}-promoter.png`) });
      }
      page.once('dialog', (dialog) => dialog.accept());
      await page.getByRole('button', { name: 'Закрыть запись' }).click();
      await expect(page.getByRole('button', { name: 'Создать ссылку' })).toBeVisible();
      denied = true;
      await page.getByRole('button', { name: 'Назад', exact: true }).click();
      await page.getByRole('button', { name: 'Назад', exact: true }).click();
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await expect(page.getByRole('button', { name: 'Гостевые списки' })).toHaveCount(0);
    });
  }
});

test.describe('registration by promoter link', () => {
  const signupToken = '7'.repeat(32);
  const launch = 'gc_1_s_' + signupToken;
  const publicRoot = '/api/guest-list-registration/clubs/1';
  const fixtureNight = {
    id: '19', title: 'Суббота у воды', businessDate: '2026-12-12', timezone: 'Europe/Moscow',
    startsAt: '2026-12-12T20:00:00Z', endsAt: '2026-12-13T04:00:00Z', cutoffAt: '2026-12-13T03:00:00Z',
  };
  const invitation = {
    id: '0cd17021-23a5-4cbd-8f4c-fcf6a5231b95', name: 'Анна Иванова', club: 'Клуб на набережной',
    status: 'ACCEPTED', conditions: 'Вход по имени после 23:00', expiresAt: fixtureNight.endsAt,
    qr: 'gc-invite:3fc9342b-118a-4f27-b76d-d2931b31d7b3',
    night: { ...fixtureNight, date: fixtureNight.businessDate },
  };

  for (const { width, theme } of [{ width: 320, theme: 'dark' }, { width: 390, theme: 'light' }] as const) {
    test(`guest confirms through Telegram launch at ${width} px in ${theme}`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 850 });
      await page.clock.setFixedTime(new Date('2026-12-07T12:00:00Z'));
      await page.emulateMedia({ colorScheme: theme });
      const posterUrl = '/api/guest-cabinet/clubs/1/showcase/19/43afb3fe-56a1-4c03-8d43-cf7c77703592/full';
      const cover = await sampleCover(page);
      const initData = new URLSearchParams({ start_param: launch, hash: 'fixture' }).toString();
      const poster = { url: posterUrl, width: 320, height: 240, alt: 'Афиша вечеринки' };
      let confirms = 0;
      await page.route('**/api/**', (route) => {
        const req = route.request();
        const pathname = new URL(req.url()).pathname;
        if (pathname === '/api/guest-cabinet/entry') return route.fulfill({ json: { clubs: [{ id: '1', name: invitation.club }], canBrowseCatalogue: true } });
        if (pathname === '/api/guest-cabinet') return route.fulfill({ json: {
          clubId: '1', name: invitation.club, guestId: '22', guestName: 'Анна Иванова',
          timezone: fixtureNight.timezone, nights: [], bookings: [], holdMinutes: 10, retentionMinutes: 0,
        } });
        if (pathname === '/api/platform/access') return route.fulfill({ status: 403 });
        if (pathname === publicRoot + '/preview') {
          expect(req.postDataJSON()).toEqual({ token: signupToken });
          return route.fulfill({ json: { club: invitation.club, promoter: 'Мария Светлова', conditions: invitation.conditions,
            cutoff: '2026-12-12T21:30:00Z', until: fixtureNight.endsAt, registered: false, night: { ...fixtureNight, poster: { preview: poster, full: poster } },
          } });
        }
        if (pathname === posterUrl) return route.fulfill({ contentType: 'image/png', body: cover });
        if (pathname === publicRoot + '/confirm') {
          confirms++;
          expect(req.postDataJSON()).toEqual({ token: signupToken, name: invitation.name });
          return confirms === 1 ? route.abort('connectionreset') : route.fulfill({ json: invitation });
        }
        if (pathname === '/api/guest-cabinet-invitations/clubs/1')
          return route.fulfill({ json: { invitations: confirms > 0 ? [invitation] : [] } });
        return route.fulfill({ status: 404 });
      });
      await page.goto('/app?mode=cabinet#' + new URLSearchParams({
        tgWebAppData: initData, tgWebAppVersion: '7.10', tgWebAppPlatform: 'ios',
        tgWebAppStartParam: launch,
      }));
      await expect(page.getByRole('heading', { name: fixtureNight.title })).toBeVisible();
      await telegramTheme(page, theme, page.locator('.gc-shell'));
      await expect(page.getByText('Приглашает Мария Светлова')).toBeVisible();
      await expect(page.getByAltText(poster.alt)).toBeVisible();
      await expect(page.getByLabel('Имя и фамилия')).toHaveValue(invitation.name);
      await expect(page.getByRole('button', { name: 'Выбрать стол' })).toHaveCount(0);
      expect(confirms).toBe(0);
      const target = process.env.CLB_REGISTRATION_SCREENS;
      await page.evaluate(async () => { await document.fonts.ready; await Promise.all(Array.from(document.images, img => img.decode())); });
      await expect(page.getByText(/Вход по списку до/)).toBeVisible();
      if (target) await page.screenshot({path: join(target, info.project.name+'-'+width+'-preview.png')});
      if (target) await page.screenshot({ path: join(target, `${info.project.name}-${width}-${theme}-guest.png`), fullPage: true });
      const register = page.getByRole('button', { name: 'Записаться и получить приглашение' });
      await register.evaluate(el => el.scrollIntoView({block:'center',behavior:'instant'}));
      await expect.poll(()=>register.evaluate(el=>{
        const r = el.getBoundingClientRect();
        return r.top>=0 && r.bottom<=innerHeight && el.contains(document.elementFromPoint(r.left+r.width/2,r.bottom-3));
      })).toBe(true);
      if (target) await page.screenshot({path: join(target, info.project.name+'-'+width+'-lower.png')});
      await register.click();
      await expect(page.getByRole('alert')).toBeVisible();
      await register.click();
      await expect(page.getByText('Приглашение доступно в гостевом кабинете.')).toBeVisible();
      await expect(page.getByRole('heading',{name:'Вы в списке'})).toBeVisible();
      if (target) await page.screenshot({path: join(target, info.project.name+'-'+width+'-accepted.png')});
      const entryHint = page.getByText('На входе покажите QR-код или назовите имя из приглашения.');
      await expect(entryHint).toBeVisible();
      await page.getByRole('button', { name: 'Мои приглашения' }).click();
      await expect(page.getByText(invitation.name, { exact: false })).toBeVisible();
      await expect(entryHint).toBeVisible();
      await page.getByRole('button', { name: 'Показать QR для входа' }).click();
      await expect(page.locator('canvas')).toBeVisible();
      if (target) await page.screenshot({ path: join(target, `${info.project.name}-${width}-${theme}-invitation.png`), fullPage: true });
      expect(confirms).toBe(2);
    });
  }
});

test.describe('promoter outcome analytics', () => {
  const path = '/api/client/clubs/1/promoter/analytics';
  const metrics = {
    manual: 12, registrations: 8, personal: 4, arrivals: 15,
    bookings: { BOOKED: 2, CONFIRMED: 1, SEATED: 3, CANCELLED: 1, NO_SHOW: 1 },
  };
  const night = {
    id: '19', date: '2026-12-12', start: '2026-12-12T20:00:00Z', end: '2026-12-13T04:00:00Z',
    preliminary: true, metrics,
  };

  for (const { width, theme } of [{ width: 320, theme: 'dark' }, { width: 390, theme: 'light' }] as const) {
    test(`promoter reads results by operational period at ${width} px in ${theme}`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 850 });
      let attempts = 0;
      let denyMonth = true;
      await page.route('**/api/**', (route) => {
        const request = route.request();
        const url = new URL(request.url());
        switch (url.pathname) {
          case '/api/platform/access': return route.fulfill({ status: 403 });
          case '/api/client/context': return route.fulfill({ json: {
            clients: [{ id: '11', name: 'Группа клубов', clubs: [{ id: '1', name: 'Клуб на набережной' }] }],
          } });
          case '/api/client/clubs/1/profile': return route.fulfill({ json: {
            id: '1', clientId: '11', name: 'Клуб на набережной', timezone: 'Europe/Moscow',
            businessRole: 'PROMOTER', permissions: ['client.club.read', 'client.club.promoter.booking',
              'client.club.promoter.guest_lists'],
          } });
          case path: {
            const { period, from, to } = request.postDataJSON();
            const data = { timezone: 'Europe/Moscow', partial: false, from: null, to: null, totals: metrics, nights: [night] };
            expect(request.method()).toBe('POST');
            if (period === 'previous') return route.fulfill({ json: { ...data, totals: null, nights: [] } });
            if (period === 'week' && ++attempts === 1) return route.fulfill({ status: 503 });
            if (period === 'month' && denyMonth) return route.fulfill({ status: 404, json: { code: 'not_found' } });
            if (period === 'range') {
              expect(from).toBe('2026-12-01');
              expect(to).toBe('2026-12-07');
              return route.fulfill({ json: { ...data, from: '2026-12-01', to: '2026-12-07', partial: true,
                totals: null, nights: [{ ...night, metrics: null, preliminary: false }],
              } });
            }
            return route.fulfill({ json: data });
          }
          default: return route.fulfill({ status: 404 });
        }
      });
      await page.goto('/app?mode=cabinet#' + new URLSearchParams({
        tgWebAppData: 'fake-promoter-analytics', tgWebAppVersion: '7.10', tgWebAppPlatform: 'ios',
      }));
      const menu = page.getByRole('button', { name: 'Моя статистика' });
      await expect(menu).toBeVisible();
      await telegramTheme(page, theme);
      await menu.click();
      await expect(page.getByRole('heading', { name: 'Моя статистика' })).toBeVisible();
      const total = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Итого', exact: true }) });
      await expect(total.getByText('Приходы гостей')).toBeVisible();
      await expect(total.locator('div').filter({ has: page.getByText('Брони с посадкой', { exact: true }) })
        .filter({ has: page.getByText('3', { exact: true }) })).toBeVisible();
      await expect(page.getByText('Включает предварительные данные.')).toBeVisible();
      const folder = process.env.CLB_PROMOTER_ANALYTICS_SCREENS;
      const screenshot = async (name: string) => {
        expect(await page.locator('body').evaluate((body) => body.scrollWidth)).toBeLessThanOrEqual(width);
        if (folder) await page.screenshot({ path: join(folder, `${info.project.name}-${width}-${theme}-${name}.png`), fullPage: true });
      };
      await expect(total.getByText('Зачтённые посадки · нет данных')).toBeVisible();
      const method = page.locator('.prom-method');
      await expect(method).toBeVisible();
      expect(await method.evaluate(node => Boolean(
        node.compareDocumentPosition(document.querySelector('.promoter-analytics-night')!) & Node.DOCUMENT_POSITION_FOLLOWING,
      ))).toBe(true);
      await method.getByText('Как считаем').click();
      await expect(method).toContainText('Каждая посадка учитывается один раз');
      await method.getByText('Как считаем').click();
      await screenshot('summary');
      await page.getByText('12 декабря 2026 г.').click();
      const nightHours = page.getByText('12 дек., 23:00 — 13 дек., 07:00');
      await expect(nightHours).toBeVisible();
      await expect(page.locator('details[open] dl').getByText('Брони с посадкой', { exact: true })).toBeVisible();
      await nightHours.scrollIntoViewIfNeeded();
      await screenshot('night');
      const filter = page.getByLabel('Период');
      await filter.selectOption('previous');
      await expect(page.getByText('За выбранный период нет операционных ночей.')).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Итого' })).toHaveCount(0);
      await filter.selectOption('week');
      await expect(page.getByRole('heading', { name: 'Итого' })).toBeVisible();
      expect(attempts).toBe(2);
      await filter.selectOption('month');
      await expect(page.getByRole('alert')).toBeVisible();
      await expect(filter).toBeVisible();
      denyMonth = false;
      await page.getByRole('button', { name: 'Повторить' }).click();
      await expect(page.getByRole('heading', { name: 'Итого' })).toBeVisible();
      await filter.selectOption('range');
      await page.getByLabel('С даты').fill('2026-12-01');
      await page.getByLabel('По дату').fill('2026-12-07');
      const show = page.getByRole('button', { name: 'Показать' });
      expect(await contrast(show)).toBeGreaterThanOrEqual(4.5);
      await show.click();
      await expect(page.getByText('Данные по выбранным ночам недоступны.')).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Итого' })).toHaveCount(0);
      await screenshot('range');
      await page.getByRole('button', { name: 'Назад' }).click();
      await expect(menu).toBeVisible();
    });
  }
});

test('chat fallback opens only the current invitation QR', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-01T12:00:00Z'));
  let revoked = false;
  await page.route('**/api/**', (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === published + '/entry') return route.fulfill({ json: { clubs: [{ id: '1', name: club }] } });
    if (pathname === published) return route.fulfill({ json: {
      clubId: '1', name: club, guestId: '11', guestName: 'Анна', timezone: night.timezone,
      nights: [], bookings: [], holdMinutes: 5, supportReady: false,
    } });
    if (pathname === invites) return route.fulfill({
      json: { invitations: [revoked ? { ...invitation, status: 'REVOKED', qr: undefined } : invitation] },
    });
    return route.fulfill({ status: 403, json: { code: 'forbidden' } });
  });
  const launch = new URLSearchParams({
    tgWebAppData: 'fixture-chat-guest', tgWebAppVersion: '7.10', tgWebAppPlatform: 'ios',
  });
  const url = '/app?mode=guest-cabinet&club=1#invitations?' + launch;
  await page.goto(url);
  await page.getByRole('button', { name: 'Показать QR для входа' }).click();
  await expect(page.locator('canvas')).toBeVisible();

  revoked = true;
  await page.goto('about:blank');
  await page.goto(url);
  await expect(page.getByText('Отозвано', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Показать QR для входа' })).toHaveCount(0);
});

for (const variant of [{ width: 320, theme: 'dark' }, { width: 390, theme: 'light' }]) {
  test(`club news guest consent and deep links at ${variant.width}`, async ({ page }) => {
    await page.setViewportSize({ width: variant.width, height: 820 });
    await page.addInitScript((theme) => localStorage.setItem('clubs.guest.1.11.theme', theme), variant.theme);
    const news = '/api/guest-club-news/clubs/1';
    const album = '4f7d8b5a-7821-4501-bbfd-ad22d542428d';
    await page.addInitScript(() => {
      const original = Intl.DateTimeFormat.prototype.resolvedOptions;
      Intl.DateTimeFormat.prototype.resolvedOptions = function () {
        return { ...original.call(this), timeZone: 'America/Los_Angeles' };
      };
    });
    let stored = { version: '0', topics: [] as string[], quietStart: null, quietEnd: null };
    const event = { ...night, businessDate: night.date, cutoffAt: night.endsAt };
    let loseReply = false;
    await page.route('**/api/**', (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path === news) {
        if (req.method() === 'PUT') {
          const input = req.postDataJSON();
          const { quietMode, version, topics, quietStart, quietEnd } = input;
          const keys = topics.length ? ['quietEnd', 'quietMode', 'quietStart', 'topics', 'version'] :
            ['quietEnd', 'quietStart', 'topics', 'version'];
          expect(Object.keys(input).sort()).toEqual(keys);
          if (topics.length) expect(quietMode).toBe(quietStart == null ? 'NONE' : 'WINDOW');
          expect(version).toBe(stored.version);
          stored = { version: String(Number(version) + 1), topics, quietStart, quietEnd };
          if (loseReply) return route.abort();
        }
        return route.fulfill({ json: stored });
      }
      if (path === published) return route.fulfill({ json: {
        clubId: '1', name: club, guestId: '11', guestName: 'Анна', timezone: night.timezone,
        nights: [event], bookings: [], holdMinutes: 5, supportReady: false,
      } });
      if (path === published + '/entry') return route.fulfill({ json: { clubs: [{ id: '1', name: club }] } });
      if (path === published + '/clubs/1/nights/18') return route.fulfill({ json: { night: event, halls: [] } });
      if (path === published + '/clubs/1/photo-reports/' + album) return route.fulfill({ json: {
        report: { id: album, title: 'Альбом вечеринки', eventDate: night.date, photoCount: 1, published: true }, photos: [],
      } });
      if (path === music + '/22') return route.fulfill({ json: { ...track, hasAudio: false, hasCover: false } });
      return route.fulfill({ status: 404, json: { code: 'not_found' } });
    });
    const launch = (start?: string) => new URLSearchParams({
      tgWebAppData: start ? new URLSearchParams({ start_param: start, hash: 'fixture' }).toString() : 'synthetic',
      tgWebAppVersion: '7.10', tgWebAppPlatform: 'ios',
      ...(start ? { tgWebAppStartParam: start } : {}),
    });
    await page.goto('/app?mode=guest-cabinet&club=1#' + launch());
    await page.getByRole('button', { name: 'Профиль', exact: true }).click();
    await page.getByRole('button', { name: 'Новости клуба', exact: true }).click();
    await page.getByLabel('Мероприятия и афиши').check();
    const leave = page.waitForEvent('dialog');
    page.once('dialog', dialog => dialog.dismiss());
    await page.evaluate(() => {
      history.replaceState(history.state, '', '/app?startapp=gc_1_e_18');
      dispatchEvent(new Event('pageshow'));
    });
    expect((await leave).type()).toBe('confirm');
    const hashLeave = page.waitForEvent('dialog');
    page.once('dialog', dialog => dialog.dismiss());
    await page.evaluate(() => {
      location.hash = 'tgWebAppStartParam=wn_00000000-0000-4000-8000-000000000001';
    });
    expect((await hashLeave).type()).toBe('confirm');
    await expect(page.getByLabel('Мероприятия и афиши')).toBeChecked();
    await expect(page.getByRole('button', { name: 'Сохранить подписки' })).toBeDisabled();
    await expect(page.getByText('Тихие часы указаны по времени клуба')).toBeVisible();
    await expect(page.getByLabel('Часовой пояс', { exact: true })).toHaveCount(0);
    await expect(page.getByText(/по времени клуба · Europe\/Moscow/)).toBeVisible();
    await page.getByLabel('Тихие часы', { exact: true }).check();
    const end = page.getByLabel('До', { exact: true });
    await end.fill('23:00');
    await expect(page.getByText('Укажите разное время начала и окончания.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Сохранить подписки' })).toBeDisabled();
    await end.fill('09:00');
    await expect(page.getByText(/до следующего дня/)).toBeVisible();
    await page.getByRole('button', { name: 'Сохранить подписки' }).click();
    await expect(page.getByText('Подписки сохранены.')).toBeVisible();
    expect(stored.quietStart).toBe(1380);
    await expect(page.getByText('23:00–09:00')).toBeVisible();
    await page.getByRole('button', { name: 'К профилю' }).click();
    await page.getByRole('button', { name: 'Новости клуба', exact: true }).click();
    await expect(page.getByLabel('Мероприятия и афиши')).toBeChecked();
    await expect(page.getByText('23:00–09:00')).toBeVisible();
    expect(await page.locator('.gc-news-settings').evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    const capture = (label: string) => page.screenshot({ path: test.info().outputPath(label + '.png') });
    await page.evaluate(() => window.scrollTo(0, 0));
    await capture('topics');
    const unsubscribe = page.getByRole('button', { name: 'Отключить все новости клуба' });
    await unsubscribe.evaluate(node => node.scrollIntoView({ block: 'center' }));
    await expect(unsubscribe).toBeInViewport({ ratio: 1 });
    await unsubscribe.click({ trial: true });
    await capture('hours');
    await screenshot(page, 'news-guest-' + variant.theme);
    await page.getByRole('button', { name: 'Отключить все новости клуба' }).click();
    await expect(page.getByText('Новости клуба отключены.')).toBeVisible();
    await page.getByLabel('Музыкальные релизы').check();
    await page.getByLabel('Без тихих часов', { exact: true }).check();
    await page.getByRole('button', { name: 'Сохранить подписки' }).click();
    await expect(page.getByText('Подписки сохранены.')).toBeVisible();
    expect(stored.quietStart).toBeNull();
    await page.getByLabel('Новые фотоотчёты').check();
    await expect(page.getByText('Подписки сохранены.')).toHaveCount(0);
    loseReply = true;
    await page.getByRole('button', { name: 'Сохранить подписки' }).click();
    await expect(page.getByText(/Подтверждение сохранения не получено/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Сохранить подписки' })).toBeDisabled();
    await page.getByRole('button', { name: 'Обновить', exact: true }).click();
    await expect(page.getByLabel('Новые фотоотчёты')).toBeChecked();
    await expect(page.getByRole('button', { name: 'Сохранить подписки' })).toBeDisabled();
    expect(stored.version).toBe('4');

    for (const [start, title] of [[`gc_1_e_18`, 'Глубокий звук'], [`gc_1_r_${album}`, 'Альбом вечеринки'], ['gc_1_m_22', 'DJ Severn']]) {
      await page.goto('about:blank');
      await page.goto('/app?mode=cabinet#' + launch(start));
      await expect(page.getByText(title, { exact: true }).first()).toBeVisible();
      if (start === 'gc_1_e_18') await capture('event');
    }
  });
}

test('club news manager previews, confirms and reads delivery at 320 px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 840 });
  const credential = new URLSearchParams({
    user: JSON.stringify({ id: 880011, first_name: 'Ирина' }), auth_date: '1', hash: 'fixture',
  }).toString();
  const path = '/api/client/clubs/1/news';
  const id = 'efdf530d-4b61-44a9-888f-3792a97eec29';
  const profile = {
    id: '1', clientId: '7', clientName: 'Тестовое заведение', name: club, timezone: night.timezone,
    businessRole: 'CLUB_MANAGER', permissions: ['client.club.read', 'client.club.operations.read'], availableActions: [],
    guestLink: 'https://t.me/synthetic_bot?startapp=gc_1',
  };
  let confirmations = 0;
  let loseConfirmation = false;
  let audience = 0;
  let remaining = 900_000;
  const receipt = (sent: number) => ({ id, total: 3, statuses: {
    QUEUED: 3 - sent, SENDING: 0, SENT: sent, FAILED: 0, UNKNOWN: 0, SKIPPED: 0,
  } });
  await page.route('**/api/**', (route) => {
    const req = route.request();
    const pathname = new URL(req.url()).pathname;
    switch (pathname) {
      case '/api/client/clubs/1/profile': return route.fulfill({ json: profile });
      case '/api/client/clubs/1/operations': return route.fulfill({ json: { clubId: '1', clientId: '7', blocked: 'no_current_night' } });
      case path + '/EVENTS': return route.fulfill({ json: { items: [{ id: '18', title: '04.12.2026 23:00 · ' + night.title }] } });
      case path + '/preview':
        expect(req.postDataJSON()).toEqual({ topic: 'EVENTS', material: '18' });
        return route.fulfill({ json: { id, topic: 'EVENTS', club, text: club + '\nГлубокий звук\nНачало — 04.12.2026 23:00', audience,
          expiresAt: new Date(Date.now() + remaining).toISOString() } });
      case path + '/confirm':
        confirmations++;
        expect(req.postDataJSON()).toEqual({ id });
        if (loseConfirmation) return route.abort();
        return route.fulfill({ json: receipt(0) });
      case path + '/receipt/' + id: return route.fulfill({ json: receipt(2) });
      default: return route.fulfill({ status: 404, json: { code: 'not_found' } });
    }
  });
  const launch = new URLSearchParams({ tgWebAppData: credential, tgWebAppVersion: '7.10', tgWebAppPlatform: 'ios' });
  await page.goto('/app?mode=client&screen=management&resource=1#' + launch);
  await page.getByText('Оформление и контент', { exact: true }).click();
  await page.getByRole('button', { name: /Новости клуба/ }).click();
  await page.getByLabel('Опубликованный материал').selectOption('18');
  const preview = page.getByRole('button', { name: 'Предпросмотр' });
  const approval = page.getByLabel('Подтверждаю отправку уведомления');
  await preview.click();
  await expect(page.getByText('На эту тему пока никто не подписан.')).toBeVisible();
  await expect(approval).toBeDisabled();
  audience = 3;
  remaining = -1;
  await preview.click();
  await expect(page.getByText(/Предпросмотр устарел/)).toBeVisible();
  await expect(approval).toBeDisabled();
  remaining = 900_000;
  await preview.click();
  await expect(approval).toBeEnabled();
  await expect(page.getByText('Подписчиков на момент предпросмотра: 3')).toBeVisible();
  await expect(page.getByText(/Начало — 04\.12\.2026 23:00/)).toBeVisible();
  expect(confirmations).toBe(0);
  await screenshot(page, 'news-staff-preview');
  await approval.evaluate(node => node.scrollIntoView({ block: 'center' }));
  await page.screenshot({ path: test.info().outputPath('preview.png') });
  await approval.check();
  await page.getByRole('button', { name: 'Подтвердить постановку в очередь' }).click();
  await expect(page.getByText(/Ожидают: 3/)).toBeVisible();
  await page.getByRole('button', { name: 'Обновить статус доставки' }).click();
  await expect(page.getByText(/Принято Telegram: 2/)).toBeVisible();
  await page.getByText(/Принято Telegram: 2/).scrollIntoViewIfNeeded();
  await page.getByRole('button', { name: 'Обновить статус доставки' }).evaluate(node => node.scrollIntoView({ block: 'center' }));
  await page.screenshot({ path: test.info().outputPath('receipt.png') });
  await screenshot(page, 'news-manager-status');
  expect(confirmations).toBe(1);

  // An already confirmed campaign can still return its receipt after a lost response and expiry.
  loseConfirmation = true;
  await preview.click();
  await approval.check();
  await page.getByRole('button', { name: 'Подтвердить постановку в очередь' }).click();
  const retry = page.getByRole('button', { name: 'Повторить ту же операцию' });
  await expect(retry).toBeEnabled();
  await page.clock.setFixedTime(new Date(Date.now() + 901_000));
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'));
    history.replaceState(history.state, '', '/app?startapp=gc_1_e_18');
    dispatchEvent(new Event('pageshow'));
  });
  await expect(retry).toBeEnabled();
  await expect(page.getByText(/Предпросмотр устарел/)).toHaveCount(0);
  await expect(preview).toBeDisabled();
  loseConfirmation = false;
  await retry.click();
  await expect(page.getByText(/Ожидают: 3/)).toBeVisible();
  expect(confirmations).toBe(3);
});

for (const variant of [{ width: 320, theme: 'dark' }, { width: 390, theme: 'light' }]) {
  test(`music favourites persist after reopening at ${variant.width}`, async ({ page }) => {
    await page.setViewportSize({ width: variant.width, height: 820 });
    await page.addInitScript(theme => localStorage.setItem('clubs.guest.1.11.theme', theme), variant.theme);
    const saved = new Set<string>();
    const cover = await sampleCover(page);
    const audio = readFileSync(new URL('./fixtures/guest-program-silent.mp3', import.meta.url));
    await page.route('**/api/**', route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      const account = req.headers()['x-telegram-init-data'];
      const release = { ...track, favourite: saved.has(account) };
      if (path === published) return route.fulfill({ json: {
        clubId: '1', name: club, guestId: '11', guestName: 'Анна', timezone: night.timezone,
        nights: [], bookings: [], holdMinutes: 5, supportReady: false,
      } });
      if (path === published + '/entry') return route.fulfill({ json: { clubs: [{ id: '1', name: club }] } });
      if (path === music) return route.fulfill({ json: { items: [release], next: null } });
      if (path === music + '/favourites') return route.fulfill({
        json: { items: release.favourite ? [release] : [], next: null },
      });
      if (path === music + '/22/favourite') {
        expect(req.method()).toBe('PUT');
        const next = req.postDataJSON().saved;
        if (next) saved.add(account);
        else saved.delete(account);
        return route.fulfill({ json: { favourite: saved.has(account) } });
      }
      if (path === music + '/22/cover') return route.fulfill({ contentType: 'image/png', body: cover });
      if (path === music + '/22/audio') return route.fulfill({ contentType: 'audio/mpeg', body: audio });
      return route.fulfill({ status: 404, json: { code: 'not_found' } });
    });
    async function openMusic(account: string) {
      const launch = new URLSearchParams({ tgWebAppData: account, tgWebAppVersion: '7.10', tgWebAppPlatform: 'ios' });
      await page.goto('about:blank');
      await page.goto('/app?mode=guest-cabinet&club=1#' + launch);
      await page.getByRole('navigation', { name: 'Разделы гостевого кабинета' }).getByRole('button', { name: 'Музыка' }).click();
    }
    await openMusic('synthetic-original');
    await page.getByRole('button', { name: 'В избранное', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Убрать из избранного' })).toBeVisible();
    await openMusic('synthetic-alternate');
    await page.getByRole('button', { name: 'Избранное', exact: true }).click();
    await expect(page.getByText(/В избранном пока нет/)).toBeVisible();
    await openMusic('synthetic-original');
    await page.getByRole('button', { name: 'Избранное', exact: true }).click();
    await page.getByRole('button', { name: 'Слушать' }).click();
    await expect(page.locator('audio')).toBeVisible();
    expect(await page.locator('.gc-music').evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    await screenshot(page, 'music-favourites-' + variant.theme);
    await page.getByRole('button', { name: 'Убрать из избранного' }).click();
    await expect(page.getByText(/В избранном пока нет/)).toBeVisible();
  });
}

test('music manager opens a revision-bound news preview and returns to the release', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 820 });
  const credential = new URLSearchParams({
    user: JSON.stringify({ id: 880011, first_name: 'Ирина' }), auth_date: '1', hash: 'fixture',
  }).toString();
  const news = '/api/client/clubs/1/news';
  const profile = {
    id: '1', clientId: '7', clientName: club, name: club, timezone: night.timezone,
    businessRole: 'CLUB_MANAGER', permissions: ['client.club.read', 'client.club.operations.read'],
    guestProgramPermissions: ['music.publish'], availableActions: [], guestLink: 'https://t.me/synthetic_bot?startapp=gc_1',
  };
  let previewCount = 0;
  let staffReads = 0;
  await page.route('**/api/**', route => {
    const req = route.request();
    switch (new URL(req.url()).pathname) {
      case '/api/client/clubs/1/profile': return route.fulfill({ json: profile });
      case '/api/client/clubs/1/operations': return route.fulfill({ json: { clubId: '1', clientId: '7', blocked: 'no_current_night' } });
      case music + '/staff':
        staffReads++;
        return route.fulfill({ json: {
          publish: true, upload: false, nights: [], catalogue: { items: [{ ...track, hasCover: false }], next: null },
        } });
      case news + '/MUSIC': return route.fulfill({ json: { items: [{ id: '22', title: track.title }] } });
      case news + '/preview':
        previewCount++;
        expect(req.postDataJSON()).toEqual({ topic: 'MUSIC', material: '22', expectedMusicRevision: '1' });
        return route.fulfill({ json: {
          id: 'efdf530d-4b61-44a9-888f-3792a97eec29', topic: 'MUSIC', club, text: track.title, audience: 3,
          expiresAt: new Date(Date.now() + 900_000).toISOString(),
        } });
      case news + '/confirm': throw new Error('Opening a release preview must not confirm delivery');
      default: return route.fulfill({ status: 404, json: { code: 'not_found' } });
    }
  });
  const launch = new URLSearchParams({ tgWebAppData: credential, tgWebAppVersion: '7.10', tgWebAppPlatform: 'ios' });
  await page.goto('/app?mode=client&screen=management&resource=1#' + launch);
  await openClubMusic(page);
  const entry = page.getByRole('button', { name: 'К предпросмотру новости' });
  await entry.click();
  await expect(page.getByLabel('Тема')).toHaveValue('MUSIC');
  await expect(page.getByLabel('Опубликованный материал')).toHaveValue('22');
  expect(previewCount).toBe(0);
  await page.getByRole('button', { name: 'Предпросмотр', exact: true }).click();
  await expect(page.getByText(/Подписчиков на момент предпросмотра: 3/)).toBeVisible();
  await screenshot(page, 'music-staff-news-preview');
  await page.evaluate(() => {
    const bridge = (window as unknown as { Telegram: { WebView: { receiveEvent: (name: string, value: object) => void } } }).Telegram.WebView;
    bridge.receiveEvent('back_button_pressed', {});
  });
  await expect(entry).toBeFocused();
  expect(previewCount).toBe(1);
  expect(staffReads).toBe(1);
});

async function playlistBack(page: Page) {
  await page.evaluate(() => {
    const bridge = (window as unknown as {
      Telegram: { WebView: { receiveEvent: (name: string, value: object) => void } };
    }).Telegram.WebView;
    bridge.receiveEvent('back_button_pressed', {});
  });
}

for (const variant of [{ width: 320, theme: 'dark' }, { width: 390, theme: 'light' }]) {
  test(`guest playlists honour live availability at ${variant.width}`, async ({ page }) => {
    await page.setViewportSize({ width: variant.width, height: 820 });
    await page.addInitScript(theme => localStorage.setItem('clubs.guest.1.11.theme', theme), variant.theme);
    const record = { ...track, hasCover: false, favourite: true };
    const list = { id: '64', title: 'До рассвета', description: 'Сеты с ночной сцены' };
    const audio = readFileSync(new URL('./fixtures/guest-program-silent.mp3', import.meta.url));
    let active = true;
    await page.route('**/api/**', route => {
      switch (new URL(route.request().url()).pathname) {
        case published: return route.fulfill({ json: {
          clubId: '1', name: club, guestId: '11', guestName: 'Анна', timezone: night.timezone,
          nights: [], bookings: [], holdMinutes: 5, supportReady: false,
        } });
        case published + '/entry': return route.fulfill({ json: { clubs: [{ id: '1', name: club }] } });
        case music:
        case music + '/favourites': return route.fulfill({ json: { items: [record], next: null } });
        case music + '/playlists': return route.fulfill({ json: { items: [list], next: null } });
        case music + '/playlists/64': return route.fulfill({ json: { ...list, items: active ? [record] : [] } });
        case music + '/22/audio': return active ? route.fulfill({ contentType: 'audio/mpeg', body: audio })
          : route.fulfill({ status: 404 });
        default: return route.fulfill({ status: 404, json: { code: 'not_found' } });
      }
    });
    const launch = new URLSearchParams({ tgWebAppData: 'synthetic', tgWebAppVersion: '7.10', tgWebAppPlatform: 'ios' });
    await page.goto('/app?mode=guest-cabinet&club=1#' + launch);
    await page.getByRole('navigation', { name: 'Разделы гостевого кабинета' }).getByRole('button', { name: 'Музыка' }).click();
    await page.getByRole('button', { name: 'Подборки', exact: true }).click();
    const open = page.getByRole('button', { name: /Открыть подборку «До рассвета»/ });
    await open.click();
    await page.getByRole('button', { name: 'Слушать' }).click();
    await expect(page.locator('audio')).toBeVisible();
    expect(await page.locator('.gc-music').evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    await screenshot(page, 'playlist-guest-' + variant.theme);
    await playlistBack(page);
    await open.click();
    await expect(page.getByRole('button', { name: 'Слушать' })).toBeVisible();
    active = false;
    await page.getByRole('button', { name: 'Слушать' }).click();
    await expect(page.getByText(/Не удалось воспроизвести запись/)).toBeVisible();
    await playlistBack(page);
    await open.click();
    await expect(page.getByText('В подборке больше нет доступных записей.')).toBeVisible();
    await playlistBack(page);
    await expect(open).toBeVisible();
    await playlistBack(page);
    await page.getByRole('button', { name: 'Избранное', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Убрать из избранного' })).toBeVisible();
  });
}

test('manager playlists save, reorder, publish and return at 320 px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 820 });
  const auth = new URLSearchParams({
    user: JSON.stringify({ id: 880011, first_name: 'Ирина' }), auth_date: '1', hash: 'fixture',
  }).toString();
  const staff = '/api/client/clubs/1/music-playlists';
  const profile = {
    id: '1', clientId: '7', clientName: club, name: club, timezone: night.timezone, businessRole: 'CLUB_MANAGER',
    permissions: ['client.club.read', 'client.club.operations.read'], guestProgramPermissions: ['music.publish', 'music.playlists.prepare', 'music.playlists.publish'],
    availableActions: [], guestLink: 'https://t.me/synthetic_bot?startapp=gc_1',
  };
  const records = [{ ...track, hasCover: false }, { ...track, id: '23', title: 'Утренний сет', hasCover: false }];
  let saved: { id: string; title: string; description: string; releaseIds: string[]; revision: string; publishedRevision: string | null } | undefined;
  const details = () => ({ ...saved, items: (saved?.releaseIds ?? []).map(id => records.find(release => release.id === id)) });
  await page.route('**/api/**', route => {
    const req = route.request();
    switch (new URL(req.url()).pathname) {
      case '/api/client/clubs/1/profile': return route.fulfill({ json: profile });
      case '/api/client/clubs/1/operations': return route.fulfill({ json: { clubId: '1', clientId: '7', blocked: 'no_current_night' } });
      case music + '/staff': return route.fulfill({ json: { publish: true, upload: false, nights: [], catalogue: { items: records, next: null } } });
      case staff:
        if (req.method() === 'POST') {
          expect(req.headers()['idempotency-key']).toBeTruthy();
          expect(req.postDataJSON().releaseIds).toEqual(['22', '23']);
          saved = { ...req.postDataJSON(), id: '64', revision: '1', publishedRevision: null };
          return route.fulfill({ json: details() });
        }
        return route.fulfill({ json: { items: saved ? [saved] : [], next: null } });
      case staff + '/releases': return route.fulfill({ json: { items: records, next: null } });
      case staff + '/64':
        if (req.method() === 'PUT') {
          expect(req.postDataJSON()).toMatchObject({ revision: '1', releaseIds: ['23', '22'] });
          saved = { ...saved!, ...req.postDataJSON(), revision: '2' };
        }
        return route.fulfill({ json: details() });
      case staff + '/64/publication':
        expect(req.postDataJSON()).toEqual({ revision: '2', publish: true });
        saved = { ...saved!, revision: '3', publishedRevision: '3' };
        return route.fulfill({ json: details() });
      default: return route.fulfill({ status: 404, json: { code: 'not_found' } });
    }
  });
  const launch = new URLSearchParams({ tgWebAppData: auth, tgWebAppVersion: '7.10', tgWebAppPlatform: 'ios' });
  await page.goto('/app?mode=client&screen=management&resource=1#' + launch);
  await openClubMusic(page);
  await page.getByRole('button', { name: 'Подборки клуба' }).click();
  await page.getByRole('button', { name: 'Создать подборку' }).click();
  await page.getByLabel('Название').fill('До рассвета');
  for (const id of ['22', '23']) {
    await page.getByLabel('Опубликованный релиз').selectOption(id);
    await page.getByRole('button', { name: 'Добавить в подборку' }).click();
  }
  await page.getByRole('button', { name: 'Сохранить черновик' }).click();
  await page.getByRole('button', { name: 'Утренний сет выше' }).click();
  await expect(page.getByRole('button', { name: 'Опубликовать сохранённую версию' })).toBeDisabled();
  await page.getByRole('button', { name: 'Сохранить черновик' }).click();
  await page.getByRole('button', { name: 'Опубликовать сохранённую версию' }).click();
  await expect(page.getByRole('button', { name: 'Снять с публикации' })).toBeVisible();
  await screenshot(page, 'playlist-staff-editor');
  await playlistBack(page);
  await expect(page.getByRole('button', { name: 'До рассвета' })).toBeVisible();
  await playlistBack(page);
  await expect(page.getByRole('button', { name: 'Подборки клуба' })).toBeVisible();
});

test('manager permissions confirm individual and all listed access at 320 px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  const path = '/api/client/clubs/1/managers';
  const photo = 'photo.reports.prepare';
  const playlists = 'music.playlists.publish';
  const enabled = new Set<string>();
  let revision = 1;
  await page.route('**/api/**', (route) => {
    const req = route.request();
    if (new URL(req.url()).pathname !== path) return route.fulfill({ status: 404 });
    if (req.method() === 'POST') {
      const body = req.postDataJSON();
      expect(body).toMatchObject({
        action: 'access_set', assignmentId: '100', expectedAssignmentVersion: '1',
        expectedVersion: String(revision), confirmed: true,
        changes: [{ permission: revision === 1 ? photo : playlists, enabled: true }],
      });
      enabled.add(body.changes[0].permission);
      revision += 1;
    }
    return route.fulfill({ json: {
      clubId: '1', clientId: '11', name: club, canWrite: true, roles: ['FLOOR_MANAGER'],
      version: String(revision), invitations: [], assignments: [{
        id: '100', recipientLabel: 'Менеджер клуба', role: 'FLOOR_MANAGER', version: '1', canRevoke: true,
        accessOptions: [photo, playlists].map(permission => ({ permission, enabled: enabled.has(permission) })),
        delegations: [...enabled].map((permission, index) => ({ id: String(index + 400), version: '1', permission })),
      }],
    } });
  });
  await page.goto('/app?mode=client&screen=managers&resource=1#tgWebAppData=synthetic-team&tgWebAppVersion=7.10&tgWebAppPlatform=ios');
  await page.getByRole('region', { name: 'Действующие сотрудники' }).getByRole('button', { name: /Менеджер клуба/ }).click();
  const access = page.getByRole('group', { name: 'Доступы', exact: true });
  const media = access.getByRole('checkbox', { name: /Готовить фотоотчёты/ });
  const musicRelease = access.getByRole('checkbox', { name: /Публиковать и скрывать подборки/ });
  await expect(media).not.toBeChecked();
  await media.check();
  await access.getByRole('button', { name: 'Проверить изменения' }).click();
  await expect(access.getByRole('listitem')).toHaveCount(1);
  await screenshot(page, 'permissions-confirm-320');
  await access.getByRole('button', { name: 'Подтвердить доступы' }).click();
  await expect(media).toBeChecked();
  await expect(musicRelease).not.toBeChecked();
  await access.getByRole('button', { name: 'Выбрать все доступные' }).click();
  await access.getByRole('button', { name: 'Проверить изменения' }).click();
  await expect(access.getByRole('listitem')).toHaveCount(2);
  await access.getByRole('button', { name: 'Подтвердить доступы' }).click();
  await expect(musicRelease).toBeChecked();
  expect(revision).toBe(3);
  await screenshot(page, 'permissions-applied-320');
});

test('delegated playlist preparation has an independent entrance at 320 px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  const profile = {
    id: '1', clientId: '7', clientName: club, name: club, timezone: night.timezone, businessRole: 'FLOOR_MANAGER',
    permissions: ['client.club.read', 'client.club.operations.read'],
    guestProgramPermissions: ['music.playlists.prepare'], availableActions: [], staffTaskPendingCount: 1,
  };
  const staff = '/api/client/clubs/1/music-playlists';
  const profilePath = '/api/client/clubs/1/profile';
  let publicationAttempts = 0;
  await page.route('**/api/**', (route) => {
    switch (new URL(route.request().url()).pathname) {
      case profilePath: return route.fulfill({ json: profile });
      case '/api/client/clubs/1/operations': return route.fulfill({ json: { clubId: '1', clientId: '7', blocked: 'no_current_night' } });
      case staff: return route.fulfill({ json: { items: [{ id: '64', title: 'До рассвета', revision: '1', publishedRevision: null }], next: null } });
      case staff + '/64': return route.fulfill({ json: {
        id: '64', title: 'До рассвета', description: '', revision: '1', publishedRevision: null,
        releaseIds: ['22'], items: [track],
      } });
      case staff + '/64/publication':
        // Model revocation at the write boundary, after any foreground profile refreshes.
        publicationAttempts++;
        profile.guestProgramPermissions = [];
        return route.fulfill({ status: 404, json: { code: 'not_found' } });
      case staff + '/releases': return route.fulfill({ json: { items: [track], next: null } });
      default: return route.fulfill({ status: 404, json: { code: 'not_found' } });
    }
  });
  const auth = new URLSearchParams({ user: JSON.stringify({ id: 880011 }), auth_date: '1', hash: 'fixture' }).toString();
  const launch = new URLSearchParams({ tgWebAppData: auth, tgWebAppVersion: '7.10', tgWebAppPlatform: 'ios' });
  await page.goto('/app?mode=client&screen=management&resource=1#' + launch);
  await expect(page.getByRole('button', { name: 'Музыка', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Подборки клуба' }).click();
  await page.getByRole('button', { name: 'До рассвета' }).click();
  await expect(page.getByRole('button', { name: 'Сохранить черновик' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Опубликовать/ })).toHaveCount(0);
  await screenshot(page, 'permissions-playlist-prepare-320');
  await playlistBack(page);
  await expect(page.getByRole('button', { name: 'До рассвета' })).toBeVisible();
  await page.getByRole('button', { name: 'До рассвета' }).click();

  const refreshProfile = async (permissions: string[]) => {
    profile.guestProgramPermissions = permissions;
    await page.evaluate(() => {
      window.dispatchEvent(new Event('blur'));
      window.dispatchEvent(new Event('client-session-resumed'));
    });
  };
  const publishing = ['music.playlists.prepare', 'music.playlists.publish'];
  const publish = page.getByRole('button', { name: 'Опубликовать сохранённую версию', exact: true });
  await refreshProfile(publishing);
  await expect(publish).toBeEnabled();
  await refreshProfile([]);
  await expect(page.getByRole('button', { name: /Поручения/ })).toBeVisible();
  await expect(publish).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Сохранить черновик' })).toHaveCount(0);
  expect(publicationAttempts).toBe(0);

  await refreshProfile(publishing);
  await page.getByRole('button', { name: 'Подборки клуба' }).click();
  await page.getByRole('button', { name: 'До рассвета' }).click();
  await expect(publish).toBeEnabled();
  const [denied] = await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === staff + '/64/publication'),
    publish.click(),
  ]);
  expect(denied.status()).toBe(404);
  expect(denied.request().method()).toBe('POST');
  expect(publicationAttempts).toBe(1);
  await expect(page.getByRole('button', { name: 'Подборки клуба', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Сохранить черновик' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Поручения/ })).toBeVisible();
});

test('delegated photo publisher opens a saved album without editing actions', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  const profile = {
    id: '1', clientId: '7', clientName: club, name: club, timezone: night.timezone, businessRole: 'FLOOR_MANAGER',
    permissions: ['client.club.read', 'client.club.operations.read'],
    guestProgramPermissions: ['photo.reports.publish'], availableActions: [],
  };
  const id = 'def8ed13-23a3-4878-8796-ae2fb5906d5a';
  const photo = 'bcf8ed13-23a3-4878-8796-ae2fb5906d5a';
  const staff = '/api/client/clubs/1/photo-reports';
  const draft = { title: 'Ночь на набережной', eventDate: '2026-11-28', photos: [photo], cover: photo };
  const report = { id, title: draft.title, eventDate: draft.eventDate, published: false, cover: null, count: 1 };
  const quota = { clubBytes: 1024, clubLimit: 65536, albumCount: 1, albumLimit: 24, photoLimit: 40 };
  const cover = await sampleCover(page);
  await page.route('**/api/**', (route) => {
    const pathname = new URL(route.request().url()).pathname;
    switch (pathname) {
      case '/api/client/clubs/1/profile': return route.fulfill({ json: profile });
      case '/api/client/clubs/1/operations': return route.fulfill({ json: { clubId: '1', clientId: '7', blocked: 'no_current_night' } });
      case staff: return route.fulfill({ json: { items: [report], quota } });
      case staff + '/' + id: return route.fulfill({ json: {
        report, draft, quota, version: '2', hasUnpublishedEdits: false,
        assets: { [photo]: { preview: { path: staff + '/' + id + '/assets/' + photo + '/preview' } } },
      } });
      case staff + '/' + id + '/assets/' + photo + '/preview': return route.fulfill({ contentType: 'image/png', body: cover });
      default: return route.fulfill({ status: 404, json: { code: 'not_found' } });
    }
  });
  const auth = new URLSearchParams({ user: JSON.stringify({ id: 880011 }), auth_date: '1', hash: 'fixture' }).toString();
  const launch = new URLSearchParams({ tgWebAppData: auth, tgWebAppVersion: '7.10', tgWebAppPlatform: 'ios' });
  await page.goto('/app?mode=client&screen=management&resource=1#' + launch);
  await page.getByRole('button', { name: /Фотоотчёты/ }).click();
  await expect(page.getByRole('button', { name: 'Создать фотоотчёт' })).toHaveCount(0);
  await page.getByRole('button', { name: /Ночь на набережной/ }).click();
  await expect(page.getByRole('button', { name: 'Опубликовать', exact: true })).toBeEnabled();
  await expect(page.getByLabel('Загрузить фотографии')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Сохранить черновик' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Убрать фото 1' })).toHaveCount(0);
  await screenshot(page, 'permissions-photo-publish-320');
  await playlistBack(page);
  await expect(page.getByRole('button', { name: /Ночь на набережной/ })).toBeVisible();
});

test.describe('music upload from the packaged Mini App', () => {
  test.use({ deviceScaleFactor: 2 });
  for (const width of [320, 390, 430]) for (const theme of ['light', 'dark'] as const) {
    test(`new DJ set at ${width} in ${theme}`, async ({ page, baseURL }, info) => {
      const height = width === 320 ? 690 : width === 390 ? 844 : 900;
      await page.setViewportSize({ width, height });
      let credential = new URLSearchParams({
        user: JSON.stringify({ id: 880011, first_name: 'Ирина' }), auth_date: '1', hash: 'fixture',
      }).toString();
      const profile = {
        id: '1', clientId: '7', clientName: club, name: club, timezone: night.timezone,
        businessRole: 'CLUB_MANAGER', permissions: ['client.club.read', 'client.club.operations.read'],
        guestProgramPermissions: ['music.upload', 'music.publish', 'music.playlists.prepare'], availableActions: [],
      };
      let release = { ...track, published: false, hasCover: false, hasAudio: false };
      const reopen = width === 320 && theme === 'light';
      let creates = 0;
      let creationKey: string | string[] | undefined;
      let coverAttempts = 0;
      let nightAvailable = true;
      const writes: string[] = [];
      const staff = music + '/staff';
      const sample = readFileSync(new URL('./fixtures/guest-program-silent.mp3', import.meta.url));
      const png = await sampleCover(page);
      const server = await musicUploadServer(baseURL!, (req, res, { pathname, searchParams }, bytes) => {
        const json = (value: unknown) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value));
        if (pathname === '/api/client/clubs/1/profile') return json(profile);
        if (pathname === '/api/client/clubs/1/operations') return json({ clubId: '1', clientId: '7', blocked: 'no_current_night' });
        if (!pathname.startsWith(staff)) return res.writeHead(404).end('{}');
        expect(req.headers['x-telegram-init-data']).toBe(credential);
        if (req.method === 'GET') {
          if (pathname === staff) return json({
            upload: true, publish: true, catalogue: { items: creates ? [release] : [], next: null }, nights: nightAvailable ? [night] : [],
          });
          if (pathname === staff + '/22/cover') return res.writeHead(200, { 'content-type': 'image/png' }).end(png);
          if (pathname === staff + '/22/audio') return res.writeHead(200, { 'content-type': 'audio/mpeg' }).end(sample);
          return res.writeHead(404).end();
        }
        expect(req.method).toBe('POST');
        writes.push(pathname.slice(staff.length) || 'create');
        if (pathname === staff) {
          const key = req.headers['idempotency-key'];
          expect(key).toBeTruthy();
          expect(JSON.parse(bytes.toString())).toEqual({ title: track.title, artist: track.artist, type: 'SET', nightId: night.id });
          if (!creationKey) {
            creationKey = key;
            creates++;
            if (reopen) {
              res.writeHead(200, { 'content-length': 32, 'content-type': 'application/json' });
              res.write('{', () => res.destroy());
              return;
            }
          } else {
            expect(key).toBe(creationKey);
          }
        } else if (pathname === staff + '/22/publication') {
          expect(JSON.parse(bytes.toString())).toEqual({ revision: release.revision, publish: !release.published, rightsConfirmed: !release.published });
          release = { ...release, published: !release.published, revision: String(Number(release.revision) + 1) };
        } else {
          expect(req.headers['content-type']).toContain('multipart/form-data');
          expect(searchParams.get('revision')).toBe(release.revision);
          if (pathname.endsWith('/audio')) {
            expect(bytes.includes(sample)).toBe(true);
            release = { ...release, revision: '2', hasAudio: true };
          } else {
            expect(pathname).toBe(staff + '/22/cover');
            expect(bytes.includes(png)).toBe(true);
            // Interrupt a response in progress. Dropping an idle keep-alive socket
            // before headers lets Chromium transparently retry the connection.
            if (++coverAttempts === 1) {
              res.writeHead(200, { 'content-length': 32, 'content-type': 'application/json' });
              res.write('{', () => res.destroy());
              return;
            }
            release = { ...release, revision: '3', hasCover: true };
          }
        }
        json(release);
      });
      const capture = async (label: string) => {
        await page.evaluate(async () => {
          await document.fonts.ready;
          await Promise.all(Array.from(document.querySelectorAll<HTMLImageElement>('.gc-music-staff img'), img => img.decode()));
        });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        expect(await page.locator('.gc-music-staff').evaluate(n => n.scrollWidth <= n.clientWidth)).toBe(true);
        const folder = process.env.CLB_MUSIC_SCREENSHOTS;
        if (folder) await page.screenshot({ path: join(folder, [info.project.name, width, theme, label].join('-') + '.png') });
      };
      try {
        const entry = new URLSearchParams({ tgWebAppData: credential, tgWebAppVersion: '7.10', tgWebAppPlatform: 'ios' });
        await page.goto(server.origin + '/app?mode=client&screen=management&resource=1#' + entry);
        await telegramTheme(page, theme);
        await openClubMusic(page);
        await page.getByRole('button', { name: 'Добавить трек или DJ-сет' }).click();
        const audio = page.getByLabel('Выбрать аудиофайл');
        const cover = page.getByLabel('Добавить обложку');
        const save = page.getByRole('button', { name: 'Сохранить черновик' });
        await expect(audio).toBeInViewport();
        await expect(cover).toBeInViewport();
        await expect(page.getByText(/50 МиБ/)).toBeVisible();
        await expect(page.getByText(/5 МиБ/)).toBeVisible();
        if (width >= 390) await expect(save).toBeInViewport({ ratio: 1 });
        await capture('01-start');
        await page.getByRole('button', { name: 'DJ-сет' }).click();
        const choice = page.waitForEvent('filechooser');
        await audio.click();
        await (await choice).setFiles({ name: 'DJ Severn - Глубокий звук.mp3', mimeType: 'audio/mpeg', buffer: sample });
        await cover.setInputFiles({ name: 'Винил.png', mimeType: 'image/png', buffer: png });
        await expect(page.getByText('Винил.png', { exact: true })).toBeVisible();
        if (width === 390) {
          await cover.setInputFiles({ name: 'Broken.png', mimeType: 'image/png', buffer: Buffer.from('not a PNG') });
          await expect(page.getByRole('alert')).toContainText('Осталась прежняя обложка');
          await expect(page.getByText('Винил.png', { exact: true })).toBeVisible();
          await save.scrollIntoViewIfNeeded();
          await capture('08-unreadable');
          expect(writes).toEqual([]);
        }
        await expect(page.getByLabel('Название')).toHaveValue(track.title);
        await page.getByLabel('Клубная ночь').selectOption(night.id);
        await audio.evaluate(node => {
          const f = new File(['x'], 'Сет.mp3', { type: 'audio/mpeg' });
          Object.defineProperty(f, 'size', { value: 144000000 });
          Object.defineProperty(node, 'files', { configurable: true, value: [f] });
          node.dispatchEvent(new Event('change', { bubbles: true }));
          Reflect.deleteProperty(node, 'files');
        });
        await expect(page.getByRole('alert')).toContainText('50 МиБ');
        await expect(page.getByText('DJ Severn - Глубокий звук.mp3')).toBeVisible();
        await save.scrollIntoViewIfNeeded();
        await capture('02-limit');
        await cover.setInputFiles({ name: 'Винил.png', mimeType: 'image/png', buffer: png });
        await save.scrollIntoViewIfNeeded();
        await save.click({ trial: true });
        await capture('03-ready');
        if (width === 390) {
          // Simulate returning to a cancelled night and a temporarily full WebView.
          nightAvailable = false;
          await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
          await expect(page.getByRole('alert')).toContainText('Ночь больше недоступна');
          await expect(save).toBeDisabled();
          await save.scrollIntoViewIfNeeded();
          await capture('09-night');
          await page.getByLabel('Клубная ночь').selectOption('');
          nightAvailable = true;
          await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
          await page.getByLabel('Клубная ночь').selectOption(night.id);
          await page.evaluate(() => {
            const original = Storage.prototype.setItem;
            Storage.prototype.setItem = function (key, value) {
              if (!key.startsWith('nc.music.pending.')) return original.call(this, key, value);
              Storage.prototype.setItem = original;
              throw new DOMException('Full', 'QuotaExceededError');
            };
          });
          await save.click();
          await expect(page.getByRole('alert')).toContainText('Запрос не отправлен');
          await expect(page.getByLabel('Название')).toHaveValue(track.title);
          await expect(page.getByText('Винил.png', { exact: true })).toBeVisible();
          await save.scrollIntoViewIfNeeded();
          await capture('10-storage');
        }
        expect(writes).toEqual([]);
        await save.click();
        if (reopen) {
          await expect(page.getByText(/Сохранение не подтверждено/)).toBeVisible();
          // Plain reload has no launch data. A new launch supplies a fresh Telegram session.
          await page.reload();
          await expect(page.getByText('Нужна авторизация в Telegram')).toBeVisible();
          await page.goto('about:blank');
          credential = credential.replace('auth_date=1', 'auth_date=2');
          entry.set('tgWebAppData', credential);
          await page.goto(server.origin + '/app?mode=client&screen=management&resource=1#' + entry);
          await telegramTheme(page, theme);
          await openClubMusic(page);
          await expect(page.getByText('Черновик', { exact: true })).toBeVisible();
          expect(writes).toEqual(['create']);
          await page.getByRole('button', { name: 'Добавить трек или DJ-сет' }).click();
          await page.getByRole('button', { name: 'DJ-сет' }).click();
          await audio.setInputFiles({ name: 'DJ Severn - Глубокий звук.mp3', mimeType: 'audio/mpeg', buffer: sample });
          await cover.setInputFiles({ name: 'Винил.png', mimeType: 'image/png', buffer: png });
          await page.getByLabel('Клубная ночь').selectOption(night.id);
          await save.click();
        }
        const retry = page.getByRole('button', { name: 'Повторить загрузку обложки' });
        await expect(retry).toBeEnabled();
        await retry.scrollIntoViewIfNeeded();
        await expect(page.getByText('Сохранено', { exact: true })).toBeVisible();
        await capture('04-retry');
        await retry.click();
        await expect(page.getByText('Черновик сохранён в медиатеке.')).toBeVisible();
        await expect(page.locator('img.gc-music-cover')).toBeVisible();
        expect(writes).toEqual([...(reopen ? ['create', 'create'] : ['create']), '/22/audio', '/22/cover', '/22/cover']);
        const publish = page.getByRole('button', { name: 'Опубликовать', exact: true });
        await expect(publish).toBeDisabled();
        await page.locator('.gc-music-staff').evaluate(node => node.scrollIntoView({ block: 'start' }));
        await capture('05-saved');
        await publish.scrollIntoViewIfNeeded();
        await expect(publish).toBeInViewport({ ratio: 1 });
        await page.getByRole('checkbox', { name: /Подтверждаю права/ }).check();
        await expect(publish).toBeEnabled();
        await capture('06-rights');
        await publish.click();
        await expect(page.getByText('Опубликовано', { exact: true })).toBeVisible();
        await page.getByRole('button', { name: 'Слушать', exact: true }).click();
        await expect(page.locator('audio')).toHaveAttribute('src', /^blob:/);
        await expect(page.locator('img.gc-music-cover')).toBeVisible();
        await capture('07-published');
        await page.getByRole('button', { name: 'Снять с публикации' }).click();
        await expect(page.getByText('Черновик', { exact: true })).toBeVisible();
        expect(creates).toBe(1);
      } finally { server.close(); }
    });
  }
});
