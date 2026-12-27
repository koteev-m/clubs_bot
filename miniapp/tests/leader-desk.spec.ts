import { test, expect, type Page } from '@playwright/test';
import { wheelTests, reachByWheel } from './workspace-scroll';
import { join } from 'node:path';
import { telegramTheme } from './telegram-theme';

const launch = new URLSearchParams({
  tgWebAppData: new URLSearchParams({
    user: JSON.stringify({ id: 880062011, first_name: 'Synthetic' }),
    auth_date: '1',
    hash: 'synthetic',
  }).toString(),
  tgWebAppVersion: '7.10',
  tgWebAppPlatform: 'ios',
});
const day = '2026-12-25';
const venues = [
  { id: '42', name: 'Полюс' },
  { id: '43', name: 'Радиоволна' },
  { id: '44', name: 'Терраса 19' },
];
const zones = ['Europe/Moscow', 'Asia/Yekaterinburg', 'Europe/Kaliningrad'];
type Case =
  | 'live'
  | 'waiting'
  | 'offline'
  | 'closed'
  | 'network'
  | 'gap'
  | 'legacy'
  | 'missing'
  | 'manager'
  | 'owner'
  | 'empty'
  | 'combined'
  | 'long'
  | 'quiet'
  | 'giants'
  | 'zero'
  | 'incomplete'
  | 'mixed'
  | 'history'
  | 'split'
  | 'untimed'
  | 'both';
