import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { telegramTheme } from './telegram-theme';

test.use({ locale: 'ru-RU' });

const launch = new URLSearchParams({
  tgWebAppData: 'synthetic-catalogue', tgWebAppVersion: '7.10', tgWebAppPlatform: 'ios',
});
const venues = [
  { id: '1', name: 'Контур', address: 'Набережная, 12' },
  { id: '2', name: 'Второй этаж', address: 'Переулок, 7' },
  { id: '3', name: 'Третий зал', address: 'Площадь, 2' },
];

async function testImage(page: Page, width: number, height: number, type: 'image/jpeg' | 'image/png') {
  const source = await readFile(new URL('../prototypes/guest-showcase/media/room.webp', import.meta.url));
  const bytes = await page.evaluate(async ({ raw, width, height, type }) => {
    const photo = new Image();
    photo.src = 'data:image/webp;base64,' + raw;
    await photo.decode();
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d')!.drawImage(photo, 0, 0, width, height);
    return canvas.toDataURL(type, .9).split(',')[1];
  }, { raw: source.toString('base64'), width, height, type });
  return Buffer.from(bytes, 'base64');
}

async function mockCatalogue(page: Page, initial = 1, branded = false) {
  let count = initial;
  const homes: string[] = [];
  await page.route('**/api/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/platform/access' || url.pathname === '/api/support/staff/clubs')
      return route.fulfill({ status: 403 });
    if (url.pathname === '/api/client/context') return route.fulfill({ json: { clients: [] } });
    if (url.pathname === '/api/guest-cabinet/entry') {
      const network = url.searchParams.get('network');
      return route.fulfill({ json: {
        canBrowseCatalogue: !branded,
        clubs: network === '7' ? venues.slice(0, 2) : network === '8' ? venues.slice(1, 2) : venues.slice(0, count),
      } });
    }
    if (url.pathname === '/api/guest-cabinet') {
      const selected = venues.find(({ id }) => id === url.searchParams.get('club'));
      if (!selected) return route.fulfill({ status: 404 });
      homes.push(selected.id);
      return route.fulfill({ json: {
        ...selected, clubId: selected.id, timezone: 'Europe/Moscow', guestId: '11', guestName: 'Гость',
        holdMinutes: 5, retentionMinutes: 30, supportReady: true, nights: [], bookings: [],
      } });
    }
    if (url.pathname.endsWith('/tickets/my')) return route.fulfill({ json: [] });
    return route.fulfill({ status: 404 });
  });
  return { homes, setCount: (next: number) => { count = next; } };
}

async function screenshot(page: Page, name: string) {
  const folder = process.env.CLB_CATALOGUE_SCREENSHOTS;
  if (folder && test.info().project.name === 'chromium') {
    await page.screenshot({ path: join(folder, name + '.png'), animations: 'disabled', fullPage: true });
  }
}

