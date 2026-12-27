import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const guest = '/api/guest-cabinet';
const club = guest + '/clubs/1';
const initData = 'synthetic-showcase-guest';
const launch = new URLSearchParams({ tgWebAppData: initData, tgWebAppVersion: '7.10', tgWebAppPlatform: 'ios' });
const date = new Date('2026-12-03T12:00:00Z');
const holdId = '25466deb-2132-4a7e-a280-e610874060bd';
const bookedId = 'fefbe134-69a3-4835-9ed5-754c38ee5c4b';
const plan = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXcAAAAASUVORK5CYII=', 'base64');

function artwork(scopeId: string, asset: number, variant: 'preview' | 'full', width: number, height: number, alt: string) {
  const assetId = `657e9d1a-a8a9-4234-8465-${String(asset).padStart(12, '0')}`;
  return { url: `${club}/showcase/${scopeId}/${assetId}/${variant}`, alt, width, height, focusX: .55, focusY: .46 };
}

const logo = artwork('0', 1, 'preview', 192, 192, 'Логотип');
const cover = artwork('0', 2, 'preview', 930, 350, 'Зал клуба');
const photo = {
  preview: artwork('0', 3, 'preview', 500, 370, 'Первый этаж'),
  full: artwork('0', 3, 'full', 500, 370, 'Первый этаж'),
};
const secondPhoto = {
  preview: artwork('0', 4, 'preview', 500, 370, 'Стойка'),
  full: artwork('0', 4, 'full', 500, 370, 'Стойка'),
};
const firstNight = {
  id: '15', businessDate: '2026-12-04', timezone: 'Europe/Moscow', title: 'Частота',
  description: 'Вечер селекции винила. В зале прозвучат даб и хаус.',
  startsAt: '2026-12-04T20:00:00Z', endsAt: '2026-12-05T04:00:00Z', cutoffAt: '2026-12-05T02:00:00Z',
  poster: {
    preview: artwork('15', 5, 'preview', 880, 320, 'Афиша ночи «Частота»'),
    full: artwork('15', 5, 'full', 760, 950, 'Полная афиша ночи «Частота»'),
  },
};
const secondNight = {
  id: '16', businessDate: '2026-12-05', timezone: 'Europe/Moscow', title: 'После полуночи',
  description: 'Поздний сет в камерном зале.',
  startsAt: '2026-12-05T20:00:00Z', endsAt: '2026-12-06T04:00:00Z', cutoffAt: '2026-12-06T02:00:00Z',
  poster: {
    preview: artwork('16', 6, 'preview', 880, 320, 'Афиша ночи «После полуночи»'),
    full: artwork('16', 6, 'full', 760, 950, 'Полная афиша ночи «После полуночи»'),
  },
};
const fixtures = new Map([
  [logo.url, 'logo.webp'],
  [cover.url, 'cover.webp'],
  [photo.preview.url, 'room.webp'],
  [photo.full.url, 'room.webp'],
  [secondPhoto.preview.url, 'booth.webp'],
  [secondPhoto.full.url, 'booth.webp'],
  [firstNight.poster.preview.url, 'frequency-preview.webp'],
  [firstNight.poster.full.url, 'frequency-poster.webp'],
  [secondNight.poster.preview.url, 'after-hours-preview.webp'],
  [secondNight.poster.full.url, 'after-hours-poster.webp'],
]);

async function screenshots(page: Page, name: string, fullPage = false) {
  const dir = process.env.CLB_SHOWCASE_MEDIA_SCREENSHOTS;
  if (!dir || test.info().project.name !== 'chromium') return;
  const top = fullPage ? await page.evaluate(() => {
    const position = window.scrollY;
    window.scrollTo(0, document.documentElement.scrollHeight);
    return position;
  }) : null;
  await page.screenshot({ path: join(dir, name + '.png'), fullPage, animations: 'disabled' });
  if (top !== null) await page.evaluate((position) => window.scrollTo(0, position), top);
}