async function lab(page: Page) {
  let state: Case = 'live',
    revoked = '',
    failOperations = false,
    deniedFinance = 0,
    firstDown = false,
    rolled = false;
  const calls: { path: string; body?: Record<string, string> }[] = [];
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      path = url.pathname;
    if (url.hostname !== '127.0.0.1') return route.abort();
    if (!path.startsWith('/api/')) return route.continue();
    const body = req.postData() ? req.postDataJSON() : undefined;
    calls.push({ path, body });
    const ok = (json: unknown, status = 200) => route.fulfill({ json, status });
    const manager = state === 'manager';
    const clubs =
      state === 'owner'
        ? []
        : venues
            .slice(
              0,
              manager
                ? 2
                : ['network', 'gap', 'giants', 'split'].includes(state)
                  ? 3
                  : 1,
            )
            .map((c, i) =>
              state === 'giants'
                ? {
                    ...c,
                    name: [
                      'Культурное пространство «Северная набережная»',
                      'Концертный зал «Станция на Большой Покровской»',
                      'Парк',
                    ][i],
                  }
                : c,
            );
    if (path.endsWith('/onboarding'))
      return ok({
        id: '7',
        name: 'Северная линия',
        businessOwner: true,
        nameVersion: '1',
        permissions: ['client.application.manage'],
        canCreate: true,
        allowedClubs: 5,
        availableClubs: 5 - clubs.length,
        clubs,
      });
    const id = path.split('/')[4],
      n = Number(id) - 42,
      timezone = zones[n],
      club = clubs.find((c) => c.id === id);
    if (!club) return ok({ code: 'not_found' }, 404);
    const name =
      state === 'long'
        ? 'Культурное пространство «Северная набережная»'
        : club.name;
    if (path.endsWith('/profile'))
      return revoked === id
        ? ok({ code: 'access_denied' }, 403)
        : ok({
            id,
            clientId: '7',
            clientName: 'Северная линия',
            name,
            city: ['Москва', 'Екатеринбург', 'Калининград'][n],
            businessRole: manager ? 'NETWORK_MANAGER' : 'BUSINESS_OWNER',
            version: '1',
            description: 'Концертный зал',
            timezone,
            permissions: [
              'client.club.read',
              'client.staff.assign.club_manager',
              'client.club.reports.read',
              ...(manager
                ? ['client.club.profile.write', 'client.club.modules.write']
                : []),
            ],
            availableActions: manager ? ['update'] : ['update_text'],
            staffTaskPendingCount: 1,
            clubBotService: !manager,
            entranceAssigned: state === 'combined',
            promoterAssigned: state === 'combined',
          });
    if (path.endsWith('/calendar'))
      return ok({
        clubId: id,
        name,
        timezone,
        version: '1',
        canWrite: manager,
        weekly: [],
        holidays: [],
        exceptions: [],
        invalidDates: [],
        nights: [
          {
            businessDate: day,
            opensAt: '2026-12-25T19:00:00Z',
            closesAt: '2026-12-26T03:00:00Z',
            source: 'EXCEPTION',
            nightId: state === 'untimed' ? '15' : '14',
          },
          {
            businessDate: '2026-12-30',
            opensAt: '2026-12-30T22:00:00+03:00',
            closesAt: '2026-12-31T06:00:00+03:00',
            source: 'EXCEPTION',
            nightId: '99',
          },
        ],
      });
    if (path.endsWith('/channel-posts/access')) return ok({ allowed: false });
    if (path.endsWith('/staff-tasks/2'))
      return ok({
        timezone,
        task: {
          id: '2',
          title: 'Сверить гостевые списки',
          status: 'REVIEW',
          author: 'Анна',
          assignee: 'Елена',
          authorAvailable: true,
          assigneeAvailable: true,
          version: '1',
        },
        isAuthor: true,
        isAssignee: false,
        children: [],
        recipients: [],
        events: [],
        description: 'Проверить приглашения',
      });
    if (path.endsWith('/staff-tasks')) {
      const row = {
        id: '1',
        title: 'Обновить расписание',
        author: 'Анна',
        assignee: 'Елена',
        version: '1',
        status: 'REVIEW',
        authorAvailable: true,
        assigneeAvailable: true,
        overdue: false,
        returned: false,
      };
      return ok({
        timezone,
        recipients: [{ id: '11', role: 'CLUB_MANAGER', name: 'Елена' }],
        mine: [
          { ...row, id: '3', status: 'PENDING', title: 'Подготовить зал' },
        ],
        issued:
          state === 'quiet'
            ? []
            : [
                row,
                { ...row, id: '2', title: 'Сверить гостевые списки' },
                { ...row, id: '4', title: 'В работе', status: 'IN_PROGRESS' },
              ],
      });
    }
    const previous = [
      'closed',
      'legacy',
      'missing',
      'long',
      'zero',
      'incomplete',
      'mixed',
      'history',
    ].includes(state);
    const live =
      !previous &&
      (!['network', 'gap', 'giants', 'split'].includes(state) ||
        (state === 'gap' && n === 2));
    const from =
        body?.from ??
        (rolled && body?.period === 'week' ? '2026-12-20' : undefined) ??
        (body?.period === 'month'
          ? '2026-12-01'
          : body?.period === 'week'
            ? '2026-12-19'
            : day),
      to = body?.to ?? (rolled ? '2026-12-26' : day);
    const metrics = {
      entrants: 86 + 32 * n,
      bookings: 31 + 9 * n,
      sessions: 27 + 3 * n,
      usedTables: 19 + 2 * n,
      cancelledBookings: 2 + n,
      noShowBookings: 1 + n,
      knownSeatedGuests: 78,
      sessionsWithKnownCount: 24,
      selfBookings: 23,
      promoterBookings: 8 + 9 * n,
      clubBookings: 0,
      phoneBookings: 0,
      websiteBookings: 0,
      unknownBookings: 0,
    };
    if (revoked === id && path.includes('/operations/'))
      return ok({ code: 'not_found' }, 404);
    if (path.endsWith('/operations/reports')) {
      if (
        (firstDown && n === 0) ||
        failOperations ||
        (state === 'gap' && n === 1)
      )
        return ok({ code: 'unavailable' }, 503);
      const none = state === 'empty' || (previous && body.period === 'current');
      const partial = state === 'gap' && n === 0;
      const second = ['mixed', 'both'].includes(state) && from !== to;
      const nights = none
        ? []
        : [
            { id: '14', businessDate: to, metrics, preliminary: live },
            ...(partial || second
              ? [
                  {
                    id: '13',
                    businessDate: from,
                    metrics: second ? metrics : null,
                    preliminary: false,
                  },
                ]
              : []),
          ];
      const blank = none && ['current', 'previous'].includes(body.period);
      return ok({
        clubId: id,
        clubName: name,
        timezone,
        configuredTables: 28,
        configuredPlaces: 120,
        comparisonClubs: clubs.filter((c) => c.id !== id),
        summary: {
          from: blank ? null : from,
          to: blank ? null : to,
          nights: nights.length,
          verifiedNights: none ? 0 : second ? 2 : 1,
          preliminary: !none && live,
          metrics: none ? null : metrics,
        },
        nights,
      });
    }
    const open = live || (state === 'gap' && n === 2),
      closed = (!open && state !== 'missing') || state === 'both';
    const people = { women: 42, men: 39, rejected: 4 };
    const interimReports = ['2026-12-25T19:30:00Z', '2026-12-25T21:45:00Z'].map(
      (submittedAt, i) => ({
        id: String(91 + i),
        authorId: '2',
        timezone,
        submittedAt,
        previousAt: i ? '2026-12-25T19:30:00Z' : null,
        people,
        manualRevenueMinor: i ? '29200000' : '6500000',
        revenueMinor: i ? '38400000' : '8500000',
        receiptsMinor: i ? '9200000' : '2000000',
        corrections: [],
        revenueDeltaMinor: i ? '29900000' : null,
        manualDeltaMinor: i ? '22700000' : null,
        receiptsDeltaMinor: i ? '7200000' : null,
        reason: null,
      }),
    );
    const revenue =
      state === 'giants'
        ? ['987654321012345', '765432100321019', '1234567'][n]
        : state === 'zero'
          ? '0'
          : state === 'long'
            ? '987654321012345'
            : String(53600000 + n * 6200000);
    const amounts = {
      revenueMinor: closed ? revenue : '0',
      currentReceiptsMinor: closed && state !== 'zero' ? '13000000' : '0',
      originalReceiptsMinor: closed && state !== 'zero' ? '12400000' : '0',
      people: closed ? 81 : 0,
      ...(closed && state !== 'legacy'
        ? {
            currentRevenueMinor:
              state === 'incomplete'
                ? null
                : state === 'zero'
                  ? '0'
                  : String(BigInt(revenue) + 600000n),
          }
        : {}),
    };
    const report = {
      ...amounts,
      ...(state === 'incomplete' ? { currentReceiptsMinor: null } : {}),
      id: '27',
      businessDate: state === 'both' ? from : to,
      closedAt:
        state === 'both' ? '2026-12-20T03:15:00Z' : '2026-12-26T03:15:00Z',
    };
    if (path.endsWith('/export'))
      return route.fulfill({ contentType: 'text/csv', body: 'Тест' });
    if (path.endsWith('/operations/financial-reports/27'))
      return ok({
        clubId: id,
        report,
        exportVersion: 'a'.repeat(64),
        ...(state === 'history' ? { interimReports } : {}),
        people,
        articles: [
          {
            id: '1',
            name: 'Бар',
            amountMinor: '41200000',
            includeInTotal: true,
            showSeparately: true,
          },
        ],
        bracelets:
          state === 'history' ? [{ id: '1', name: 'Синий', count: 35 }] : [],
      });
    if (path.endsWith('/operations/financial-reports')) {
      if (deniedFinance)
        return ok(
          { code: deniedFinance === 403 ? 'access_denied' : 'not_found' },
          deniedFinance,
        );
      if (state === 'split' && n === 2) {
        return ok({
          clubId: id,
          from,
          to,
          timezone,
          totals: {
            ...amounts,
            currentRevenueMinor: null,
            currentReceiptsMinor: null,
            closedCount: 1,
            originalReceiptsKnown: 1,
            currentReceiptsKnown: 0,
          },
          reports: [
            {
              ...report,
              currentRevenueMinor: null,
              currentReceiptsMinor: null,
            },
          ],
        });
      }
      if (state === 'offline' || (state === 'split' && n === 1))
        return ok({ code: 'unavailable' }, 503);
      const old = state === 'mixed' && from !== to;
      const count = old ? 2 : closed ? 1 : 0;
      return ok({
        clubId: id,
        from,
        to,
        timezone,
        totals: {
          ...amounts,
          closedCount: count,
          originalReceiptsKnown: count,
          currentReceiptsKnown: state === 'incomplete' ? 0 : count,
          ...(state === 'incomplete' ? { currentReceiptsMinor: null } : {}),
          ...(old
            ? {
                revenueMinor: '63600000',
                currentRevenueMinor: '64200000',
                originalReceiptsMinor: '13400000',
                currentReceiptsMinor: '14000000',
                people: 91,
              }
            : {}),
        },
        reports: old
          ? [
              report,
              {
                id: '26',
                revenueMinor: '10000000',
                originalReceiptsMinor: '1000000',
                currentReceiptsMinor: '1000000',
                businessDate: from,
                people: 10,
                closedAt: '2026-12-20T03:15:00Z',
              },
            ]
          : closed
            ? [report]
            : [],
        exportVersion: 'a'.repeat(64),
        openReports:
          open && state !== 'waiting'
            ? [{ id: '34', date: to, interimReports }]
            : [],
      });
    }
    return ok({ code: 'not_found' }, 404);
  });
  async function visit(next: Case, theme: 'light' | 'dark') {
    state = next;
    await page.clock.setFixedTime(
      new Date(
        [
          'live',
          'both',
          'manager',
          'gap',
          'combined',
          'waiting',
          'untimed',
        ].includes(next)
          ? '2026-12-25T22:00:00Z'
          : '2026-12-26T05:00:00Z',
      ),
    );
    calls.length = 0;
    const space = ['network', 'owner', 'giants', 'split', 'gap'].includes(next);
    await page.goto(
      '/app?mode=client&fixture=' +
        next +
        theme +
        '&screen=' +
        (space ? 'client-space&resource=7' : 'club&resource=42') +
        '#' +
        launch,
    );
    await expect(page.locator('.leader-nav')).toBeVisible();
    await telegramTheme(page, theme);
    if (space && clubsExpected(next))
      await expect(page.locator('.netcard')).toHaveCount(3);
    if (next === 'empty')
      await expect(page.getByText('Нет проведённых ночей')).toBeVisible();
    if (!space && next !== 'empty')
      await expect(
        page.locator('.leader .money,.leader .nest,.leader .blank').first(),
      ).toBeVisible();
    await expect(
      page.getByText(/Загружаем финансы|Получаем данные|Загружаем финансовый/),
    ).toHaveCount(0);
  }
  return {
    calls,
    errors,
    visit,
    blockReport: (status: number) => {
      deniedFinance = status;
    },
    loseFirst: () => {
      firstDown = true;
    },
    roll: () => {
      rolled = true;
    },
    fail: () => {
      failOperations = true;
    },
    revoke: (id = '42') => {
      revoked = id;
    },
  };
}
function clubsExpected(state: Case) {
  return state !== 'owner';
}
function controls(page: Page) {
  const tap = (name: string) =>
    page.getByRole('button', { name, exact: true }).click();
  const tab = (label: string) =>
    page.locator('.leader-nav button').filter({ hasText: label }).click();
  const back = () =>
    page.evaluate(() => {
      (
        window as unknown as {
          Telegram: { WebView: { receiveEvent: (type: string) => void } };
        }
      ).Telegram.WebView.receiveEvent('back_button_pressed');
    });
  const fits = async () => {
    expect(
      await page.evaluate(() =>
        [
          ...document.querySelectorAll(
            'main,.leader,.leader-nav,.sheet,.comp,.hero .numbers,.hero .cut,.card',
          ),
        ]
          .filter((e) => e.scrollWidth > e.clientWidth + 1)
          .map((e) => [e.className, e.scrollWidth, e.clientWidth]),
      ),
    ).toEqual([]);
  };
  return { tap, tab, back, fits };
}
test.use({ deviceScaleFactor: 2 });
for (const width of [320, 390, 430])
  for (const theme of ['light', 'dark'] as const)
    test('leader navigation ' + width + ' ' + theme, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      const { visit, calls, errors } = await lab(page),
        { tap, tab, back, fits } = controls(page);
      await visit('live', theme);

      await expect(page.locator('.money')).toHaveText(/384\s*000/);
      expect(
        calls.find((c) => c.path.endsWith('/financial-reports'))?.body,
      ).toEqual({ period: 'range', from: day, to: day });
      await fits();
      await tap('Выбрать период');
      await page.getByText('Свои даты').click();
      await page.setViewportSize({ width, height: 435 });
      const inputs = page.locator('input[type="date"]');
      await inputs.first().fill('2026-09-23');
      await inputs.last().fill(day);
      await expect(page.locator('.sheet .button')).toBeDisabled();
      await inputs.first().fill('2026-09-24');
      await expect(page.locator('.sheet .button')).toBeEnabled();
      await fits();
      await tap('Показать');
      await expect(page.locator('.stamp')).toContainText('сент');
      await tab('Команда');
      await page.locator('.attention').click();
      await expect(page.getByText('Сверить гостевые списки')).toBeVisible();
      await expect(page.getByText('Подготовить зал')).toHaveCount(0);
      await back();
      await expect(page.locator('.attention')).toBeVisible();
      await tab('Сводка');
      await expect(page.locator('.stamp')).toContainText('сент');
      await visit('long', theme);
      await fits();
      await tab('Настройки');
      await fits();
      await page.setViewportSize({ width, height: 844 });
      await visit('gap', theme);
      await fits();
      expect(calls.some((c) => c.path.endsWith('/staff-tasks'))).toBe(false);
      await expect(page.locator('.netcard').first()).toContainText('542');
      await expect(page.locator('.netcard').nth(1)).toContainText('недоступны');
      await tap('Сравнить');
      await expect(page.locator('table')).toBeVisible();
      await fits();
      await tap('Финансы');
      await fits();
      await back();
      await expect(page.locator('.netcard')).toHaveCount(3);
      await tab('Команда');
      await page.getByText('Полюс', { exact: true }).click();
      await expect(page.locator('.attention')).toBeVisible();
      expect(
        calls.filter((c) => c.path.endsWith('/staff-tasks')).map((c) => c.path),
      ).toEqual(['/api/client/clubs/42/staff-tasks']);
      expect(errors).toEqual([]);
    });

