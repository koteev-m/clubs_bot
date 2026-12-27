import { expect, test } from '@playwright/test';
import { telegramTheme } from './telegram-theme';

const credential = new URLSearchParams({
  user: JSON.stringify({ id: 880062091, first_name: 'Synthetic' }),
  auth_date: '1',
  hash: 'synthetic',
}).toString();
const telegram = '#tgWebAppData=' + encodeURIComponent(credential) + '&tgWebAppVersion=7.10&tgWebAppPlatform=ios';
const first = 'cba00000-0000-4000-8000-000000000001';
const second = 'cba00000-0000-4000-8000-000000000002';
const third = 'cba00000-0000-4000-8000-000000000003';
const bookingId = 'cba00000-0000-4000-8000-000000000009';
const permissions = ['client.club.read', 'client.club.operations.read'];
const club = {
  id: '42',
  clientId: '7',
  name: 'Тестовый клуб',
  timezone: 'Europe/Moscow',
  permissions,
  businessRole: 'FLOOR_MANAGER',
  staffNoticeCategories: ['BOOKINGS'],
  availableActions: [],
};
const desk = {
  clubId: '42', clientId: '7', actorId: '88', permissions,
  night: { id: '8', businessDate: '2026-12-08', opensAt: '2026-12-08T21:00:00Z', closesAt: '2026-12-09T03:00:00Z' },
  halls: [{ id: '2', name: 'Основной зал', tables: [
    { id: '3', label: '', number: 14, status: 'free', capacity: 4 },
  ] }], categories: { version: "1", primary: { id: "1", name: "Бар" }, extras: [] },
  recentNights: [], upcomingNights: [],
  bookings: [{ id: bookingId, guestName: 'Гость из ссылки', status: 'CANCELLED', tableId: '3', guests: 3 }],
};