async function mockGuest(page: Page, mode: 'media' | 'empty' | 'fail' | 'title-only' | 'wordmark') {
  let holds = 0;
  let coverFails = false;
  let logoFails = false;
  const requestedImages: string[] = [];
  const nights = [firstNight, secondNight].map((night) => ({
    ...night,
    description: mode === 'title-only' ? null : night.description,
    poster: mode === 'empty' || mode === 'title-only' ? null : night.poster,
  }));
  await page.clock.setFixedTime(date);
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    expect(request.headers()['x-telegram-init-data']).toBe(initData);
    if (path === '/api/platform/access') return route.fulfill({ status: 403, json: { code: 'forbidden' } });
    if (path.endsWith('/entry')) return route.fulfill({ json: { clubs: [{ id: '1', name: 'Контур' }] } });
    if (path === guest) return route.fulfill({ json: {
      clubId: '1', guestId: '11', name: 'Контур', address: 'Москва, Набережная, 12',
      description: 'Камерный танцпол и вечерние сеты резидентов. Клуб открывается в 23:00.',
      timezone: firstNight.timezone, guestName: 'Анна', supportReady: true,
      holdMinutes: 5, retentionMinutes: 30, nights,
      bookings: mode === 'media' ? [{
        ...secondNight, id: bookedId, nightId: secondNight.id, tableNumber: 4, status: 'BOOKED',
        guests: 2, upcoming: true, zoneName: null, minDeposit: '6000', receivedMinor: '0',
      }] : [],
      media: mode === 'empty' || mode === 'title-only' ? null : {
        logo, logoPresentation: mode === 'wordmark' ? 'WORDMARK' : undefined, cover, photos: [photo, secondPhoto],
      },
    } });
    if (path.startsWith('/api/guest-cabinet-invitations/')) return route.fulfill({ json: { invitations: [] } });
    if (path === club + '/holds') {
      holds += 1;
      expect(request.method()).toBe('POST');
      return route.fulfill({ json: {
        id: holdId, tableId: '2', night: firstNight, expiresAt: '2026-12-03T12:05:00Z',
        capacity: 4, minDeposit: '4000', retentionMinutes: 30,
        depositRule: { mode: 'FIXED', baseMinor: '400000', extraMinor: '0', version: 'a'.repeat(64) },
      } });
    }
    if (path.endsWith('/plan')) return route.fulfill({ contentType: 'image/png', body: plan });
    if (path.startsWith(club + '/nights/')) {
      const night = nights.find(({ id }) => path === club + '/nights/' + id);
      if (night) return route.fulfill({ json: {
        night, halls: [{
          id: '1', name: 'Галерея', layoutRevision: '1', plan: { sha256: 'b'.repeat(64) },
          tables: [{ id: '2', tableNumber: 2, label: 'У окна', available: true, capacity: 4, minDeposit: '4000', x: .5, y: .5 }],
        }],
      } });
    }
    const fixture = fixtures.get(path);
    if (fixture) {
      expect(url.search).toBe('');
      requestedImages.push(path);
      if (mode === 'fail' || (coverFails && path === cover.url) || (logoFails && path === logo.url))
        return route.fulfill({ status: 404, json: { code: 'not_found' } });
      const image = mode === 'wordmark' && path === logo.url ? 'frequency-preview.webp' : fixture;
      const bytes = await readFile(new URL('../prototypes/guest-showcase/media/' + image, import.meta.url));
      return route.fulfill({ body: bytes, contentType: 'image/webp', headers: { 'Cache-Control': 'no-store' } });
    }
    return route.fulfill({ status: 404, json: { code: 'not_found' } });
  });
  return {
    holdCount: () => holds, requestedImages,
    failCover: () => { coverFails = true; },
    failLogo: () => { logoFails = true; },
  };
}

