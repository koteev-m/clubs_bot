import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';
import { telegramTheme } from './telegram-theme';

test.use({ viewport: { width: 320, height: 704 } });

const launch = new URLSearchParams({
  tgWebAppData: 'synthetic-guest',
  tgWebAppVersion: '7.10',
  tgWebAppPlatform: 'ios',
});
const uuid = '7dc17819-60e8-48d7-8a95-1a16f7ddb270';
const scope = '/api/guest-cabinet';
const fixedQuote = (rubles: string) => ({
  mode: 'FIXED', baseMinor: String(Number(rubles) * 100), extraMinor: '0',
  includedGuests: null, special: false, version: 'a'.repeat(64),
});
const directory = { clubs: [{ id: '1', name: 'Клуб на набережной', address: 'Набережная, 3' }] };
const start = new Date(Date.now() + 86400000);
start.setUTCHours(20, 0, 0, 0);
const end = new Date(start.getTime() + 9 * 3600000);
const night = {
  id: '15', businessDate: start.toISOString().slice(0, 10), title: 'Вечер',
  timezone: 'Europe/Moscow', startsAt: start.toISOString(), endsAt: end.toISOString(),
  cutoffAt: new Date(end.getTime() - 7200000).toISOString(),
};

async function capture(page: Page, name: string) {
  const target = name.startsWith('journey-') ? process.env.CLB_GUEST_JOURNEY_SCREENSHOTS : process.env.CLB_GUEST_SCREENSHOTS;
  const path = target && test.info().project.name === 'chromium'
    ? join(target, name) : test.info().outputPath(name);
  const offset = await page.evaluate(() => {
    const top = window.scrollY;
    window.scrollTo(0, document.documentElement.scrollHeight);
    return top;
  });
  await page.screenshot({ path, fullPage: true });
  await page.evaluate((top) => window.scrollTo(0, top), offset);
}

