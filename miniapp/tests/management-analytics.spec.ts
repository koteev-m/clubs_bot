import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { telegramTheme } from './telegram-theme';

const operationsPath = '/api/client/clubs/42/operations/reports';
const credentials = new URLSearchParams({
  tgWebAppData: new URLSearchParams({
    user: JSON.stringify({ id: 880062011, first_name: 'Synthetic' }),
    auth_date: '1',
    hash: 'synthetic',
  }).toString(),
  tgWebAppVersion: '7.10',
  tgWebAppPlatform: 'ios',
});

const counters = {
  entrants: 86, bookings: 31, cancelledBookings: 3, noShowBookings: 4,
  selfBookings: 16, promoterBookings: 11, clubBookings: 1, phoneBookings: 1,
  websiteBookings: 0, unknownBookings: 2, usedTables: 22, sessions: 27,
  sessionsWithKnownCount: 25, knownSeatedGuests: 103,
};
const period = {
  from: '2026-12-01', to: '2026-12-07', nights: 3, verifiedNights: 2,
  preliminary: true, metrics: counters,
};
const promoterMetrics = {
  manual: 2, registrations: 1, personal: 1, arrivals: 2,
  creditedSeatings: { count: 1, partial: false },
  bookings: { BOOKED: 1, CONFIRMED: 0, SEATED: 0, CANCELLED: 0, NO_SHOW: 0 },
};
const zero = Object.fromEntries(Object.keys(counters).map((key) => [key, 0]));
const report = {
  clubId: '42', clubName: 'Клуб МИКС', timezone: 'Europe/Moscow',
  configuredTables: 16, configuredPlaces: 81,
  summary: period,
  nights: [
    { id: '3', businessDate: '2026-12-07', preliminary: true, metrics: counters },
    { id: '2', businessDate: '2026-12-05', preliminary: false, metrics: null },
    { id: '1', businessDate: '2026-12-04', preliminary: false, metrics: zero },
  ],
};