for (const [width, theme] of [[320, 'light'], [390, 'dark']] as const) {
  test(`published wordmark is proportionate and falls back to the club name at ${width} px in ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 790 });
    await page.addInitScript((value) => localStorage.setItem('clubs.guest.1.11.theme', value), theme);
    const api = await mockGuest(page, 'wordmark');
    await page.goto('/app?mode=guest-cabinet&club=1#' + launch);
    const mark = page.locator('img.gs-wordmark');
    const heading = page.getByRole('heading', { name: 'Контур' });
    await expect(page.locator('.gc-shell')).toHaveAttribute('data-theme', theme);
    await expect(mark).toBeVisible();
    expect(await mark.evaluate(async (image: HTMLImageElement) => {
      await image.decode();
      const rect = image.getBoundingClientRect();
      return Math.abs(rect.width / rect.height - image.naturalWidth / image.naturalHeight);
    })).toBeLessThan(.05);
    await expect(heading).toHaveCSS('position', 'absolute');
    api.failLogo();
    await page.reload();
    await expect(mark).toHaveCount(0);
    await expect(heading).toHaveCSS('position', 'static');
    await expect(heading).toBeVisible();
  });
}

for (const width of [320, 390]) {
  for (const theme of ['dark', 'light']) {
    test(`published guest media, ${width} px, ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 });
      await page.addInitScript((value) => localStorage.setItem('clubs.guest.1.11.theme', value), theme);
      const api = await mockGuest(page, 'media');
      const snap = (state: string, fullPage?: boolean) => screenshots(page, `${state}-${width}-${theme}`, fullPage);
      await page.goto('/app?mode=guest-cabinet&club=1#' + launch);
      await expect(page.locator('.gc-shell')).toHaveAttribute('data-theme', theme);
      await expect(page.getByRole('heading', { name: 'Контур' })).toBeVisible();
      const cards = page.locator('.gc-night-hero');
      await expect(cards).toHaveCount(2);
      await expect(cards.locator('.gs-night-summary')).toHaveText([firstNight.description, secondNight.description]);
      const art = cards.first().locator('img.gs-preview');
      await expect(art).toHaveAttribute('src', /^blob:/);
      await expect(art).toHaveCSS('object-fit', 'contain');
      expect(api.requestedImages).toContain(firstNight.poster.full.url);
      await expect(page.locator('img.gs-cover')).toHaveAttribute('src', /^blob:/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      const choose = cards.first().getByRole('button', { name: 'Выбрать стол', exact: true });
      const header = page.locator('.gs-brand');
      const dimensions = await header.locator('img.gs-cover').boundingBox();
      expect(dimensions!.width / dimensions!.height).toBeCloseTo(16 / 9, 1);
      const branding = await header.locator('img.gs-logo').boundingBox();
      expect(Math.abs(dimensions!.x + dimensions!.width / 2 - branding!.x - branding!.width / 2)).toBeLessThan(1);
      await snap('01-home');
      await expect.poll(() => choose.evaluate((node) => {
        const nav = document.querySelector('.gc-nav')?.getBoundingClientRect().top ?? innerHeight;
        const { top, bottom } = node.getBoundingClientRect();
        return Math.max(-top, bottom - nav);
      })).toBeLessThanOrEqual(0);
      await expect(page.getByRole('heading', { name: 'Ближайшая бронь' })).toBeVisible();

      await art.click();
      await expect(page.getByRole('heading', { name: firstNight.title })).toBeVisible();
      await expect(page.getByText(firstNight.description)).toBeVisible();
      const poster = page.getByRole('img', { name: firstNight.poster.full.alt });
      await expect(poster).toHaveAttribute('src', /^blob:/);
      expect(await poster.evaluate(async (image: HTMLImageElement) => {
        await image.decode();
        return Math.abs(image.width / image.height - image.naturalWidth / image.naturalHeight);
      })).toBeLessThan(.01);
      expect(api.holdCount()).toBe(0);
      await snap('02-event', true);
      await page.getByRole('button', { name: 'К календарю' }).click();
      await expect(page.locator('img.gs-thumb')).toHaveCount(2);
      await snap('03-calendar');
      await page.getByRole('button', { name: /После полуночи/ }).click();
      await expect(page.getByRole('img', { name: secondNight.poster.full.alt })).toBeVisible();
      expect(api.holdCount()).toBe(0);
      await page.getByRole('button', { name: 'Главная' }).click();

      await page.getByRole('heading', { name: 'Фотографии клуба' }).scrollIntoViewIfNeeded();
      expect(api.requestedImages).not.toContain(photo.full.url);
      await page.getByRole('button', { name: /Открыть фотографию 1/ }).click();
      const viewer = page.getByRole('dialog', { name: 'Фотографии клуба' });
      await expect(viewer.getByRole('heading', { name: 'Фото 1 из 2' })).toBeVisible();
      await expect(viewer.getByRole('img', { name: photo.full.alt })).toHaveAttribute('src', /^blob:/);
      expect(api.requestedImages).toContain(photo.full.url);
      await snap('04-photo');
      await viewer.getByRole('button', { name: 'Следующая фотография' }).click();
      await expect(viewer.getByRole('img', { name: secondPhoto.full.alt })).toHaveAttribute('src', /^blob:/);
      await viewer.getByRole('button', { name: 'Закрыть фотографию' }).click();
      await expect(viewer).toHaveCount(0);

      await choose.click();
      await page.getByRole('button', { name: 'Схема', exact: true }).click();
      await expect(page.getByRole('img', { name: 'Схема зала «Галерея»' })).toBeVisible();
      await page.getByRole('button', { name: 'Список', exact: true }).click();
      expect(api.holdCount()).toBe(0);
      await page.getByRole('button', { name: /У окна/ }).click();
      await expect(page.getByText(/На оформление осталось/)).toBeVisible();
      expect(api.holdCount()).toBe(1);
      await page.getByLabel('Гостей', { exact: true }).fill('3');
      await page.getByLabel('Время приезда').fill('00:20');
      await page.getByRole('button', { name: 'К событию' }).click();
      await expect(page.getByRole('heading', { name: firstNight.title })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Продолжить оформление' })).toBeVisible();
      expect(api.holdCount()).toBe(1);
      await page.getByRole('button', { name: 'Главная' }).click();
      await expect(page.locator('.gc-resume h2')).toHaveText('Активное оформление');
      await expect(page.locator('.gc-resume + .gc-home-booking')).toBeVisible();
      await expect(choose).toHaveClass('gc-secondary');
      const holdCover = page.locator('img.gs-cover');
      await expect(holdCover).toHaveAttribute('src', /^blob:/);
      await holdCover.evaluate(async (img: HTMLImageElement) => {
        await img.decode();
        await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
      });
      await snap('05-hold');
      if (width === 320) {
        api.failCover();
        await page.getByRole('button', { name: 'Продолжить оформление' }).click();
        await page.getByText(/На оформление осталось/).waitFor();
        const failedCover = page.waitForResponse((response) => response.url().endsWith(cover.url) && response.status() === 404);
        await page.getByRole('button', { name: 'Главная' }).click();
        await failedCover;
        await expect(page.locator('.gs-cover')).toHaveCount(0);
        await expect(page.locator('.gc-home-booking + .gc-club-nights')).toBeVisible();
        await snap('07-hold-cover-failed');
      }
      await page.getByRole('button', { name: /Частота/ }).click();
      await expect(page.getByRole('heading', { name: firstNight.title })).toBeVisible();
      expect(api.holdCount()).toBe(1);
      await expect(page.getByRole('button', { name: 'Выбрать стол', exact: true })).toHaveCount(0);
      await page.getByRole('button', { name: 'Продолжить оформление', exact: true }).click();
      await expect(page.getByText(/На оформление осталось/)).toBeVisible();
      await expect(page.getByLabel('Гостей', { exact: true })).toHaveValue('3');
      await expect(page.getByLabel('Время приезда')).toHaveValue('00:20');
      expect(api.holdCount()).toBe(1);
      const guidance = page.getByText('При бронировании деньги не списываются.');
      const submit = page.getByRole('button', { name: 'Подтвердить бронь' });
      await expect(guidance).toBeVisible();
      expect((await guidance.boundingBox())!.y).toBeLessThan((await submit.boundingBox())!.y);
      await page.getByRole('button', { name: 'К событию' }).click();
      await page.clock.setFixedTime(new Date('2026-12-03T12:05:01Z'));
      await page.getByRole('button', { name: 'Выбрать стол', exact: true }).click();
      await expect(page.locator('.gc-checkout')).toHaveCount(0);
      await expect(page.getByRole('button', { name: /У окна/ })).toBeVisible();
      expect(api.holdCount()).toBe(1);
    });
  }
}

