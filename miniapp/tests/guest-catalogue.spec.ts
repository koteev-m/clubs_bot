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
      if (rejectUpload) {
        rejectUpload = false;
        return route.fulfill({ status: 422, json: { code: 'invalid_showcase_image' } });
      }
      const image = (variant: string) => ({ url: pathname.replace('/upload', '/assets/') + id + '/' + variant, width: 1, height: 1 });
      return route.fulfill({ json: { assetId: id, preview: image('preview'), full: image('full') } });
    }
    if (pathname.includes('/assets/')) return route.fulfill({ body: png, contentType: 'image/png' });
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
  await cover.setInputFiles({ ...file, mimeType: '' });
  expect(uploads).toHaveLength(2);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
  });
  await expect(page.getByRole('textbox', { name: /Описание изображения · Обложка/ })).toBeVisible();
  const photo = page.getByLabel('Добавить фотографию', { exact: false });
  await photo.setInputFiles(file);
  await expect(page.getByRole('textbox', { name: /Описание изображения · Фото 1/ })).toBeVisible();
  releaseRead();
  const presentation = page.getByLabel('Отображение логотипа');
  await expect(presentation).toHaveValue('MARK_AND_NAME');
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
  await page.getByLabel('Загрузить · Афиша').setInputFiles(file);
  await expect(page.getByRole('textbox', { name: /Описание изображения · Афиша/ })).toBeVisible();
  expect(new Set(uploads).size).toBe(5);
  expect(errors).toEqual([]);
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
    await expect(page.getByText(/Знак рядом с названием клуба/)).toBeVisible();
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
