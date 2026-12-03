import { expect, test, type Page, type Route } from '@playwright/test';
import { join } from 'node:path';
import { contrast, telegramTheme } from './telegram-theme';

const club = '42';
const nightId = '9007199254740999';
const date = '2026-11-28';
const permission = 'client.club.finance.shift.manage';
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
  '/app?mode=client&screen=club&resource=' + club + '#' + launch.toString();
const articleAttestation = /Подтверждаю назначение статьи/;

test.use({ isMobile: true, hasTouch: true });

type FixtureShift = ReturnType<typeof draft> & {
  status: 'DRAFT' | 'CLOSED';
  reason?: string;
};

function draft(revision = 'v1', reported = '1200000') {
  return {
    nightId,
    date,
    revision,
    status: 'DRAFT' as 'DRAFT' | 'CLOSED',
    editable: true,
    people: { women: 118, men: 93, rejected: 4 },
    bracelets: [
      { id: '71', name: 'Входной', count: 187 },
      { id: '72', name: 'VIP', count: 24 },
      { id: '73', name: 'Архивный', count: 4, editable: false },
    ],
    articles: [
      {
        id: '91',
        name: 'Бар',
        amountMinor: '6350000',
        includeInTotal: true,
        showSeparately: false,
      },
      {
        id: '92',
        name: 'Поступления по столам',
        amountMinor: reported,
        includeInTotal: false,
        showSeparately: true,
      },
      {
        id: '93',
        name: 'Прежняя статья',
        amountMinor: '700',
        includeInTotal: false,
        showSeparately: false,
        editable: false,
      },
    ],
    receipts: {
      available: true,
      reliable: true,
      amountMinor: '1200000',
      cashMinor: '500000',
      cardMinor: '700000',
      allocations: [
        { code: 'MAIN', name: 'Основной депозит', amountMinor: '950000' },
        { code: 'DECOR', name: 'Оформление', amountMinor: '250000' },
      ],
      operations: [
        {
          operationId: '11',
          tableNumber: '7',
          kind: 'INITIAL',
          amountMinor: '1200000',
          method: 'MIXED',
          cashMinor: '500000',
          cardMinor: '700000',
        },
      ],
    },
    revenueMinor: '6350000',
    reconciliation: {
      articleId: '92',
      reportedMinor: reported,
      actualMinor: '1200000',
      differenceMinor: String(1200000 - Number(reported)),
      ready: true,
    },
  };
}

async function mockCabinet(
  page: Page,
  getShift: () => FixtureShift,
  command: (route: Route) => Promise<void>,
  hasPermission = true,
) {
  await page.route(
    (url) => url.pathname.startsWith('/api/'),
    (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/client/clubs/42/profile') {
        return route.fulfill({
          json: {
            id: club,
            clientId: '21',
            clientName: 'Ночная серия',
            name: 'Клуб МИКС',
            businessRole: 'FINANCE_MANAGER',
            description: '',
            timezone: 'Europe/Moscow',
            version: '1',
            permissions: [
              'client.club.read',
              ...(hasPermission ? [permission] : []),
            ],
            availableActions: [],
          },
        });
      }
      if (path === '/api/client/clubs/42/finance/shifts') {
        if (route.request().method() === 'POST') return command(route);
        return route.fulfill({
          json: { nights: [{ id: nightId, date, status: getShift().status }] },
        });
      }
      if (path === '/api/client/clubs/42/finance/shifts/' + nightId)
        return route.fulfill({ json: getShift() });
      return route.fulfill({ status: 404, json: { code: 'not_found' } });
    },
  );
}

for (const scheme of ['light', 'dark'] as const) {
  test(
    'mobile finance cabinet and ' + scheme + ' reconciliation',
    async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      const shift = draft('v1', '1180000');
      await mockCabinet(
        page,
        () => shift,
        () => Promise.reject(new Error('unexpected mutation')),
      );
      await page.goto(entry);
      await expect(
        page.getByRole('heading', { name: 'Финансовая смена', exact: true }),
      ).toBeVisible();
      await expect(page.getByLabel('Женщины')).toHaveValue('118');
      await telegramTheme(page, scheme);
      const formValue = page.getByLabel('Женщины');
      expect(await contrast(formValue)).toBeGreaterThanOrEqual(4.5);
      await expect(page.getByText('По отчёту на 200 ₽ меньше')).toBeVisible();
      expect(
        await page
          .locator('main')
          .evaluate((main) => main.scrollWidth - main.clientWidth),
      ).toBe(0);
      const screenshots =
        test.info().project.name === 'chromium'
          ? process.env.CLB_FINANCE_SCREENSHOT_DIR
          : undefined;
      if (screenshots) {
        await page.screenshot({
          path: join(screenshots, 'finance-shift-' + scheme + '.png'),
        });
      }
      await page.getByRole('button', { name: 'Перейти к закрытию' }).click();
      await expect(page.getByLabel('Причина расхождения')).toBeVisible();
      await expect(
        page.getByRole('button', { name: 'Подтвердить закрытие' }),
      ).toBeDisabled();
      await page
        .getByLabel('Причина расхождения')
        .fill('Сверено с отчётом кассы, расхождение учтено.');
      await expect(
        page.getByRole('button', { name: 'Подтвердить закрытие' }),
      ).toBeDisabled();
      await page.getByRole('checkbox', { name: articleAttestation }).check();
      await expect(
        page.getByRole('button', { name: 'Подтвердить закрытие' }),
      ).toBeEnabled();
      if (screenshots) {
        await page
          .getByRole('button', { name: 'Подтвердить закрытие' })
          .scrollIntoViewIfNeeded();
        await page.screenshot({
          path: join(screenshots, 'finance-reconciliation-' + scheme + '.png'),
        });
      }
    },
  );
}