for (const variant of [{ width: 320, theme: 'dark' }, { width: 390, theme: 'light' }]) {
  test(`packaged guest flow at ${variant.width} px in the ${variant.theme} theme`, async ({ page }) => {
    await page.setViewportSize({ width: variant.width, height: 760 });
    await page.addInitScript((theme) => localStorage.setItem('clubs.guest.1.11.theme', theme), variant.theme);
    const photo = (name: string) => capture(page, `${name}-${variant.width}-${variant.theme}.png`);
    const noOverflow = async () =>
      expect(await page.locator('.gc-shell').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(variant.width);
    const nonzero = variant.theme === 'light';
    const minDeposit = nonzero ? '8000' : '0';
    let calls = 0;
    let homeReads = 0;
    let confirmationStarted!: () => void;
    let releaseConfirmation!: () => void;
    const pendingConfirmation = new Promise<void>((resolve) => { confirmationStarted = resolve; });
    const confirmationReply = new Promise<void>((resolve) => { releaseConfirmation = resolve; });
    let confirmationKey = '';
    let sent = false;
    let booking: object | undefined;
    await page.route('**/api/**', async (route) => {
      const req = route.request();
      const pathname = new URL(req.url()).pathname;
      expect(req.headers()['x-telegram-init-data']).toBe('synthetic-guest');
      if (pathname === '/api/platform/access') return route.fulfill({ status: 403, json: { code: 'forbidden' } });
      if (pathname === scope + '/entry') return route.fulfill({ json: directory });
      if (pathname === scope) {
        homeReads += 1;
        return route.fulfill({ json: {
          clubId: '1', name: 'Клуб на набережной', address: 'Набережная, 3', timezone: night.timezone,
          guestName: 'Анна', username: 'anna', guestId: '11', holdMinutes: 5, retentionMinutes: 30,
          supportReady: true, nights: [night], bookings: booking ? [booking] : [],
        } });
      }
      if (pathname.endsWith('/nights/15')) return route.fulfill({ json: { night, halls: [{
        id: '1', name: 'Зал', layoutRevision: '1', plan: { sha256: 'a'.repeat(64) }, tables: [
          { id: '2', label: 'У окна', tableNumber: 2, available: true, capacity: 5, minDeposit, x: 0.50, y: 0.50 },
        ],
      }] } });
      if (pathname.endsWith('/plan')) return route.fulfill({
        contentType: 'image/png',
        body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXcAAAAASUVORK5CYII=', 'base64'),
      });
      if (pathname.endsWith('/holds')) return route.fulfill({ json: {
        id: uuid, expiresAt: new Date(Date.now() + 300000).toISOString(), minDeposit, retentionMinutes: 30,
        tableId: '2', night, capacity: 5, depositRule: fixedQuote(minDeposit),
      } });
      if (pathname.endsWith('/bookings')) {
        calls += 1;
        confirmationKey = req.headers()['idempotency-key'];
        const payload = req.postDataJSON();
        expect(payload.guests).toBe(3);
        expect(payload).not.toHaveProperty('accepted');
        expect(payload.expectedDepositMinor).toBe(fixedQuote(minDeposit).baseMinor);
        expect(payload.arrivalAt.slice(11, 16)).toBe('21:30');
        if (!nonzero) {
          confirmationStarted();
          await confirmationReply;
        }
        booking = { ...night, id: uuid, nightId: night.id, hallName: 'Зал', tableNumber: 2, guests: 3,
          status: 'BOOKED', upcoming: true, arrivalAt: payload.arrivalAt,
          waitUntil: new Date(Date.parse(payload.arrivalAt) + (nonzero ? 30 : 50) * 60000).toISOString(),
          retentionMinutes: 30, waitExtended: !nonzero, bookingName: 'Анна',
          minDeposit, agreementMinor: nonzero ? '850000' : null, receivedMinor: nonzero ? '300000' : '0', canCancel: true };
        return nonzero ? route.abort('failed') : route.fulfill({ status: 201, json: booking });
      }
      if (pathname.endsWith('/booking-result')) {
        expect(req.headers()['idempotency-key']).toBe(confirmationKey);
        return route.fulfill({ json: booking });
      }
      if (pathname.endsWith('/cancel')) {
        booking = { ...booking, status: 'CANCELLED', upcoming: false, canCancel: false };
        return route.fulfill({ json: booking });
      }
      if (pathname.endsWith('/tickets') && req.method() === 'POST') {
        expect(req.postDataJSON()).toMatchObject({ clubId: 1, topic: 'booking' });
        expect(req.postDataJSON().text).toMatch(/^Бронь стола № 2 · .*\n\nМожно ли приехать позже\?$/);
        sent = true;
        return route.fulfill({ json: { id: 3 } });
      }
      if (pathname.endsWith('/tickets/my')) return route.fulfill({ json: [
        { id: 3, clubId: 1, topic: 'booking', status: 'in_progress', updatedAt: night.startsAt },
      ] });
      if (pathname.endsWith('/tickets/my/3')) return route.fulfill({ json: {
        ticket: { id: 3, clubId: 1, topic: 'booking', status: 'in_progress' },
        messages: [
          { id: 1, senderType: 'guest', createdAt: night.startsAt, text: 'Можно ли приехать позже?' },
          { id: 2, senderType: 'agent', createdAt: night.startsAt, text: 'Здравствуйте, Анна! Мы продлили ожидание до 01:20.' },
        ],
      } });
      return route.fulfill({ status: 404 });
    });

    await page.goto('/app?mode=guest-cabinet&club=1#' + launch);
    await expect(page.getByRole('heading', { name: 'Клуб на набережной' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Владелец платформы' })).toHaveCount(0);
    await expect(page.getByText('Ближайшая ночь', { exact: true })).toBeVisible();
    await expect(page.getByText(/Удержание|Ожидание после/)).toHaveCount(0);
    await noOverflow();
    await photo('01-home');
    await page.getByRole('button', { name: /Выбрать стол/ }).click();
    await page.getByRole('button', { name: 'Схема', exact: true }).click();
    await expect(page.getByRole('img', { name: 'Схема зала «Зал»' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Стол 2, доступен', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Список', exact: true }).click();
    await page.getByRole('button', { name: /У окна/ }).click();
    await page.getByLabel('Гостей', { exact: true }).fill('3');
    await page.getByLabel('Время приезда').fill('00:30');
    await page.getByRole('button', { name: 'Главная', exact: true }).click();
    await page.getByRole('button', { name: 'Продолжить оформление' }).click();
    await expect(page.getByLabel('Гостей', { exact: true })).toHaveValue('3');
    await expect(page.getByLabel('Время приезда')).toHaveValue('00:30');
    await expect(page.getByText(/На оформление осталось/)).toBeVisible();
    await expect(page.getByText(/Бронь держится 30 мин. после указанного приезда — до 01:00/)).toBeVisible();
    await expect(page.locator('.gc-arrival-date')).toBeVisible();
    await expect(page.getByRole('checkbox', { name: /Принимаю условия бронирования/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Подтвердить бронь' })).toBeEnabled();
    await page.getByLabel(/Телефон/).fill('+79991234567');
    await page.getByRole('button', { name: 'Напишите клубу' }).click();
    await expect(page.getByText(/^Оформление стола № 2 ·/)).toBeVisible();
    await page.getByRole('button', { name: 'Назад', exact: true }).click();
    await expect(page.getByLabel(/Телефон/)).toHaveValue('+79991234567');
    await page.getByLabel(/Телефон/).clear();
    await page.getByLabel(/Телефон/).blur();
    await noOverflow();
    await photo('02-checkout');
    const beforeConfirmation = homeReads;
    await page.getByRole('button', { name: 'Подтвердить бронь' }).click();
    if (nonzero) {
      await expect(page.getByRole('button', { name: 'Проверить результат' })).toBeVisible();
      await page.getByRole('button', { name: 'Проверить результат' }).click();
    } else {
      const recovery = page.getByRole('button', { name: 'Проверить результат' });
      try {
        await pendingConfirmation;
        await expect(recovery).toBeVisible();
        await page.evaluate(() => {
          Object.defineProperty(document, 'hidden', { configurable: true, value: true });
          document.dispatchEvent(new Event('visibilitychange'));
        });
        await expect(recovery).toBeHidden();
        await page.evaluate(() => {
          Object.defineProperty(document, 'hidden', { configurable: true, value: false });
          document.dispatchEvent(new Event('visibilitychange'));
        });
        await expect.poll(() => homeReads).toBeGreaterThan(beforeConfirmation);
        await expect(recovery).toBeVisible();
        expect(booking).toBeUndefined();
      } finally {
        releaseConfirmation();
      }
    }
    await expect(page.getByRole('heading', { name: 'Бронь подтверждена' })).toBeVisible();
    if (!nonzero) {
      expect(homeReads).toBeGreaterThanOrEqual(beforeConfirmation + 2);
      expect(await page.evaluate(() => localStorage.getItem('clubs.guest.1.11.checkout'))).toBeNull();
    }
    await page.getByRole('button', { name: 'К моим броням' }).click();
    await page.getByRole('button', { name: /Стол № 2/ }).click();
    await expect(page.getByRole('heading', { name: 'Клуб на набережной' })).toBeVisible();
    await expect(page.getByText('Внесено')).toBeVisible();
    await expect(page.getByText('Депозит по брони')).toHaveCount(nonzero ? 1 : 0);
    await expect(page.getByText('Минимум за стол', { exact: true })).toHaveCount(nonzero ? 1 : 0);
    await expect(page.getByText('Без минимального депозита')).toHaveCount(nonzero ? 0 : 1);
    if (nonzero) {
      await expect(page.getByText(/Бронь держится 30 мин/)).toContainText('до 01:00');
      await expect(page.getByText(/8\u00a0500\s₽/)).toBeVisible();
      await expect(page.getByText(/3\u00a0000\s₽/)).toBeVisible();
    } else {
      await expect(page.getByText(/Бронь продлена до 01:20/)).toBeVisible();
      await expect(page.getByText(/30 мин/)).toHaveCount(0);
    }
    await expect(page.getByText('Europe/Moscow')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Как добраться' })).toHaveAttribute('href', /maps\/search/);
    await expect(page.getByText('На входе назовите имя в брони или номер стола.')).toBeVisible();
    const directions = await page.getByRole('link', { name: 'Как добраться' }).boundingBox();
    const cancel = await page.getByRole('button', { name: 'Отменить бронь', exact: true }).boundingBox();
    expect(directions!.y + directions!.height).toBeLessThanOrEqual(cancel!.y);
    await noOverflow();
    await photo('03-booking');
    expect(calls).toBe(1);
    await page.getByRole('button', { name: 'Напишите клубу' }).click();
    await expect(page.getByText(/^Бронь стола № 2 ·/)).toBeVisible();
    await page.getByRole('button', { name: 'Назад', exact: true }).click();
    await expect(page.getByRole('link', { name: 'Как добраться' })).toBeVisible();
    await page.getByRole('button', { name: 'Связаться с клубом' }).click();
    await page.getByLabel('Сообщение').fill('Можно ли приехать позже?');
    await page.getByRole('button', { name: 'Отправить' }).click();
    await expect(page.getByText('Мы продлили ожидание', { exact: false })).toBeVisible();
    expect(sent).toBe(true);
    await noOverflow();
    await photo('04-support');
    await page.getByRole('button', { name: 'К обращениям' }).click();
    await page.getByRole('button', { name: 'Назад', exact: true }).click();
    await page.getByRole('button', { name: 'Отменить бронь', exact: true }).click();
    await page.getByRole('button', { name: 'Подтвердить отмену' }).click();
    await expect(page.getByText(/Отменена/)).toBeVisible();
    await expect(page.getByText(/Бронь продлена до|Бронь держится/)).toHaveCount(0);
    await page.getByRole('button', { name: 'Профиль', exact: true }).click();
    await expect(page.locator('.gc-shell')).toHaveAttribute('data-theme', variant.theme);
    await expect(page.getByText('@anna')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Мои обращения' })).toBeVisible();
    await noOverflow();
    await photo('05-profile');
    const otherTheme = nonzero ? 'dark' : 'light';
    await page.getByLabel('Тема оформления').selectOption(otherTheme);
    const shell = page.locator('.gc-shell');
    await expect(shell).toHaveAttribute('data-theme', otherTheme);
    await expect(shell).toHaveCSS('background-color', nonzero ? 'rgb(16, 25, 27)' : 'rgb(244, 246, 242)');
    await telegramTheme(page, variant.theme as 'light' | 'dark', page.locator('#root > [data-theme]'));
    await expect(shell).toHaveCSS('color-scheme', otherTheme);
    await page.getByLabel('Тема оформления').selectOption('auto');
    await expect(shell).toHaveCSS('color-scheme', variant.theme);
    await telegramTheme(page, otherTheme, shell);
    await expect(shell).toHaveAttribute('data-theme', 'auto');

  });
}

test('owner switches modes in one Telegram document and rechecks permissions', async ({ page }) => {
  let checks = 0;
  await page.route('**/api/**', (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    expect(req.headers()['x-telegram-init-data']).toBe('synthetic-guest');
    if (path === '/api/platform/access') {
      checks += 1;
      return route.fulfill({ json: { platformOwner: true } });
    }
    if (path === scope + '/entry') return route.fulfill({ json: directory });
    if (path === scope) return route.fulfill({ json: {
      clubId: '1', name: 'Клуб на набережной', timezone: night.timezone, guestId: '11',
      holdMinutes: 5, retentionMinutes: 30, supportReady: false, nights: [], bookings: [],
    } });
    return route.fulfill({ json: { items: [], nextCursor: null, clients: 0, archivedClients: 0, clubs: 0, activeMembers: 0, openInvitations: 0 } });
  });
  await page.goto('/app?mode=cabinet#' + launch);
  const modes = page.getByRole('navigation', { name: 'Режим кабинета' });
  await expect(modes.getByRole('button', { name: 'Владелец платформы' })).toHaveAttribute('aria-pressed', 'true');
  await modes.getByRole('button', { name: 'Гость', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Клубы', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Клуб на набережной/ }).click();
  await expect(page.getByRole('heading', { name: 'Клуб на набережной' })).toBeVisible();
  await expect(modes.getByRole('button', { name: 'Гость', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(modes).toBeHidden();
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(modes.getByRole('button', { name: 'Гость', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await modes.getByRole('button', { name: 'Владелец платформы', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Управление платформой' })).toBeVisible();
  expect(checks).toBeGreaterThanOrEqual(3);
});

test('wait copy uses the real close, adds the date at midnight and follows booking state', async ({ page }) => {
  const earlyArrival = new Date(start.getTime() + 50 * 60000).toISOString();
  const deadlineAcrossMidnight = new Date(start.getTime() + 80 * 60000).toISOString();
  let booking = {
    ...night, id: uuid, nightId: night.id, tableNumber: 2, guests: 3, hallName: 'Зал',
    arrivalAt: earlyArrival, waitUntil: deadlineAcrossMidnight, retentionMinutes: 30,
    waitExtended: false, waitingExpired: false, entryStatus: '',
    status: 'BOOKED', upcoming: true, minDeposit: '0', agreementMinor: null, receivedMinor: '0', canCancel: true,
  };
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/platform/access') return route.fulfill({ status: 403 });
    if (path === scope + '/entry') return route.fulfill({ json: directory });
    if (path === scope) return route.fulfill({ json: {
      clubId: '1', name: 'Клуб на набережной', timezone: night.timezone, guestId: '11',
      holdMinutes: 5, retentionMinutes: 30, supportReady: true, nights: [night], bookings: [booking],
    } });
    if (path.endsWith('/nights/15')) return route.fulfill({ json: { night, halls: [{
      id: '1', name: 'Зал', plan: null, tables: [
        { id: '2', label: 'У окна', tableNumber: 2, available: true, capacity: 5, minDeposit: '0' },
      ],
    }] } });
    if (path.endsWith('/holds')) return route.fulfill({ json: {
      id: uuid, expiresAt: new Date(Date.now() + 300000).toISOString(),
      minDeposit: '0', retentionMinutes: 30, tableId: '2', night,
    } });
    return route.fulfill({ status: 404 });
  });
  const openBooking = async () => {
    await page.goto('about:blank');
    await page.goto('/app?mode=guest-cabinet&club=1#' + launch);
    await page.getByRole('button', { name: 'Мои брони', exact: true }).click();
    await page.getByRole('button', { name: /Стол № 2/ }).click();
  };
  await openBooking();
  await expect(page.getByText(/Бронь держится 30 мин.*до 00:20 \(/)).toBeVisible();
  booking = { ...booking, arrivalAt: new Date(end.getTime() - 10 * 60000).toISOString(), waitUntil: night.endsAt };
  await openBooking();
  await expect(page.getByText(/Бронь держится до закрытия клуба — 08:00/)).toBeVisible();
  await expect(page.getByText(/30 мин/)).toHaveCount(0);
  await capture(page, '06-closing-limit-320.png');
  booking = { ...booking, waitingExpired: true };
  await openBooking();
  await expect(page.getByText(/Срок ожидания истёк в 08:00/)).toBeVisible();
  booking = { ...booking, waitingExpired: false, entryStatus: 'ARRIVED' };
  await openBooking();
  await expect(page.getByText('Приход отмечен')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Напишите клубу' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Главная', exact: true }).click();
  await page.getByRole('button', { name: 'Выбрать стол' }).click();
  await page.getByRole('button', { name: /У окна/ }).click();
  await page.getByLabel('Время приезда').fill('0750');
  await expect(page.getByLabel('Время приезда')).toHaveValue('07:50');
  await expect(page.getByText(/Бронь держится до закрытия клуба — 08:00/)).toBeVisible();
});

test('packed club journey picks a later night and a table in the second hall', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 820 });
  await page.addInitScript(() => localStorage.setItem('clubs.guest.1.11.theme', 'dark'));
  const shot = (name: string) => capture(page, 'journey-' + name + '.png');
  const plan = await sampleHallPlan(page);
  const laterNight = (id: string, title: string, days: number) => {
    const shift = (value: string) => new Date(Date.parse(value) + days * 86400000).toISOString();
    return {
      ...night, id, title, businessDate: shift(night.startsAt).slice(0, 10),
      startsAt: shift(night.startsAt), endsAt: shift(night.endsAt), cutoffAt: shift(night.cutoffAt),
    };
  };
  const nights = [laterNight('15', 'Ночь у воды', 0), laterNight('18', 'Глубокий звук', 4), laterNight('19', 'После полуночи', 5)];
  const selected = nights[1];
  const table = (id: string, tableNumber: number, label: string, capacity: number, minDeposit: string, available: boolean, x: number | null, y: number | null) =>
    ({ id, tableNumber, label, capacity, minDeposit, available, x, y });
  const floor = {
    night: selected,
    halls: [
      { id: '41', name: 'Главный зал', plan: null, tables: [table('62', 2, 'У сцены', 4, '0', true, null, null)] },
      { id: '42', name: 'Лаунж', layoutRevision: '7', plan: { sha256: 'b'.repeat(64) }, tables: [
        table('68', 8, 'У окна', 5, '8000', true, .25, .42),
        table('69', 9, 'В центре', 4, '6000', false, .71, .42),
        table('70', 10, 'У дивана', 6, '10000', true, .49, .72),
        table('71', 11, 'У входа', 3, '0', true, null, null),
      ] },
    ],
  };
  let requestCount = 0;
  let failedPlan = true;
  let booking: object | undefined;
  let holdKey = '';
  await page.route('**/api/**', (route) => {
    const req = route.request();
    const url = new URL(req.url());
    expect(req.headers()['x-telegram-init-data']).toBe('synthetic-guest');
    if (url.pathname === '/api/platform/access') return route.fulfill({ status: 403, json: { code: 'forbidden' } });
    if (url.pathname === scope + '/entry') return route.fulfill({ json: directory });
    if (url.pathname === scope) return route.fulfill({ json: {
      clubId: '1', name: 'Клуб на набережной', address: 'Москва, Набережная, 3', timezone: night.timezone,
      description: 'Два зала на набережной. В главном — диджей-сеты, в лаунже — столы у окон.',
      guestName: 'Анна', username: 'anna', guestId: '11', holdMinutes: 5, retentionMinutes: 30,
      supportReady: true, nights, bookings: booking ? [booking] : [],
    } });
    if (url.pathname === scope + '/clubs/1/nights/18') return route.fulfill({ json: floor });
    if (url.pathname === scope + '/clubs/1/halls/42/plan') {
      expect(url.searchParams.get('revision')).toBe('7');
      expect(url.searchParams.get('sha256')).toBe('b'.repeat(64));
      if (failedPlan) {
        failedPlan = false;
        return route.fulfill({ status: 404 });
      }
      return route.fulfill({ contentType: 'image/png', body: plan });
    }
    if (url.pathname === scope + '/clubs/1/holds') {
      holdKey = req.headers()['idempotency-key'];
      expect(holdKey).toBeTruthy();
      expect(req.postDataJSON()).toEqual({ nightId: selected.id, tableId: '68' });
      return route.fulfill({ json: {
        id: uuid, expiresAt: new Date(Date.now() + 300000).toISOString(), retentionMinutes: 30,
        tableId: '68', minDeposit: '8000', night: selected, capacity: 6, depositRule: fixedQuote('8000'),
      } });
    }
    if (url.pathname === scope + '/clubs/1/bookings') {
      requestCount += 1;
      const body = req.postDataJSON();
      const arrivalAt = new Date(Date.parse(selected.startsAt) + 90 * 60000).toISOString();
      expect(body).toEqual({ nightId: selected.id, holdId: uuid, arrivalAt, guests: 3, depositVersion: 'a'.repeat(64), expectedDepositMinor: '800000', phone: '' });
      expect(req.headers()['idempotency-key']).toBeTruthy();
      expect(req.headers()['idempotency-key']).not.toBe(holdKey);
      booking = { ...selected, id: uuid, nightId: selected.id, hallName: 'Лаунж', tableNumber: 8, guests: 3,
        status: 'BOOKED', upcoming: true, arrivalAt, bookingName: 'Анна',
        waitUntil: new Date(Date.parse(arrivalAt) + 30 * 60000).toISOString(), retentionMinutes: 30,
        minDeposit: '8000', agreementMinor: null, receivedMinor: '0', canCancel: true };
      return route.fulfill({ status: 201, json: booking });
    }
    return route.fulfill({ status: 404, json: { code: 'not_found' } });
  });

  await page.goto('/app?mode=guest-cabinet&club=1#' + launch);
  await expect(page.getByRole('link', { name: 'Москва, Набережная, 3' })).toHaveAttribute('href', /maps\/search/);
  await expect(page.getByRole('button', { name: 'Выбрать стол', exact: true })).toBeVisible();
  await expect(page.locator('.gc-night-hero')).toHaveCount(1);
  await expect(page.locator('.gc-night-hero')).toContainText('Ночь у воды');
  await expect(page.getByText('Глубокий звук')).toHaveCount(0);
  await expect(page.locator('.gc-club-info > *')).toHaveText([
    'Москва, Набережная, 3', /Два зала на набережной/,
  ]);
  await expect(page.getByText('О клубе', { exact: true })).toHaveCount(0);
  await shot('01-home');
  await page.getByRole('button', { name: 'Все даты →', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Календарь' })).toBeVisible();
  await expect(page.getByRole('listitem')).toHaveCount(3);
  await shot('02-calendar');
  await page.getByRole('button', { name: /Глубокий звук/ }).click();
  await page.getByRole('button', { name: 'Выбрать стол', exact: true }).click();
  await expect(page.getByRole('button', { name: /У сцены/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Схема', exact: true })).toHaveCount(0);
  await shot('03-halls');
  await page.getByRole('button', { name: 'К календарю' }).click();
  await expect(page.getByRole('heading', { name: 'Календарь' })).toBeVisible();
  await page.getByRole('button', { name: /Глубокий звук/ }).click();
  await page.getByRole('button', { name: 'Выбрать стол', exact: true }).click();
  await page.getByRole('button', { name: 'Лаунж', exact: true }).click();
  await expect(page.getByRole('button', { name: /У сцены/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Схема', exact: true }).click();
  await expect(page.getByText(/Схема недоступна/)).toBeVisible();
  await page.getByRole('button', { name: 'Открыть список' }).click();
  await expect(page.getByRole('button', { name: /У входа/ })).toBeVisible();
  await page.getByRole('button', { name: 'Схема', exact: true }).click();
  await expect(page.getByRole('img', { name: 'Схема зала «Лаунж»' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Стол 9, недоступен' })).toBeDisabled();
  await shot('04-map');
  await page.getByRole('button', { name: 'Список', exact: true }).click();
  await expect(page.getByRole('img', { name: 'Схема зала «Лаунж»' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /В центре/ })).toBeDisabled();
  await expect(page.getByRole('button', { name: /У окна/ })).toBeEnabled();
  await shot('05-list');
  await page.getByRole('button', { name: 'Схема', exact: true }).click();
  await page.getByRole('button', { name: 'Стол 8, доступен' }).click();
  await page.getByLabel('Гостей', { exact: true }).fill('3');
  await page.getByLabel('Время приезда').fill('00:30');
  await expect(page.getByText(/до 01:00/)).toBeVisible();
  await shot('06-checkout');
  await page.getByRole('button', { name: 'Подтвердить бронь' }).click();
  await expect(page.getByRole('heading', { name: 'Бронь подтверждена' })).toBeVisible();
  await shot('07-confirmation');
  await page.getByRole('button', { name: 'К моим броням' }).click();
  await expect(page.getByRole('heading', { name: 'Предстоящие' })).toBeVisible();
  await shot('08-bookings');
  await page.getByRole('button', { name: /Стол № 8/ }).click();
  await expect(page.getByText(/Лаунж · На имя: Анна/)).toBeVisible();
  await expect(page.getByText('00:30')).toBeVisible();
  await shot('09-booking');
  expect(requestCount).toBe(1);
});

async function sampleHallPlan(page: Page) {
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = 360;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#171924';
    ctx.fillRect(0, 0, 480, 360);
    ctx.strokeStyle = '#666786';
    ctx.lineWidth = 2;
    ctx.strokeRect(16, 16, 448, 328);
    ctx.fillStyle = '#32354b';
    ctx.fillRect(36, 36, 155, 50);
    ctx.fillRect(290, 34, 152, 50);
    ctx.fillRect(120, 308, 240, 20);
    ctx.fillStyle = '#cfcee2';
    ctx.font = '16px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('БАР', 112, 67);
    ctx.fillText('ЛАУНЖ', 366, 67);
    ctx.fillText('ВХОД', 240, 324);
    for (const [x, y] of [[120, 151], [340, 151], [235, 259]]) {
      ctx.strokeStyle = '#8584a0';
      ctx.fillStyle = '#282b3d';
      ctx.beginPath();
      ctx.roundRect(x - 51, y - 43, 102, 86, 16);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = '#666786';
      ctx.strokeRect(x - 27, y - 32, 54, 64);
    }
    return canvas.toDataURL('image/png').split(',')[1];
  });
  return Buffer.from(data, 'base64');
}

test('Telegram foreground preserves the cabinet selected at launch after internal navigation', async ({ page }) => {
  const client = { id: '1', name: 'Тестовый клиент', clubs: [] };
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/platform/access') return route.fulfill({ status: 403 });
    if (path === '/api/client/context') return route.fulfill({ json: { clients: [client] } });
    if (path === '/api/client/clients/1/onboarding') return route.fulfill({ json: {
      ...client, applications: [], permissions: [], showClubLimit: false,
    } });
    return route.fulfill({ status: 404 });
  });
  await page.goto('/app?mode=cabinet#' + launch);
  const heading = page.getByRole('heading', { name: 'Тестовый клиент' });
  await expect(heading).toBeVisible();
  await expect(page).toHaveURL(/screen=client-space.*resource=1/);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(heading).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(heading).toBeHidden();
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(heading).toBeVisible();
  const reopened = new URL(page.url());
  reopened.hash = launch.toString();
  await page.goto(reopened.toString());
  await page.reload();
  await expect(heading).toBeVisible();
});

test('owner can return from guest mode when no guest club is configured', async ({ page }) => {
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/platform/access') return route.fulfill({ json: { platformOwner: true } });
    if (path === scope + '/entry') return route.fulfill({ status: 404 });
    if (path === scope) return route.fulfill({ status: 404 });
    return route.fulfill({ json: { items: [], nextCursor: null, clients: 0, archivedClients: 0, clubs: 0, activeMembers: 0, openInvitations: 0 } });
  });
  await page.goto('/app?mode=platform-owner#' + launch);
  const modes = page.getByRole('navigation', { name: 'Режим кабинета' });
  await modes.getByRole('button', { name: 'Гость', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('Клуб, ночь или запись недоступны.');
  await modes.getByRole('button', { name: 'Владелец платформы', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Управление платформой' })).toBeVisible();
});

test('ordinary cabinet entry opens catalogue and changes only the selected club', async ({ page }) => {
  const clubs = [{ id: '1', name: 'Клуб на набережной', address: 'Набережная, 3' },
    { id: '2', name: 'Клуб на площади', address: 'Площадь, 5' }];
  const homes: string[] = [];
  await page.route('**/api/**', (route) => {
    const req = route.request();
    expect(req.headers()['x-telegram-init-data']).toBe('synthetic-guest');
    const url = new URL(req.url());
    if (url.pathname === '/api/platform/access' || url.pathname === '/api/support/staff/clubs')
      return route.fulfill({ status: 403 });
    if (url.pathname === '/api/client/context') return route.fulfill({ json: { clients: [] } });
    if (url.pathname === scope + '/entry')
      return route.fulfill({ json: { clubs: url.searchParams.get('network') === '3' ? [clubs[1]] : clubs } });
    if (url.pathname === scope) {
      const finding = clubs.find(({ id }) => id === url.searchParams.get('club'));
      if (!finding) return route.fulfill({ status: 404 });
      homes.push(finding.id);
      return route.fulfill({ json: {
        ...finding, clubId: finding.id, timezone: night.timezone, guestId: '11', guestName: finding.name,
        holdMinutes: 5, retentionMinutes: 30, supportReady: true, nights: [], bookings: [],
      } });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto('/app?mode=cabinet#' + launch);
  await expect(page.getByRole('heading', { name: 'Клубы', exact: true })).toBeVisible();
  expect(homes).toEqual([]);
  await page.getByRole('button', { name: /Клуб на набережной/ }).click();
  await expect(page.getByRole('heading', { name: 'Клуб на набережной' })).toBeVisible();
  await page.getByLabel('Меню клуба').click();
  await page.getByRole('button', { name: 'К клубам' }).click();
  await page.getByRole('button', { name: /Клуб на площади/ }).click();
  await expect(page.getByRole('heading', { name: 'Клуб на площади' })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('heading', { name: 'Клуб на площади' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Клуб на набережной' })).toHaveCount(0);
  expect(homes).toContain('1');
  expect(homes.at(-1)).toBe('2');
  await page.goto('/app?startapp=gc_1#' + launch);
  await expect(page.getByRole('heading', { name: 'Клуб на набережной' })).toBeVisible();
  await page.goto('/app?mode=cabinet&tgWebAppStartParam=gn_3#' + launch);
  await expect(page.getByRole('heading', { name: 'Клуб на площади' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'К клубам' })).toHaveCount(0);
});

test('a delayed refresh cannot replace the selected club after switching away and back', async ({ page }) => {
  const clubs = [{ id: '1', name: 'Клуб A', address: null }, { id: '2', name: 'Клуб B', address: null }];
  let callsA = 0;
  let signalRefresh!: () => void;
  let releaseRefresh!: () => void;
  const refreshing = new Promise<void>((resolve) => { signalRefresh = resolve; });
  const release = new Promise<void>((resolve) => { releaseRefresh = resolve; });
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === scope + '/entry') return route.fulfill({ json: { clubs } });
    if (url.pathname !== scope) return route.fulfill({ status: 404 });
    const id = url.searchParams.get('club');
    if (id === '1') callsA += 1;
    const step = id === '1' ? callsA : 0;
    if (step === 2) {
      signalRefresh();
      await release;
    }
    const name = step === 2 ? 'Устаревший клуб A' : step >= 3 ? 'Актуальный клуб A' : clubs.find((club) => club.id === id)?.name;
    return route.fulfill({ json: {
      clubId: id, name, timezone: night.timezone, guestId: '11',
      holdMinutes: 5, retentionMinutes: 30, supportReady: false, nights: [], bookings: step === 1 ? [{
        id: uuid, tableNumber: 1, status: 'BOOKED', upcoming: true, endsAt: night.endsAt,
        startsAt: night.startsAt, waitUntil: new Date(Date.now() + 1200).toISOString(), timezone: night.timezone,
      }] : [],
    } });
  });
  await page.goto('/app?mode=guest-cabinet#' + launch);
  await page.getByRole('button', { name: 'Клуб A', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Клуб A', exact: true })).toBeVisible();
  await refreshing;
  await page.getByLabel('Меню клуба').click();
  await page.getByRole('button', { name: 'К клубам' }).click();
  await page.getByRole('button', { name: 'Клуб B', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Клуб B', exact: true })).toBeVisible();
  await page.getByLabel('Меню клуба').click();
  await page.getByRole('button', { name: 'К клубам' }).click();
  await page.getByRole('button', { name: 'Клуб A', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Актуальный клуб A' })).toBeVisible();
  const response = page.waitForResponse((item) => new URL(item.url()).searchParams.get('club') === '1');
  releaseRefresh();
  await response;
  await expect(page.getByRole('heading', { name: 'Актуальный клуб A' })).toBeVisible();
});

test('guest reprices an existing hold and explicitly confirms the new total', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem('clubs.guest.1.11.theme', 'dark'));
  const firstQuote = { mode: 'PER_GUEST', baseMinor: '3000000', includedGuests: 5,
    extraMinor: '500000', version: 'b'.repeat(64), special: false };
  const special = { ...firstQuote, baseMinor: '2000000', extraMinor: '300000', version: 'c'.repeat(64), special: true };
  const expiresAt = new Date(Date.now() + 272000).toISOString();
  const later = ['Ночной сет', 'Вечер с гостями', 'Гостевой сет'].map((title, i) => {
    const shift = (value: string) => new Date(Date.parse(value) + (i + 1) * 86400000).toISOString();
    return { ...night, title, id: String(16 + i), businessDate: shift(night.startsAt).slice(0, 10),
      startsAt: shift(night.startsAt), endsAt: shift(night.endsAt), cutoffAt: shift(night.cutoffAt) };
  });
  const existing = { ...night, id: '7cf84c31-52ec-4612-9539-05d7b769f7a0', nightId: night.id,
    tableNumber: 4, status: 'BOOKED', upcoming: true, arrivalAt: night.startsAt };
  let current = firstQuote;
  let holdKey: string;
  let confirmations = 0;
  let booking: object | undefined;
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === scope + '/entry') return route.fulfill({ json: { clubs: [{ id: '1', name: 'Микс', address: 'Набережная, 3' }] } });
    if (path === scope) return route.fulfill({ json: { clubId: '1', name: 'Микс', address: 'Набережная, 3', description: 'Тестовый клуб', timezone: night.timezone,
      guestId: '11', holdMinutes: 5, retentionMinutes: 30, nights: [night, ...later], bookings: booking ? [existing, booking] : [existing] } });
    if (path.endsWith('/nights/15')) return route.fulfill({ json: { night, halls: [{ id: '1', name: 'Основной зал',
      tables: [{ id: '2', label: 'У окна', tableNumber: 7, capacity: 8, available: true, depositRule: current,
        minDeposit: '30000', x: null, y: null }], plan: null }] } });
    if (path.endsWith('/holds')) {
      const key = req.headers()['idempotency-key'];
      if (holdKey) expect(key).toBe(holdKey);
      holdKey = key;
      return route.fulfill({ json: { id: uuid, tableId: '2', expiresAt, capacity: 8, minDeposit: '30000',
        depositRule: current, night, retentionMinutes: 30 } });
    }
    if (path.endsWith('/bookings')) {
      confirmations++;
      if (confirmations === 1) {
        expect(req.postDataJSON().expectedDepositMinor).toBe('4000000');
        current = special;
        return route.fulfill({ status: 409, json: { code: 'deposit_changed' } });
      }
      expect(req.postDataJSON()).toMatchObject({ guests: 7, expectedDepositMinor: '2600000', depositVersion: special.version });
      booking = { ...night, id: uuid, nightId: night.id, tableNumber: 7, status: 'BOOKED',
        agreementMinor: '2600000', receivedMinor: '0', minDeposit: '26000', guests: 7 };
      return route.fulfill({ json: booking });
    }
    return route.fulfill({ status: 404, json: { code: 'not_found' } });
  });
  await page.goto('/app?mode=guest-cabinet&club=1#' + launch);
  const homeOrder = page.locator('.gc-header h1, .gc-resume h2, .gc-home-booking h2, .gs-night-heading');
  const cards = page.locator('.gc-night-hero');
  const choose = cards.first().getByRole('button', { name: 'Выбрать стол', exact: true });
  await expect(homeOrder).toHaveText(['Микс', 'Ближайшая бронь', 'Ближайшие ночи']);
  await expect(choose).toHaveClass('gc-primary');
  await expect(cards).toHaveCount(3);
  await expect(cards.locator('.gc-hero-title')).toHaveText([night, ...later.slice(0, 2)].map(({ title }) => title));
  await expect(cards.getByRole('button', { name: 'Выбрать стол', exact: true })).toHaveCount(3);
  await expect(page.getByRole('button', { name: 'Все даты →', exact: true })).toBeVisible();
  await expect(page.locator('.gc-home-shortcuts button')).toHaveText(['Связаться с клубом']);
  await capture(page, 'deposit-home-no-hold-390-dark.png');
  await choose.click();
  await page.getByRole('button', { name: /У окна/ }).click();
  await page.getByLabel('Гостей', { exact: true }).fill('7');
  await page.getByLabel('Время приезда').fill('01:00');
  await page.getByLabel('Время приезда').blur();
  await expect(page.locator('.gc-deposit-total')).toContainText(/40\s000\s₽/);
  await capture(page, 'deposit-checkout-390-dark.png');
  await page.getByRole('button', { name: 'Главная', exact: true }).click();
  await expect(homeOrder).toHaveText(['Микс', 'Активное оформление', 'Ближайшая бронь', 'Ближайшие ночи']);
  await expect(page.locator('.gc-resume')).toContainText(/осталось \d+:\d{2}/);
  const resume = page.getByRole('button', { name: 'Продолжить оформление', exact: true });
  await expect(resume).toHaveClass('gc-primary');
  await expect(choose).toHaveClass('gc-secondary');
  await capture(page, 'deposit-home-active-hold-390-dark.png');
  await resume.click();
  await expect(page.getByLabel('Гостей', { exact: true })).toHaveValue('7');
  await expect(page.locator('.gc-deposit-total')).toContainText(/40\s000\s₽/);

  const confirmation = page.getByRole('button', { name: 'Подтвердить бронь' });
  await expect(confirmation).toBeEnabled();
  const checkConfirmation = async () => {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect.poll(() => confirmation.evaluate((button) => {
      const rect = button.getBoundingClientRect();
      const nav = document.querySelector('.gc-nav')?.getBoundingClientRect();
      const viewport = window.visualViewport;
      const top = viewport?.offsetTop ?? 0;
      const bottom = top + (viewport?.height ?? innerHeight);
      const x = rect.left + rect.width / 2;
      return rect.top >= top && rect.bottom <= Math.min(bottom, nav?.height ? nav.top : bottom) &&
        [rect.top + 2, rect.bottom - 2].every((y) => button.contains(document.elementFromPoint(x, y)));
    })).toBe(true);
  };
  await page.setViewportSize({ width: 320, height: 844 });
  await checkConfirmation();
  await page.evaluate(() => document.documentElement.style.setProperty('--tg-content-safe-area-inset-bottom', '96px'));
  await checkConfirmation();
  const arrival = page.getByLabel('Время приезда');
  await arrival.focus();
  await page.setViewportSize({ width: 320, height: 340 });
  await expect(page.locator('.gc-nav')).toBeHidden();
  await checkConfirmation();
  await arrival.blur();
  await page.setViewportSize({ width: 320, height: 520 });
  await expect(page.locator('.gc-nav')).toBeVisible();
  await checkConfirmation();
  await expect(arrival).toHaveValue('01:00');
  await confirmation.click();
  await expect(page.getByRole('alert')).toContainText('Условия бронирования изменились');
  await expect(page.locator('.gc-deposit-total')).toContainText(/26\s000\s₽/);
  expect(confirmations).toBe(1);
  await page.getByRole('button', { name: 'Подтвердить бронь' }).click();
  await expect(page.getByRole('heading', { name: 'Бронь подтверждена' })).toBeVisible();
  expect(confirmations).toBe(2);
});

test('table editor displays fixed, per-guest and canonical night rules', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 390, height: 844 });
  const rule = { mode: 'PER_GUEST', baseMinor: '3000000', includedGuests: 5, extraMinor: '500000' };
  const special = { ...rule, baseMinor: '2000000', extraMinor: '300000' };
  const table = { id: '11', hallId: '1', tableNumber: 7, label: 'Основной стол', capacity: 8,
    bookingLinked: true, bookingDeposit: '30000', depositRule: rule, x: null, y: null,
    nightDepositRules: [{ id: '15', date: night.businessDate, rule: special }] };
  const layout = { id: '42', clubId: '42', clientId: '21', permissions: ['client.club.read', 'client.club.layout.write'],
    halls: [{ id: '1', name: 'Основной зал', layoutRevision: '1', plan: null, tables: [table] }] };
  await page.route('**/api/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/layout')) return route.fulfill({ json: layout });
    return route.fulfill({ status: 404, json: { code: 'not_found' } });
  });
  await page.goto('/app?mode=client&screen=layout&resource=42&hall=1#' + launch);
  await telegramTheme(page, 'dark');
  await page.getByRole('button', { name: /Основной стол/ }).click();
  await page.getByRole('button', { name: 'Настройки стола и депозита' }).click();
  await expect(page.getByRole('heading', { name: 'Настройки стола' })).toBeVisible();
  await expect(page.locator('.tds-screen')).toHaveCSS('background-color', 'rgb(16, 25, 27)');
  await expect(page.getByLabel('Гостей в базовом депозите')).toHaveValue('5');
  await telegramTheme(page, 'light', page.locator('.tds-screen'));
  await expect(page.locator('.tds-screen')).toHaveCSS('background-color', 'rgb(244, 246, 242)');
  await expect(page.getByLabel('Базовый депозит, ₽')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await telegramTheme(page, 'dark', page.locator('.tds-screen'));
  await capture(page, 'deposit-settings-per-guest-390-dark.png');
  await page.getByLabel('Фиксированный', { exact: true }).check();
  await expect(page.getByLabel('Гостей в базовом депозите')).toHaveCount(0);
  await capture(page, 'deposit-settings-fixed-390-dark.png');
  await page.getByLabel('С доплатой', { exact: true }).check();
  await page.getByRole('button', { name: 'Условия на отдельную ночь' }).click();
  await expect(page.getByLabel('Особые условия на эту ночь')).toBeChecked();
  await expect(page.getByText(/26\s000\s₽/)).toBeVisible();
  await capture(page, 'deposit-settings-night-390-dark.png');
});

test('Telegram notice launch opens the current own booking and hides a missing booking', async ({ page }) => {
  let owner = true;
  const booking = {
    ...night, id: uuid, nightId: night.id, hallName: 'Зал', tableNumber: 2, guests: 3,
    status: 'CANCELLED', upcoming: false, canCancel: false, minDeposit: '0', receivedMinor: '0',
  };
  await page.route('**/api/**', (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === scope + '/entry') return route.fulfill({ json: directory });
    if (pathname === scope) return route.fulfill({ json: {
      clubId: '1', name: directory.clubs[0].name, address: directory.clubs[0].address, timezone: night.timezone,
      guestName: 'Анна', guestId: '11', holdMinutes: 5, supportReady: false,
      nights: [night], bookings: owner ? [booking] : [],
    } });
    return route.fulfill({ status: 403, json: { code: 'forbidden' } });
  });
  const telegram = new URLSearchParams(launch);
  const startParam = 'gc_1_b_' + uuid;
  telegram.set('tgWebAppStartParam', startParam);
  telegram.set('tgWebAppData', new URLSearchParams({ start_param: startParam, hash: 'fixture' }).toString());
  const url = '/app?mode=cabinet#' + telegram;
  await page.goto(url);
  await expect(page.getByText('Отменена', { exact: true })).toBeVisible();
  await expect(page.getByText('Без минимального депозита')).toBeVisible();
  await expect(page.getByText(/не число|NaN/i)).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('guest-booking.png') });

  owner = false;
  await page.goto('about:blank');
  await page.goto(url);
  await expect(page.getByRole('heading', { name: 'Бронь недоступна' })).toBeVisible();
  await expect(page.getByText('Отменена', { exact: true })).toHaveCount(0);
});