wheelTests(() => {
  test('reach final network action and restore Settings from a narrow viewport', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 460 });
    const { visit } = await lab(page),
      { tab, back } = controls(page);
    await visit('closed', 'light');
    await tab('Настройки');
    const button = page.getByRole('button', { name: /Заведения и заявки/ });
    await reachByWheel(button);
    await button.click();
    await expect(
      page.getByRole('button', { name: 'Создать заведение' }),
    ).toBeVisible();
    await back();
    await expect(
      page.getByRole('heading', { name: 'Настройки', exact: true }),
    ).toBeVisible();
    await expect(page.locator('.leader .kicker')).toHaveText('Полюс');
    await expect(button).toBeInViewport({ ratio: 1 });
  });
});
test('stale rights on foreground, two assigned clubs and separate team views', async ({
  page,
}) => {
  const { visit, revoke, calls } = await lab(page),
    { tab, tap } = controls(page);
  await visit('manager', 'dark');
  await expect(page.locator('.money')).toBeVisible();
  await tab('Настройки');
  await expect(page.getByText('Допуск к финансовым итогам')).toHaveCount(0);
  await tap('Выбрать заведение');
  await expect(page.getByText('Терраса 19')).toHaveCount(0);
  await page.getByText('Все заведения').click();
  await tab('Сводка');
  await expect(page.locator('.netcard')).toHaveCount(2);
  await expect(page.locator('.netcard').last()).toContainText('Закрыто смен');
  expect(calls.some((c) => c.path.includes('/44/'))).toBe(false);
  await page.locator('.netcard').first().click();
  await expect(page.locator('.money')).toBeVisible();
  revoke();
  await page.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange')),
  );
  await expect(page.locator('.leader')).toHaveCount(0);
  await expect(page.locator('.money')).toHaveCount(0);
});
test('leader visual states, historical, interrupted and corrected reports', async ({
  page,
}, info) => {
  test.setTimeout(90000);
  page.setDefaultTimeout(6000);
  const { visit, errors } = await lab(page),
    { tap, tab, fits } = controls(page);
  const shot = async (id: string) => {
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise<void>((r) =>
        requestAnimationFrame(() => requestAnimationFrame(() => r())),
      );
    });
    await fits();
    if (process.env.NC_SHOTS && info.project.name === 'webkit')
      await page.screenshot({
        path: join(process.env.NC_SHOTS, '02-' + id + '.png'),
        animations: 'disabled',
      });
  };
  await visit('live', 'light');
  await shot('1-1');
  await visit('waiting', 'dark');
  await expect(page.getByText('Отчёт ещё не поступил')).toBeVisible();
  await shot('1-2');
  await visit('live', 'dark');
  await tap('Промежуточные отчёты');
  await expect(page.locator('.ledger .money')).toHaveText(/384\s*000/);
  await expect(page.locator('.ledger .change')).toContainText(/\+299\s*000/);
  await shot('1-3');
  await page.locator('.history > summary').click();
  await page.locator('.history details > summary').first().click();
  await expect(page.locator('.history')).toContainText(/85\s*000/);
  await expect(page.locator('.history')).toContainText(/65\s*000/);
  await visit('offline', 'light');
  await expect(page.getByText('Финансовые данные недоступны')).toBeVisible();
  await shot('1-4');
  await visit('closed', 'dark');
  await expect(page.locator('.money')).toHaveText(/542\s*000/);
  await shot('2-1');
  await tap('Отчёты по сменам');
  await page.getByRole('button', { name: /Отчёт смены за/ }).click();
  await expect(page.getByRole('term').filter({ hasText: 'Бар' })).toBeVisible();
  await shot('2-2');
  await visit('closed', 'light');
  await tap('Выбрать период');
  await shot('2-3');
  await tap('7 дней');
  await expect(page.locator('.stamp')).toContainText('19');
  await expect(page.locator('.money')).toBeVisible();
  await shot('2-4');
  await visit('network', 'light');
  await shot('3-1');
  await tap('Выбрать заведение');
  await shot('3-2');
  await tap('Закрыть');
  await tap('Сравнить');
  await expect(page.locator('table')).toContainText('118');
  await shot('3-3');
  await tap('Финансы');
  await telegramTheme(page, 'dark');
  await expect(page.locator('table')).toContainText('604');
  await shot('3-4');
  await visit('gap', 'dark');
  await shot('4-1');
  await page.locator('.netcard').last().click();
  await expect(page.locator('.money')).toBeVisible();
  await expect(page.locator('.period-empty')).toContainText(
    'Нет закрытых смен',
  );
  await expect(page.locator('.provisional')).toContainText('Открытая смена');
  await shot('4-2');
  await visit('legacy', 'light');
  await expect(page.getByText(/Отдельная справка/)).toBeVisible();
  await shot('4-3');
  await visit('missing', 'dark');
  await expect(page.getByText('Нет закрытых отчётов')).toBeVisible();
  await expect(page.getByText('Отчёт ещё не поступил')).toHaveCount(0);
  await shot('4-4');
  await visit('closed', 'light');
  await tab('Команда');
  await shot('5-1');
  await page.locator('.attention').click();
  await expect(page.getByText('Сверить гостевые списки')).toBeVisible();
  await shot('5-2');
  await page.getByText('Сверить гостевые списки').click();
  await expect(page.getByText('Проверить приглашения')).toBeVisible();
  await controls(page).back();
  await expect(page.getByText('Сверить гостевые списки')).toBeVisible();
  await visit('closed', 'dark');
  await tab('Настройки');
  await shot('5-3');
  await visit('network', 'light');
  await tab('Настройки');
  await shot('5-4');
  await visit('manager', 'dark');
  await shot('6-1');
  await tap('Выбрать заведение');
  await shot('6-2');
  await tap('Закрыть');
  await tab('Команда');
  await telegramTheme(page, 'light');
  await shot('6-3');
  await tab('Настройки');
  await shot('6-4');
  await visit('closed', 'light');
  await tab('Отчёты');
  await shot('7-1');
  await visit('quiet', 'dark');
  await tab('Команда');
  await expect(page.locator('.attention')).toHaveCount(0);
  await shot('7-2');
  await visit('owner', 'light');
  await shot('7-3');
  await visit('empty', 'dark');
  await shot('7-4');
  await visit('combined', 'dark');
  await tap('Меню');
  await shot('8-1');
  await visit('long', 'light');
  await shot('8-2');
  await visit('network', 'dark');
  await tab('Команда');
  await shot('8-3');
  await page.getByText('Радиоволна', { exact: true }).click();
  await tab('Сводка');
  await expect(page.locator('.money')).toBeVisible();
  await shot('8-4');
  await visit('giants', 'light');
  await tap('Сравнить');
  await tap('Финансы');
  await expect(page.locator('table')).toContainText('123,45');
  await shot('9-1');
  await visit('split', 'light');
  await expect(page.locator('.netcard').nth(1)).toContainText(
    'Финансы недоступны',
  );
  await expect(page.locator('.netcard').last()).toContainText(
    'Актуальная выручка неизвестна',
  );
  await shot('9-2');
  await visit('both', 'dark');
  await tap('Выбрать период');
  await tap('7 дней');
  await expect(page.locator('.money')).toHaveCount(2);
  await shot('9-3');
  await visit('mixed', 'light');
  await tap('Выбрать период');
  await tap('7 дней');
  await expect(page.locator('.money')).toContainText('642');
  await shot('9-4');
  expect(errors).toEqual([]);
});