for (const width of [320, 390]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`catalogue and network navigation at ${width} px in ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 760 });
      await page.addInitScript((mode) => localStorage.setItem('clubs.guest.directory.theme', mode), theme);
      const api = await mockCatalogue(page);
      const shot = (screen: string) => screenshot(page, `${screen}-${width}-${theme}`);

      await page.goto('/app?mode=cabinet#' + launch);
      const catalogue = page.getByRole('heading', { name: 'Клубы', exact: true });
      await expect(catalogue).toBeVisible();
      await expect(page.getByRole('region', { name: 'Опубликованные клубы' }).getByRole('button')).toHaveCount(1);
      expect(api.homes).toEqual([]);
      await shot('01-single-club-catalogue');

      const oldLaunch = new URLSearchParams(launch);
      oldLaunch.set('tgWebAppData', 'start_param=gc_2&auth_date=1');
      await page.goto('/app?startapp=gc_catalog&guestClub=2#' + oldLaunch);
      await expect(catalogue).toBeVisible();
      await expect(page.getByRole('button', { name: /Контур/ })).toBeVisible();
      expect(api.homes).toEqual([]);

      api.setCount(3);
      await page.goto('/app?startapp=gn_7#' + launch);
      const network = page.getByRole('heading', { name: 'Клубы сети' });
      await expect(network).toBeVisible();
      await expect(page.getByRole('button', { name: /Третий зал/ })).toHaveCount(0);
      await shot('02-network');
      await page.getByRole('button', { name: /Второй этаж/ }).click();
      await expect(page.getByRole('heading', { name: 'Второй этаж' })).toBeVisible();
      await page.getByLabel('Меню клуба').click();
      const allClubs = page.getByRole('button', { name: 'Другие клубы Night Concierge' });
      await shot('03-open-catalogue');
      await allClubs.click();
      await expect(catalogue).toBeVisible();
      await expect(page.getByRole('button', { name: /Третий зал/ })).toBeVisible();
      await page.getByRole('button', { name: 'Назад' }).click();
      await expect(page.getByRole('heading', { name: 'Второй этаж' })).toBeVisible();
      await page.getByLabel('Меню клуба').click();
      await page.getByRole('button', { name: 'К клубам' }).click();
      await expect(network).toBeVisible();

      await page.goto('/app?startapp=gn_8&guestClub=3#' + launch);
      await expect(page.getByRole('heading', { name: 'Второй этаж' })).toBeVisible();
      await page.getByLabel('Меню клуба').click();
      await page.getByRole('button', { name: 'Заведения сети' }).click();
      await expect(network).toBeVisible();
      await expect(page.getByRole('button', { name: /Второй этаж/ })).toBeVisible();
      await expect(page.getByRole('button', { name: /Третий зал/ })).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    });
  }
}

test('a resumed guest form stays mounted and a new explicit link wins over the old club and route', async ({ page }) => {
  await mockCatalogue(page, 3);
  await page.goto('/app?startapp=gc_1#' + launch);
  await page.getByRole('button', { name: 'Связаться с клубом' }).click();
  await page.getByRole('button', { name: 'Написать клубу' }).click();
  const message = page.getByLabel('Сообщение');
  await message.fill('Черновик сообщения');
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(message).toBeHidden();
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(message).toBeVisible();
  await expect(message).toHaveValue('Черновик сообщения');
  await page.evaluate(() => {
    const url = new URL(location.href);
    url.searchParams.set('startapp', 'gc_2');
    url.searchParams.set('guestClub', '1');
    history.replaceState(null, '', url);
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(page.getByRole('heading', { name: 'Второй этаж' })).toBeVisible();
  await expect(message).toHaveCount(0);
});

test('empty ordinary catalogue and restricted brand do not broaden audience', async ({ page }) => {
  const api = await mockCatalogue(page, 0, true);
  await page.goto('/app?mode=cabinet#' + launch);
  await expect(page.getByText('Пока нет доступных клубов.')).toBeVisible();
  expect(api.homes).toEqual([]);
  api.setCount(1);
  await page.goto('/app?startapp=gn_8#' + launch);
  await expect(page.getByRole('heading', { name: 'Второй этаж' })).toBeVisible();
  await page.getByLabel('Меню клуба').click();
  await expect(page.getByRole('button', { name: 'Другие клубы Night Concierge' })).toHaveCount(0);
});

test('back from a club restores the catalogue scroll position', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const longList = Array.from({ length: 24 }, (_, i) => ({ id: String(i + 1), name: 'Клуб ' + (i + 1), address: 'Адрес клуба' }));
  await page.route('**/api/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/guest-cabinet/entry') return route.fulfill({ json: { clubs: longList, canBrowseCatalogue: true } });
    if (url.pathname === '/api/guest-cabinet') return route.fulfill({ json: {
      clubId: '20', name: 'Клуб 20', guestId: '11', timezone: 'Europe/Moscow', bookings: [], nights: [], supportReady: false,
    } });
    return route.fulfill({ status: 404 });
  });
  await page.goto('/app?startapp=gc_catalog#' + launch);
  const club = page.getByRole('button', { name: /Клуб 20/ });
  await club.evaluate((item) => item.scrollIntoView({ block: 'center' }));
  const previous = await page.evaluate(() => window.scrollY);
  expect(previous).toBeGreaterThan(100);
  await club.click();
  await expect(page.getByRole('heading', { name: 'Клуб 20' })).toBeVisible();
  await page.getByLabel('Меню клуба').click();
  await page.getByRole('button', { name: 'К клубам' }).click();
  await expect(club).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(previous);
});

test('MIX manager can leave a slow section and recover the visible editor and report access', async ({ page }) => {
  const root = '/api/client/clubs/9';
  const club = {
    id: '9', clientId: '7', clientName: 'Тестовая сеть', name: 'MIX', timezone: 'Europe/Moscow',
    businessRole: 'CLUB_MANAGER',
    permissions: ['client.club.read', 'client.club.profile.write', 'client.club.calendar.write',
      'client.club.reports.read'],
  };
  let contextOffline = false;
  let mixRevoked = false;
  let expire = false;
  let calendarReads = 0;
  let layoutReads = 0;
  let reports = 0;
  let draftVersion = '1';
  let draft = { photos: [] };
  const writes: string[] = [];
  let releaseOldCalendar = () => {};
  const oldCalendarGate = new Promise<void>((resolve) => { releaseOldCalendar = resolve; });
  const calendar = {
    clubId: '9', name: 'MIX · актуальный календарь', timezone: club.timezone,
    version: '1', canWrite: true, weekly: [], holidays: [], exceptions: [], nights: [], invalidDates: [],
  };
  const showcase = () => ({ club, version: draftVersion, publishedVersion: null, draft, assets: {} });
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === '/api/platform/access') return route.fulfill({ status: 403, json: { code: 'forbidden' } });
    if (expire) return route.fulfill({ status: 401, json: { code: 'unauthorized' } });
    if (pathname === '/api/client/context') {
      if (contextOffline) return route.abort('connectionreset');
      const clubs = mixRevoked ? [{ ...club, id: '10', name: 'Другой клуб' }] : [club];
      return route.fulfill({ json: { clients: [{ id: '7', name: 'Тестовая сеть', clubs }] } });
    }
    if (pathname === root + '/profile') {
      if (mixRevoked) return route.fulfill({ status: 503, json: { code: 'internal_error' } });
      return route.fulfill({ json: club });
    }
    if (pathname === root + '/showcase') return route.fulfill({ json: showcase() });
    if (pathname === root + '/showcase/draft') {
      writes.push(request.headers()['idempotency-key']);
      draft = request.postDataJSON().draft;
      draftVersion = '2';
      return route.fulfill({ json: showcase() });
    }
    if (pathname === root + '/calendar') {
      calendarReads++;
      if (calendarReads === 1) {
        await oldCalendarGate;
        return route.fulfill({ json: { ...calendar, name: 'Старый ответ календаря' } });
      }
      if (calendarReads === 2) return route.fulfill({ status: 503, json: { code: 'internal_error' } });
      return route.fulfill({ json: calendar });
    }
    if (pathname === root + '/layout') {
      if (++layoutReads === 1) return route.fulfill({ status: 503, json: { code: 'internal_error' } });
      return route.fulfill({ json: { clubId: '9', clientId: '7', permissions: club.permissions, halls: [] } });
    }
    if (pathname === root + '/operations/reports') {
      expect(request.method()).toBe('POST');
      expect(request.postDataJSON()).toEqual({ period: 'current' });
      reports++;
      return route.fulfill({ status: 404, json: { code: 'not_found' } });
    }
    return route.fulfill({ status: 404, json: { code: 'not_found' } });
  });
  await page.goto('/app?mode=cabinet&screen=management&resource=9#' + launch);
  const management = page.getByRole('navigation', { name: 'Управление клубом' });
  await management.getByText('Оформление и контент', { exact: true }).click();
  await management.getByRole('button', { name: /Оформление клуба/ }).click();
  const mode = page.getByLabel('Отображение логотипа');
  await mode.selectOption('WORDMARK');
  contextOffline = true;
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    window.dispatchEvent(new Event('focus'));
  });
  await expect(page.getByText('Не удалось перепроверить доступ. Проверьте соединение.')).toBeVisible();
  await expect(mode).toBeVisible();
  await expect(mode).toHaveValue('WORDMARK');
  expect(writes).toHaveLength(0);
  contextOffline = false;
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    window.dispatchEvent(new Event('online'));
    window.dispatchEvent(new Event('pageshow'));
  });
  await expect(page.getByText('Не удалось перепроверить доступ. Проверьте соединение.')).toHaveCount(0);
  await page.getByRole('button', { name: 'Сохранить черновик' }).click();
  await expect(page.getByText('Черновик сохранён', { exact: true })).toBeVisible();
  const back = page.getByRole('button', { name: 'Назад', exact: true });
  await back.click();
  await management.getByRole('button', { name: /Расписание и ночи/ }).click();
  await expect.poll(() => calendarReads).toBe(1);
  await back.click();
  await management.getByRole('button', { name: /Расписание и ночи/ }).click();
  await expect(page.getByText(/MIX · актуальный календарь/)).toBeVisible();
  releaseOldCalendar();
  await expect(page.getByText(/Старый ответ календаря/)).toHaveCount(0);
  expect(calendarReads).toBe(3);
  await back.click();
  await page.getByText('Настройки заведения', { exact: true }).click();
  await page.getByRole('button', { name: 'Залы и схемы' }).click();
  await expect(page.getByText('Залов нет')).toBeVisible();
  expect(layoutReads).toBe(2);
  await back.click();
  await management.getByRole('button', { name: /Показатели/ }).click();
  await expect.poll(() => reports).toBe(1);
  const report = page.getByRole('region', { name: 'Операционные показатели' });
  await expect(report.getByText(/Доступ утрачен или запись недоступна/)).toBeVisible();
  await expect(report.getByRole('button', { name: /Скачать CSV/ })).toHaveCount(0);
  const proof = process.env.CLB_MANAGED_BOT_SCREENSHOTS;
  if (proof && test.info().project.name === 'chromium')
    await page.screenshot({ path: join(proof, '10-mix-report-back.png'), fullPage: true, animations: 'disabled' });
  await page.getByRole('button', { name: 'Назад к клубу', exact: true }).click();
  await management.getByText('Оформление и контент', { exact: true }).click();
  await management.getByRole('button', { name: /Оформление клуба/ }).click();
  await expect(mode).toHaveValue('WORDMARK');
  expect(writes).toHaveLength(1);
  mixRevoked = true;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.getByRole('heading', { name: 'Доступ к клубу утрачен' })).toBeVisible();
  await expect(mode).toHaveCount(0);
  await page.getByRole('button', { name: 'Открыть список заведений' }).click();
  await expect(page.getByRole('button', { name: 'Другой клуб', exact: true })).toBeVisible();
  expire = true;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.getByRole('heading', { name: /Срок рабочей авторизации истёк|Срок авторизации Telegram истёк/ })).toBeVisible();
  await expect(mode).toHaveCount(0);
});

test('club image pickers survive foreground reads and retry the same file', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Crypto.prototype, 'randomUUID', { configurable: true, value: undefined });
  });
  const root = '/api/client/clubs/9/showcase';
  const nightPath = root + '/nights/15';
  const club = { id: '9', clientId: '7', name: 'Контур', clientName: 'Сеть', timezone: 'Europe/Moscow',
    permissions: ['client.club.read', 'client.club.profile.write', 'client.club.calendar.write'],
    guestLink: 'https://t.me/synthetic_bot?startapp=gc_9' };
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+nmWQAAAAASUVORK5CYII=', 'base64');
  const file = { name: 'phone.png', mimeType: 'image/png', buffer: png };
  const posterPng = await testImage(page, 160, 280, 'image/png');
  const webp = await readFile(new URL('../prototypes/guest-showcase/media/cover.webp', import.meta.url));
  const failed = { name: 'bad.png', mimeType: 'image/png', buffer: Buffer.from('not an image') };
  const errors: string[] = [];
  const uploads: string[] = [];
  let suspendReads = false;
  let releaseRead = () => {};
  const nextRead = new Promise<void>((resolve) => { releaseRead = resolve; });
  let pendingReads = 0;
  let rejectUpload = true;
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/api/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.endsWith('/profile')) return route.fulfill({ json: club });
    if (pathname === root || pathname === nightPath) {
      if (suspendReads) {
        pendingReads++;
        await nextRead;
      }
      const night = pathname === nightPath ? {
        id: '15', title: 'Архивная ночь', startsAt: '2025-11-28T20:00:00Z', endsAt: '2025-11-29T04:00:00Z', timezone: club.timezone,
      } : undefined;
      return route.fulfill({ json: { version: '1', publishedVersion: null, club, night, draft: { photos: [] }, assets: {} } });
    }
    if (pathname.endsWith('/calendar')) return route.fulfill({ json: { clubId: '9', name: club.name,
      version: '1', timezone: club.timezone, canWrite: true, weekly: [], holidays: [], exceptions: [], nights: [], invalidDates: [] } });
    if (pathname === root + '/archive') return route.fulfill({ json: { nights: [{ id: '15', title: 'Архивная ночь', date: '2025-11-28' }] } });
    if (pathname === root + '/upload' || pathname === nightPath + '/upload') {
      const id = route.request().headers()['idempotency-key'];
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      uploads.push(id);
      if (uploads.length === 3) {
        const multipart = route.request().postDataBuffer()!;
        expect(multipart.toString('latin1')).toMatch(/filename="cover.jpg"\s+Content-Type: image\/jpeg/i);
      }
      if (rejectUpload) {
        rejectUpload = false;
        return route.fulfill({ status: 422, json: { code: 'invalid_showcase_image' } });
      }
      const image = (variant: string) => ({
        url: pathname.replace('/upload', '/assets/') + id + '/' + variant,
        width: pathname === nightPath + '/upload' ? 160 : 1,
        height: pathname === nightPath + '/upload' ? 280 : 1,
      });
      return route.fulfill({ json: { assetId: id, preview: image('preview'), full: image('full') } });
    }
    if (pathname.includes('/assets/')) return route.fulfill({
      body: pathname.startsWith(nightPath) ? posterPng : png, contentType: 'image/png',
    });
    return route.fulfill({ status: 404 });
  });
  await page.goto('/app?mode=client&screen=management&resource=9#' + launch);
  const link = page.getByLabel('Гостевая ссылка клуба');
  await expect(link).toHaveValue('https://t.me/synthetic_bot?startapp=gc_9');
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined }));
  await page.getByRole('button', { name: 'Скопировать ссылку' }).click();
  await expect(link).toBeFocused();
  await expect(page.getByText('Скопируйте выделенную ссылку вручную.')).toBeVisible();
  await page.getByRole('button', { name: /Оформление клуба/ }).click();
  const logo = page.locator('input[type=file]').nth(0);
  await expect(logo).toBeEnabled();
  const choosing = page.waitForEvent('filechooser');
  await logo.tap();
  const picker = await choosing;
  suspendReads = true;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => pendingReads).toBeGreaterThan(0);
  await expect(logo).toBeEnabled({ timeout: 1500 });
  await picker.setFiles([]);
  await expect(logo).toBeEnabled();
  expect(uploads).toEqual([]);
  await logo.setInputFiles(failed);
  await expect(page.getByRole('alert')).toContainText('Не удалось открыть изображение');
  await logo.setInputFiles(file);
  await expect(page.getByRole('alert')).toContainText('Не удалось открыть файл');
  await logo.setInputFiles(file);
  await expect(page.getByRole('textbox', { name: /Описание изображения · Логотип/ })).toBeVisible();
  const cover = page.getByLabel('Загрузить · Обложка');
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(cover).toBeHidden();
  // WebKit can omit file bytes from Playwright's multipart request capture.
  // Inspect the actual File at fetch time as well as the wire headers.
  await page.evaluate(() => {
    const send = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const file = init?.body instanceof FormData && init.body.get('file');
      if (file instanceof File && file.name === 'cover.jpg') {
        const signature = new Uint8Array(await file.slice(0, 3).arrayBuffer());
        document.body.dataset.prepared = [file.type, ...signature].join(',');
      }
      return send(input, init);
    };
  });
  await expect(cover).toHaveAttribute('accept', 'image/jpeg,image/png,image/webp');
  await cover.setInputFiles({ name: 'cover.webp', mimeType: '', buffer: webp });
  expect(uploads).toHaveLength(2);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
  });
  await expect(page.getByRole('textbox', { name: /Описание изображения · Обложка/ })).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-prepared', 'image/jpeg,255,216,255');
  const photo = page.getByLabel('Добавить фотографии');
  await photo.setInputFiles(file);
  await expect(page.getByRole('textbox', { name: /Описание изображения · Фото 1/ })).toBeVisible();
  releaseRead();
  const presentation = page.getByLabel('Отображение логотипа');
  await expect(presentation).toHaveValue('MARK_AND_NAME');
  await expect(presentation.locator('option')).toHaveText(['Название рядом с логотипом', 'Название уже есть в логотипе']);
  const firstPhoto = page.getByRole('region', { name: 'Фото 1', exact: true });
  await firstPhoto.getByText('Положение в рамке', { exact: true }).click();
  await expect(firstPhoto.getByText(/Сдвигайте фото в рамке/)).toBeVisible();
  await firstPhoto.getByRole('slider', { name: 'По вертикали' }).focus();
  await page.keyboard.press('End');
  await expect(firstPhoto.locator('img')).toHaveCSS('object-position', '50% 100%');
  await presentation.selectOption('WORDMARK');
  await page.getByRole('button', { name: 'Предпросмотр' }).click();
  const preview = page.getByRole('dialog', { name: 'Предпросмотр гостевой витрины' });
  for (const [label, theme] of [['Светлая', 'light'], ['Тёмная', 'dark']]) {
    await preview.getByRole('button', { name: label, exact: true }).click();
    await expect(preview.locator('.gs-home')).toHaveAttribute('data-theme', theme);
    await expect(preview.locator('img.gs-wordmark')).toBeVisible();
    await expect(preview.getByRole('heading', { name: 'Контур' })).toHaveCSS('position', 'absolute');
  }
  await preview.getByRole('button', { name: 'Закрыть предпросмотр' }).click();
  await expect(page.getByRole('button', { name: 'Сохранить черновик' })).toBeEnabled();
  await page.getByText('Оформление ночей', { exact: true }).click();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: /Архивная ночь/ }).click();
  await page.getByLabel('Загрузить · Афиша').setInputFiles({ ...file, buffer: posterPng });
  await expect(page.getByRole('textbox', { name: /Описание изображения · Афиша/ })).toBeVisible();
  const poster = page.getByRole('region', { name: 'Афиша', exact: true });
  const full = poster.locator('img.gs-poster');
  await expect(full).toBeVisible();
  await expect(full).toHaveCSS('object-fit', 'contain');
  expect(await full.evaluate((image) => image.clientWidth / image.clientHeight)).toBeCloseTo(160 / 280, 2);
  await poster.getByText('Положение в календаре', { exact: true }).click();
  await expect(poster.locator('img.gs-thumb')).toHaveCSS('object-fit', 'cover');
  await page.getByLabel('Описание ночи').fill('Вечер живой музыки');
  await page.getByRole('button', { name: 'Предпросмотр' }).click();
  await expect(preview.locator('img.gs-preview')).toHaveCSS('object-fit', 'contain');
  await expect(preview.locator('.gs-night-summary')).toHaveText('Вечер живой музыки');
  await expect(preview.getByRole('button', { name: 'Выбрать стол' })).toBeDisabled();
  await preview.getByRole('button', { name: 'Полная афиша' }).click();
  await expect(preview.locator('img.gs-poster')).toHaveCSS('object-fit', 'contain');
  expect(new Set(uploads).size).toBe(5);
  expect(errors).toEqual([]);
});

test('eight-photo queue continues after server contention and after reconnecting', async ({ page }) => {
  const root = '/api/client/clubs/9/showcase';
  const club = { id: '9', clientId: '7', name: 'Контур', timezone: 'Europe/Moscow',
    permissions: ['client.club.read', 'client.club.profile.write'] };
  const jpeg = await testImage(page, 800, 560, 'image/jpeg');
  const attempts: string[] = [];
  const accepted: string[] = [];
  let saved: { assetId: string }[] = [];
  const asset = (id: string) => ({
    assetId: id,
    preview: { url: root + '/assets/' + id + '/preview', width: 800, height: 560 },
    full: { url: root + '/assets/' + id + '/full', width: 800, height: 560 },
  });
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const view = () => ({
      club, version: saved.length ? '2' : '1', publishedVersion: null, draft: { photos: saved },
      assets: Object.fromEntries(saved.map(({ assetId }) => [assetId, asset(assetId)])),
    });
    if (pathname.endsWith('/profile')) return route.fulfill({ json: club });
    if (pathname === root) return route.fulfill({ json: view() });
    if (pathname === root + '/upload') {
      const key = request.headers()['idempotency-key'];
      attempts.push(key);
      if ([3, 4, 5, 7].includes(attempts.length)) {
        return route.fulfill({ status: 503, json: { code: 'showcase_busy' } });
      }
      accepted.push(key);
      if (accepted.length === 4) {
        await page.evaluate(() => Object.defineProperty(navigator, 'onLine', { configurable: true, value: false }));
      }
      return route.fulfill({ json: asset(key) });
    }
    if (pathname === root + '/draft') {
      saved = request.postDataJSON().draft.photos;
      return route.fulfill({ json: view() });
    }
    if (pathname.startsWith(root + '/assets/')) return route.fulfill({ contentType: 'image/jpeg', body: jpeg });
    return route.fulfill({ status: 404 });
  });
  await page.goto('/app?mode=client&screen=management&resource=9#' + launch);
  await page.getByRole('button', { name: /Оформление клуба/ }).click();
  const gallery = page.getByRole('region', { name: 'Фотографии клуба' });
  const picker = gallery.locator('input[type=file]');
  await picker.setInputFiles(Array.from({ length: 9 }, (_, i) => ({
    name: `кадр-${i + 1}.jpg`, mimeType: 'image/jpeg', buffer: jpeg,
  })));
  await expect(gallery.getByText(/Обработано 3 из 9. Загружено 2/)).toBeVisible();
  await expect(gallery.getByText(/Сервер занят. Повторим отправку автоматически/)).toBeVisible();
  await page.getByRole('button', { name: 'К состоянию загрузки' }).click();
  await expect(gallery.getByRole('button', { name: 'Продолжить загрузку' })).toBeEnabled();
  expect(attempts.slice(2, 5)).toEqual(Array(3).fill(attempts[2]));
  await gallery.getByRole('button', { name: 'Продолжить загрузку' }).click();
  await expect(gallery.getByText(/кадр-5.jpg · Загрузка приостановлена/)).toBeVisible();
  await expect(gallery.getByText(/Обработано 5 из 9. Загружено 4/)).toBeVisible();
  expect(attempts[5]).toBe(attempts[2]);
  expect(attempts[6]).toBe(attempts[7]);
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    window.dispatchEvent(new Event('online'));
  });
  await expect(gallery.getByText(/Обработано 9 из 9. Загружено 8/)).toBeVisible();
  await expect(gallery.getByText(/кадр-9.jpg · Не отправлен/)).toBeVisible();
  await expect(picker).toBeDisabled();
  await expect(gallery.locator('img.gs-photo')).toHaveCount(8);
  await page.getByRole('button', { name: 'Сохранить черновик' }).click();
  await expect(page.getByText('Черновик сохранён', { exact: true })).toBeVisible();
  expect(saved.map(({ assetId }) => assetId)).toEqual(accepted);
  expect(new Set(accepted).size).toBe(8);
});

test('a fresh snapshot cannot change the slots reserved by a pending gallery batch', async ({ page }) => {
  const root = '/api/client/clubs/9/showcase';
  const club = { id: '9', clientId: '7', name: 'Контур', timezone: 'Europe/Moscow',
    permissions: ['client.club.read', 'client.club.profile.write'] };
  const jpeg = await testImage(page, 800, 560, 'image/jpeg');
  let remoteChanged = false;
  let releaseUpload = () => {};
  const delayed = new Promise<void>((resolve) => { releaseUpload = resolve; });
  const photos = Array.from({ length: 8 }, (_, i) => ({
    assetId: `10000000-0000-4000-8000-00000000000${i}`, alt: '', focusX: .5, focusY: .5,
  }));
  await page.route('**/api/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.endsWith('/profile')) return route.fulfill({ json: club });
    if (pathname === root) return route.fulfill({
      json: { club, version: remoteChanged ? '2' : '1', publishedVersion: null,
        draft: { photos: remoteChanged ? photos : [] }, assets: {} },
    });
    if (pathname === root + '/upload') {
      await delayed;
      const id = route.request().headers()['idempotency-key'];
      const image = (variant: string) => ({ url: root + '/assets/' + id + '/' + variant, width: 800, height: 560 });
      return route.fulfill({ json: { assetId: id, preview: image('preview'), full: image('full') } });
    }
    if (pathname.startsWith(root + '/assets/')) return route.fulfill({ contentType: 'image/jpeg', body: jpeg });
    return route.fulfill({ status: 404 });
  });
  await page.goto('/app?mode=client&screen=management&resource=9#' + launch);
  await page.getByRole('button', { name: /Оформление клуба/ }).click();
  const gallery = page.getByRole('region', { name: 'Фотографии клуба' });
  await gallery.locator('input[type=file]').setInputFiles({ name: 'интерьер.jpg', mimeType: 'image/jpeg', buffer: jpeg });
  await expect(gallery.getByText(/Загружаем файл/)).toBeVisible();
  remoteChanged = true;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByText('Черновик изменён в другом сеансе.', { exact: true })).toBeVisible();
  releaseUpload();
  await expect(gallery.getByText(/Обработано 1 из 1. Загружено 1/)).toBeVisible();
  await expect(gallery.getByRole('heading', { name: 'Фотографии клуба 1/8' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Сохранить черновик' })).toBeDisabled();
});

test('gallery reports every file and recovers a lost upload or save without duplicating writes', async ({ page }) => {
  await page.addInitScript(() => {
    const originalFetch = window.fetch.bind(window);
    const evidence: string[] = [];
    Object.assign(window, { galleryUploadHashes: evidence });
    window.fetch = async (input, init) => {
      if (String(input).endsWith('/showcase/upload') && init?.body instanceof FormData) {
        const file = init.body.get('file');
        if (file instanceof File) {
          const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
          evidence.push(Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join(''));
        }
      }
      return originalFetch(input, init);
    };
  });
  const root = '/api/client/clubs/9/showcase';
  const club = { id: '9', clientId: '7', name: 'Контур', timezone: 'Europe/Moscow',
    permissions: ['client.club.read', 'client.club.profile.write'] };
  const source = await readFile(new URL('../prototypes/guest-showcase/media/room.webp', import.meta.url));
  type Photo = { assetId: string; alt: string; focusX: number; focusY: number };
  let saved: { photos: Photo[] } = { photos: [] };
  let version = 1;
  let saveRequests = 0;
  let failPreview = true;
  let showcaseUnavailable = false;
  let holdConfirmation = false;
  let waitingConfirmation = false;
  let releaseConfirmation = () => {};
  const confirmationGate = new Promise<void>((resolve) => { releaseConfirmation = resolve; });
  const attempts: string[] = [];
  const stored = new Map<string, ReturnType<typeof uploaded>>();
  function uploaded(id: string) {
    return {
      assetId: id,
      preview: { url: root + '/assets/' + id + '/preview', width: 800, height: 560 },
      full: { url: root + '/assets/' + id + '/full', width: 800, height: 560 },
    };
  }
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    if (pathname.endsWith('/profile')) return route.fulfill({ json: club });
    if (pathname === root) {
      if (showcaseUnavailable) return route.fulfill({ status: 404, json: { code: 'not_found' } });
      const snapshot = {
        club, version: String(version), publishedVersion: null, draft: saved,
        assets: Object.fromEntries(saved.photos.map((photo) => [photo.assetId, stored.get(photo.assetId)])),
      };
      if (holdConfirmation) {
        holdConfirmation = false;
        waitingConfirmation = true;
        await confirmationGate;
      }
      return route.fulfill({ json: snapshot });
    }
    if (pathname === root + '/upload') {
      const key = request.headers()['idempotency-key'];
      attempts.push(key);
      if (attempts.length === 4 || attempts.length === 8) return route.abort('connectionreset');
      if (attempts.length === 9) return route.fulfill({ status: 409, json: { code: 'showcase_quota_exceeded' } });
      const asset = stored.get(key) ?? uploaded(key);
      stored.set(key, asset);
      if (attempts.length === 2) return route.abort('connectionreset');
      return route.fulfill({ json: asset });
    }
    if (pathname === root + '/draft') {
      saveRequests++;
      saved = request.postDataJSON().draft;
      version++;
      return route.abort('connectionreset');
    }
    if (pathname.includes('/assets/')) {
      if (failPreview && pathname.includes(attempts[0])) return route.abort('connectionreset');
      return route.fulfill({ contentType: 'image/png', body: png });
    }
    return route.fulfill({ status: 404 });
  });
  const open = async () => {
    await page.goto('/app?mode=client&screen=management&resource=9#' + launch);
    await page.getByRole('button', { name: /Оформление клуба/ }).click();
  };
  await open();
  const gallery = page.getByRole('region', { name: 'Фотографии клуба' });
  const picker = gallery.locator('input[type=file]');
  await expect(picker).toHaveAttribute('multiple', '');
  const [jpgData, pngData] = await page.evaluate(async (raw) => {
    const img = new Image();
    img.src = 'data:image/webp;base64,' + raw;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 800;
    canvas.height = 560;
    canvas.getContext('2d')!.drawImage(img, 0, 0, 800, 560);
    return [canvas.toDataURL('image/jpeg', .87), canvas.toDataURL('image/png')];
  }, source.toString('base64'));
  const jpeg = Buffer.from(jpgData.split(',')[1], 'base64');
  const png = Buffer.from(pngData.split(',')[1], 'base64');
  const jpg = (name: string) => ({ name: name + '.jpg', mimeType: 'image/jpeg', buffer: jpeg });
  await picker.setInputFiles(jpg('первое'));
  await expect(gallery.getByText(/первое.jpg · Файл загружен/)).toBeVisible();
  const retryThumbnail = gallery.getByRole('button', { name: 'Повторить загрузку миниатюры' });
  await expect(retryThumbnail).toBeVisible();
  failPreview = false;
  await retryThumbnail.click();
  await expect(gallery.locator('img.gs-photo')).toHaveCount(1);
  expect(attempts).toHaveLength(1);

  await picker.setInputFiles([
    { name: 'зал.png', mimeType: 'image/png', buffer: png },
    { name: 'повреждённый.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('test') },
    jpg('танцпол'), jpg('стойка'), jpg('свет'),
    { name: 'пустой.jpg', mimeType: 'image/jpeg', buffer: Buffer.alloc(0) },
    { name: 'пустой.png', mimeType: 'image/png', buffer: Buffer.alloc(0) },
    jpg('лишнее'),
  ]);
  const retry = gallery.getByRole('button', { name: 'Повторить ту же загрузку' });
  await expect(retry).toBeVisible();
  expect(stored.size).toBe(2);
  await retry.click();
  await expect(gallery.getByText(/танцпол.jpg · Ответ сервера не получен/)).toBeVisible();
  expect(stored.size).toBe(2);
  await retry.click();
  await expect(gallery.getByText(/свет.jpg · Файл загружен/)).toBeVisible();
  await expect(gallery.getByText(/повреждённый.jpg · Не удалось загрузить/)).toBeVisible();
  await expect(gallery.getByText(/лишнее.jpg · Не отправлен/)).toBeVisible();
  expect(attempts[1]).toBe(attempts[2]);
  expect(attempts[3]).toBe(attempts[4]);
  const payloads = await page.evaluate(() => (window as Window & { galleryUploadHashes?: string[] }).galleryUploadHashes);
  expect(payloads).toHaveLength(attempts.length);
  expect(payloads?.[1]).toBe(payloads?.[2]);
  expect(payloads?.[3]).toBe(payloads?.[4]);
  expect(stored.size).toBe(5);
  const lastPhoto = attempts.at(-1);
  await picker.setInputFiles(jpg('сверх квоты'));
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(gallery.getByText(/Хранилище клуба заполнено/)).toBeVisible();
  await expect(retry).toHaveCount(0);
  expect(attempts[7]).toBe(attempts[8]);
  expect(stored.size).toBe(5);
  await gallery.getByRole('textbox', { name: 'Описание изображения · Фото 5' }).fill('Последний кадр');
  const nativeVisibility = (visible: boolean) => page.evaluate((active) => {
    const telegram = window.Telegram as unknown as { WebView: { receiveEvent(type: string, data: object): void } };
    telegram.WebView.receiveEvent('visibility_changed', { is_visible: active });
  }, visible);
  await nativeVisibility(false);
  await expect(gallery).toBeHidden();
  await nativeVisibility(true);
  await expect(gallery.getByRole('textbox', { name: 'Описание изображения · Фото 5' })).toHaveValue('Последний кадр');
  await gallery.getByRole('button', { name: 'Поднять: Фото 5' }).click();
  await page.getByRole('button', { name: 'Сохранить черновик' }).click();
  await page.getByRole('button', { name: 'Проверить состояние' }).click();
  await expect(page.getByText('Черновик сохранён', { exact: true })).toBeVisible();
  expect(saveRequests).toBe(1);
  expect(saved.photos[3].assetId).toBe(lastPhoto);
  await page.goto('about:blank');
  await open();
  await expect(gallery.locator('img.gs-photo')).toHaveCount(5);
  await expect(gallery.getByRole('textbox', { name: 'Описание изображения · Фото 4' })).toHaveValue('Последний кадр');
  expect(saveRequests).toBe(1);

  await picker.setInputFiles(jpg('шестое'));
  await expect(gallery.locator('img.gs-photo')).toHaveCount(6);
  await page.getByRole('button', { name: 'Сохранить черновик' }).click();
  holdConfirmation = true;
  await page.getByRole('button', { name: 'Проверить состояние' }).click();
  await expect.poll(() => waitingConfirmation).toBe(true);
  expect(saved.photos).toHaveLength(6);
  saved = { photos: saved.photos.slice(0, -1) };
  version++;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByText('Черновик изменён в другом сеансе.', { exact: true })).toBeVisible();
  releaseConfirmation();
  await expect(page.getByText('Черновик изменился в другом сеансе. Проверьте актуальную версию.')).toBeVisible();
  await expect(page.getByText('Черновик сохранён', { exact: true })).toHaveCount(0);
  await expect(gallery.locator('img.gs-photo')).toHaveCount(6);

  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Открыть актуальную версию' }).click();
  await page.getByLabel('Отображение логотипа').selectOption('WORDMARK');
  await page.getByRole('button', { name: 'Сохранить черновик' }).click();
  showcaseUnavailable = true;
  await page.getByRole('button', { name: 'Проверить состояние' }).click();
  await expect(page.getByText('Доступ утрачен или запись недоступна. Вернитесь в кабинет и обновите данные.')).toBeVisible();
  await page.getByRole('button', { name: 'Назад', exact: true }).click();
  await expect(page.getByRole('button', { name: /Оформление клуба/ })).toBeVisible();
  expect(saveRequests).toBe(3);
});

for (const theme of ['light', 'dark'] as const) {
  test(`club appearance instructions and isolated example in ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 760 });
    const club = { id: '1', clientId: '7', clientName: 'Сеть', name: 'Действующий клуб', timezone: 'Europe/Moscow',
      permissions: ['client.club.read', 'client.club.profile.write'] };
    await page.route('**/api/**', (route) => {
      expect(route.request().method()).toBe('GET');
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/profile')) return route.fulfill({ json: club });
      if (path.endsWith('/showcase')) return route.fulfill({ json: { version: '1', publishedVersion: null, club, draft: { photos: [] }, assets: {} } });
      return route.fulfill({ status: 404 });
    });
    await page.goto('/app?mode=client&screen=management&resource=1#' + launch);
    await page.getByRole('button', { name: /Оформление клуба/ }).click();
    await telegramTheme(page, theme);
    await expect(page.getByText(/На обложке название появится под знаком/)).toBeVisible();
    await expect(page.getByText(/статический WebP.*32 МиБ/)).toBeVisible();
    await expect(page.getByText(/1536 × 864.*16:9/)).toBeVisible();
    await expect(page.getByText(/1600 × 1200.*4:3/)).toBeVisible();
    await screenshot(page, `04-appearance-editor-320-${theme}`);
    await page.getByRole('button', { name: 'Посмотреть пример' }).click();
    const demo = page.getByRole('dialog', { name: 'Пример оформления клуба' });
    await demo.getByRole('button', { name: theme === 'light' ? 'Светлая' : 'Тёмная' }).click();
    await expect(demo.getByRole('heading', { name: 'Контур' })).toBeVisible();
    await expect(demo.getByText(/Демонстрация/)).toBeVisible();
    await expect(demo.getByRole('img', { name: 'Интерьер демонстрационного клуба' })).toBeVisible();
    await screenshot(page, `05-appearance-example-320-${theme}`);
    await demo.getByRole('button', { name: /Ночной ритм/ }).evaluate((item) => item.scrollIntoView({ block: 'end' }));
    await screenshot(page, `05-appearance-example-reports-320-${theme}`);
    await demo.getByRole('button', { name: /Ночной ритм/ }).click();
    await expect(demo.getByRole('heading', { name: 'Ночной ритм' })).toBeVisible();
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`photo report editor, publication and guest album at 320 px in ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 760 });
    await page.addInitScript((mode) => localStorage.setItem('clubs.guest.directory.theme', mode), theme);
    const reportId = 'a0b99453-0b7f-455f-9475-258fb08710f2';
    const staff = '/api/client/clubs/1/photo-reports';
    const guest = '/api/guest-cabinet/clubs/1/photo-reports';
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+nmWQAAAAASUVORK5CYII=', 'base64');
    const captureMedia = process.env.CLB_PHOTO_REPORT_CAPTURE_MEDIA;
    const images = captureMedia ? await Promise.all(['room.jpg', 'booth.jpg'].map((file) => readFile(join(captureMedia, file)))) : [png, png];
    const club = { id: '1', clientId: '7', clientName: 'Сеть', name: 'Контур', timezone: 'Europe/Moscow',
      permissions: ['client.club.read', 'client.club.profile.write'] };
    type Draft = { title: string; eventDate: string; photos: string[]; cover: string | null };
    let created = false;
    let version = 1;
    let draft: Draft = { title: '', eventDate: '', photos: [], cover: null };
    let published: Draft | null = null;
    const assets = new Set<string>();
    const uploadIds: string[] = [];
    const guestFull: string[] = [];
    const quota = () => ({ clubBytes: assets.size * 100_000, clubLimit: 384 * 1024 ** 2, albumCount: Number(created), albumLimit: 24, photoLimit: 40 });
    const ref = (root: string, id: string, variant: string) => ({
      url: `${root}/${reportId}/assets/${id}/${variant}`, width: 800, height: 600, alt: '',
    });
    const pair = (root: string, id: string) => ({ preview: ref(root, id, 'preview'), full: ref(root, id, 'full') });
    const summary = (root: string, value: Draft) => ({
      id: reportId, title: value.title, eventDate: value.eventDate, photoCount: value.photos.length,
      published: Boolean(published), cover: value.cover ? ref(root, value.cover, 'preview') : undefined,
    });
    const snapshot = () => ({ report: summary(staff, draft), draft: version === 1 ? {} : draft,
      version: String(version), quota: quota(),
      hasUnpublishedEdits: published !== null && JSON.stringify(draft) !== JSON.stringify(published),
      assets: Object.fromEntries([...assets].map((id) => [id, pair(staff, id)])) });
    await page.route('**/api/**', (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname;
      if (path.endsWith('/profile')) return route.fulfill({ json: club });
      if (path === staff) return route.fulfill({ json: { items: created ? [summary(staff, draft)] : [], quota: quota() } });
      if (path === staff + '/create') { created = true; return route.fulfill({ json: snapshot() }); }
      if (path === staff + '/' + reportId) return route.fulfill({ json: snapshot() });
      if (path.endsWith('/upload')) {
        const id = request.headers()['idempotency-key'];
        expect(id).toBeTruthy();
        uploadIds.push(id);
        assets.add(id);
        if (theme === 'dark' && uploadIds.length === 2) {
          return route.fulfill({ json: { id, asset: pair(staff, id) } });
        }
        return route.fulfill({ json: { id, asset: pair(staff, id), quota: quota() } });
      }
      if (path.endsWith('/draft')) {
        const body = request.postDataJSON();
        expect(body.version).toBe(String(version));
        draft = body.draft;
        version++;
        return route.fulfill({ json: snapshot() });
      }
      if (path.endsWith('/publication')) {
        const body = request.postDataJSON();
        expect(body.version).toBe(String(version));
        published = body.visible ? draft : null;
        version++;
        return route.fulfill({ json: snapshot() });
      }
      if (path.includes('/assets/')) {
        if (path.startsWith(guest) && path.endsWith('/full')) guestFull.push(path);
        const index = [...assets].indexOf(path.split('/').at(-2) ?? '');
        return route.fulfill({ contentType: captureMedia ? 'image/jpeg' : 'image/png', body: images[index === 1 ? 1 : 0] });
      }
      if (path === guest) return route.fulfill({ json: { items: published ? [summary(guest, published)] : [], hasMore: false } });
      if (path === guest + '/' + reportId && published) return route.fulfill({ json: {
        report: summary(guest, published), photos: published.photos.map((id) => pair(guest, id)),
      } });
      if (path === '/api/guest-cabinet/entry') return route.fulfill({ json: { clubs: [club], canBrowseCatalogue: true } });
      if (path === '/api/guest-cabinet') return route.fulfill({ json: {
        ...club, clubId: '1', guestId: '11', guestName: 'Анна', nights: [], bookings: [], holdMinutes: 5, retentionMinutes: 30,
      } });
      return route.fulfill({ status: 404 });
    });

    await page.goto('/app?mode=client&screen=management&resource=1#' + launch);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.getByRole('button', { name: /Фотоотчёты/ }).click();
    await page.getByRole('button', { name: 'Создать фотоотчёт' }).click();
    await telegramTheme(page, theme);
    await expect(page.getByLabel('Название вечеринки')).toHaveValue('');
    await page.getByRole('button', { name: 'Назад', exact: true }).click();
    await page.getByRole('button', { name: /Без названия/ }).click();
    await expect(page.getByLabel('Название вечеринки')).toHaveValue('');
    await expect(page.getByLabel('Дата вечеринки')).toHaveValue('');
    await page.getByLabel('Название вечеринки').fill('Ночной ритм');
    await page.getByLabel('Дата вечеринки').fill('2025-11-28');
    await page.locator('input[type=file]').setInputFiles([
      { name: 'first.png', mimeType: 'image/png', buffer: png },
      { name: 'second.png', mimeType: 'image/png', buffer: png },
    ]);
    if (theme === 'dark') {
      await expect(page.getByRole('alert')).toContainText('Не удалось проверить ответ сервера');
      await page.getByRole('button', { name: 'Повторить загрузку' }).click();
      await expect(page.getByRole('radio', { name: 'Обложка · фото 2' })).toBeVisible();
      expect(uploadIds[2]).toBe(uploadIds[1]);
    } else {
      await expect(page.getByText('Загружено фото: 2.')).toBeVisible();
    }
    await page.getByRole('button', { name: 'Переместить фото 2 выше' }).click();
    await page.getByRole('radio', { name: 'Обложка · фото 1' }).check();
    await page.getByRole('button', { name: 'Сохранить черновик' }).click();
    await expect(page.getByText('Черновик сохранён.')).toBeVisible();
    expect(errors).toEqual([]);
    expect(draft.photos[0]).toBe([...assets][1]);
    expect(draft.cover).toBe(draft.photos[0]);
    await screenshot(page, `06-photo-report-editor-320-${theme}`);
    await page.getByLabel('Название вечеринки').evaluate((node) => {
      for (let current: HTMLElement | null = node; current; current = current.parentElement) current.scrollTop = 0;
      window.scrollTo(0, 0);
    });
    await screenshot(page, `06-photo-report-editor-top-320-${theme}`);
    await page.getByRole('button', { name: 'Опубликовать', exact: true }).click();
    await page.getByRole('button', { name: 'Подтвердить', exact: true }).click();
    await expect(page.getByText('Опубликован', { exact: true })).toBeVisible();
    await page.goto('/app?startapp=gc_1#' + launch);
    await expect(page.getByRole('heading', { name: 'Фотоотчёты' })).toBeVisible();
    await expect(page.locator('.gs-report-cover[src^="blob:"]')).toBeVisible();
    await screenshot(page, `07-guest-photo-reports-320-${theme}`);
    expect(guestFull).toEqual([]);
    await page.getByRole('button', { name: /Ночной ритм/ }).click();
    await expect(page.getByRole('heading', { name: 'Ночной ритм' })).toBeVisible();
    await expect(page.locator('.gs-photo[src^="blob:"]')).toHaveCount(2);
    await screenshot(page, `08-guest-album-320-${theme}`);
    expect(guestFull).toEqual([]);
    await page.getByRole('button', { name: /Открыть фотографию 1/ }).click();
    await expect(page.getByRole('heading', { name: 'Фото 1 из 2' })).toBeVisible();
    await page.getByRole('button', { name: 'Следующая фотография' }).click();
    await expect(page.getByRole('heading', { name: 'Фото 2 из 2' })).toBeVisible();
    await expect.poll(() => guestFull.length).toBeGreaterThan(0);
    await page.getByRole('button', { name: 'Закрыть фотографию' }).click();
    await page.getByRole('button', { name: 'Назад', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Все фотоотчёты' })).toBeVisible();
  });
}
