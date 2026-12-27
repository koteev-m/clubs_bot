import { wheelTests, reachByWheel } from './workspace-scroll';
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
      const shift = {
        ...draft('v1', '1180000'),
        legacyReportSourcesPending: true,
      };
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
      await expect(
        page.getByText(/Эта смена работает по прежнему порядку/),
      ).toBeVisible();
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
    page.getByText('Менеджер', { exact: true }),
  ).toBeVisible();
  await expect(page.getByText('Финансовый менеджер', { exact: true })).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Финансовая смена', exact: true }),
  ).toHaveCount(0);
  expect(requested).toHaveLength(0);
});

for (const scheme of ['light', 'dark'] as const) {
  test(
    'automatic revenue and actual submission interval in ' + scheme,
    async ({ page }) => {
      const original = draft('auto-1');
      const shift = {
        ...original,
        reportingModel: 'AUTOMATIC',
        manualRevenueMinor: '6350000',
        revenueMinor: '7550000',
        closeProblems: [],
        articles: [original.articles[0]],
        interimReports: [
          {
            id: '1',
            authorId: '11',
            timezone: 'Europe/Moscow',
            submittedAt: '2026-11-28T22:00:00Z',
            previousAt: null,
            revenueMinor: '6500000',
            manualRevenueMinor: '5400000',
            receiptsMinor: '1100000',
            corrections: [],
          },
          {
            id: '2',
            authorId: '11',
            timezone: 'Europe/Moscow',
            submittedAt: '2026-11-28T23:30:00Z',
            previousAt: '2026-11-28T22:00:00Z',
            revenueMinor: '7550000',
            manualRevenueMinor: '6350000',
            receiptsMinor: '1200000',
            revenueDeltaMinor: '1050000',
            manualDeltaMinor: '950000',
            receiptsDeltaMinor: '100000',
            corrections: [],
          },
        ],
      };
      await mockCabinet(
        page,
        () => shift,
        async (route) => {
          await expect(route.request().postDataJSON()).toMatchObject({
            action: 'submit',
            articles: { '91': '6350000' },
          });
          await route.fulfill({ json: { submission: { nightId } } });
        },
      );
      await page.goto(entry);
      await expect(
        page.getByRole('button', { name: 'Отправить новый отчёт' }),
      ).toBeEnabled();
      await telegramTheme(page, scheme);
      await expect(
        page
          .getByLabel('Поступления по столам', { exact: true })
          .filter({ has: page.locator('input') }),
      ).toHaveCount(0);
      await page.getByRole('button', { name: 'Отправить новый отчёт' }).click();
      await expect(
        page.getByRole('status').filter({ hasText: 'Показатели отправлены' }),
      ).toBeVisible();
      const history = page.getByRole('region', {
        name: 'Промежуточные отчёты',
      });
      await history.locator('summary').filter({ hasText: '02:30' }).click();
      await expect(history.getByText('Изменение за 01:00–02:30')).toBeVisible();
      if (
        test.info().project.name === 'chromium' &&
        process.env.CLB_FINANCE_SCREENSHOT_DIR
      ) {
        await history.scrollIntoViewIfNeeded();
        await page.screenshot({
          path: join(
            process.env.CLB_FINANCE_SCREENSHOT_DIR,
            'finance-interim-' + scheme + '.png',
          ),
        });
      }
      await page.getByRole('button', { name: 'Перейти к закрытию' }).click();
      await expect(
        page.getByRole('button', { name: 'Подтвердить закрытие' }),
      ).toBeDisabled();
      await page
        .getByRole('checkbox', {
          name: 'Подтверждаю окончательные суммы и закрытие смены.',
        })
        .check();
      await expect(
        page.getByRole('button', { name: 'Подтвердить закрытие' }),
      ).toBeEnabled();
      await expect(
        page.getByText('Ручная выручка', { exact: true }),
      ).toBeVisible();
    },
  );
}