for (const [scheme, width, role] of [
  ['dark', 320, 'NETWORK_MANAGER'],
  ['light', 390, 'CLUB_MANAGER'],
] as const) {
  test(`operational analytics at ${width}px in ${scheme}`, async ({ page }, info) => {
    const network = role === 'NETWORK_MANAGER';
    const clubName = 'Северный зал на набережной';
    const requests: object[] = [];
    let comparisonRevoked = false;
    let promoterRevoked = false;
    const subject = { id: '44', name: 'Александр Соколов' };
    const exportVersion = 'd'.repeat(64);
    await page.addInitScript((mockShare) => {
      Object.defineProperty(navigator, 'canShare', { value: () => mockShare });
      if (mockShare) Object.defineProperty(navigator, 'share', { value: (data: ShareData) => {
        document.documentElement.dataset.sharedReport = data.files?.[0]?.name;
        return Promise.resolve();
      } });
    }, network);
    await page.setViewportSize({ width, height: 844 });
    await page.route('**/api/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === operationsPath + '/export') {
        expect(route.request().postDataJSON()).toEqual({
          period: 'week', promoterId: subject.id, ...(network ? { comparisonClubId: '43' } : {}), exportVersion,
        });
        expect(route.request().headers()['x-telegram-init-data']).toBeTruthy();
        return route.fulfill({ contentType: 'text/csv; charset=utf-8', body: '\uFEFF"Раздел";"Показатель"\r\n' });
      }
      if (path.endsWith('/profile')) {
        return route.fulfill({ json: {
          id: '42', clientId: '10', clientName: 'Группа МИКС', name: 'Клуб МИКС',
          businessRole: role, description: '', timezone: 'Europe/Moscow', version: '1',
          permissions: ['client.club.read', network ? 'client.club.reports.read' : 'client.club.operations.analytics.read'],
          availableActions: [],
        } });
      }
      if (path === operationsPath) {
        const query = route.request().postDataJSON();
        requests.push(query);
        return route.fulfill({ json: {
          ...report,
          exportVersion,
          promoterOptions: promoterRevoked ? [] : [subject],
          ...(query.promoterId && (promoterRevoked ? { promoterUnavailable: true } : {
            promoter: {
              subject, outcomes: {
                from: period.from, to: period.to, partial: true,
                totals: { ...promoterMetrics, creditedSeatings: { count: 1, partial: true } },
                nights: [
                  { id: '3', date: '2026-12-07', preliminary: true, metrics: promoterMetrics },
                  { id: '2', date: '2026-12-05', preliminary: false, metrics: null },
                ],
              },
            },
          })),
          comparisonClubs: network && !comparisonRevoked ? [{ id: '43', name: clubName }] : [],
          ...(query.period === 'week' ? {
            previousPeriod: { ...period, from: '2026-11-24', to: '2026-11-30', nights: 1,
              verifiedNights: 1, preliminary: false, metrics: { ...counters, entrants: 72 } },
          } : {}),
          ...(query.comparisonClubId && (comparisonRevoked ? { comparisonUnavailable: true } : {
            comparison: { ...report, clubId: '43', clubName, timezone: 'Asia/Yekaterinburg', nights: [],
              summary: { ...period, nights: 0, verifiedNights: 0, preliminary: false, metrics: null } },
          })),
        } });
      }
      if (path.endsWith('/operations/financial-reports')) {
        return route.fulfill({ json: {
          clubId: '42', timezone: 'Europe/Moscow', from: period.from, to: period.to, reports: [], totals: {
            closedCount: 0, people: 0, revenueMinor: '0', originalReceiptsMinor: '0',
            currentReceiptsMinor: '0', originalReceiptsKnown: 0, currentReceiptsKnown: 0,
          },
        } });
      }
      return route.fulfill({ status: 404, json: { code: 'not_found' } });
    });
    const screen = network ? 'management-reports' : 'operational-reports';
    await page.goto('/app?mode=client&screen=' + screen + '&resource=42#' + credentials);
    const panel = page.getByRole('region', { name: 'Операционные показатели' });
    await expect(panel.getByText(/Данные получены за 2 из 3 ночей. Итоги по приходам, броням, столам и посадкам неполные/)).toBeVisible();
    await expect(panel.getByText('Учтено 103 гостя за столами. Число гостей указано в 25 из 27 посадок.').first()).toBeVisible();
    await expect(panel.getByText('Один стол, использованный в разные ночи, учитывается в каждой из них.')).toBeVisible();
    await telegramTheme(page, scheme);
    await expect(panel.getByText('05.12.2026 · нет данных')).toBeVisible();
    await expect(panel.getByText('04.12.2026 · приходов 0')).toBeVisible();
    await panel.getByLabel('Период').selectOption('week');
    await panel.getByRole('combobox', { name: 'Промоутер', exact: true }).selectOption(subject.id);
    if (network) await panel.getByLabel('Клуб для сравнения').selectOption('43');
    else await expect(panel.getByLabel('Клуб для сравнения')).toHaveCount(0);
    await panel.getByRole('button', { name: 'Показать', exact: true }).click();
    await expect(panel.getByRole('heading', { name: 'Предшествующий период' })).toBeVisible();
    await expect(panel.getByText('86 / 72')).toBeVisible();
    const promoter = panel.getByRole('region', { name: 'Результаты промоутера' });
    await expect(promoter.getByRole('heading', { name: subject.name })).toBeVisible();
    await expect(promoter.getByText('Приходы гостей').first()).toBeVisible();
    await expect(promoter.getByText('Включает предварительные данные.')).toBeVisible();
    await expect(promoter.getByRole('heading', { name: 'Бронирования промоутера' })).toBeVisible();
    await expect(promoter.locator('.prom-credit dd').first()).toHaveText('1');
    await expect(promoter.locator('.prom-credit').first()).toContainText('Данные неполные');
    await expect(promoter.locator('dt').filter({ hasText: 'Брони с посадкой' }).first()
      .locator('..').locator('dd')).toHaveText('0');
    await panel.getByRole('button', { name: 'Подготовить CSV' }).click();
    if (network) {
      await panel.getByRole('button', { name: 'Сохранить CSV' }).click();
      await expect(page.locator('html')).toHaveAttribute('data-shared-report', 'operations-42.csv');
    } else {
      const download = page.waitForEvent('download');
      await panel.getByRole('button', { name: 'Сохранить CSV' }).click();
      expect((await download).suggestedFilename()).toBe('operations-42.csv');
    }
    await panel.getByText('Брони по источникам', { exact: true }).first().click();
    await expect(panel.getByText('Самостоятельно в Mini App').first()).toBeVisible();
    expect(await page.locator('main').evaluate((main) => main.scrollWidth - main.clientWidth)).toBe(0);
    if (network) {
      await expect(panel.getByRole('heading', { name: clubName })).toHaveCount(2);
      expect(requests.at(-1)).toEqual({ period: 'week', comparisonClubId: '43', promoterId: subject.id });
    }
    const evidence = info.project.name === 'chromium' ? process.env.CLB_MANAGEMENT_EVIDENCE : undefined;
    if (evidence) {
      await panel.locator('form').scrollIntoViewIfNeeded();
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: join(evidence, `management-${scheme}-${width}.png`) });
      await panel.getByRole('heading', { name: 'Клуб МИКС', exact: true }).evaluate(
        (heading) => heading.closest('section')?.scrollIntoView({ block: 'start' }),
      );
      await page.screenshot({ path: join(evidence, `management-detail-${scheme}-${width}.png`) });
      await promoter.evaluate((section) => section.scrollIntoView({ block: 'start' }));
      await page.screenshot({ path: join(evidence, `management-promoter-${scheme}-${width}.png`) });
    }
    promoterRevoked = true;
    if (network) {
      comparisonRevoked = true;
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await expect(panel.getByText('Клуб для сравнения недоступен.')).toBeVisible();
      await expect(panel.getByRole('heading', { name: clubName })).toHaveCount(0);
      await expect(panel.getByText('86 / 72')).toBeVisible();
    } else {
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
    }
    await expect(panel.getByText('Результаты выбранного промоутера недоступны.')).toBeVisible();
    await expect(promoter).toHaveCount(0);
    await expect(panel.locator('.prom-credit')).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'Сохранить CSV' })).toHaveCount(0);
  });
}