test('retain an exact financial period on operational failure for the network and club', async ({
  page,
}) => {
  const { visit, calls } = await lab(page);
  await visit('gap', 'light');
  const partial = page.locator('.netcard').nth(1);
  await expect(partial).toContainText('604');
  await partial.click();
  await expect(page.locator('.money')).toContainText('604');
  await expect(page.getByText('Показатели недоступны')).toBeVisible();
  expect(
    calls
      .filter((c) => c.path.endsWith('/43/operations/financial-reports'))
      .at(-1)?.body,
  ).toEqual({ period: 'range', from: '2026-12-19', to: day });
});
test('reordering the comparison does not redefine a calendar month in a second timezone', async ({
  page,
}) => {
  const { visit, calls } = await lab(page),
    { tap } = controls(page);
  await visit('network', 'dark');
  await tap('Выбрать период');
  await tap('Этот месяц');
  await expect(page.locator('.netcard').last()).toContainText('666');
  await tap('Сравнить');
  await expect(page.locator('table')).toContainText('118');
  calls.length = 0;
  await page.getByLabel('Первый клуб').selectOption('43');
  await expect(page.locator('table th').nth(1)).toHaveText('Радиоволна');
  await tap('Финансы');
  await expect(page.locator('table')).toContainText('604');
  await expect(page.locator('table')).toContainText('542');
  const reports = calls.filter((c) => c.path.includes('/operations/'));
  expect(reports.map((c) => c.body)).toEqual(
    Array(4).fill({ period: 'range', from: '2026-12-01', to: day }),
  );
  calls.length = 0;
  await controls(page).back();
  await expect(page.locator('.netcard').first()).toContainText('542');
  expect(
    calls.find((c) => c.path.endsWith('/operations/reports'))?.body,
  ).toEqual({ period: 'month' });
});
test('refreshing the overview rechecks the current assignment even without changing windows', async ({
  page,
}) => {
  const { visit, revoke, calls } = await lab(page),
    { tap } = controls(page);
  await visit('manager', 'dark');
  await tap('Выбрать заведение');
  await page.getByText('Все заведения').click();
  await expect(page.locator('.netcard').last()).toContainText('Закрыто смен');
  calls.length = 0;
  revoke();
  await tap('Обновить показатели');
  await expect(page.locator('.leader')).toHaveCount(0);
  expect(calls.map((c) => c.path)).toContain('/api/client/clubs/42/profile');
});