for (const canWrite of [true, false]) {
  test(
    'published financial template ' +
      (canWrite ? 'classifies an article' : 'respects read-only access'),
    async ({ page }) => {
      let saved = false;
      await page.route(
        (url) => url.pathname.startsWith('/api/'),
        async (route) => {
          const path = new URL(route.request().url()).pathname;
          if (path.endsWith('/profile')) {
            return route.fulfill({
              json: {
                id: club,
                clientId: '21',
                clientName: 'Club',
                name: 'Клуб МИКС',
                timezone: 'Europe/Moscow',
                description: '',
                version: '1',
                businessRole: canWrite ? 'CLUB_MANAGER' : 'NETWORK_MANAGER',
                guestPublished: true,
                availableActions: [],
                permissions: [
                  'client.club.read',
                  'client.club.finance.read',
                  ...(canWrite
                    ? [
                        'client.club.finance.write',
                        'client.club.operations.read',
                      ]
                    : []),
                ],
              },
            });
          }
          if (canWrite && path.endsWith('/operations')) {
            return route.fulfill({
              json: {
                clubId: club, clientId: '21', actorId: '17',
                permissions: ['client.club.operations.read', 'client.club.finance.read', 'client.club.finance.write'],
                blocked: 'no_current_night', night: null, halls: [], bookings: [],
                recentNights: [], upcomingNights: [],
                categories: { version: '1', primary: { id: '1', name: 'Бар' }, extras: [] },
              },
            });
          }
          if (path.endsWith('/finance/template')) {
            if (route.request().method() === 'POST') {
              expect(canWrite).toBe(true);
              expect(route.request().postDataJSON()).toEqual({
                expectedVersion: '1',
                entity: 'article',
                action: 'classify',
                id: '92',
                reportSource: 'TABLE_RECEIPTS',
              });
              saved = true;
            }
            return route.fulfill({
              json: {
                clubId: club,
                clientId: '21',
                version: saved ? '2' : '1',
                sourcesOnly: true,
                reportSourcesEnabled: true,
                canWrite,
                automaticReady: saved,
                bracelets: [],
                revenueGroups: [
                  { id: '90', enabled: true, name: 'Касса', orderIndex: 0 },
                ],
                revenueArticles: [
                  {
                    id: '92',
                    groupId: '90',
                    name: 'Деньги столов',
                    enabled: true,
                    orderIndex: 0,
                    includeInTotal: false,
                    showSeparately: true,
                    reportSource: saved ? 'TABLE_RECEIPTS' : null,
                  },
                ],
              },
            });
          }
          return route.fulfill({ status: 404, json: { code: 'not_found' } });
        },
      );
      await page.goto(
        canWrite ? entry : entry.replace('screen=club', 'screen=finance'),
      );
      if (canWrite) {
        await page.getByRole('button', { name: 'Управление клубом' }).click();
        await page.getByText('Настройки заведения', {exact:true}).click();
        await page
          .getByRole('button', { name: /Финансовые настройки/ })
          .click();
      }
      await expect(
        page.getByRole('heading', { name: 'Финансовый шаблон', exact: true }),
      ).toBeVisible();
      await expect(
        page.getByText('Источник не указан', { exact: false }),
      ).toBeVisible();
      const classify = page.getByRole('button', {
        name: 'Источник · Деньги столов',
      });
      if (canWrite) {
        await classify.click();
        await expect(page.getByLabel('Название', { exact: true })).toHaveCount(
          0,
        );
        await page
          .getByLabel('Источник показателя для новых смен')
          .selectOption('TABLE_RECEIPTS');
        await page.getByRole('button', { name: 'Сохранить настройку' }).click();
        await expect(
          page.getByText(/Все активные статьи классифицированы/),
        ).toBeVisible();
        await expect(
          page.getByText(/Автоматические поступления по столам/),
        ).toBeVisible();
        const screenshots = process.env.CLB_FINANCE_SCREENSHOT_DIR;
        if (screenshots && test.info().project.name === 'chromium') {
          await page.screenshot({
            path: join(screenshots, 'published-finance-sources.png'),
            fullPage: true,
          });
        }
      } else {
        await expect(classify).toHaveCount(0);
        await expect(page.getByText(/Доступно только чтение/)).toBeVisible();
      }
    },
  );
}

wheelTests(() => {
  test('reaches reconciliation and confirmation with the viewport reduced', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 480 });
    await mockCabinet(page, () => draft(), () => Promise.reject(new Error('unexpected mutation')));
    await page.goto(entry);
    const review = page.getByRole('button', { name: 'Перейти к закрытию' });
    await expect(review).toBeEnabled();
    await expect(review).toBeInViewport({ ratio: 1 });
    await reachByWheel(page.getByText('Денежные операции столов'));
    await expect(review).toBeInViewport({ ratio: 1 });
    await review.click({ trial: true });
    await review.click();
    await expect(page.getByRole('button', { name: 'Подтвердить закрытие' })).toBeDisabled();
    await expect(page.getByRole('checkbox', { name: articleAttestation })).not.toBeChecked();
  });
});