for (const width of [320, 390]) {
  test(
    'aligned mobile fields and archived items at ' + width + ' px',
    async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      const shift = draft('v1', '1220000');
      shift.reconciliation.differenceMinor = '20000';
      shift.bracelets[0].name =
        'Доступ на основную площадку и все дополнительные зоны';
      shift.bracelets[1].name = 'VIP';
      shift.bracelets[2].name = 'Архивное приглашение на прежних условиях';
      shift.articles[0].name = 'Выручка от обслуживания гостей в основном зале';
      shift.articles[1].name =
        'Поступления по столам по внутреннему отчёту кассы';
      shift.articles[2].name =
        'Архивная статья с очень длинным настраиваемым названием';
      await mockCabinet(
        page,
        () => shift,
        () => Promise.reject(new Error('unexpected mutation')),
      );
      await page.goto(entry);
      await expect(page.getByText('По отчёту на 200 ₽ больше')).toBeVisible();
      await expect(page.getByText('Отказы', { exact: true })).toBeVisible();
      await expect(page.getByLabel('Отказы во входе')).toHaveValue('4');
      const archiveBracelets = page.getByRole('region', {
        name: 'Архивные браслеты',
      });
      await expect(
        archiveBracelets.getByLabel(/Архивное приглашение/),
      ).toBeDisabled();
      await expect(
        archiveBracelets.getByLabel(/Архивное приглашение/),
      ).toHaveValue('4');
      const archiveArticles = page.getByRole('region', {
        name: 'Архивные статьи',
      });
      await expect(
        archiveArticles.getByLabel(/Архивная статья/),
      ).toBeDisabled();
      await expect(archiveArticles.getByLabel(/Архивная статья/)).toHaveValue(
        '7,00',
      );

      for (const fontSize of [100, 125]) {
        await page.locator('html').evaluate((root, size) => {
          root.style.fontSize = size + '%';
        }, fontSize);
        for (const scheme of ['light', 'dark'] as const) {
          await telegramTheme(page, scheme);
          const rows = await page
            .locator('.finance-shift-counts')
            .evaluateAll((grids) =>
              grids.flatMap((grid) => {
                const rows = new Map<
                  number,
                  { top: number; height: number }[]
                >();
                for (const label of grid.querySelectorAll('label')) {
                  const key = label.getBoundingClientRect().top;
                  const input = label
                    .querySelector('input')!
                    .getBoundingClientRect();
                  rows.set(key, [
                    ...(rows.get(key) ?? []),
                    { top: input.top, height: input.height },
                  ]);
                }
                return [...rows.values()];
              }),
            );
          if (fontSize === 100)
            expect(rows.some((row) => row.length > 1)).toBe(true);
          for (const row of rows) {
            for (const field of row) {
              expect(Math.abs(field.top - row[0].top)).toBeLessThan(1);
              expect(Math.abs(field.height - row[0].height)).toBeLessThan(1);
            }
          }
          expect(
            await page
              .locator('main')
              .evaluate((main) => main.scrollWidth - main.clientWidth),
          ).toBe(0);
          const screenshots = process.env.CLB_FINANCE_SCREENSHOT_DIR;
          if (
            screenshots &&
            fontSize === 125 &&
            test.info().project.name === 'chromium'
          ) {
            await page
              .getByRole('group', { name: 'Браслеты', exact: true })
              .screenshot({
                path: join(screenshots, `finance-large-${width}-${scheme}.png`),
              });
            await page
              .getByRole('group', { name: 'Статьи выручки', exact: true })
              .screenshot({
                path: join(
                  screenshots,
                  `finance-articles-${width}-${scheme}.png`,
                ),
              });
          }
        }
        const articleColumns = await page
          .locator('.finance-shift-articles')
          .evaluateAll((groups) =>
            groups.map((group) =>
              Array.from(group.querySelectorAll('input'), (input) => {
                const { left, height } = input.getBoundingClientRect();
                return { left, height };
              }),
            ),
          );
        for (const fields of articleColumns) {
          for (const field of fields) {
            expect(Math.abs(field.left - fields[0].left)).toBeLessThan(1);
            expect(Math.abs(field.height - fields[0].height)).toBeLessThan(1);
          }
        }
      }

      // Desktop Playwright cannot open the OS keyboard. Use the remaining
      // mobile viewport and exercise focus, input mode and scrolling.
      const amount = page.getByLabel(/Выручка от обслуживания/);
      await expect(amount).toHaveAttribute('inputmode', 'decimal');
      await amount.tap();
      await expect(amount).toBeInViewport();
      await page.setViewportSize({ width, height: 420 });
      await amount.fill('64000');
      await expect(amount).toBeFocused();
      await expect(amount).toBeInViewport();
      await amount.blur();
      await page
        .getByRole('button', { name: 'Сохранить отчёт' })
        .scrollIntoViewIfNeeded();
      await expect(
        page.getByRole('button', { name: 'Сохранить отчёт' }),
      ).toBeInViewport();
    },
  );
}