test('task editor retains an unsaved title when Telegram Back is declined', async ({
  page,
}) => {
  const { visit } = await lab(page),
    { tap, tab, back } = controls(page);
  await visit('manager', 'light');
  await tab('Команда');
  await tap('Поставить поручение');
  const title = page.getByLabel('Название', { exact: true });
  await title.fill('Сверить вход');
  await page.setViewportSize({ width: 320, height: 440 });
  page.once('dialog', (d) => d.dismiss());
  await back();
  await expect(title).toHaveValue('Сверить вход');
  page.once('dialog', (d) => d.accept());
  await back();
  await expect(title).toHaveCount(0);
  await back();
  await expect(page.locator('.leader .kicker')).toHaveText('Полюс');
});
test('switching back to owner network keeps organisation settings and returns to the specific club', async ({
  page,
}) => {
  const { visit } = await lab(page),
    { tap, tab, back } = controls(page);
  await visit('network', 'light');
  await page.locator('.netcard').nth(1).click();
  await expect(page.locator('.money')).toBeVisible();
  await tab('Настройки');
  await tap('Выбрать заведение');
  await page.getByText('Все заведения').click();
  await expect(
    page.getByRole('button', { name: 'Создать заведение' }),
  ).toBeVisible();
  await back();
  await expect(page.locator('.leader .kicker')).toHaveText('Радиоволна');
});