test('one financial direction opens directly, additions retain the draft and revocation hides it', async ({ page }) => {
  const shift = draft();
  let rights = [permission];
  await mockCabinet(page, () => shift, () => Promise.reject(new Error('unexpected write')));
  await page.route('**/api/client/clubs/42/profile', route => route.fulfill({
    json: {
      id: club, clientId: '21', name: 'Клуб МИКС', clientName:'Ночная серия',
      timezone: 'Europe/Moscow', businessRole: 'FLOOR_MANAGER', managerProfile:true, version:'1',
      permissions:['client.club.read',...rights], availableActions:[],
    }
  }));
  await page.goto(entry);
  const field = page.getByLabel('Женщины');
  await expect(field).toHaveValue('118');
  const close = page.getByRole('button',{name:'Перейти к закрытию'});
  await expect(close).toHaveCount(0);
  await field.fill('133');
  const refresh = async () => {
    const profile = page.waitForResponse(response => response.url().endsWith('/clubs/42/profile'));
    await page.evaluate(() => {
      window.dispatchEvent(new Event('blur'));
      window.dispatchEvent(new Event('client-session-resumed'));
    });
    await profile;
  };
  rights.push('client.club.operations.read', 'client.club.finance.shift.close');
  await refresh();
  await expect(close).toBeDisabled();
  await expect(field).toHaveValue('133');
  rights = ['client.club.operations.read'];
  await refresh();
  await expect(page.locator('.finance-shift')).toHaveCount(0);
  await expect(page.getByRole('button',{name:/Брони клуба/})).toBeVisible();
  rights.push(permission);
  await refresh();
  await page.getByRole('button',{name:/Финансовая смена/}).click();
  await expect(field).toHaveValue('118');
  await expect(close).toHaveCount(0);
});

test('missing field filter keeps a multi-digit edit, and formatting never appends to a selected amount', async ({page}) => {
  const shift=draft();
  await mockCabinet(page,()=>shift,()=>Promise.reject(new Error('unexpected write')));
  await page.goto(entry);
  const money=page.locator('.fin-group input').first();
  await money.fill('7500');
  await money.blur();
  await expect(money).toHaveValue('7500');
  await money.fill('');
  await page.getByRole('button',{name:/Проверьте поля/}).click();
  await money.focus();
  await page.keyboard.type('1205,25');
  await expect(money).toHaveValue('1205,25');
  await expect(page.getByRole('button',{name:'Сохранить отчёт'})).toBeEnabled();
  await page.getByRole('button',{name:'Скрыть'}).click();
  await expect(money).toHaveValue('1205,25');
});

test('a transient access or night list failure blocks new writes while retaining the draft and uncertain submission', async ({ page }) => {
  const original = draft();
  const shift = {
    ...original, reportingModel: 'AUTOMATIC', closeProblems: [],
    manualRevenueMinor: '6350000', revenueMinor: '7550000',
    articles: [original.articles[0]], interimReports: [],
  };
  const requests: { key: string; body: string | null }[] = [];
  await mockCabinet(page, () => shift, async (route) => {
    const req = route.request();
    requests.push({ key: req.headers()['idempotency-key'], body: req.postData() });
    if (requests.length === 1) return route.abort('connectionreset');
    return route.fulfill({ json: { submission: { id: '100', nightId } } });
  });
  let fault = '';
  await page.route(/\/api\/client\/clubs\/42\/(profile|finance\/shifts)$/, route =>
    fault && route.request().method() === 'GET' && route.request().url().endsWith(fault)
      ? route.fulfill({ status: 503, json: { code: 'temporarily_unavailable' } })
      : route.fallback(),
  );
  const refresh = () => page.evaluate(() => {
    window.dispatchEvent(new Event('blur'));
    window.dispatchEvent(new Event('client-session-resumed'));
  });
  const send = page.getByRole('button', { name: 'Отправить показатели' });
  const retry = page.getByRole('button', { name: 'Уточнить результат' });
  const reload = page.getByRole('button', { name: 'Повторить загрузку' });
  const women = page.getByLabel('Женщины');
  await page.goto(entry);
  await women.fill('132');
  for (const resource of ['profile', 'finance/shifts']) {
    fault = resource;
    await refresh();
    await expect(reload).toBeVisible();
    await expect(send).toBeDisabled();
    await expect(women).toHaveValue('132');
    fault = '';
    await reload.click();
    await expect(send).toBeEnabled();
    await expect(women).toHaveValue('132');
  }
  await send.click();
  await expect(retry).toBeEnabled();
  await expect(page.locator('.fin-total')).not.toContainText('Не отправлено');
  await expect(page.locator('.fin-total')).toContainText('Нет ответа');
  const textRows = await retry.evaluate((button) => {
    const range = document.createRange();
    range.selectNodeContents(button);
    return range.getClientRects().length;
  });
  expect(textRows).toBe(1);
  fault = 'finance/shifts';
  await refresh();
  await expect(reload).toBeVisible();
  await expect(retry).toBeDisabled();
  await expect(send).toBeDisabled();
  expect(requests).toHaveLength(1);
  fault = '';
  await reload.click();
  await expect(retry).toBeEnabled();
  await retry.click();
  await expect(retry).toHaveCount(0);
  await expect(send).toBeEnabled();
  expect(requests).toHaveLength(2);
  expect(requests[0].key).toBeTruthy();
  expect(requests[1]).toEqual(requests[0]);
});