for (const { scheme, width } of [
  { scheme: 'light', width: 320 }, { scheme: 'dark', width: 390 },
] as const) {
  test(`staff notification settings and booking open on mobile ${scheme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 820 });
    let enabled = false;
    let written: unknown;
    let ticketReads = 0;
    await page.route('**/api/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/guest-cabinet/entry') return route.fulfill({ json: { clubs: [{ id: '42', name: club.name }] } });
      if (path === '/api/guest-cabinet') return route.fulfill({ json: {
        clubId: '42', name: club.name, guestId: '11', guestName: 'Анна', timezone: club.timezone,
        nights: [], bookings: [], holdMinutes: 5, supportReady: false,
      } });
      if (path.endsWith('/profile')) return route.fulfill({ json: club });
      if (path.endsWith('/preparation')) return route.fulfill({ status: 404, json: { code: 'not_found' } });
      if (path.includes('/operations')) return route.fulfill({ json: desk });
      if (path.endsWith('/context')) return route.fulfill({ json: { clients: [] } });
      if (path.endsWith('/staff-notices/settings')) {
        if (route.request().method() === 'POST') {
          written = route.request().postDataJSON();
          enabled = Boolean((written as { enabled: boolean }).enabled);
          expect(route.request().headers()['idempotency-key']).toBeTruthy();
        }
        return route.fulfill({ json: { BOOKINGS: enabled } });
      }
      if (path.endsWith('/staff-notices/' + first)) {
        return route.fulfill({ json: { clubId: '42', category: 'BOOKINGS', subjectId: bookingId, nightId: '8' } });
      }
      if (path.endsWith('/staff-notices/' + second)) {
        ticketReads++;
        return route.fulfill({ json: { clubId: '42', category: 'SUPPORT', subjectId: '87' } });
      }
      if (path.endsWith('/staff-notices/' + third)) return route.fulfill({ status: 404, json: { code: 'not_found' } });
      if (path.endsWith('/staff/clubs')) return route.fulfill({ json: [{ id: 42, name: club.name, canReply: true }] });
      if (path.endsWith('/tickets/87')) return route.fulfill({ json: {
        ticket: { id: 87, clubId: 42, topic: 'booking', status: 'new', createdAt: desk.night.opensAt, updatedAt: desk.night.opensAt },
        messages: [{ id: 17, senderType: 'guest', createdAt: desk.night.opensAt, text: 'Обращение из ссылки' }],
      } });
      if (path.endsWith('/tickets')) return route.fulfill({ json: [] });
      return route.fulfill({ json: {} });
    });
    await page.goto('/app?mode=client&screen=club&resource=42' + telegram);
    await page.getByRole('button', { name: 'Рабочие уведомления' }).click();
    await telegramTheme(page, scheme);
    const preference = page.getByRole('checkbox', { name: 'Бронирования' });
    await expect(preference).not.toBeChecked();
    await expect(page.getByRole('checkbox', { name: 'Обращения гостей' })).toHaveCount(0);
    await preference.click();
    await expect(preference).toBeChecked();
    expect(written).toEqual({ category: 'BOOKINGS', enabled: true });
    await page.screenshot({ path: info.outputPath(`staff-notices-settings-${width}.png`) });

    await page.evaluate((value) => {
      const { Telegram } = window as unknown as { Telegram: { WebApp: { initDataUnsafe: { start_param?: string } } } };
      Telegram.WebApp.initDataUnsafe.start_param = 'wn_' + value;
      history.replaceState(history.state, '', '/app?startapp=wn_' + value);
      dispatchEvent(new Event('pageshow'));
    }, first);
    await expect(page.getByRole('region', { name: 'Карточка брони' }).getByText('Отменена')).toBeVisible();
    await expect(page.getByText('Основной зал · Стол 14')).toBeVisible();
    await page.screenshot({ path: info.outputPath(`staff-notices-booking-${width}.png`) });
    await page.evaluate((value) => {
      history.replaceState(history.state, '', '/app?startapp=wn_' + value);
      dispatchEvent(new Event('pageshow'));
    }, second);
    await expect(page.getByText('Обращение из ссылки')).toBeVisible();
    await page.screenshot({ path: info.outputPath('ticket.png') });
    const reply = page.getByRole('textbox', { name: 'Ответ', exact: true });
    await reply.fill('Проверяем вашу бронь');
    const reads = ticketReads;
    const dialog = page.waitForEvent('dialog');
    page.once('dialog', prompt => prompt.dismiss());
    await page.evaluate(() => {
      history.replaceState(history.state, '', '/app?startapp=gc_42_b_00000000-0000-4000-8000-000000000001');
      dispatchEvent(new Event('pageshow'));
    });
    expect((await dialog).type()).toBe('confirm');
    await expect.poll(() => ticketReads).toBeGreaterThan(reads);
    await expect(reply).toHaveValue('Проверяем вашу бронь');
    await reply.fill('');
    await page.evaluate(() => dispatchEvent(new Event('focus')));
    await expect(page.getByText('Обращение из ссылки')).toBeVisible();
    await expect(page.getByText('Гость из ссылки')).toHaveCount(0);
    await page.evaluate((value) => {
      history.replaceState(history.state, '', '/app?startapp=wn_' + value);
      dispatchEvent(new Event('pageshow'));
    }, third);
    await expect(page.getByRole('heading', { name: 'Рабочее уведомление' })).toBeVisible();
    await expect(page.getByText('Обращение из ссылки')).toHaveCount(0);
    await page.evaluate((value) => {
      history.replaceState(history.state, '', '/app?startapp=gc_42_b_' + value);
      dispatchEvent(new Event('pageshow'));
    }, bookingId);
    // Same employee, but their personal booking list is empty. Never fall back to the staff card.
    await expect(page.getByRole('heading', { name: 'Бронь недоступна' })).toBeVisible();
    await expect(page.getByText('Гость из ссылки')).toHaveCount(0);
    await expect(page.getByText('Гость из ссылки')).toHaveCount(0);
  });
}

test('manager changes only personal support alerts and loses the switch after revocation', async ({ page }, info) => {
  const settings = '/api/client/clubs/42/staff-notices/settings';
  const changes: unknown[] = [];
  let support = false;
  let allowed = true;
  await page.route('**/api/**', route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path.endsWith('/profile')) return route.fulfill({ json: {
      ...club, businessRole: 'CLUB_MANAGER', guestLink: 'https://t.me/synthetic_bot?startapp=gc_42',
      staffNoticeCategories: allowed ? ['BOOKINGS', 'SUPPORT'] : ['BOOKINGS'],
    } });
    if (path.endsWith('/operations')) return route.fulfill({ json: desk });
    if (path === settings) {
      if (req.method() === 'POST') {
        changes.push(req.postDataJSON());
        support = req.postDataJSON().enabled;
      }
      return route.fulfill({ json: allowed ? { BOOKINGS: false, SUPPORT: support } : { BOOKINGS: false } });
    }
    return route.fulfill({ status: 404, json: { code: 'not_found' } });
  });
  await page.goto('/app?mode=client&screen=management&resource=42' + telegram);
  const settingsButton = page.getByRole('button', { name: /Рабочие уведомления/ });
  await page.getByText('Оформление и контент', { exact: true }).click();
  await expect(page.getByRole('button', { name: /Новости клуба/ })).toBeVisible();
  await settingsButton.click();
  const questions = page.getByRole('checkbox', { name: 'Обращения гостей' });
  const bookings = page.getByRole('checkbox', { name: 'Бронирования' });
  await expect(questions).not.toBeChecked();
  await questions.click();
  await expect(questions).toBeChecked();
  await expect(bookings).not.toBeChecked();
  await expect(page.getByText('Сохранено', { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('manager.png') });
  allowed = false;
  await page.evaluate(() => dispatchEvent(new Event('pageshow')));
  await expect(questions).toHaveCount(0);
  await expect(bookings).toBeEnabled();
  await page.getByRole('button', { name: 'Назад', exact: true }).click();
  await expect(settingsButton).toBeVisible();
  expect(changes).toEqual([{ category: 'SUPPORT', enabled: true }]);
});

for (const { scheme, width } of [
  { scheme: 'light', width: 390 }, { scheme: 'dark', width: 320 },
] as const) {
  test(`personal work topics and protected links ${scheme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 });
    const preferences: Record<string, boolean> = {
      BOOKINGS: true, TABLES: false, SUPPORT: true, SHIFTS: false, REPORTS: false, TASKS: false,
    };
    const report = {
      id: '19', businessDate: '2026-12-08', closedAt: '2026-12-09T03:00:00Z',
      people: 88, revenueMinor: '21840000', originalReceiptsMinor: '5200000', currentReceiptsMinor: '5200000',
    };
    const task = {
      id: '21', title: 'Подготовить малый зал', status: 'PENDING', version: '1',
      author: 'Елена', assignee: 'Иван', authorAvailable: true, assigneeAvailable: true,
      overdue: false, returned: false,
    };
    let historySeat = '';
    let reports = 0;
    let denied = false;
    const venue = { clubId: club.id, clubName: 'Тестовый клуб', timezone: club.timezone };
    await page.route('**/api/**', route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      const json = (data: unknown) => route.fulfill({ json: data });
      if (path.endsWith('/context')) return json({ clients: [] });
      if (path.endsWith('/profile')) return json({ ...club, businessRole: 'CLUB_MANAGER',
        permissions: [...permissions, 'client.club.operations.financial_reports.read'],
        staffNoticeCategories: Object.keys(preferences), staffTaskPendingCount: 1 });
      if (path.endsWith('/staff-notices/settings')) {
        if (req.method() === 'POST') {
          const { category, enabled } = req.postDataJSON();
          expect(req.headers()['idempotency-key']).toBeTruthy();
          preferences[category] = enabled;
        }
        return json(preferences);
      }
      if (path.endsWith('/staff-notices/' + first)) {
        if (denied) return route.fulfill({ status: 404, json: { code: 'not_found' } });
        return json({ ...venue, category: 'REPORTS', subjectId: '19', nightId: '8', shiftStatus: 'CLOSED' });
      }
      if (path.endsWith('/staff-notices/' + second)) return json({ ...venue, category: 'TASKS', subjectId: '21' });
      if (path.endsWith('/staff-notices/' + third)) return json({ ...venue, category: 'TABLES',
        subjectId: '24', tableId: '3', nightId: '8',
        ...(historySeat ? { history: true, event: historySeat, tableNumber: '14', businessDate: report.businessDate } : {}) });
      if (path.endsWith('/staff-notices/' + bookingId)) return json({ ...venue, category: 'SHIFTS',
        subjectId: '19', shiftStatus: 'DRAFT', businessDate: report.businessDate, nightId: '8' });
      if (path.endsWith('/financial-reports/19')) {
        reports++;
        expect(path).toBe('/api/client/clubs/42/operations/financial-reports/19');
        return json({ ...venue, report, people: { women: 52, men: 36, rejected: 0 }, bracelets: [], articles: [] });
      }
      if (path.endsWith('/staff-tasks')) return json({ mine: [task], issued: [], recipients: [], timezone: club.timezone });
      if (path.endsWith('/staff-tasks/21')) return json({ task, timezone: club.timezone, description: 'Проверить свет и расстановку столов.',
        isAssignee: true, isAuthor: false, children: [], events: [], recipients: [] });
      if (path.includes('/operations')) return json(desk);
      return json({});
    });
    const capture = async (name: string) => {
      await page.evaluate(() => document.fonts.ready);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
      await page.screenshot({ path: info.outputPath(name + '-' + width + '.png'), animations: 'disabled' });
    };
    const open = async (id: string) => {
      await page.goto('/app?startapp=wn_' + id + telegram);
      await telegramTheme(page, scheme);
    };
    const settings = async () => {
      await page.goto('about:blank');
      await page.goto('/app?mode=client&screen=club&resource=42' + telegram);
      await page.getByRole('button', { name: 'Меню кабинета' }).click();
      await page.getByRole('button', { name: 'Рабочие уведомления' }).click();
      await telegramTheme(page, scheme);
      await expect(page.getByRole('checkbox')).toHaveCount(6);
    };
    await settings();
    await expect(page.getByText('Включено 2 из 6')).toBeVisible();
    await capture('topics-initial');
    for (const name of ['Гости и столы', 'Смены', 'Финансовые отчёты', 'Новые поручения']) {
      const toggle = page.getByRole('checkbox', { name });
      await expect(toggle).not.toBeChecked();
      await toggle.click();
      await expect(toggle).toBeChecked();
    }
    await page.getByText('О закрытии смены', { exact: false }).scrollIntoViewIfNeeded();
    await capture('topics-scroll');
    await settings();
    await expect(page.getByText('Включено 6 из 6')).toBeVisible();
    await capture('topics');
    await page.getByRole('checkbox', { name: 'Гости и столы' }).click();
    await expect(page.getByText('Включено 5 из 6')).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'Бронирования' })).toBeChecked();
    await open(first);
    await expect(page.getByRole('heading', { name: /Смена 08.12.2026/ })).toBeVisible();
    await capture('report');
    denied = true;
    await page.evaluate(() => dispatchEvent(new Event('focus')));
    await expect(page.getByRole('heading', { name: /Смена 08.12.2026/ })).toHaveCount(0);
    await expect(page.getByText('Рабочее уведомление', { exact: true })).toBeVisible();
    const previousCount = reports;
    await open(bookingId);
    await expect(page.getByText('Смена открыта')).toBeVisible();
    await capture('shift');
    expect(reports).toEqual(previousCount);
    await open(second);
    await expect(page.getByText('Проверить свет и расстановку столов.')).toBeVisible();
    await capture('task');
    await open(third);
    await expect(page.getByRole('region', { name: 'Карточка стола' })).toBeVisible();
    await capture('table');
    historySeat = 'RELEASED';
    await page.goto('about:blank');
    await open(third);
    await expect(page.getByText('Стол освобождён')).toBeVisible();
    await expect(page.getByText('Клубная ночь · 08.12.2026')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Карточка стола' })).toHaveCount(0);
    await capture('history');
    historySeat = 'LATE';
    await page.goto('about:blank');
    await open(third);
    await expect(page.getByText('Гости пришли с опозданием')).toBeVisible();
    await expect(page.getByText('Стол №14')).toBeVisible();
    await expect(page.getByText('Карточка брони')).toHaveCount(0);
  });
}