for (const role of ['manager', 'network'] as const)
  test(
    'a refused sibling requires a fresh, separate profile for ' + role,
    async ({ page }) => {
      const { visit, revoke, calls } = await lab(page),
        { tap } = controls(page);
      await visit(role, 'light');
      if (role === 'manager') {
        await tap('Выбрать заведение');
        await page.getByText('Все заведения').click();
      }
      await expect(page.locator('.netcard').nth(1)).toContainText(
        'Закрыто смен',
      );
      calls.length = 0;
      revoke('43');
      await tap('Обновить показатели');
      await expect(page.locator('.netcard').nth(1)).toContainText(
        'Доступ не подтверждён',
      );
      await expect(page.locator('.netcard').nth(1)).not.toContainText('604');
      await expect(page.locator('.netcard').first()).toContainText(
        'Закрыто смен',
      );
      expect(calls.filter((c) => c.path.endsWith('/43/profile'))).toHaveLength(
        1,
      );
      expect(
        calls.find((c) => c.path.endsWith('/43/operations/financial-reports')),
      ).toBeUndefined();
    },
  );
test('on transient refresh failure the date is retained and finance freshly read', async ({
  page,
}) => {
  const { visit, fail, calls } = await lab(page),
    { tap } = controls(page);
  await visit('closed', 'light');
  await tap('Выбрать период');
  await tap('7 дней');
  await expect(page.locator('.stamp')).toContainText('19');
  await expect(page.locator('.money')).toContainText('542');
  calls.length = 0;
  fail();
  await page.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange')),
  );
  await expect(page.getByText('Показатели недоступны')).toBeVisible();
  await expect(page.locator('.money')).toContainText('542');
  expect(
    calls.find((c) => c.path.endsWith('/financial-reports'))?.body,
  ).toEqual({ period: 'range', from: '2026-12-19', to: day });
});
test('Back from templates restores the specific club settings', async ({
  page,
}) => {
  const { visit } = await lab(page),
    { tab, back } = controls(page);
  await visit('closed', 'dark');
  await tab('Настройки');
  await page.getByRole('button', { name: 'Шаблоны заведений' }).click();
  await expect(
    page.getByRole('heading', { name: 'Шаблоны заведений' }),
  ).toBeVisible();
  await back();
  await expect(page.locator('.leader .kicker')).toHaveText('Полюс');
  await expect(page.locator('.leader h1')).toHaveText('Настройки');
});

for (const month of [false, true])
  test(
    'network retries finance against confirmed dates when all operational reports fail ' +
      (month ? 'month' : 'week'),
    async ({ page }) => {
      const { visit, fail, calls } = await lab(page),
        { tap } = controls(page);
      await visit('network', 'dark');
      const tiles = page.locator('.netcard');
      await expect(tiles.last()).toContainText('666');
      if (month) {
        await tap('Выбрать период');
        await tap('Этот месяц');
        await expect(tiles.last()).toContainText('666');
      }
      const label = page
        .locator('.leader .between > small')
        .filter({ hasText: /декабря/ })
        .first();
      await expect(label).toBeVisible();
      const dates = await label.innerText();
      calls.length = 0;
      fail();
      await tap('Обновить показатели');
      await expect(
        tiles.filter({ hasText: 'Операционные показатели недоступны' }),
      ).toHaveCount(3);
      await expect(tiles.last()).toContainText('666');
      await expect(tiles.first()).toContainText('542');
      await expect(label).toHaveText(dates);
      expect(
        calls
          .filter((c) => c.path.endsWith('/financial-reports'))
          .map((c) => c.body),
      ).toEqual(
        Array(3).fill({
          period: 'range',
          from: month ? '2026-12-01' : '2026-12-19',
          to: day,
        }),
      );
      calls.length = 0;
      await tap('Выбрать период');
      await tap(month ? '7 дней' : 'Этот месяц');
      await expect(
        tiles.filter({ hasText: 'Операционные показатели недоступны' }),
      ).toHaveCount(3);
      expect(
        calls.filter((c) => c.path.endsWith('/financial-reports')),
      ).toHaveLength(0);
      await expect(label).toHaveCount(0);
    },
  );