for (const outcome of ['CLOSED', 'DRAFT'] as const) {
  test(
    'a close with a lost response becomes read-only when only closing is revoked · ' +
      outcome,
    async ({ page }) => {
      let canClose = true;
      const original = draft();
      const automatic = {
        ...original,
        reportingModel: 'AUTOMATIC',
        closeProblems: [],
        manualRevenueMinor: '6350000',
        revenueMinor: '7550000',
        articles: [original.articles[0]],
        interimReports: [],
      };
      let shift: FixtureShift = outcome === 'CLOSED' ? original : automatic;
      const actions: string[] = [];
      const requests: { key: string; body: string | null }[] = [];
      let reads = 0;
      await mockCabinet(
        page,
        () => shift,
        async (route) => {
          const req = route.request();
          actions.push(req.postDataJSON().action);
          requests.push({
            key: req.headers()['idempotency-key'],
            body: req.postData(),
          });
          if (actions.length <= 2) return route.abort('connectionreset');
          return route.fulfill({
            json: { submission: { id: '101', nightId } },
          });
        },
      );
      await page.route('**/api/client/clubs/42/profile', (route) =>
        route.fulfill({
          json: {
            id: club,
            clientId: '21',
            name: 'Клуб МИКС',
            clientName: 'Ночная серия',
            timezone: 'Europe/Moscow',
            businessRole: 'FLOOR_MANAGER',
            managerProfile: true,
            version: '1',
            permissions: [
              'client.club.read',
              permission,
              ...(canClose ? ['client.club.finance.shift.close'] : []),
            ],
            availableActions: [],
          },
        }),
      );
      await page.route(
        '**/api/client/clubs/42/finance/shifts/' + nightId,
        (route) => {
          reads++;
          return route.fulfill({ json: shift });
        },
      );
      await page.goto(entry);
      await page.getByRole('button', { name: 'Перейти к закрытию' }).click();
      const confirm = page.getByRole('checkbox', {
        name:
          outcome === 'CLOSED'
            ? articleAttestation
            : /Подтверждаю окончательные суммы/,
      });
      await confirm.check();
      await page.getByRole('button', { name: 'Подтвердить закрытие' }).click();
      const retry = page.getByRole('button', { name: 'Уточнить результат' });
      await expect(retry).toBeEnabled();
      canClose = false;
      await page.evaluate(() => {
        window.dispatchEvent(new Event('blur'));
        window.dispatchEvent(new Event('client-session-resumed'));
      });
      await expect(confirm).toHaveCount(0);
      await expect(retry).toHaveCount(0);
      const check = page.getByRole('button', {
        name: 'Проверить состояние смены',
      });
      await expect(check).toBeEnabled();
      await expect(check).toBeInViewport({ ratio: 1 });
      await expect(page.locator('.fin-badge')).toHaveText('Нет ответа');
      const previous = reads;
      if (outcome === 'CLOSED')
        shift = { ...draft('v2'), status: 'CLOSED', editable: false };
      await check.click();
      await expect(check).toHaveCount(0);
      await expect(page.getByLabel('Операционная ночь')).toBeEnabled();
      expect(reads).toBeGreaterThan(previous);
      expect(actions).toEqual(['close']);
      if (outcome === 'CLOSED') {
        await expect(
          page.getByText('Смена закрыта. Исходные данные закрытия сохранены.'),
        ).toBeVisible();
        return;
      }
      await expect(page.locator('.fin-badge')).toHaveText('Открыта');
      await expect(
        page.getByRole('button', { name: 'Перейти к закрытию' }),
      ).toHaveCount(0);
      await page.getByLabel('Женщины').fill('122');
      await page.getByRole('button', { name: 'Отправить показатели' }).click();
      await expect(retry).toBeEnabled();
      await expect(check).toHaveCount(0);
      await retry.click();
      await expect(
        page.getByRole('status').filter({ hasText: 'Показатели отправлены' }),
      ).toBeVisible();
      expect(actions).toEqual(['close', 'submit', 'submit']);
      expect(requests[1].key).toBeTruthy();
      expect(requests[0].key).not.toEqual(requests[1].key);
      expect(requests[1]).toEqual(requests[2]);
    },
  );
}
