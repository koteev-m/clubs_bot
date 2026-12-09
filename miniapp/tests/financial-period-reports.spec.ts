import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { contrast, telegramTheme } from './telegram-theme';

const launch = new URLSearchParams({
  tgWebAppData: new URLSearchParams({
    user: JSON.stringify({ id: 880062011, first_name: 'Synthetic' }),
    auth_date: '1',
    hash: 'synthetic',
  }).toString(),
  tgWebAppVersion: '7.10',
  tgWebAppPlatform: 'ios',
});
const entry =
  '/app?mode=client&screen=management-reports&resource=42#' + launch;
const listPath = '/api/client/clubs/42/operations/financial-reports';
const shifts = [
  {
    id: '19',
    businessDate: '2026-12-02',
    closedAt: '2026-12-03T04:10:00Z',
    people: 211,
    revenueMinor: '21840000',
    originalReceiptsMinor: '5200000',
    currentReceiptsMinor: '5500000',
  },
  {
    id: '18',
    businessDate: '2026-11-29',
    closedAt: '2026-11-30T04:05:00Z',
    people: 146,
    revenueMinor: '16250000',
    originalReceiptsMinor: '4300000',
    currentReceiptsMinor: '4300000',
  },
];
const totals = {
  closedCount: 2,
  people: 357,
  revenueMinor: '38090000',
  originalReceiptsMinor: '9500000',
  currentReceiptsMinor: '9800000',
  originalReceiptsKnown: 2,
  currentReceiptsKnown: 2,
};
const empty = {
  closedCount: 0,
  people: 0,
  revenueMinor: '0',
  originalReceiptsMinor: '0',
  currentReceiptsMinor: '0',
  originalReceiptsKnown: 0,
  currentReceiptsKnown: 0,
};

test.use({ isMobile: true, hasTouch: true });