test('closed totals and live snapshots stay separate for zero, absent, unknown, mixed and simultaneous periods', async ({
  page,
}) => {
  const { visit } = await lab(page),
    { tap, back } = controls(page);
  const totals = page.locator('.money');
  await visit('zero', 'light');
  await expect(totals).toHaveText('0 ₽');
  await expect(page.locator('.period-empty')).toHaveCount(0);
  await visit('incomplete', 'dark');
  await expect(totals).toHaveText(/536\s*000/);
  await expect(page.getByText('Актуальная выручка неизвестна')).toBeVisible();
  await expect(page.getByText('Выручка на закрытии')).toBeVisible();
  await tap('Отчёты по сменам');
  await page.locator('.shift-jump').click();
  await expect(totals).toHaveText('—');
  await expect(
    page.locator('.ledger .pair').filter({ hasText: 'Поправки' }),
  ).toContainText('—');
  await visit('mixed', 'light');
  await tap('Выбрать период');
  await tap('7 дней');
  await expect(totals).toHaveText(/642\s*000/);
  await expect(page.getByText('Из них поступления по столам')).toHaveCount(0);
  await expect(page.getByText('2 смены')).toBeVisible();
  await expect(
    page.locator('.pair').filter({ hasText: 'Поправки' }),
  ).toContainText(/\+6\s*000/);
  await visit('both', 'dark');
  await tap('Выбрать период');
  await tap('7 дней');
  await expect(totals).toHaveText([/542\s*000/, /384\s*000/]);
  await tap('Промежуточные отчёты');
  await expect(totals).toHaveText([/542\s*000/, /384\s*000/]);
  await expect(page.locator('.ledger .change')).toContainText(/\+299\s*000/);
  await expect(page.locator('.history > details')).toHaveCount(1);
  await expect(page.locator('.history')).toHaveJSProperty('open', false);
  await back();
  await expect(page.locator('.stamp')).toContainText('19');
  await visit('legacy', 'dark');
  await tap('Отчёты по сменам');
  await page.locator('.shift-jump').click();
  await expect(totals).toHaveText(/536\s*000/);
  await expect(page.getByText('Поправки')).toHaveCount(0);
  await expect(page.getByText('Итоговая выручка')).toBeVisible();
});
test('both kinds of partial failure keep the surviving metric in its original column', async ({
  page,
}) => {
  const { visit } = await lab(page),
    { tap } = controls(page);
  const values = page.locator('.netcard').nth(1).locator('.netmet b');
  await visit('gap', 'dark');
  await expect(values).toHaveText([/604\s*000/, '—', '—']);
  expect(
    await values.first().evaluate((e) => getComputedStyle(e).fontSize),
  ).toEqual(
    await page
      .locator('.netmet b')
      .first()
      .evaluate((e) => getComputedStyle(e).fontSize),
  );
  await tap('Выбрать период');
  await expect(page.locator('.pick.on')).toContainText('19');
  await tap('Закрыть');
  await page.locator('.netcard').last().click();
  await expect(page.locator('.period-empty')).toContainText(
    'Нет закрытых смен',
  );
  await expect(page.locator('.provisional')).toContainText(/25 дек.*23:45/);
  await tap('Промежуточные отчёты');
  await expect(page.locator('.period-empty')).toBeVisible();
  await expect(page.locator('.ledger .money')).toHaveText(/384\s*000/);
  await visit('split', 'light');
  await expect(values).toHaveText(['—', '118', '40']);
  await expect(page.locator('.netcard').nth(1)).toContainText(
    'Финансы недоступны',
  );
});
test('one return path preserves dates, older submissions, original CSV filters and version', async ({
  page,
}) => {
  const { visit, calls } = await lab(page),
    { tap, back } = controls(page);
  await visit('history', 'light');
  await tap('Выбрать период');
  await tap('7 дней');
  await expect(page.locator('.stamp')).toContainText('19');
  await tap('Отчёты по сменам');
  await tap('Подготовить CSV');
  await expect(page.getByText('Сохранить CSV')).toBeVisible();
  expect(
    calls.find((c) => c.path.endsWith('/financial-reports/export'))?.body,
  ).toEqual({
    period: 'range',
    from: '2026-12-19',
    to: day,
    exportVersion: 'a'.repeat(64),
  });
  await page.locator('.shift-jump').click();
  await expect(page.locator('.ledger .money')).toHaveText(/542\s*000/);
  await expect(page.getByText('К итогам периода')).toHaveCount(1);
  await expect(
    page.getByRole('button', { name: 'Назад', exact: true }),
  ).toHaveCount(0);
  await page.locator('.history > summary').click();
  await expect(page.locator('.history > details')).toHaveCount(2);
  await page.locator('.history > details > summary').last().click();
  await expect(
    page.locator('.history > details').last().locator('.change'),
  ).toHaveCount(0);
  await page.getByText('Браслеты').click();
  await expect(page.getByText('Синий')).toBeVisible();
  await tap('Подготовить CSV');
  await expect(page.getByText('Сохранить CSV')).toBeVisible();
  expect(calls.find((c) => c.path.endsWith('/27/export'))?.body).toEqual({
    exportVersion: 'a'.repeat(64),
  });
  await tap('К итогам периода');
  await expect(page.locator('.shift-jump')).toBeVisible();
  await expect(page.locator('.reportBody > small')).toContainText('19');
  await page.locator('.shift-jump').click();
  await expect(page.getByText('Поправки')).toBeVisible();
  await back();
  await expect(page.locator('.shift-jump')).toBeVisible();
  await back();
  await expect(page.locator('.stamp')).toContainText('19');
});
for (const width of [320, 390, 430])
  for (const theme of ['light', 'dark'] as const) {
    test(
      'report layout and two long club names ' + width + ' ' + theme,
      async ({ page }) => {
        const { visit, errors } = await lab(page),
          { tap, back, fits } = controls(page);
        await page.setViewportSize({ width, height: 650 });
        await visit('live', theme);
        await expect(page.locator('.stamp')).toContainText(
          /25 дек.*22:00.*26 дек.*06:00/,
        );
        await tap('Выбрать период');
        await expect(page.locator('.pick.on')).toContainText(/25 дек.*26 дек/);
        await tap('Закрыть');
        await tap('Промежуточные отчёты');
        await page.getByText('Состав изменения').click();
        await expect(page.locator('.change')).toContainText(/\+72\s*000/);
        await fits();
        await back();
        await visit('untimed', theme);
        await expect(page.locator('.stamp')).not.toContainText('06:00');
        await visit('giants', theme);
        await expect(page.locator('.netmet').first()).toContainText('123,45');
        await fits();
        await tap('Сравнить');
        await tap('Финансы');
        await expect(page.locator('table')).toContainText('123,45');
        await expect(page.locator('table')).toContainText('210,19');
        await expect(page.locator('.select-club strong')).toHaveText([
          /набережная/,
          /Покровской/,
        ]);
        await fits();
        await page.getByLabel('Второй клуб').selectOption('44');
        await expect(page.locator('.select-club strong').last()).toHaveText(
          'Парк',
        );
        await page.getByLabel('Первый клуб').selectOption('43');
        await expect(page.locator('table')).toContainText('210,19');
        await fits();
        await visit('long', theme);
        await expect(page.locator('.stamp')).toContainText('06:00');
        await expect(page.locator('.money')).toContainText('123,45');
        await page.getByRole('button', { name: 'Отчёты по сменам' }).tap();
        await expect(page.locator('.shift-jump')).toContainText('123,45');
        await fits();
        await page.locator('.shift-jump').click();
        await expect(page.locator('.ledger .money')).toContainText('123,45');
        await fits();
        expect(errors).toEqual([]);
      },
    );
  }

