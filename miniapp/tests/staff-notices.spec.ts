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
  halls: [], categories: { version: "1", primary: { id: "1", name: "Бар" }, extras: [] },
  recentNights: [], upcomingNights: [],
  bookings: [{ id: bookingId, guestName: 'Гость из ссылки', status: 'CANCELLED' }],
};

for (const { scheme, width } of [
  { scheme: 'light', width: 320 }, { scheme: 'dark', width: 390 },
] as const) {
  test(`staff notification settings and booking open on mobile ${scheme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 820 });
    let enabled = false;
    let written: unknown;
    await page.route('**/api/**', (route) => {
      const path = new URL(route.request().url()).pathname;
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
      if (path.endsWith('/staff-notices/' + second))
        return route.fulfill({ json: { clubId: '42', category: 'SUPPORT', subjectId: '87' } });
      if (path.endsWith('/staff-notices/' + third)) return route.fulfill({ status: 404, json: { code: 'not_found' } });
      if (path.endsWith('/staff/clubs')) return route.fulfill({ json: [{ id: 42, name: club.name }] });
      if (path.endsWith('/tickets/87')) return route.fulfill({ json: {
        ticket: { id: 87, clubId: 42, topic: 'booking', status: 'new', createdAt: desk.night.opensAt, updatedAt: desk.night.opensAt },
        messages: [{ id: 17, senderType: 'guest', createdAt: desk.night.opensAt, text: 'Обращение из ссылки' }],
      } });
      if (path.endsWith('/tickets')) return route.fulfill({ json: [] });
      return route.fulfill({ json: {} });
    });
    await page.goto('/app?mode=client&screen=club&resource=42' + telegram);
    await page.getByRole('button', { name: 'Меню кабинета' }).click();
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
    await page.screenshot({ path: info.outputPath(`staff-notices-booking-${width}.png`) });
    await page.evaluate((value) => {
      history.replaceState(history.state, '', '/app?startapp=wn_' + value);
      dispatchEvent(new Event('pageshow'));
    }, second);
    await expect(page.getByText('Обращение из ссылки')).toBeVisible();
    await page.evaluate(() => dispatchEvent(new Event('focus')));
    await expect(page.getByText('Обращение из ссылки')).toBeVisible();
    await expect(page.getByText('Гость из ссылки')).toHaveCount(0);
    await page.evaluate((value) => {
      history.replaceState(history.state, '', '/app?startapp=wn_' + value);
      dispatchEvent(new Event('pageshow'));
    }, third);
    await expect(page.getByRole('heading', { name: 'Рабочее уведомление' })).toBeVisible();
    await expect(page.getByText('Обращение из ссылки')).toHaveCount(0);
    await expect(page.getByText('Гость из ссылки')).toHaveCount(0);
  });
}