for (const [scheme, width, role] of [
  ['light', 390, 'BUSINESS_OWNER'],
  ['dark', 320, 'CLUB_MANAGER'],
] as const) {
  test(`financial period and closed detail on mobile ${scheme}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 890 });
    const periods: object[] = [];
    let denyDetail = false;
    let changedExport = false;
    const version = 'e'.repeat(64);
    await page.addInitScript(() => Object.defineProperty(navigator, 'canShare', { value: () => false }));
    await page.route('**/api/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === listPath + '/export' || path === listPath + '/19/export') {
        const query = route.request().postDataJSON();
        expect(query.exportVersion).toBe(version);
        expect(route.request().headers()['x-telegram-init-data']).toBeTruthy();
        if (changedExport) return route.fulfill({ status: 409, json: { code: 'version_conflict' } });
        expect(query.period).toBe(path === listPath + '/export' ? 'week' : undefined);
        return route.fulfill({ contentType: 'text/csv; charset=utf-8', body: '\uFEFF"Раздел";"Показатель"\r\n' });
      }
      if (path.endsWith('/profile')) {
        return route.fulfill({
          json: {
            id: '42',
            clientId: '10',
            clientName: 'Группа МИКС',
            name: 'Клуб МИКС',
            businessRole: role,
            description: '',
            timezone: 'Europe/Moscow',
            version: '1',
            permissions: [
              'client.club.read',
              role === 'BUSINESS_OWNER'
                ? 'client.club.reports.read'
                : 'client.club.operations.financial_reports.read',
            ],
            availableActions: [],
          },
        });
      }
      if (path.endsWith('/operations/reports')) {
        return route.fulfill({
          json: {
            clubId: '42', clubName: 'Клуб МИКС', timezone: 'Europe/Moscow', nights: [],
            configuredTables: 0, configuredPlaces: 0, comparisonClubs: [],
            summary: { from: null, to: null, nights: 0, verifiedNights: 0, preliminary: false, metrics: null },
          },
        });
      }
      if (path === listPath) {
        const query = route.request().postDataJSON();
        periods.push(query);
        const month = query.period === 'month';
        const custom = query.period === 'range';
        return route.fulfill({
          json: {
            clubId: '42',
            timezone: 'Europe/Moscow',
            from: custom ? query.from : month ? '2026-12-01' : '2026-11-28',
            exportVersion: version,
            to: custom ? query.to : '2026-12-04',
            reports: custom ? [] : month ? shifts.slice(0, 1) : shifts,
            totals: custom
              ? empty
              : month
                ? {
                    ...shifts[0],
                    closedCount: 1,
                    originalReceiptsKnown: 1,
                    currentReceiptsKnown: 1,
                  }
                : totals,
          },
        });
      }
      if (path === listPath + '/19') {
        if (denyDetail)
          return route.fulfill({ status: 404, json: { code: 'not_found' } });
        return route.fulfill({
          json: {
            clubId: '42',
            exportVersion: version,
            report: shifts[0],
            people: { women: 124, men: 87, rejected: 3 },
            articles: [
              {
                id: '1',
                name: 'Обслуживание гостей в основном зале',
                amountMinor: '21840000',
                includeInTotal: true,
                showSeparately: false,
              },
              {
                id: '2',
                name: 'Поступления по столам',
                amountMinor: '5200000',
                includeInTotal: false,
                showSeparately: true,
              },
            ],
            bracelets: [{ id: '8', name: 'Входной', count: 211 }],
          },
        });
      }
      return route.fulfill({ status: 404, json: { code: 'not_found' } });
    });
    await page.goto(entry);
    const panel = page.getByRole('region', { name: 'Финансовые показатели' });
    await expect(panel.getByText('357', { exact: true })).toBeVisible();
    await telegramTheme(page, scheme);
    const week = panel.getByRole('button', { name: '7 дней', exact: true });
    await expect(week).toHaveAttribute('aria-pressed', 'true');
    expect(await contrast(week)).toBeGreaterThanOrEqual(4.5);
    await expect(panel.getByText('28.11.2026 – 04.12.2026')).toBeVisible();
    changedExport = true;
    await panel.getByRole('button', { name: 'Подготовить CSV' }).click();
    await expect(panel.getByText(/Данные изменились/)).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Сохранить CSV' })).toHaveCount(0);
    changedExport = false;
    await panel.getByRole('button', { name: 'Обновить отчёт' }).click();
    await panel.getByRole('button', { name: 'Подготовить CSV' }).click();
    const periodDownload = page.waitForEvent('download');
    await panel.getByRole('button', { name: 'Сохранить CSV' }).click();
    expect((await periodDownload).suggestedFilename()).toBe('finance-period-42.csv');
    expect(
      await page
        .locator('main')
        .evaluate((main) => main.scrollWidth - main.clientWidth),
    ).toBe(0);
    const screenshots =
      info.project.name === 'chromium'
        ? process.env.CLB_PERIOD_SCREENSHOTS
        : undefined;
    if (screenshots) {
      await panel.screenshot({
        path: join(screenshots, `period-${scheme}-${width}.png`),
      });
    }
    await panel.getByRole('button', { name: 'Этот месяц', exact: true }).click();
    await expect(panel.getByText('01.12.2026 – 04.12.2026')).toBeVisible();
    await expect(
      panel.getByRole('button', { name: 'Отчёт смены за 29.11.2026' }),
    ).toHaveCount(0);
    const shift = panel.getByRole('button', {
      name: 'Отчёт смены за 02.12.2026',
    });
    await shift.click();
    const detail = page.getByRole('region', {
      name: 'Детализация закрытой смены',
    });
    await expect(
      detail.getByRole('heading', { name: 'Смена 02.12.2026' }),
    ).toBeVisible();
    await expect(
      detail.getByText('Обслуживание гостей в основном зале'),
    ).toBeVisible();
    await expect(detail.getByText('55 000,00 ₽')).toBeVisible();
    await detail.getByRole('button', { name: 'Подготовить CSV' }).click();
    const shiftDownload = page.waitForEvent('download');
    await detail.getByRole('button', { name: 'Сохранить CSV' }).click();
    expect((await shiftDownload).suggestedFilename()).toBe('finance-shift-42.csv');
    if (screenshots) {
      await detail.screenshot({
        path: join(screenshots, `shift-detail-${scheme}-${width}.png`),
      });
    }
    await detail.getByRole('button', { name: 'К итогам периода' }).click();
    denyDetail = true;
    await shift.click();
    await expect(
      detail.getByText('Отчёт недоступен для текущего назначения.'),
    ).toBeVisible();
    await expect(detail.getByText('55 000,00 ₽')).toHaveCount(0);
    await detail.getByRole('button', { name: 'К итогам периода' }).click();
    await panel.getByRole('button', { name: 'Свой период' }).click();
    await panel.getByLabel('С даты').fill('2026-12-02');
    await panel.getByLabel('По дату').fill('2026-12-03');
    await panel.getByRole('button', { name: 'Показать' }).click();
    await expect(
      panel.getByText('За этот период закрытых смен нет.'),
    ).toBeVisible();
    expect(periods.at(-1)).toEqual({
      period: 'range',
      from: '2026-12-02',
      to: '2026-12-03',
    });
  });
}