wheelTests(() => {
  for (const width of [320, 390, 430])
    test(
      'review before next night, wheel and hit testing at reduced height ' +
        width,
      async ({ page }) => {
        const { visit } = await lab(page),
          { tap, back } = controls(page);
        await page.setViewportSize({ width, height: 425 });
        await visit('both', width === 390 ? 'light' : 'dark');
        await tap('Выбрать период');
        await tap('7 дней');
        await expect(page.locator('.money')).toHaveCount(2);
        const review = page.getByRole('button', {
          name: /Ждут проверки.*Результаты/,
        });
        const next = page.getByRole('button', { name: /Следующая ночь/ });
        await reachByWheel(next);
        await expect(review).toBeInViewport({ ratio: 1 });
        expect((await review.boundingBox())!.y).toBeLessThan(
          (await next.boundingBox())!.y,
        );
        await review.click();
        await expect(page.locator('.leader h1')).toHaveText('На проверке');
        await back();
        await expect(next).toBeInViewport({ ratio: 1 });
        await tap('Промежуточные отчёты');
        await reachByWheel(
          page.getByRole('button', { name: 'Подготовить CSV' }),
        );
      },
    );
});

test('return to period and CSV keep the dates on which the shift was opened across midnight', async ({
  page,
}) => {
  const { visit, roll, calls } = await lab(page),
    { tap, back } = controls(page);
  await visit('history', 'dark');
  await tap('Выбрать период');
  await tap('7 дней');
  await expect(page.locator('.stamp')).toContainText('19');
  await tap('Отчёты по сменам');
  await page.locator('.shift-jump').click();
  await expect(page.locator('.ledger .money')).toContainText('542');
  roll();
  calls.length = 0;
  const request = page.waitForResponse((r) =>
    r.url().endsWith('/operations/reports'),
  );
  await page.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange')),
  );
  await request;
  await back();
  await expect(page.locator('.shift-jump')).toBeVisible();
  await expect(page.locator('.reportBody > small')).toContainText(/19.*25/);
  await tap('Подготовить CSV');
  await expect(page.getByText('Сохранить CSV')).toBeVisible();
  expect(
    calls.find((c) => c.path.endsWith('/financial-reports/export'))?.body,
  ).toEqual({
    period: 'range',
    from: '2026-12-19',
    to: day,
    exportVersion: 'a'.repeat(64),
  });
  await back();
  await expect(page.locator('.stamp')).toContainText(/20.*26/);
});
test('manager can keep comparing after club operations go offline, with a fresh read of the other club', async ({
  page,
}) => {
  const { visit, loseFirst, calls } = await lab(page),
    { tap, tab } = controls(page);
  await visit('manager', 'light');
  await tab('Отчёты');
  await page.getByRole('button', { name: /Сравнить заведения/ }).click();
  await tap('Финансы');
  await expect(page.getByText('Есть открытые смены')).toHaveCount(2);
  calls.length = 0;
  loseFirst();
  await page.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange')),
  );
  await expect
    .poll(() =>
      calls.some((c) => c.path.endsWith('/43/operations/financial-reports')),
    )
    .toBeTruthy();
  expect(
    calls.find((c) => c.path.endsWith('/43/operations/financial-reports'))
      ?.body,
  ).toEqual({ period: 'range', from: day, to: day });
  await expect(page.locator('table')).toContainText('На закрытии');
  await expect(page.locator('.select-club').last()).toContainText('Радиоволна');
  await expect(page.locator('.select-club').last()).toContainText(
    'Есть открытые смены',
  );
  await tap('Работа клуба');
  await expect(page.locator('table')).toContainText('118');
  await expect(
    page.locator('table tbody tr').first().locator('td').nth(1),
  ).toHaveText('—');
});
test('unknown adjustments leave the known closing revenue in the usual slot', async ({
  page,
}) => {
  const { visit } = await lab(page);
  await visit('split', 'light');
  const third = page.locator('.netcard').last();
  await expect(third.locator('.netmet b').first()).toHaveText(/660\s*000/);
  await expect(third.locator('.netmet small').first()).toHaveText(
    'На закрытии',
  );
  await expect(third).toContainText('Актуальная выручка неизвестна');
});
for (const status of [403, 404])
  test(
    'denied period read hides finance action until verified again ' + status,
    async ({ page }) => {
      const { visit, blockReport } = await lab(page),
        { tab, back, tap } = controls(page);
      await visit('network', 'dark');
      await page.locator('.netcard').first().click();
      await expect(page.locator('.money')).toContainText('542');
      await tab('Отчёты');
      const button = page.getByRole('button', { name: /Финансовые отчёты/ });
      blockReport(status);
      await button.click();
      await expect(page.getByText(/нужно разрешение клуба/)).toBeVisible();
      await back();
      await expect(button).toHaveCount(0);
      await expect(
        page.getByRole('button', { name: /Операционные показатели/ }),
      ).toBeVisible();
      blockReport(0);
      await tap('Выбрать заведение');
      await page.getByText('Радиоволна', { exact: true }).click();
      await expect(page.locator('.leader .kicker')).toHaveText('Радиоволна');
      await expect(button).toBeVisible();
      await tap('Выбрать заведение');
      await page.getByText('Полюс', { exact: true }).click();
      await expect(page.locator('.leader .kicker')).toHaveText('Полюс');
      await expect(button).toHaveCount(0);
      await tap('Повторить загрузку');
      await expect(button).toBeVisible();
      await button.click();
      await expect(page.locator('.ledger .money')).toContainText('542');
    },
  );