test('save an exact draft, require fresh review, and retry an uncertain close with the same intent', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 650 });
  let shift: FixtureShift = draft();
  const requests: { key: string; body: Record<string, unknown> }[] = [];
  await mockCabinet(
    page,
    () => shift,
    async (route) => {
      const request = route.request();
      const body = request.postDataJSON() as Record<string, unknown>;
      requests.push({ key: request.headers()['idempotency-key'], body });
      if (body.action === 'save') {
        shift = {
          ...draft('v2'),
          people: { women: 119, men: 93, rejected: 4 },
        };
        return route.fulfill({ json: shift });
      }
      if (body.revision === 'v2') {
        shift = { ...draft('v3', '1180000'), people: shift.people };
        return route.fulfill({
          status: 409,
          json: { code: 'version_conflict' },
        });
      }
      if (shift.status === 'DRAFT') {
        shift = {
          ...shift,
          status: 'CLOSED',
          editable: false,
          revision: 'v4',
          reason: String(body.reason),
          reconciliation: { ...shift.reconciliation, ready: false },
        };
        return route.abort('connectionreset');
      }
      return route.fulfill({ json: shift });
    },
  );

  await page.goto(entry);
  const review = page.getByRole('button', { name: 'Перейти к закрытию' });
  await expect(review).toBeEnabled();
  await expect(page.getByLabel(/Архивный/)).toBeDisabled();
  await expect(page.getByLabel('Прежняя статья')).toBeDisabled();
  await page.getByLabel('Женщины').fill('119');
  await expect(review).toBeDisabled();
  await page.getByRole('button', { name: 'Сохранить отчёт' }).click();
  await expect(review).toBeEnabled();
  await review.click();
  await expect(page.getByLabel('Причина расхождения')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Подтвердить закрытие' }),
  ).toBeDisabled();
  expect(requests).toHaveLength(1);
  expect(requests[0].body).toEqual({
    action: 'save',
    nightId,
    revision: 'v1',
    people: { women: 119, men: 93, rejected: 4 },
    bracelets: { 71: 187, 72: 24 },
    articles: { 91: '6350000', 92: '1200000' },
  });
  await page.getByRole('checkbox', { name: articleAttestation }).check();
  await page.getByRole('button', { name: 'Подтвердить закрытие' }).click();
  await expect(
    page.getByText('Сверка устарела.', { exact: false }),
  ).toBeVisible();
  await expect(review).toBeDisabled();
  await page.getByRole('button', { name: 'Обновить отчёт' }).click();
  await review.click();
  await page
    .getByLabel('Причина расхождения')
    .fill('Расхождение сверено с кассой.');
  await page.getByRole('checkbox', { name: articleAttestation }).check();
  await page.getByRole('button', { name: 'Подтвердить закрытие' }).click();
  await expect(page.getByRole('alert')).toContainText(
    'Результат команды пока неизвестен',
  );
  await expect(page.getByLabel('Операционная ночь')).toBeDisabled();
  await page.getByRole('button', { name: 'Уточнить результат' }).click();
  await expect(
    page.getByText('Смена закрыта. Исходные данные закрытия сохранены.'),
  ).toBeVisible();
  await expect(page.getByLabel('Женщины')).toBeDisabled();
  expect(requests).toHaveLength(4);
  expect(requests[2]).toEqual(requests[3]);
  expect(requests[2].key).toBeTruthy();
  expect(requests[2].body).toEqual({
    action: 'close',
    nightId,
    revision: 'v3',
    confirmed: true,
    reconciliationArticleId: '92',
    reason: 'Расхождение сверено с кассой.',
  });
});

test('does not allow confirmation when the server withholds readiness', async ({
  page,
}) => {
  const shift = draft();
  shift.reconciliation.ready = false;
  await mockCabinet(
    page,
    () => shift,
    () => Promise.reject(new Error('unexpected mutation')),
  );
  await page.goto(entry);
  await expect(
    page.getByText('Данных для однозначной сверки недостаточно.', {
      exact: false,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Перейти к закрытию' }),
  ).toBeDisabled();
});

test('a nominal finance role without the shift permission cannot open the finance workspace', async ({
  page,
}) => {
  const requested: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/finance/shifts'))
      requested.push(request.url());
  });
  await mockCabinet(
    page,
    () => draft(),
    () => Promise.reject(new Error('unexpected mutation')),
    false,
  );
  await page.goto(entry);
  await expect(
    page.getByText('Финансовый менеджер', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Финансовая смена', exact: true }),
  ).toHaveCount(0);
  expect(requested).toHaveLength(0);
});
