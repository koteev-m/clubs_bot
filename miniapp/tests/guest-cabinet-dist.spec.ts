import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';

test.use({ viewport: { width: 320, height: 704 } });

const launch = new URLSearchParams({
  tgWebAppData: 'synthetic-guest',
  tgWebAppVersion: '7.10',
  tgWebAppPlatform: 'ios',
});
const uuid = '7dc17819-60e8-48d7-8a95-1a16f7ddb270';
const scope = '/api/guest-cabinet';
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

for (const variant of [{ width: 320, theme: 'dark' }, { width: 414, theme: 'light' }]) {
  test(`packaged guest flow at ${variant.width} px in the ${variant.theme} theme`, async ({ page }) => {
    await page.setViewportSize({ width: variant.width, height: 760 });
    await page.addInitScript((theme) => localStorage.setItem('clubs.guest.1.11.theme', theme), variant.theme);
    const photo = (name: string) => capture(page, `${name}-${variant.width}-${variant.theme}.png`);
    const noOverflow = async () =>
      expect(await page.locator('.gc-shell').evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(variant.width);
    const nonzero = variant.theme === 'light';
    const minDeposit = nonzero ? '8000' : '0';
    let calls = 0;
    let confirmationKey = '';
    let sent = false;
    let booking: object | undefined;
    await page.route('**/api/**', async (route) => {
      const req = route.request();
      const pathname = new URL(req.url()).pathname;
      expect(req.headers()['x-telegram-init-data']).toBe('synthetic-guest');
      if (pathname === '/api/platform/access') return route.fulfill({ status: 403, json: { code: 'forbidden' } });
      if (pathname === scope + '/entry') return route.fulfill({ json: directory });
      if (pathname === scope) return route.fulfill({ json: {
        clubId: '1', name: 'Клуб на набережной', address: 'Набережная, 3', timezone: night.timezone,
        guestName: 'Анна', username: 'anna', guestId: '11', holdMinutes: 10, retentionMinutes: 30,
        supportReady: true, nights: [night], bookings: booking ? [booking] : [],
      } });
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
        id: uuid, expiresAt: new Date(Date.now() + 600000).toISOString(), minDeposit, retentionMinutes: 30,
        tableId: '2', night,
      } });
      if (pathname.endsWith('/bookings')) {
        calls += 1;
        confirmationKey = req.headers()['idempotency-key'];
        const payload = req.postDataJSON();
        expect(payload.guests).toBe(3);
        expect(payload.arrivalAt.slice(11, 16)).toBe('21:30');
        booking = { ...night, id: uuid, nightId: night.id, hallName: 'Зал', tableNumber: 2, guests: 3,
          status: 'BOOKED', upcoming: true, arrivalAt: payload.arrivalAt,
          waitUntil: new Date(Date.parse(payload.arrivalAt) + (nonzero ? 30 : 50) * 60000).toISOString(),
          retentionMinutes: 30, waitExtended: !nonzero, bookingName: 'Анна',
          minDeposit, agreementMinor: nonzero ? '850000' : null, receivedMinor: nonzero ? '300000' : '0', canCancel: true };
        return route.abort('failed');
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

    await page.goto('/app?mode=guest-cabinet#' + launch);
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
    await expect(page.getByText(/Приезд после полуночи/)).toBeVisible();
    const agreement = page.getByRole('checkbox', { name: /Принимаю условия бронирования/ });
    await expect(page.getByRole('button', { name: 'Подтвердить бронь' })).toBeDisabled();
    await agreement.check();
    await page.getByLabel(/Телефон/).fill('+79991234567');
    await page.getByRole('button', { name: 'Напишите клубу' }).click();
    await expect(page.getByText(/^Оформление стола № 2 ·/)).toBeVisible();
    await page.getByRole('button', { name: 'Назад', exact: true }).click();
    await expect(agreement).toBeChecked();
    await expect(page.getByLabel(/Телефон/)).toHaveValue('+79991234567');
    await page.getByLabel(/Телефон/).clear();
    await page.getByLabel(/Телефон/).blur();
    await noOverflow();
    await photo('02-checkout');
    await page.getByRole('button', { name: 'Подтвердить бронь' }).click();
    await expect(page.getByRole('button', { name: 'Проверить результат' })).toBeVisible();
    await page.getByRole('button', { name: 'Проверить результат' }).click();
    await expect(page.getByRole('heading', { name: 'Бронь подтверждена' })).toBeVisible();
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
    await expect(page.locator('.gc-shell')).toHaveAttribute('data-theme', otherTheme);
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
      holdMinutes: 10, retentionMinutes: 30, supportReady: false, nights: [], bookings: [],
    } });
    return route.fulfill({ json: { items: [], nextCursor: null, clients: 0, archivedClients: 0, clubs: 0, activeMembers: 0, openInvitations: 0 } });
  });
  await page.goto('/app?mode=cabinet#' + launch);
  const modes = page.getByRole('navigation', { name: 'Режим кабинета' });
  await expect(modes.getByRole('button', { name: 'Владелец платформы' })).toHaveAttribute('aria-pressed', 'true');
  await modes.getByRole('button', { name: 'Гость', exact: true }).click();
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
      holdMinutes: 10, retentionMinutes: 30, supportReady: true, nights: [night], bookings: [booking],
    } });
    if (path.endsWith('/nights/15')) return route.fulfill({ json: { night, halls: [{
      id: '1', name: 'Зал', plan: null, tables: [
        { id: '2', label: 'У окна', tableNumber: 2, available: true, capacity: 5, minDeposit: '0' },
      ],
    }] } });
    if (path.endsWith('/holds')) return route.fulfill({ json: {
      id: uuid, expiresAt: new Date(Date.now() + 600000).toISOString(),
      minDeposit: '0', retentionMinutes: 30, tableId: '2', night,
    } });
    return route.fulfill({ status: 404 });
  });
  const openBooking = async () => {
    await page.goto('about:blank');
    await page.goto('/app?mode=guest-cabinet#' + launch);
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
      guestName: 'Анна', username: 'anna', guestId: '11', holdMinutes: 10, retentionMinutes: 30,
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
        id: uuid, expiresAt: new Date(Date.now() + 600000).toISOString(), retentionMinutes: 30,
        tableId: '68', minDeposit: '8000', night: selected,
      } });
    }
    if (url.pathname === scope + '/clubs/1/bookings') {
      requestCount += 1;
      const body = req.postDataJSON();
      const arrivalAt = new Date(Date.parse(selected.startsAt) + 90 * 60000).toISOString();
      expect(body).toEqual({ nightId: selected.id, holdId: uuid, arrivalAt, guests: 3, accepted: true, phone: '' });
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

  await page.goto('/app?mode=guest-cabinet#' + launch);
  await expect(page.getByRole('link', { name: 'Москва, Набережная, 3' })).toHaveAttribute('href', /maps\/search/);
  await expect(page.getByRole('button', { name: 'Выбрать стол', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Предстоящие ночи' })).toBeVisible();
  await shot('01-home');
  await page.getByText('О клубе', { exact: true }).click();
  await expect(page.getByText(/Два зала на набережной/)).toBeVisible();
  await shot('01b-about');
  await page.getByText('О клубе', { exact: true }).click();
  await page.getByRole('button', { name: 'Календарь', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Календарь' })).toBeVisible();
  await expect(page.getByRole('listitem')).toHaveCount(3);
  await shot('02-calendar');
  await page.getByRole('button', { name: /Глубокий звук/ }).click();
  await expect(page.getByRole('button', { name: /У сцены/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Схема', exact: true })).toHaveCount(0);
  await shot('03-halls');
  await page.getByRole('button', { name: 'К календарю' }).click();
  await expect(page.getByRole('heading', { name: 'Календарь' })).toBeVisible();
  await page.getByRole('button', { name: /Глубокий звук/ }).click();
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
  await page.getByRole('checkbox', { name: /Принимаю условия бронирования/ }).check();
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
        holdMinutes: 10, retentionMinutes: 30, supportReady: true, nights: [], bookings: [],
      } });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto('/app?mode=cabinet#' + launch);
  await expect(page.getByRole('heading', { name: 'Клубы', exact: true })).toBeVisible();
  expect(homes).toEqual([]);
  await page.getByRole('button', { name: /Клуб на набережной/ }).click();
  await expect(page.getByRole('heading', { name: 'Клуб на набережной' })).toBeVisible();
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
      holdMinutes: 10, retentionMinutes: 30, supportReady: false, nights: [], bookings: step === 1 ? [{
        id: uuid, tableNumber: 1, status: 'BOOKED', upcoming: true, endsAt: night.endsAt,
        startsAt: night.startsAt, waitUntil: new Date(Date.now() + 1200).toISOString(), timezone: night.timezone,
      }] : [],
    } });
  });
  await page.goto('/app?mode=guest-cabinet#' + launch);
  await page.getByRole('button', { name: 'Клуб A', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Клуб A', exact: true })).toBeVisible();
  await refreshing;
  await page.getByRole('button', { name: 'К клубам' }).click();
  await page.getByRole('button', { name: 'Клуб B', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Клуб B', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'К клубам' }).click();
  await page.getByRole('button', { name: 'Клуб A', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Актуальный клуб A' })).toBeVisible();
  const response = page.waitForResponse((item) => new URL(item.url()).searchParams.get('club') === '1');
  releaseRefresh();
  await response;
  await expect(page.getByRole('heading', { name: 'Актуальный клуб A' })).toBeVisible();
});