for (const mode of ['empty', 'fail'] as const) {
  test(`guest media fallback: ${mode}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.addInitScript(() => localStorage.setItem('clubs.guest.1.11.theme', 'light'));
    const api = await mockGuest(page, mode);
    await page.goto('/app?mode=guest-cabinet&club=1#' + launch);
    await expect(page.getByRole('heading', { name: 'Контур' })).toBeVisible();
    await expect(page.locator('.gs-preview, .gs-cover, .gs-logo, .gs-thumb')).toHaveCount(0);
    await screenshots(page, '06-' + mode + '-320-light');
    await page.getByRole('button', { name: /Частота/ }).click();
    await expect(page.getByText(firstNight.description)).toBeVisible();
    await expect(page.locator('.gs-poster')).toHaveCount(0);
    await page.getByRole('button', { name: 'Выбрать стол', exact: true }).click();
    await expect(page.getByRole('button', { name: /У окна/ })).toBeEnabled();
    expect(api.holdCount()).toBe(0);
  });
}

test('a published night title opens details from home and calendar without creating a hold', async ({ page }) => {
  const api = await mockGuest(page, 'title-only');
  await page.goto('/app?mode=guest-cabinet&club=1#' + launch);
  await page.getByRole('button', { name: firstNight.title }).click();
  await expect(page.getByRole('heading', { name: firstNight.title })).toBeVisible();
  await expect(page.locator('.gs-poster, .gs-night-summary')).toHaveCount(0);
  await page.getByRole('button', { name: 'К календарю' }).click();
  await page.getByRole('button', { name: /После полуночи/ }).click();
  await expect(page.getByRole('heading', { name: secondNight.title })).toBeVisible();
  await page.getByRole('button', { name: 'Выбрать стол', exact: true }).click();
  await expect(page.getByRole('button', { name: /У окна/ })).toBeEnabled();
  expect(api.holdCount()).toBe(0);
});

async function openTableChoice(page: Page, branded: boolean) {
  await page.clock.setFixedTime(date);
  const prefix = branded ? '/api/branded/' + bookedId : '/api';
  const scope = prefix + '/guest-cabinet';
  const root = scope + '/clubs/1';
  const night = { ...firstNight, poster: null };
  const tables = [12, 14, 16, 18, 20, 22].map(tableNumber => ({
    id: String(tableNumber), tableNumber, label: 'Балкон', capacity: 7, available: true, minDeposit: '8000',
  }));
  // Exercise the packaged entry under the club URL even on the static test server.
  if (branded) await page.route('**/club-bot/*', async route => route.fulfill({
    contentType: 'text/html', body: await readFile(new URL('../dist/index.html', import.meta.url)),
  }));
  await page.route('**/api/**', async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (branded) expect(path.startsWith(prefix + '/')).toBeTruthy();
    if (path === scope + '/entry') return route.fulfill({ json: {
      clubs: [{ id: '1', name: 'Контур' }], canBrowseCatalogue: !branded, managedClubId: branded ? '1' : null,
    } });
    if (path === scope) return route.fulfill({ json: {
      clubId: '1', guestId: '11', name: 'Контур', timezone: night.timezone, nights: [night], bookings: [],
    } });
    if (path === root + '/nights/15') return route.fulfill({ json: { night, halls: [
      { id: '1', name: 'Танцпол', tables: [] }, { id: '2', name: 'Балкон', tables },
    ] } });
    return route.fulfill({ status: 404, json: { code: 'not_found' } });
  });
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
  await page.goto((branded ? '/club-bot/' + bookedId : '/app?mode=guest-cabinet&club=1') + '#' + launch);
  await page.locator('.gs-night-open').first().click();
  await button('Выбрать стол').click();
  await button('Балкон').click();
  await button('Только свободные').click();
  return { button, root, night, tables };
}

for (const branded of [false, true]) {
  const bot = branded ? 'club bot' : 'shared bot';
  test(`rejected table follows the refreshed floor, including retry (${bot})`, async ({ page }) => {
    const { button, root, night, tables } = await openTableChoice(page, branded);
    let holds = 0;
    let floors = 0;
    await page.route('**/api/**', async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path === root + '/holds') {
        expect(req.postDataJSON()).toEqual({ nightId: night.id, tableId: ['16', '18', '20'][holds++] });
        return route.fulfill({ status: 409, json: { code: 'table_not_available' } });
      }
      if (path === root + '/nights/' + night.id && holds) {
        if (++floors === 1) return route.fulfill({ status: 503, json: { code: 'unavailable' } });
        return route.fulfill({ json: { night, halls: [
          { id: '2', name: 'Балкон', tables: tables.map(t => ({
            ...t, available: holds < 3 && t.id !== '16', minDeposit: t.id === '18' && holds === 2 ? '12000' : t.minDeposit,
          })) },
        ] } });
      }
      return route.fallback();
    });
    const alert = page.getByRole('alert');
    await button(/№ 16 ·/).click();
    await expect(alert).toContainText('Не удалось получить ответ');
    await expect(alert).not.toContainText('недоступен');
    await button('Обновить').click();
    await expect(alert).toHaveText('Стол больше недоступен. Выберите другой стол.');
    await expect(button('Обновить')).toHaveCount(0);
    await expect(button('Только свободные')).toHaveAttribute('aria-pressed', 'true');
    await expect(button(/№ 16 ·/)).toHaveCount(0);
    await button(/№ 18 ·/).click();
    await expect(alert).toHaveText('Проверьте актуальные условия стола и выберите его заново.');
    await expect(button(/№ 18 ·/)).toBeEnabled();
    await expect(button('Обновить')).toHaveCount(0);
    expect([holds, floors]).toEqual([2, 3]);
    // The same conflict can mean the club's online booking cutoff has passed.
    await button(/№ 20 ·/).click();
    await expect(alert).toHaveText('На эту ночь сейчас нет доступных столов.');
    await expect(page.locator('.gc-table-list button:enabled')).toHaveCount(0);
    await expect(button('Обновить')).toHaveCount(0);
    expect([holds, floors]).toEqual([3, 4]);
  });

  test(`unconfirmed first hold cannot trap the guest if the night or table disappears (${bot})`, async ({ page }) => {
    const { button, root, night } = await openTableChoice(page, branded);
    let calls = 0;
    let releases = 0;
    let original = '';
    await page.route('**/api/**', async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path === root + '/holds/' + holdId + '/release') {
        releases++;
        if (releases === 1) return route.abort();
        return route.fulfill({ status: 204 });
      }
      if (path !== root + '/holds') return route.fallback();
      const key = req.headers()['idempotency-key'];
      const { tableId } = req.postDataJSON();
      if (tableId === '12') {
        calls++;
        if (calls === 1) { original = key; return route.abort(); }
        expect(Boolean(key) && key === original).toBe(true);
        if (calls === 2) return route.fulfill(branded
          ? { status: 409, json: { code: 'invalid_transition' } }
          : { status: 404, json: { code: 'not_found' } });
      } else {
        expect(tableId).toBe('16');
        expect(Boolean(key) && key !== original).toBe(true);
        if (branded && releases === 0) return route.fulfill({ status: 409, json: { code: 'active_hold' } });
      }
      return route.fulfill({ json: {
        id: tableId === '12' ? holdId : bookedId, tableId, night, expiresAt: '2026-12-03T12:05:00Z',
        capacity: 7, retentionMinutes: 20, depositRule: {
          mode: 'FIXED', baseMinor: '1200000', extraMinor: '0', version: 'a'.repeat(64),
        },
      } });
    });
    await button(/№ 12 ·/).click();
    await button('Выбрать другой стол').click();
    await button('Освободить и выбрать другой').click();
    await expect(page.getByText(/Освобождение стола № 12 не подтверждено/)).toBeVisible();
    expect([calls, releases]).toEqual([2, 0]);
    await button(/№ 16 ·/).click();
    if (branded) {
      await expect(page.getByRole('alert')).toContainText('уже есть удержание');
      const retry = button('Повторить освобождение');
      await retry.click();
      await expect(retry).toBeEnabled();
      await expect(page.locator('.gc-table-list button:enabled:visible')).toHaveCount(0);
      await retry.click();
      await button(/№ 16 ·/).click();
      expect([calls, releases]).toEqual([3, 2]);
    }
    await expect(page.locator('.gc-table-choice')).toContainText('Стол № 16');
    await expect(page.getByText(/Освобождение стола/)).toHaveCount(0);
  });

  test(`unconfirmed first hold survives a second lost reply and reload (${bot})`, async ({ page }) => {
    const { button, root, night } = await openTableChoice(page, branded);
    const commands = new Map<string, string>();
    const previous = crypto.randomUUID();
    let restored = false;
    let releases = 0;
    await page.route('**/api/**', async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path === root + '/holds/' + previous + '/release') return route.fulfill({ status: 204 });
      if (path.endsWith('/release')) {
        expect(path).toBe(root + '/holds/' + holdId + '/release');
        releases++;
        return route.fulfill({ status: 204 });
      }
      if (path !== root + '/holds') return route.fallback();
      const key = req.headers()['idempotency-key'];
      const { tableId } = req.postDataJSON();
      if (tableId === '18' || (tableId === '16' && releases === 1)) {
        expect(Boolean(key) && ![...commands.values()].includes(key)).toBe(true);
        return route.fulfill({ json: {
          id: tableId === '18' ? previous : bookedId, tableId, night, expiresAt: '2026-12-03T12:05:00Z',
          capacity: 7, retentionMinutes: 20, depositRule: {
            mode: 'FIXED', baseMinor: tableId === '18' ? '800000' : '1350000',
            extraMinor: '0', version: 'b'.repeat(64),
          },
        } });
      }
      expect(['12', '16']).toContain(tableId);
      if (!commands.has(tableId)) {
        expect(Boolean(key) && ![...commands.values()].includes(key)).toBe(true);
        commands.set(tableId, key);
        if (tableId === '16' && branded) return route.fulfill({ status: 503, json: {} });
        return route.abort();
      }
      expect(commands.get(tableId) === key).toBe(true);
      if (tableId === '16') return route.fulfill({ status: 409, json: { code: 'active_hold' } });
      if (!restored) return route.fulfill(branded
        ? { status: 409, json: { code: 'invalid_transition' } }
        : { status: 404, json: { code: 'not_found' } });
      return route.fulfill({ json: { id: holdId, tableId, night, expiresAt: '2026-12-03T12:05:00Z' } });
    });
    const change = async () => {
      await button('Выбрать другой стол').click();
      await button('Освободить и выбрать другой').click();
    };
    // Exercise input already carried from a previous table before both lost replies.
    await button(/№ 18 ·/).click();
    const guests = page.getByLabel('Гостей', { exact: true });
    const arrival = page.getByLabel('Время приезда');
    await guests.fill('5');
    await arrival.fill('00:20');
    await change();
    await button(/№ 12 ·/).click();
    await button('Продолжить оформление').click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.locator('.gc-table-choice')).toContainText('Стол № 12');
    await change();
    const pending = page.getByText(/Освобождение стола № 12 не подтверждено/);
    await expect(pending).toBeVisible();
    await button(/№ 16 ·/).click();
    await expect(page.getByRole('alert')).toBeVisible();
    if (branded) {
      // The open tab has a pending release from a build that saved only its identity.
      await page.evaluate(() => {
        const key = Object.keys(sessionStorage).find(name => name.endsWith('.checkout'))!;
        const draft = JSON.parse(sessionStorage.getItem(key)!);
        for (const field of ['guests', 'time', 'instant', 'switched']) delete draft.pendingReleases[0][field];
        sessionStorage.setItem(key, JSON.stringify(draft));
      });
    }
    // Relaunch in the same tab, as Telegram supplies fresh launch parameters.
    await page.goto((branded ? '/club-bot/' + bookedId : '/app?mode=guest-cabinet&club=1') + '#' + launch);
    await page.reload();
    await button('Продолжить оформление').click();
    await expect(page.locator('.gc-table-choice')).toContainText('Стол № 16');
    if (branded) await change();
    else await button('Продолжить оформление').click();
    await expect(pending).toBeVisible();
    await expect(page.getByRole('alert')).toContainText('уже есть удержание');
    expect(releases).toBe(0);
    restored = true;
    await button('Повторить освобождение').click();
    await expect(button(/№ 16 ·/)).toBeVisible();
    await expect(button('Балкон')).toHaveAttribute('aria-pressed', 'true');
    await expect(button('Только свободные')).toHaveAttribute('aria-pressed', 'true');
    await expect(pending).toHaveCount(0);
    expect([commands.size, releases]).toEqual([2, 1]);
    await button(/№ 16 ·/).click();
    await expect(guests).toHaveValue('5');
    await expect(arrival).toHaveValue('00:20');
    await expect(button(/Подтвердить бронь · 13/)).toBeEnabled();
  });

  test(`change table only after release, reprice and confirm explicitly (${bot})`, async ({ page }) => {
    const { button, root, night } = await openTableChoice(page, branded);
    const keys = new Set<string>();
    let releases = 0;
    let bookings = 0;
    let held: string | undefined;
    let lost = true;
    await page.route('**/api/**', async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path === root + '/holds') {
        expect(held).toBeUndefined();
        const { tableId, nightId } = req.postDataJSON();
        expect(nightId).toBe(night.id);
        const key = req.headers()['idempotency-key'];
        expect(Boolean(key) && !keys.has(key)).toBe(true);
        keys.add(key);
        if (tableId === '18') return route.fulfill({ status: 409, json: { code: 'table_not_available' } });
        held = tableId;
        const next = held === '16';
        return route.fulfill({ json: {
          tableId, id: next ? bookedId : holdId,
          night: held === '20' ? { ...night, startsAt: '2026-12-04T22:00:00Z' } : night,
          expiresAt: '2026-12-03T12:05:00Z',
          capacity: held === '14' ? 4 : 7, retentionMinutes: 20,
          depositRule: { mode: 'PER_GUEST', baseMinor: next ? '1200000' : '800000', includedGuests: 4,
            extraMinor: next ? '150000' : '200000', version: (next ? 'b' : 'a').repeat(64) },
        } });
      }
      if (path === root + '/holds/' + holdId + '/release') {
        releases++;
        held = undefined;
        if (lost) { lost = false; return route.abort(); }
        return route.fulfill({ status: 204 });
      }
      if (path === root + '/bookings') {
        bookings++;
        const b = req.postDataJSON();
        expect([b.guests, b.holdId, b.arrivalAt, b.depositVersion, b.expectedDepositMinor])
          .toEqual([5, bookedId, '2026-12-04T21:20:00.000Z', 'b'.repeat(64), '1350000']);
        expect(keys.has(req.headers()['idempotency-key'])).toBe(false);
        return route.abort();
      }
      return route.fallback();
    });
    await button(/№ 12 ·/).click();
    const guests = page.getByLabel('Гостей', { exact: true });
    const arrival = page.getByLabel('Время приезда');
    await guests.fill('5');
    await arrival.fill('00:20');
    await expect(page.locator('.gc-deposit-total')).toContainText(/10\s000/);
    const change = button('Выбрать другой стол');
    const release = button('Освободить и выбрать другой');
    const keep = button('Продолжить оформление');
    await change.click();
    await expect(page.getByRole('dialog')).toContainText('другие гости');
    await keep.click();
    await button('К событию').click();
    await expect(page.locator('.gc-event-hold')).toContainText(/Стол № 12.*5:00/);
    await keep.click();
    expect(releases).toBe(0);
    await change.click();
    await release.click();
    await expect(button('Повторить освобождение')).toBeVisible();
    await expect(button(/Подтвердить бронь/)).toHaveCount(0);
    await expect(page.locator('.gc-table-list button:enabled:visible')).toHaveCount(0);
    await button('Повторить освобождение').click();
    await expect(button('Балкон')).toHaveAttribute('aria-pressed', 'true');
    await expect(button('Только свободные')).toHaveAttribute('aria-pressed', 'true');
    await button(/№ 18 ·/).click();
    await expect(page.getByRole('alert')).toHaveText('Проверьте актуальные условия стола и выберите его заново.');
    await button(/№ 14 ·/).click();
    await expect(guests).toHaveValue('5');
    await expect(page.locator('.gc-individual')).toContainText('до 4 мест');
    await expect(button(/Подтвердить бронь/)).toBeDisabled();
    await change.click();
    await release.click();
    await button(/№ 20 ·/).click();
    await expect(arrival).toHaveValue('00:20');
    await expect(page.getByText(/Это время недоступно/)).toBeVisible();
    await expect(button(/Подтвердить бронь/)).toBeDisabled();
    await change.click();
    await release.click();
    await button(/№ 16 ·/).click();
    await expect(guests).toHaveValue('5');
    await expect(arrival).toHaveValue('00:20');
    await expect(page.locator('.gc-deposit-total')).toContainText(/13\s500/);
    expect([keys.size, releases, bookings]).toEqual([5, 4, 0]);
    await button(/Подтвердить бронь · 13/).click();
    await expect(button('Проверить результат')).toBeEnabled();
    await expect(page.getByRole('alert')).toContainText('Результат пока неизвестен');
    await expect(change).toHaveCount(0);
    expect(bookings).toBe(1);
  });
}
