import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from '@playwright/test';
import { telegramTheme, contrast } from './telegram-theme';
async function identity(
  request: APIRequestContext,
  persona: string,
  startParam?: string,
) {
  const response = startParam
    ? await request.post('/fixture/identity/' + persona, {
        data: { startParam },
      })
    : await request.get('/fixture/identity/' + persona);
  expect(response.ok()).toBe(true);
  return (await response.json()).initData as string;
}
async function api(
  request: APIRequestContext,
  credential: string,
  path: string,
  body?: object,
  method = 'POST',
) {
  const response = await request.fetch(path, {
    method: body ? method : 'GET',
    headers: {
      'X-Telegram-Init-Data': credential,
      ...(body ? { 'Idempotency-Key': randomUUID() } : {}),
    },
    ...(body ? { data: body } : {}),
  });
  const failure = response.ok() ? undefined : await response.json().catch(() => undefined);
  expect(response.status(), failure?.code ? path + ' · ' + failure.code : path).toBe(200);
  return response.json();
}
async function open(page: Page, credential: string, path: string) {
  const sameDocument =
    page.url().startsWith('http') &&
    new URL(page.url()).pathname + new URL(page.url()).search === path;
  await page.goto(
    path +
      '#' +
      new URLSearchParams({
        tgWebAppData: credential,
        tgWebAppVersion: '7.10',
        tgWebAppPlatform: 'ios',
      }),
  );
  // Reopening the same Telegram location must refresh the document, not only its fragment.
  if (sameDocument) await page.reload();
}
async function createClub(
  page: Page,
  credential: string,
  clientId: string,
  name: string,
) {
  await open(
    page,
    credential,
    `/app?mode=client&screen=new-club&resource=${clientId}`,
  );
  await page.getByLabel('Название заведения').fill(name);
  await page.getByLabel('Страна', { exact: true }).selectOption('RU');
  await page.getByLabel('Город', { exact: true }).fill('Москва');
  await page.getByLabel('Город и регион').selectOption('524901');
  await page.getByLabel('Полный адрес').fill('Синтетический адрес ' + name);
  const result = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/client/clients/${clientId}/clubs`) &&
      response.request().method() === 'POST' &&
      response.ok(),
  );
  await page
    .getByRole('button', { name: 'Создать заведение', exact: true })
    .click();
  const club = await (await result).json();
  await expect(
    page.getByRole('heading', {
      name,
      level: 1,
      exact: true,
    }),
  ).toBeVisible();
  return club as { id: string; clientId: string; name: string };
}
async function expectCreationDenied(request: APIRequestContext, credential: string, clientId: string) {
  const denied = await request.post('/api/client/clients/' + clientId + '/clubs', {
    headers: { 'X-Telegram-Init-Data': credential, 'Idempotency-Key': randomUUID() },
    data: { venueName: 'Без подтверждения', countryCode: 'RU', cityId: '524901', address: 'Тестовая улица, 5' },
  });
  expect(denied.status()).toBe(404);
}
async function shot(page: Page, name: string, scrollToEnd = false, focus?: ReturnType<Page['locator']>) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(await page.locator('.po-main').evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await page.evaluate((atEnd) => {
    window.scrollTo(0, 0);
    document.querySelector('main')?.scrollTo(0, 0);
    const content = document.querySelector('.night-work-content');
    content?.scrollTo(0, atEnd ? content.scrollHeight : 0);
  }, scrollToEnd);
  if (focus) await focus.evaluate((node) => node.scrollIntoView({ block: 'center' }));
  await page.screenshot({
    path: process.env.CLB_WORKSPACE_SCREENSHOTS && name.startsWith('floor-')
      ? join(process.env.CLB_WORKSPACE_SCREENSHOTS, test.info().project.name + '-' + page.viewportSize()?.width + '-' + name)
      : test.info().outputPath(name),
    fullPage: true,
  });
}
test('upgraded clubs keep independent setup and preparation access, while creating another club requires owner confirmation', async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(180000);
  const creator = await identity(request, 'recipient');
  const history = await request.get(
    '/fixture/historical-clubs/preparation-' + browser.browserType().name(),
  );
  expect(history.ok()).toBe(true);
  const { clientId, clubs: [personal, club] } = await history.json();
  const owner = await browser.newPage({
    baseURL,
    viewport: { width: 320, height: 740 },
    isMobile: true,
    hasTouch: true,
  });
  const staff = await browser.newPage({
    baseURL,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  await open(owner, creator, '/app?mode=client&screen=client-space&resource=' + clientId);
  await expect(owner.getByText(/Для создания нового заведения/)).toBeVisible();
  await expect(owner.getByRole('button', { name: 'Создать заведение' })).toHaveCount(0);
  await expect(owner.getByRole('button', { name: new RegExp(personal.name) })).toBeVisible();
  await expectCreationDenied(request, creator, clientId);
  await open(owner, creator, '/app?mode=client&screen=preparation-choice&resource=' + personal.id);
  await telegramTheme(owner, 'light');
  await shot(owner, 'creation-choice-light-320.png');
  await owner
    .getByRole('button', { name: 'Настроить самостоятельно', exact: true })
    .click();
  await expect(
    owner.getByRole('heading', { name: 'Управление клубом', exact: true }),
  ).toBeVisible();
  await owner.getByRole('button', { name: /^Профиль (клуба|Название)/ }).click();
  await owner
    .getByLabel('Описание клуба')
    .fill('Сохранённый профиль самостоятельной подготовки');
  await owner
    .getByRole('button', { name: 'Сохранить профиль', exact: true })
    .click();
  await expect(owner.getByText('Сохранено', { exact: true })).toBeVisible();
  await open(
    owner,
    creator,
    `/app?mode=client&screen=club&resource=${personal.id}`,
  );
  await expect(
    owner.getByText('Подготовка в работе', { exact: true }),
  ).toBeVisible();
  await owner
    .getByRole('button', { name: 'Передать на проверку', exact: true })
    .click();
  await expect(
    owner.getByText('Отправлено на проверку', { exact: true }),
  ).toBeVisible();
  await owner
    .getByRole('button', { name: 'Принять подготовку', exact: true })
    .click();
  await expect(
    owner.getByText('Принято владельцем', { exact: true }),
  ).toBeVisible();
  expect(
    (
      await api(
        request,
        creator,
        `/api/client/clubs/${personal.id}/preparation`,
      )
    ).published,
  ).toBe(false);

  await open(owner, creator, '/app?mode=client&screen=preparation-choice&resource=' + club.id);
  await owner
    .getByRole('button', {
      name: 'Назначить ответственного за подготовку',
      exact: true,
    })
    .click();
  await owner
    .getByLabel('Имя приглашённого ответственного')
    .fill('Анна · подготовка');
  await owner
    .getByRole('button', { name: 'Пригласить ответственного', exact: true })
    .click();
  const link = await owner.getByLabel('Ссылка ответственного').inputValue();
  const parameter = new URL(link).searchParams.get('startapp')!;
  expect(parameter).toMatch(/^ci_[A-Za-z0-9_-]{43}$/);
  let employee = await identity(request, 'staff', parameter);
  await open(staff, employee, '/app');
  const acceptStaff = staff.getByRole('button', { name: 'Принять приглашение', exact: true });
  await expect(acceptStaff).toBeVisible();
  expect((await request.get(`/api/client/clubs/${club.id}/profile`, {
    headers: { 'X-Telegram-Init-Data': employee },
  })).status()).toBe(404);
  await acceptStaff.click();
  await expect(staff).not.toHaveURL(/screen=invitation/);
  employee = await identity(request, 'staff');
  await open(
    staff,
    employee,
    `/app?mode=client&screen=club&resource=${club.id}`,
  );
  await expect(
    staff.getByText('Подготовка в работе', { exact: true }),
  ).toBeVisible();
  await expect(
    staff.getByRole('button', { name: 'Команда клуба', exact: true }),
  ).toHaveCount(0);
  expect(
    (
      await request.get(`/api/client/clubs/${personal.id}/profile`, {
        headers: { 'X-Telegram-Init-Data': employee },
      })
    ).status(),
  ).toBe(404);
  const profile = await api(
    request,
    employee,
    `/api/client/clubs/${club.id}/profile`,
  );
  expect(profile.permissions).not.toContain('client.club.team.manage');
  expect(profile.permissions).not.toContain('client.application.manage');
  await telegramTheme(staff, 'dark');
  await shot(staff, 'assignee-tasks-dark-390.png');
  await staff.getByRole('button', { name: /^Профиль (клуба|Название)/ }).click();
  await staff
    .getByLabel('Описание клуба')
    .fill('Настройки сохранены ответственным');
  await staff
    .getByRole('button', { name: 'Сохранить профиль', exact: true })
    .click();
  await expect(staff.getByText('Сохранено', { exact: true })).toBeVisible();
  await open(
    staff,
    employee,
    `/app?mode=client&screen=calendar&resource=${club.id}`,
  );
  await staff
    .getByRole('tab', { name: 'Постоянное расписание', exact: true })
    .click();
  const friday = staff.getByRole('group', { name: 'Пятница', exact: true });
  await friday.getByRole('checkbox', { name: 'Проводим вечеринку' }).check();
  await friday
    .getByLabel('День открытия', { exact: true })
    .selectOption('next');
  await friday.getByLabel('Время открытия', { exact: true }).fill('00:00');
  await friday
    .getByLabel('День закрытия', { exact: true })
    .selectOption('same');
  await friday.getByLabel('Время закрытия', { exact: true }).fill('08:00');
  await staff
    .getByRole('button', { name: 'Сохранить расписание', exact: true })
    .click();
  await staff
    .getByRole('button', {
      name: 'Подтвердить расписание',
      exact: true,
    })
    .click();
  await expect(staff.getByText('Сохранено', { exact: true })).toBeVisible();
  const calendar = await api(
    request,
    employee,
    `/api/client/clubs/${club.id}/calendar`,
  );
  expect(
    calendar.weekly.find((row: { day: number }) => row.day === 5),
  ).toMatchObject({
    startNextDay: true,
    open: '00:00',
    close: '08:00',
    nextDay: false,
  });
  await staff.getByRole('tab', { name: 'Предстоящие ночи', exact: true }).click();
  await shot(staff, 'saved-calendar-dark-390.png');
  await open(
    staff,
    employee,
    `/app?mode=client&screen=layout&resource=${club.id}`,
  );
  await staff
    .getByRole('textbox', { name: 'Название', exact: true })
    .fill('Основной зал');
  await staff.getByRole('button', { name: 'Создать', exact: true }).click();
  await staff
    .getByRole('button', { name: 'Открыть зал', exact: true })
    .click();
  await staff
    .getByRole('button', { name: 'Добавить столы', exact: true })
    .click();
  await staff.getByLabel('Номер нового стола').fill('1');
  await staff.getByLabel('Минимальный депозит за стол, ₽').fill('0');
  await staff
    .getByRole('button', { name: 'Создать стол', exact: true })
    .click();
  await expect(staff.getByRole('button', { name: /^#1 ·/ })).toBeVisible();
  await open(
    staff,
    employee,
    `/app?mode=client&screen=club&resource=${club.id}`,
  );
  await staff
    .getByRole('button', { name: 'Передать на проверку', exact: true })
    .click();
  await expect(
    staff.getByText('Отправлено на проверку', { exact: true }),
  ).toBeVisible();
  await open(
    owner,
    creator,
    `/app?mode=client&screen=club&resource=${club.id}`,
  );
  await telegramTheme(owner, 'light');
  await shot(owner, 'owner-review-light-320.png');
  await owner
    .getByRole('button', { name: 'Вернуть на доработку', exact: true })
    .click();
  await owner
    .getByLabel('Причина доработки')
    .fill('Проверьте описание клуба');
  await owner
    .getByRole('button', {
      name: 'Сохранить возврат на доработку',
      exact: true,
    })
    .click();
  await expect(
    owner.getByText('Возвращено на доработку', { exact: true }),
  ).toBeVisible();
  await open(
    staff,
    employee,
    `/app?mode=client&screen=club&resource=${club.id}`,
  );
  await expect(
    staff.getByText('Причина доработки: Проверьте описание клуба', {
      exact: true,
    }),
  ).toBeVisible();
  await staff
    .getByRole('button', { name: 'Передать на проверку', exact: true })
    .click();
  await expect(
    staff.getByText('Отправлено на проверку', { exact: true }),
  ).toBeVisible();
  await owner.evaluate(() => window.dispatchEvent(new Event('focus')));
  await owner
    .getByRole('button', { name: 'Принять подготовку', exact: true })
    .click();
  await expect(
    owner.getByText('Принято владельцем', { exact: true }),
  ).toBeVisible();
  await open(
    owner,
    creator,
    `/app?mode=client&screen=club&resource=${club.id}`,
  );
  await expect(
    owner.getByText('Принято владельцем', { exact: true }),
  ).toBeVisible();
  await expect(
    owner.getByText('Не опубликован', { exact: true }),
  ).toBeVisible();
  await expect(
    owner.getByRole('heading', { name: 'Показатели и отчёты', exact: true }),
  ).toHaveCount(0);
  await expect(
    owner.getByRole('button', {
      name: 'Открыть проверку готовности',
      exact: true,
    }),
  ).toBeVisible();
  expect(
    await contrast(owner.locator('.cm-status').first()),
  ).toBeGreaterThanOrEqual(4.5);
  await owner.setViewportSize({ width: 390, height: 844 });
  await telegramTheme(owner, 'dark');
  await shot(owner, 'owner-accepted-dark-390.png');
  await owner
    .getByRole('heading', { name: 'Готовность клуба', exact: true })
    .scrollIntoViewIfNeeded();
  await owner.screenshot({
    path: test.info().outputPath('owner-readiness-dark-390.png'),
    fullPage: true,
  });
  const team = await api(request, creator, `/api/client/clubs/${club.id}/team`);
  const member = team.members.find(
    (item: { owner: boolean; role: string }) =>
      !item.owner && item.role === 'CLUB_ADMIN',
  );
  await api(request, creator, `/api/client/clubs/${club.id}/team`, {
    action: 'disable',
    expectedVersion: team.version,
    userId: member.userId,
    expectedMemberVersion: member.version,
    reason: 'Синтетический отзыв',
    confirmed: true,
  });
  await staff.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(
    staff.getByText(/Доступ утрачен или запись недоступна/).first(),
  ).toBeVisible();
  await expect(
    staff.getByRole('button', { name: 'Передать на проверку', exact: true }),
  ).toHaveCount(0);
  const denied = await request.patch(
    `/api/client/clubs/${club.id}/preparation`,
    {
      headers: {
        'X-Telegram-Init-Data': employee,
        'Idempotency-Key': randomUUID(),
      },
      data: { action: 'submit', expectedVersion: '1' },
    },
  );
  expect(denied.status()).toBe(404);
  await owner.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(
    owner.getByText(/Доступ ответственного отозван/),
  ).toBeVisible();
  expect(
    (await api(request, creator, `/api/client/clubs/${club.id}/preparation`))
      .published,
  ).toBe(false);
  await owner.close();
  await staff.close();
});

test('packaged no-op unknown resolves a durable receipt without mutation or a calendar-clock prerequisite', async ({
  page,
  request,
}) => {
  const creator = await identity(request, 'recipient');
  const history = await request.get(
    '/fixture/historical-clubs/receipt-' + page.context().browser()!.browserType().name(),
  );
  expect(history.ok()).toBe(true);
  const { clubs: [club] } = await history.json();
  const path = `/api/client/clubs/${club.id}/calendar`;
  const before = await api(request, creator, path);
  const writes: { body: string | null; key: string | undefined }[] = [];
  const reads: { body: string | null; key: string | undefined }[] = [];
  await page.route('**' + path, async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue();
    writes.push({
      body: route.request().postData(),
      key: route.request().headers()['idempotency-key'],
    });
    const committed = await route.fetch();
    expect(committed.status()).toBe(200);
    expect((await committed.json()).version).toBe(before.version);
    await route.abort('connectionreset');
  });
  await page.route('**' + path + '/commands/resolve', (route) => {
    reads.push({
      body: route.request().postData(),
      key: route.request().headers()['idempotency-key'],
    });
    return route.continue();
  });
  await open(
    page,
    creator,
    `/app?mode=client&screen=calendar&resource=${club.id}`,
  );
  await page
    .getByRole('button', { name: 'Сформировать ближайшие ночи', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Подтвердить формирование', exact: true })
    .click();
  await expect(
    page.getByText('Результат операции пока неизвестен', { exact: true }),
  ).toBeVisible();
  await page.clock.setFixedTime(new Date(Date.now() + 24 * 60 * 60 * 1000));
  await page
    .getByRole('button', { name: 'Проверить результат операции', exact: true })
    .click();
  await expect(
    page.getByText('Операция выполнена. Показано актуальное расписание.', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText('Результат операции пока неизвестен', { exact: true }),
  ).toHaveCount(0);
  expect(writes).toHaveLength(1);
  expect(reads).toHaveLength(1);
  expect(reads[0]).toEqual(writes[0]);
  const after = await api(request, creator, path);
  expect(after.version).toBe(before.version);
  expect(after.nights).toEqual(before.nights);
  expect(after.reconciliation.storedDates).toEqual(
    before.reconciliation.storedDates,
  );
  await shot(page, 'readonly-durable-receipt-completed.png');
  await page.clock.setFixedTime(new Date());
  await page.getByRole('button', { name: 'Назад', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Календарь клуба', exact: true }),
  ).toHaveCount(0);
});

test('verified business owner assigns a network manager who assigns and revokes a club manager', async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const platform = await identity(request, 'owner');
  const owner = await identity(request, 'recipient');
  const issued = await api(
    request,
    platform,
    '/api/platform/onboarding/invitations',
    {
      clientName: 'Бизнес ' + randomUUID().slice(0, 6),
      recipientLabel: 'Владелец бизнеса',
      allowedClubs: 2,
    },
  );
  await api(request, owner, '/api/client/invitations/' + issued.id + '/claim', {
    token: issued.token,
    expectedVersion: issued.version,
  });
  await expectCreationDenied(request, owner, issued.clientId);
  const device = {
    baseURL,
    viewport: { width: test.info().project.name === 'webkit' ? 390 : 320, height: 844 },
    isMobile: true,
    hasTouch: true,
  };
  const issuer = await browser.newPage(device);
  const network = await browser.newPage(device);
  const manager = await browser.newPage(device);
  issuer.on('dialog', (dialog) => dialog.accept());
  await open(
    issuer,
    platform,
    '/app?mode=platform-owner&screen=client&resource=' + issued.clientId,
  );
  await expect(issuer.getByRole('button', { name: 'Люди и доступы' })).toBeVisible();
  const platformSurface = issuer.locator('.platform-owner');
  await telegramTheme(issuer, 'dark', platformSurface);
  await shot(issuer, 'floor-palette-platform-dark.png');
  await telegramTheme(issuer, 'light', platformSurface);
  await shot(issuer, 'floor-palette-platform-light.png');
  await issuer.getByRole('button', { name: 'Люди и доступы' }).click();
  await issuer
    .getByRole('button', { name: 'Подтвердить владельца бизнеса' })
    .click();
  await expect(
    issuer.getByText('Владелец бизнеса', { exact: true }).first(),
  ).toBeVisible();
  const club = await createClub(
    issuer,
    owner,
    issued.clientId,
    'Первая площадка',
  );
  const other = await createClub(
    issuer,
    owner,
    issued.clientId,
    'Вторая площадка',
  );
  const clubUrl = '/app?mode=client&screen=club&resource=' + club.id;
  const profileUrl = '/api/client/clubs/' + club.id + '/profile';
  await open(issuer, owner, clubUrl);
  await expect(
    issuer.getByText('Владелец бизнеса', { exact: true }),
  ).toBeVisible();
  await expect(
    issuer.getByRole('button', {
      name: 'Назначить ответственного за подготовку',
    }),
  ).toHaveCount(0);
  const leaderTab = (page: Page, name: 'Настройки' | 'Команда') =>
    page.getByRole('navigation', { name: 'Кабинет руководителя' }).getByRole('button', { name }).click();
  await leaderTab(issuer, 'Настройки');
  await issuer.getByRole('button', { name: /^Управление клубом/ }).click();
  await expect(issuer.getByRole('heading', { name: 'Управление клубом' })).toBeVisible();
  await telegramTheme(issuer, 'light');
  await shot(issuer, 'floor-palette-owner-light.png');
  await telegramTheme(issuer, 'dark');
  await shot(issuer, 'floor-palette-owner-dark.png');
  await issuer.getByRole('button', { name: 'Профиль клуба' }).click();
  await expect(issuer.getByLabel('Описание клуба')).toBeEnabled();
  await issuer.getByLabel('Описание клуба').fill('Описание владельца бизнеса');
  await issuer.getByRole('button', { name: 'Сохранить профиль' }).click();
  await expect(issuer.getByText('Сохранено', { exact: true })).toBeVisible();
  expect((await api(request, owner, profileUrl)).description).toBe('Описание владельца бизнеса');
  const participate = async (
    sender: Page,
    participant: Page,
    persona: string,
    role: string,
  ) => {
    await leaderTab(sender, 'Команда');
    await sender.getByRole('button', { name: /^Управляющие/ }).click();
    await sender.getByRole('button', { name: 'Пригласить управляющего', exact: true }).click();
    await sender.getByLabel('Имя получателя').fill(persona);
    await sender.getByLabel('Роль управляющего').selectOption(role);
    await sender.getByRole('button', { name: 'Создать приглашение' }).click();
    const link = await sender
      .getByLabel('Ссылка для управляющего')
      .inputValue();
    const start = new URL(link).searchParams.get('startapp')!;
    expect(start).toMatch(/^cm_[A-Za-z0-9_-]{43}$/);
    const credential = await identity(request, persona, start);
    await open(participant, credential, '/app');
    const accept = participant.getByRole('button', { name: 'Принять приглашение', exact: true });
    await expect(accept).toBeVisible();
    expect((await request.get(profileUrl, {
      headers: { 'X-Telegram-Init-Data': credential },
    })).status()).toBe(404);
    await accept.click();
    await expect(participant).not.toHaveURL(/screen=manager-invitation/);
    await expect(participant.locator('.ob-code')).toHaveCount(0);
    await sender.getByRole('button', { name: 'Назад', exact: true }).click();
    await expect(sender.getByRole('heading', { name: 'Управляющие', exact: true })).toBeVisible();
    const fresh = await identity(request, persona);
    await open(participant, fresh, clubUrl);
    return fresh;
  };
  await open(issuer, owner, clubUrl);
  const networkId = await participate(
    issuer,
    network,
    'staff',
    'NETWORK_MANAGER',
  );
  await expect(
    network.getByText('Управляющий сети', { exact: true }),
  ).toBeVisible();
  await leaderTab(network, 'Настройки');
  await network.getByRole('button', { name: /^Управление клубом/ }).click({ timeout: 10_000 });
  await network.getByRole('button', { name: 'Профиль клуба' }).click({ timeout: 10_000 });
  await network.getByLabel('Описание клуба').fill('Сохранено управляющим сети');
  await network.getByRole('button', { name: 'Сохранить профиль' }).click();
  await expect(network.getByText('Сохранено', { exact: true })).toBeVisible();
  expect((await api(request, owner, profileUrl)).description).toBe('Сохранено управляющим сети');
  await network.getByRole('button', { name: 'Настройки клуба', exact: true }).click();
  await network.getByLabel('Меню управления').click();
  await network.getByRole('button', { name: 'Назад к клубу', exact: true }).click();
  const managerId = await participate(
    network,
    manager,
    'foreign',
    'CLUB_MANAGER',
  );
  await expect(
    manager.getByRole('region', { name: 'Рабочая ночь' }),
  ).toBeVisible();
  await expect(
    manager.getByRole('button', { name: 'Управляющие', exact: true }),
  ).toHaveCount(0);
  const clubApi = '/api/client/clubs/' + club.id;
  const layout = await api(request, managerId, clubApi + '/halls', {
    name: 'Основной зал',
  });
  const hall = layout.halls.find((value: { name: string }) => value.name === 'Основной зал');
  expect(hall).toBeDefined();
  await api(request, managerId, clubApi + '/halls/' + hall.id + '/tables', {
    label: 'Стол 7',
    tableNumber: 7,
    capacity: 6,
    expectedVersion: hall.layoutRevision,
  });
  await manager.evaluate(() => window.dispatchEvent(new Event('focus')));
  await manager.getByRole('button', { name: 'Столы', exact: true }).click();
  const halls = manager.getByRole('region', { name: 'Залы и столы' });
  await expect(halls.getByText('Основной зал')).toBeVisible();
  await halls.getByRole('button', { name: 'Стол 7', exact: true }).click();
  await expect(halls.getByText('Мест: 6')).toBeVisible();
  expect(await manager.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await manager.getByRole('button', { name: 'Управление клубом', exact: true }).click();
  await manager.getByText('Настройки заведения', { exact: true }).click();
  await manager.getByRole('button', { name: 'Залы и схемы' }).click();
  await expect(manager.getByText('Основной зал', { exact: true })).toBeVisible();
  await open(manager, await identity(request, 'foreign'), clubUrl);
  for (const credential of [networkId, managerId]) {
    expect(
      (
        await request.get('/api/client/clubs/' + other.id + '/profile', {
          headers: { 'X-Telegram-Init-Data': credential },
        })
      ).status(),
    ).toBe(404);
  }
  await manager.getByRole('button', { name: 'Управление клубом', exact: true }).click();
  await manager.getByText('Настройки заведения', { exact: true }).click();
  await manager.getByRole('button', { name: /Название и описание клуба/ }).click({ timeout: 10_000 });
  await manager
    .getByLabel('Описание клуба')
    .fill('Сохранено управляющим клуба');
  await manager.getByRole('button', { name: 'Сохранить профиль' }).click();
  await expect(manager.getByText('Сохранено', { exact: true })).toBeVisible();
  expect((await api(request, owner, profileUrl)).description).toBe(
    'Сохранено управляющим клуба',
  );
  await network.getByRole('region', { name: 'Действующие сотрудники' }).getByRole('button').click();
  await network.getByRole('button', { name: 'Отозвать назначение' }).click();
  await network.getByLabel('Причина отзыва').fill('Передача смены');
  await network.getByRole('button', { name: 'Подтвердить отзыв' }).click();
  await expect(
    network.getByText('Управляющие пока не назначены.'),
  ).toBeVisible();
  await manager.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(
    manager.getByRole('button', { name: 'Сохранить профиль' }),
  ).toHaveCount(0);
  expect(
    (
      await request.get(profileUrl, {
        headers: { 'X-Telegram-Init-Data': managerId },
      })
    ).status(),
  ).toBe(404);
  await Promise.all([issuer.close(), network.close(), manager.close()]);
});

test('mobile manager opens the floor desk after ordinary setup and records mixed tender, card and release once', async ({
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(150_000);
  const platform = await identity(request, 'owner');
  const owner = await identity(request, 'recipient');
  const clubManager = await identity(request, 'foreign');
  const suffix = randomUUID().slice(0, 6);
  const issued = await api(request, platform, '/api/platform/onboarding/invitations', {
    clientName: 'Операции ' + suffix,
    recipientLabel: 'Владелец бизнеса',
    allowedClubs: 2,
  });
  await api(request, owner, '/api/client/invitations/' + issued.id + '/claim', {
    token: issued.token,
    expectedVersion: issued.version,
  });
  const organization = '/api/platform/onboarding/clients/' + issued.clientId;
  const client = await api(request, platform, organization);
  const member = client.members.find((entry: { telegramUserId: string }) => entry.telegramUserId === '998102');
  expect(member).toBeDefined();
  await api(request, platform, organization + '/members/' + member.userId + '/business-owner', {
    expectedVersion: member.version,
  });
  const club = await api(request, owner, '/api/client/clients/' + issued.clientId + '/clubs', {
    venueName: 'Микс (демо)',
    countryCode: 'RU',
    cityId: '524901',
    address: 'Синтетический адрес',
  });
  const clubApi = '/api/client/clubs/' + club.id;
  const roster = clubApi + '/managers';
  const invite = async (sender: string, role: string) => {
    const view = await api(request, sender, roster);
    return api(request, sender, roster, {
      action: 'invite',
      expectedVersion: view.version,
      recipientLabel: 'Сотрудник',
      role,
    });
  };
  const invitation = await invite(owner, 'CLUB_MANAGER');
  const preview = await api(request, clubManager, '/api/client/manager-invitations/resolve', { token: invitation.token });
  await api(request, clubManager, '/api/client/manager-invitations/' + preview.id + '/claim', {
    token: invitation.token,
    expectedVersion: preview.version,
  });
  const floorInvite = await invite(clubManager, 'FLOOR_MANAGER');
  const layout = await api(request, clubManager, clubApi + '/halls', { name: 'Основной зал' });
  const hall = layout.halls[0];
  const mapped = await api(request, clubManager, clubApi + '/halls/' + hall.id + '/tables', {
    label: 'Стол 1',
    tableNumber: 1,
    capacity: 6,
    expectedVersion: hall.layoutRevision,
  });
  const table = mapped.halls[0].tables[0];
  const completeLayout = await api(request, clubManager, clubApi + '/halls/' + hall.id + '/tables', {
    label: 'Стол 2', tableNumber: 2, capacity: 6, x: 0.7, y: 0.65,
    expectedVersion: mapped.halls[0].layoutRevision,
  });
  const destination = completeLayout.halls[0].tables[1];
  const main = completeLayout.halls[0];
  const width = process.env.CLB_WORKSPACE_WIDTH === '390' || test.info().project.name === 'webkit' ? 390 : 320;
  const mobile = {
    baseURL,
    colorScheme: 'dark' as const,
    ignoreHTTPSErrors: baseURL?.startsWith('https://127.0.0.1:'),
    locale: 'ru-RU',
    viewport: { width, height: width === 390 ? 844 : 740 },
    isMobile: true,
    hasTouch: true,
  };
  const editor = await browser.newPage(mobile);
  const takeTableShot = async (part: 'table-create' | 'table-edit' | 'table-batch', selector: ReturnType<Page['locator']>) => {
    const dir = process.env.CLB_WORKSPACE_SCREENSHOTS;
    const name = test.info().project.name + '-' + width + '-' + part + '.png';
    await selector.screenshot({ path: dir ? join(dir, name) : test.info().outputPath(name) });
  };
  try {
    await open(editor, clubManager, '/app?mode=client&screen=layout&resource=' + club.id + '&hall=' + main.id);
    await telegramTheme(editor, 'dark');
    await editor.getByRole('button', { name: 'Добавить столы' }).click();
    const form = editor.getByRole('form', { name: 'Создание столов' });
    await form.getByLabel('Номер нового стола').fill('4');
    await form.getByLabel('Название нового стола').fill('Стол 4');
    await form.getByLabel('Количество посадочных мест', { exact: true }).fill('6');
    await expect(form.getByRole('button', { name: 'Создать стол', exact: true })).toBeDisabled();
    await form.getByLabel('Минимальный депозит за стол, ₽').fill('30000');
    await takeTableShot('table-create', form);
    await form.getByRole('button', { name: 'Создать стол', exact: true }).click();
    await editor.getByRole('button', { name: '#4 · Стол 4', exact: true }).click();
    await editor.getByRole('button', { name: 'Настройки стола и депозита' }).click();
    const tableDeposit = editor.getByLabel('Фиксированный депозит, ₽');
    await expect(tableDeposit).toHaveValue(/30\s000/);
    await expect(editor.getByLabel('Максимум для самостоятельной брони')).toHaveValue('6');
    await expect(editor.getByLabel('Рекомендуемое число гостей')).toHaveValue('6');
    await expect(editor.getByLabel('Максимум для индивидуальной договорённости')).toHaveValue('6');
    await editor.getByLabel('Рекомендуемое число гостей').fill('5');
    await editor.getByLabel('Максимум для индивидуальной договорённости').fill('7');
    await tableDeposit.fill('30000,00');
    await takeTableShot('table-edit', tableDeposit.locator('../..'));
    await editor.getByRole('button', { name: 'Сохранить', exact: true }).click();
    await expect(editor.getByText('Условия сохранены.')).toBeVisible();
    await editor.getByRole('button', { name: 'К столам' }).click();
    await editor.getByRole('button', { name: 'Добавить столы' }).click();
    await form.getByLabel('Способ добавления').selectOption('list');
    await form.getByLabel('Номера столов').fill([3, ...Array.from({ length: 14 }, (_, i) => 5 + i)].join(', '));
    await form.getByLabel('Количество посадочных мест на каждый стол').fill('6');
    await form.getByLabel('Минимальный депозит за каждый стол, ₽').fill('12500,50');
    await takeTableShot('table-batch', form);
    await form.getByRole('button', { name: 'Создать столы' }).click();
    await expect(editor.getByRole('button', { name: '#18 · Стол 18', exact: true })).toBeVisible();
  } finally {
    await editor.close();
  }
  const mainExtra = await api(request, clubManager, clubApi + '/layout');
  const demoTables = [...mainExtra.halls[0].tables];
  expect(demoTables.find((table) => table.tableNumber === 4)).toMatchObject({
    capacity: 6, recommendedCapacity: 5, staffCapacity: 7,
  });
  for (const [name, first, count] of [['Лаунж', 101, 6], ['Терраса', 201, 6]] as const) {
    const added = await api(request, clubManager, clubApi + '/halls', { name });
    const addedHall = added.halls.find((value: { name: string }) => value.name === name);
    const batch = await api(request, clubManager, clubApi + '/halls/' + addedHall.id + '/tables/batch', {
      expectedVersion: addedHall.layoutRevision, tableNumbers: Array.from({ length: count }, (_, index) => first + index), capacity: 4,
    });
    demoTables.push(...batch.halls.find((value: { name: string }) => value.name === name).tables);
  }
  expect(demoTables).toHaveLength(30);
  expect(demoTables[3]).toMatchObject({ bookingDeposit: '30000.00', capacity: 6 });
  expect(demoTables[2]).toMatchObject({ bookingDeposit: '12500.50', capacity: 6 });
  const planPage = await browser.newPage({ viewport: { width: 520, height: 290 } });
  await planPage.setContent(`<body style="margin:0;background:#102b2d;color:#e7f8dc;font:20px sans-serif">
    <div style="position:absolute;inset:14px;border:3px solid #5d8882;border-radius:12px;padding:18px">Основной зал</div>
    <div style="position:absolute;left:32px;top:83px;width:125px;height:160px;border:3px solid #91aa76;padding:10px">Бар</div>
    <div style="position:absolute;left:207px;top:84px;width:267px;height:156px;border:2px dashed #7b9b98;border-radius:20px;padding:10px">Столы</div>
    <div style="position:absolute;left:225px;bottom:0;background:#aac1ad;color:#16312c;padding:5px 20px">Вход</div>
  </body>`);
  const planBytes = await planPage.screenshot({ type: 'png' });
  await planPage.close();
  const upload = await request.post(clubApi + '/halls/' + main.id + '/plan', {
    headers: {
      'X-Telegram-Init-Data': clubManager,
      'X-Layout-Version': mainExtra.halls[0].layoutRevision,
      'Idempotency-Key': randomUUID(),
      'Content-Type': 'image/png',
    },
    data: planBytes,
  });
  expect(upload.ok()).toBe(true);
  const calendar = await api(request, clubManager, clubApi + '/calendar');
  const startAt = new Date(Date.now() - 5 * 60_000);
  const endAt = new Date(startAt.getTime() + 6 * 3600_000);
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone: calendar.timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  });
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: calendar.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const businessDate = date.format(startAt);
  const futureStart = new Date(startAt.getTime() + 3 * 24 * 3600_000);
  const futureBusinessDate = date.format(futureStart);
  const afterMidnightDate = new Date(Date.parse(futureBusinessDate + 'T00:00:00Z') + 86400_000).toISOString().slice(0, 10);
  const scheduled = await api(request, clubManager, clubApi + '/calendar', {
    expectedVersion: calendar.version,
    timezone: calendar.timezone,
    weekly: [],
    holidays: [],
    exceptions: [{
      date: businessDate,
      mode: 'open',
      open: time.format(startAt),
      close: time.format(endAt),
      nextDay: date.format(endAt) !== businessDate,
    }, {
      date: futureBusinessDate,
      mode: 'open',
      open: '22:00',
      close: '05:00',
      nextDay: true,
    }],
  }, 'PATCH');
  const nightId = scheduled.nights.find((night: { businessDate: string }) => night.businessDate === businessDate)?.nightId;
  expect(nightId).toBeTruthy();
  const futureNight = scheduled.nights.find((night: { businessDate: string }) => night.businessDate === futureBusinessDate)?.nightId;
  expect(futureNight).toBeTruthy();
  expect(table.id).toBeTruthy();
  const configuration = await api(request, clubManager, clubApi + '/deposit-configuration');
  await api(request, clubManager, clubApi + '/deposit-configuration', {
    expectedVersion: configuration.version,
    primaryName: 'Бар',
    distribution: true,
    extras: [{ name: 'Шары', active: true }],
  }, 'PATCH');

  let page = await browser.newPage(mobile);
  page.setDefaultTimeout(10_000);
  try {
    const start = new URL(floorInvite.invitationLink).searchParams.get('startapp')!;
    const launched = await identity(request, 'second-manager', start);
    const floor = await identity(request, 'second-manager');
    const headers = { 'X-Telegram-Init-Data': floor };
    const operations = clubApi + '/operations';
    const openShift = () => page.getByRole('region', { name: 'Рабочий кабинет' })
      .getByRole('button', { name: 'Смена', exact: true }).click();
    await open(page, launched, '/app');
    const accept = page.getByRole('button', { name: 'Принять приглашение', exact: true });
    await expect(accept).toBeVisible();
    expect((await request.get(operations, { headers })).status()).toBe(404);
    const accepted = page.waitForResponse((response) => response.url().endsWith('/claim') && response.request().method() === 'POST');
    await accept.click();
    const claim = await accepted;
    expect(claim.ok(), 'Приглашение сотрудника: ' + (!claim.ok() ? (await claim.json()).code : 'OK')).toBe(true);
    await openShift();
    await expect(page.getByRole('region', { name: 'Рабочая ночь' })).toBeVisible();

    const arrivals = ['Мария', 'Алина', 'Никита', 'Глеб', 'Ирина', 'Артём', 'Анна', 'Дарья'];
    const reserved = [5, 8, 10, 13, 16, 19, 24, 27];
    const occupied = [6, 7, 9, 11, 12, 14, 17, 20, 23, 26];
    for (const [index, guestName] of arrivals.entries()) {
      const target = demoTables[reserved[index]];
      const [rubles, fractional = ''] = (target.bookingDeposit ?? '0').split('.');
      const minimum = BigInt(rubles) * 100n + BigInt(fractional.padEnd(2, '0'));
      await api(request, floor, operations, {
        nightId, tableId: target.id, action: 'create_booking', guestName, guests: 4, bookingDepositMinor: minimum.toString(),
        arrivalBy: new Date(Date.now() + (25 + index * 6) * 60_000).toISOString(),
      });
    }
    for (const tableIndex of occupied) {
      await api(request, floor, operations, {
        nightId, tableId: demoTables[tableIndex].id, action: 'seat', mode: 'CLUB', expectedLastSessionId: null,
      });
    }
    await page.close();
    page = await browser.newPage(mobile);
    page.setDefaultTimeout(10_000);
    await page.addInitScript(() => {
      const state = window as Window & { sawClubList?: boolean };
      state.sawClubList = false;
      new MutationObserver(() => {
        if (Array.from(document.querySelectorAll('h1, h2')).some((heading) => heading.textContent === 'Мои заведения')) {
          state.sawClubList = true;
        }
      }).observe(document, { childList: true, subtree: true });
    });
    // Telegram persists this mode on the per-chat and default menu buttons.
    let cabinetReads = 0;
    await page.route('**/api/client/context', async (route) => {
      cabinetReads++;
      await route.continue();
    });
    await open(page, floor, '/app?mode=cabinet');
    await openShift();
    const desk = page.getByRole('region', { name: 'Рабочая ночь' });
    await expect(desk.getByRole('button', { name: 'Посадить гостей', exact: true })).toBeVisible();
    await expect(desk.getByRole('heading',{name:club.name,exact:true})).toBeVisible();
    await expect(desk.getByRole('button', { name: /Свободны/ })).toBeVisible();
    await expect(desk.getByRole('button', { name: 'Финансы', exact: true })).toBeVisible();
    await desk.getByRole('button', { name: 'Меню кабинета' }).click();
    await expect(desk.getByRole('button', { name: 'Настройки клуба', exact: true })).toHaveCount(0);
    await desk.getByRole('button', { name: 'Меню кабинета' }).click();
    expect(await page.evaluate(() => (window as Window & { sawClubList?: boolean }).sawClubList)).toBe(false);
    // One resolver request plus the desk's existing club switcher refresh.
    expect(cabinetReads).toBeLessThanOrEqual(2);
    await telegramTheme(page, 'dark');
    await shot(page, 'floor-opening.png');
    const nav = desk.getByRole('navigation', { name: 'Разделы рабочей ночи' });
    const newBooking = desk.getByRole('button', { name: 'Новая бронь', exact: true });
    const bookingForm = desk.getByRole('form', { name: 'Создать бронь' });
    const bookingButton = (await newBooking.boundingBox())!;
    const seatButton = (await desk.getByRole('button', { name: 'Посадить гостей', exact: true }).boundingBox())!;
    expect(bookingButton.y).toBe(seatButton.y);
    expect(bookingButton.height).toBeGreaterThanOrEqual(44);
    expect(bookingButton.y + bookingButton.height).toBeLessThanOrEqual((await nav.boundingBox())!.y);
    await desk.locator('.night-work-content').evaluate((e) => e.scrollTo(0, e.scrollHeight));
    await expect(newBooking).toBeInViewport();
    const newReservation = async (tableLabel: string, guest: string) => {
      await desk.getByRole('button', { name: tableLabel, exact: true }).click();
      await expect(bookingForm).toBeVisible();
      await expect(desk.getByRole('region', { name: 'Карточка стола' })).toHaveCount(0);
      await bookingForm.getByLabel('Имя гостя').fill(guest);
      await bookingForm.getByLabel('Плановое число гостей').fill('3');
      const submit = bookingForm.getByRole('button', { name: 'Создать бронь' });
      await expect(nav).toHaveCount(0);
      if (tableLabel === 'Стол 3') {
        const details = bookingForm.getByText('Телефон и комментарий (по желанию)');
        await details.click();
        const phone = bookingForm.getByLabel('Телефон для брони (по желанию)');
        await phone.fill('123');
        await submit.click();
        await expect(bookingForm.getByRole('alert')).toBeVisible();
        await phone.fill('');
        await details.click();
      }
      if (tableLabel === 'Стол 4') {
        const deposit = bookingForm.getByLabel('Депозит по брони, ₽');
        await expect(deposit).toHaveValue(/30.?000/);
        await deposit.fill('50000');
        await bookingForm.getByLabel(/Ожидаемый приход/).fill('00:30');
        await expect(bookingForm.locator('input[type="datetime-local"]')).toHaveCount(0);
        const arrivalLabel = bookingForm.getByText(/Приход:.*00:30/);
        await expect(arrivalLabel).toBeVisible();
        await bookingForm.getByLabel(/Ожидаемый приход/).blur();
        await arrivalLabel.scrollIntoViewIfNeeded();
        await shot(page, 'floor-new-booking.png');
      }
      const result = page.waitForResponse((response) =>
        response.url().endsWith(operations) && response.request().method() === 'POST');
      await bookingForm.getByRole('button', { name: 'Создать бронь' }).click();
      expect((await result).ok()).toBe(true);
      await expect(bookingForm).toHaveCount(0);
    };

    await newBooking.click();
    await expect(desk.getByText('Новая бронь · выберите свободный стол')).toBeVisible();
    await newReservation('Стол 3', 'С главного экрана');
    await nav.getByRole('button', { name: 'Брони' }).click();
    await expect(desk.getByRole('searchbox', { name: 'Поиск брони' })).toBeVisible();
    await shot(page, 'floor-bookings.png');
    await desk.getByLabel('Операционная ночь').selectOption(futureNight);
    await expect(desk.getByText('По плану', { exact: true })).toBeVisible();
    await shot(page, 'floor-bookings-future.png');
    await newBooking.click();
    await expect(desk.getByLabel('Операционная ночь')).toHaveValue(futureNight);
    await desk.getByRole('button', { name: 'Стол 5', exact: true }).click();
    await bookingForm.getByLabel('Имя гостя').fill('Черновик на будущую ночь');
    await page.evaluate(() => {
      const telegram = window as unknown as { Telegram: { WebView: { receiveEvent: (event: string) => void } } };
      telegram.Telegram.WebView.receiveEvent('back_button_pressed');
    });
    await expect(desk.getByLabel('Операционная ночь')).toHaveValue(futureNight);
    await desk.getByRole('button', { name: 'Вернуться к форме' }).click();
    await expect(bookingForm.getByLabel('Имя гостя')).toHaveValue('Черновик на будущую ночь');
    await bookingForm.getByRole('button', { name: 'Закрыть форму' }).click();
    await expect(desk.getByLabel('Операционная ночь')).toHaveValue(futureNight);
    await newReservation('Стол 4', 'На будущую ночь');
    const futureDesk = await api(request, floor, operations + '/nights/' + futureNight);
    const futureBooking = futureDesk.bookings.find((item: { guestName: string }) => item.guestName === 'На будущую ночь');
    expect(futureBooking.bookingDepositMinor).toBe('5000000');
    const arrival = new Date(futureBooking.arrivalBy);
    expect(date.format(arrival)).toBe(afterMidnightDate);
    expect(time.format(arrival)).toBe('00:30');
    await nav.getByRole('button', { name: 'Смена' }).click();
    await expect(desk.getByLabel('Операционная ночь')).toHaveValue(futureNight);
    await expect(desk.getByRole('button', { name: 'Посадить гостей', exact: true })).toHaveCount(0);
    await desk.getByLabel('Операционная ночь').selectOption('');
    await expect(desk.getByRole('button', { name: 'Посадить гостей', exact: true })).toBeEnabled();
    let releaseForegroundRead!: () => void;
    const foregroundPending = new Promise<void>((resolve) => { releaseForegroundRead = resolve; });
    await page.route('**' + operations, async (route) => {
      await foregroundPending;
      await route.continue();
    }, { times: 1 });
    const foregroundRead = page.waitForRequest((request) =>
      request.url().endsWith(operations) && request.method() === 'GET');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await foregroundRead;
    const seat = desk.getByRole('form', { name: 'Посадка гостей' });
    try {
      await expect(desk.getByText(/Проверяем доступ и состояние столов/)).toBeVisible();
      await desk.getByRole('button', { name: 'Посадить гостей', exact: true }).click();
      await desk.getByRole('button', { name: /^Без брони · / }).click();
      await desk.getByRole('button', { name: 'Стол 1', exact: true }).click();
      await expect(seat).toBeVisible();
    } finally {
      releaseForegroundRead();
    }
    await seat.getByLabel('Фактически получено').fill('15000');
    await seat.getByText('Распределить депозит', { exact: true }).click();
    await seat.getByLabel('Шары').fill('3000');
    await seat.getByRole('radio', { name: 'Комбинированная' }).check();
    await seat.getByLabel('Наличными', { exact: true }).fill('5000');
    await expect(seat.getByText(/12\s000,00/)).toBeVisible();
    const confirmSeat = seat.getByRole('button', { name: 'Посадить и записать оплату' });
    await expect(confirmSeat).toBeInViewport();
    const navigation = desk.getByRole('navigation', { name: 'Разделы рабочей ночи' });
    const assertAboveNavigation = async () => {
      const action = (await confirmSeat.boundingBox())!;
      await expect(navigation).toHaveCount(0);
      expect(action.height).toBeGreaterThanOrEqual(44);
      expect(action.y).toBeGreaterThanOrEqual(0);
      expect(action.y + action.height).toBeLessThanOrEqual(page.viewportSize()!.height);
      await expect(seat.getByRole('button', { name: 'Закрыть форму' })).toBeVisible();
    };
    await assertAboveNavigation();
    await shot(page, 'floor-seat.png');

    const reload = page.waitForResponse((response) =>
      response.url().endsWith(operations) && response.request().method() === 'GET');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    expect((await reload).ok()).toBe(true);
    await expect(seat.getByLabel('Фактически получено')).toHaveValue('15000');
    await page.setViewportSize({ width, height: 545 });
    await expect(navigation).toHaveCount(0);
    await expect(confirmSeat).toBeInViewport();
    await assertAboveNavigation();
    await expect(seat.getByLabel('Фактически получено')).toHaveValue('15000');
    await page.setViewportSize(mobile.viewport);
    const location = page.url();
    await page.evaluate(() => {
      const telegram = window as unknown as { Telegram: { WebView: { receiveEvent: (event: string) => void } } };
      window.setTimeout(() => telegram.Telegram.WebView.receiveEvent('back_button_pressed'), 0);
    });
    await desk.getByRole('button', { name: 'Вернуться к форме' }).click();
    await expect(page).toHaveURL(location);
    await expect(seat.getByLabel('Фактически получено')).toHaveValue('15000');

    await seat.getByRole('button', { name: 'Посадить и записать оплату' }).click();
    await expect(desk.getByText(/Записано .*наличными/i)).toBeVisible();
    const seatingCard = desk.getByRole('region', { name: 'Карточка стола' });
    await expect(navigation).toBeInViewport();
    await expect(seatingCard.getByRole('heading', { name: 'Стол 1', exact: true })).toBeVisible();
    await expect(seatingCard.getByText('Занят', { exact: true })).toBeVisible();
    await expect(seatingCard.getByRole('button', { name: 'К столам' })).toBeVisible();
    await shot(page, 'floor-seating-confirmed.png');
    let shift = await api(request, floor, operations);
    expect(shift.night.id).toBe(nightId);
    expect(shift.halls[0].tables[0].payments).toMatchObject([{ amountMinor: '1500000', method: 'MIXED', cashMinor: '500000', cardMinor: '1000000' }]);

    let attempts = 0;
    let firstKey: string | undefined;
    let sameKey = false;
    await page.route('**' + operations, async (route) => {
      if (route.request().method() !== 'POST') {
        await route.continue();
        return;
      }
      attempts++;
      const key = route.request().headers()['idempotency-key'];
      if (attempts === 1) {
        firstKey = key;
        const real = await route.fetch();
        expect(real.ok()).toBe(true);
        await route.abort();
      } else {
        sameKey = Boolean(key && key === firstKey);
        await route.continue();
      }
    });
    await seatingCard.getByRole('button', { name: 'Внести доплату · Стол 1' }).click();
    const topUp = desk.getByRole('form', { name: 'Доплата по посадке' });
    await expect(topUp.getByRole('radio', { name: 'Наличные' })).not.toBeChecked();
    await topUp.getByLabel('Фактически получено').fill('500');
    await topUp.getByRole('radio', { name: 'Карта' }).check();
    await topUp.getByRole('button', { name: 'Записать доплату' }).click();
    await expect(desk.getByText(/Неизвестно, сохранена ли исходная запись/)).toBeVisible();
    await open(page, floor, '/app?mode=client&screen=club&resource=' + club.id);
    await openShift();
    await desk.getByRole('button', { name: 'Проверить исходную запись' }).click();
    await expect(desk.getByText(/Записано .*Карта/)).toBeVisible();
    expect(attempts).toBe(2);
    expect(sameKey).toBe(true);
    await page.unroute('**' + operations);
    shift = await api(request, floor, operations);
    expect(shift.halls[0].tables[0].payments).toMatchObject([
      { amountMinor: '1500000', method: 'MIXED', cashMinor: '500000', cardMinor: '1000000' },
      { amountMinor: '50000', method: 'CARD' },
    ]);

    const seated = desk.getByRole('region', { name: 'Карточка посадки' });
    await expect(seated).toBeVisible();
    await seated.getByRole('button', { name: /Исправить поступление 15\s000/ }).click();
    await seated.getByLabel('Фактически получено, ₽').fill('30000');
    await seated.getByLabel('Причина исправления').fill('Сверено с чеком');
    const submitCorrection = seated.getByRole('button', { name: 'Подтвердить исправление' });
    await submitCorrection.scrollIntoViewIfNeeded();
    const submitBounds = (await submitCorrection.boundingBox())!;
    expect(submitBounds.height).toBeGreaterThanOrEqual(44);
    expect(submitBounds.y + submitBounds.height).toBeLessThanOrEqual((await navigation.boundingBox())!.y);
    const reason = seated.getByLabel('Причина исправления');
    const actions = seated.locator('.night-seating-submit');
    await expect(actions).toHaveCSS('position', 'static');
    await expect(reason).toBeFocused();
    await expect(reason).toHaveCSS('outline-style', 'solid');
    await shot(page, 'floor-payment-correction.png', false, submitCorrection);
    await submitCorrection.click();
    await expect(desk.getByText(/исправление записано/)).toBeVisible();
    shift = await api(request, floor, operations);
    expect(shift.halls[0].tables[0].payments).toMatchObject([
      { amountMinor: '3000000', method: 'MIXED', cashMinor: '500000', cardMinor: '2500000' },
      { amountMinor: '50000', method: 'CARD' },
    ]);

    await desk.getByRole('button', { name: 'Финансы', exact: true }).click();
    await expect(desk.getByRole('heading', { name: 'Поступления по столам' })).toBeVisible();
    await shot(page, 'floor-finance.png');
    await open(page, floor, '/app?mode=cabinet');
    await openShift();
    await telegramTheme(page, 'dark');
    await desk.getByRole('button', { name: 'Столы', exact: true }).click();
    const tiles = desk.locator('.night-grid-tile');
    await expect(tiles).toHaveCount(30);
    await expect(desk.getByText(/^Мест:/)).toHaveCount(0);
    await shot(page, 'floor-tables.png');
    await shot(page, 'floor-tables-bottom.png', true);
    await desk.getByRole('combobox', { name: 'Зал', exact: true }).selectOption({ label: 'Терраса' });
    await expect(tiles).toHaveCount(6);
    await shot(page, 'floor-hall.png');
    await desk.getByRole('combobox', { name: 'Зал', exact: true }).selectOption('');
    await desk.getByLabel('Другие статусы столов').selectOption('seated');
    await expect(tiles).toHaveCount(11);
    await desk.getByRole('button', { name: 'Все', exact: true }).click();
    const workingPlan = '**' + operations + '/halls/' + main.id + '/plan/**';
    let finishPlanRequest!: () => void;
    const firstPlanRequest = new Promise<void>((resolve) => { finishPlanRequest = resolve; });
    await page.route(workingPlan, async (route) => {
      await firstPlanRequest;
      await route.abort();
    }, { times: 1 });
    await desk.getByRole('button', { name: 'Схема' }).click();
    try {
      await expect(desk.getByText('Загружаем план зала…')).toBeVisible();
    } finally {
      finishPlanRequest();
    }
    await expect(desk.getByText('Не удалось загрузить сохранённый план.')).toBeVisible();
    await expect(desk.locator('.night-grid-tile')).toHaveCount(30);
    await desk.getByRole('button', { name: 'Загрузить повторно' }).click();
    const plan = desk.getByLabel('Схема · Основной зал');
    const image = plan.getByAltText('План зала');
    await expect(image).toBeVisible();
    await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(520);
    const marker = plan.getByTestId('table-marker-' + destination.id);
    const markerPosition = () => marker.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      const image = element.parentElement!.querySelector('img')!;
      const stage = image.getBoundingClientRect();
      const scale = Math.min(stage.width / image.naturalWidth, stage.height / image.naturalHeight);
      const pictureWidth = image.naturalWidth * scale;
      const pictureHeight = image.naturalHeight * scale;
      return {
        x: (bounds.x + bounds.width / 2 - stage.x - (stage.width - pictureWidth) / 2) / pictureWidth,
        y: (bounds.y + bounds.height / 2 - stage.y - (stage.height - pictureHeight) / 2) / pictureHeight,
      };
    });
    const checkMarker = () => expect.poll(async () => {
      const position = await markerPosition();
      return Math.max(Math.abs(position.x - 0.7), Math.abs(position.y - 0.65));
    }).toBeLessThan(0.015);
    await checkMarker();
    await shot(page, 'floor-plan.png');
    await plan.getByRole('button', { name: 'Увеличить схему' }).click();
    await expect(plan.getByText('150%')).toBeVisible();
    await checkMarker();
    await desk.getByRole('combobox', { name: 'Зал', exact: true }).selectOption({ label: 'Терраса' });
    await expect(desk.getByText(/План зала не загружен/)).toBeVisible();
    await desk.getByRole('combobox', { name: 'Зал', exact: true }).selectOption('');
    await desk.getByRole('button', { name: 'Сетка' }).click();
    await desk.getByRole('button', { name: 'Стол 1', exact: true }).click();
    await expect(desk.getByRole('region', { name: 'Карточка стола' })).toHaveCount(1);
    await expect(tiles).toHaveCount(0);
    await desk.getByRole('button', { name: 'Освободить · Стол 1' }).click();
    await desk.getByRole('button', { name: 'Освободить стол', exact: true }).click();
    await expect(desk.getByText('Стол 1 · стол освобождён')).toBeVisible();
    await expect(desk.getByRole('button', { name: 'Стол 1', exact: true })).toHaveAccessibleDescription('Свободен До 6 чел.');
    const released = await api(request, floor, operations);
    expect(released.halls[0].tables[0].sessionId).toBeNull();
    expect(released.halls[0].tables[0].lastSessionId).toBe(shift.halls[0].tables[0].sessionId);
    await api(request, floor, operations, {
      nightId, tableId: table.id, action: 'create_booking', guestName: 'Алексей', guests: 4, bookingDepositMinor: '0',
      arrivalBy: new Date(Date.now() + 3600_000).toISOString(),
    });
    await open(page, floor, '/app?mode=cabinet');
    await openShift();
    await telegramTheme(page, 'dark');
    await expect(desk.getByRole('button', { name: 'Посадить гостей', exact: true })).toBeVisible();
    expect(await page.evaluate(() => (window as Window & { sawClubList?: boolean }).sawClubList)).toBe(false);
    await nav.getByRole('button', { name: 'Брони' }).click();
    await desk.getByRole('searchbox', { name: 'Поиск брони' }).fill('Алексей');
    await expect(desk.getByRole('button', { name: /Алексей/ })).toBeVisible();
    const checkBookingStatus = async (label: 'Подтверждена' | 'Отменена', part: 'list' | 'card') => {
      const area = part === 'list' ? desk.getByRole('button', { name: /Алексей/ }) :
        desk.getByRole('region', { name: 'Карточка брони' });
      const badge = area.getByText(label, { exact: true });
      await expect(badge).toBeVisible();
      const confirmed = label === 'Подтверждена';
      for (const scheme of ['light', 'dark'] as const) {
        await telegramTheme(page, scheme);
        const rgb = await badge.evaluate((node) => getComputedStyle(node).color.match(/\d+/g)!.map(Number));
        expect(confirmed ? rgb[1] : rgb[0]).toBeGreaterThan(Math.max(rgb[2], confirmed ? rgb[0] : rgb[1]));
        expect(await contrast(badge)).toBeGreaterThanOrEqual(4.5);
        await shot(page, `floor-${confirmed ? 'confirmed' : 'cancelled'}-${part}-${scheme}.png`, false, badge);
      }
    };
    await checkBookingStatus('Подтверждена', 'list');
    await shot(page, 'floor-shift.png');
    await desk.getByRole('button', { name: /Алексей/ }).click();
    await checkBookingStatus('Подтверждена', 'card');
    await expect(desk.getByRole('button', { name: 'Посадить по брони' })).toBeVisible();
    const bookingCard = desk.getByRole('region', { name: 'Карточка брони' });
    const moveBox = (await bookingCard.getByRole('button', { name: 'Перенести бронь' }).boundingBox())!;
    const cancelBox = (await bookingCard.getByRole('button', { name: 'Отменить бронь' }).boundingBox())!;
    expect(moveBox.y).toBe(cancelBox.y);
    expect(Math.min(moveBox.height, cancelBox.height)).toBeGreaterThanOrEqual(44);
    await shot(page, 'floor-booking.png');
    await desk.getByRole('button', { name: 'Перенести бронь', exact: true }).click();
    const move = desk.getByRole('form', { name: 'Перенести бронь' });
    await move.getByLabel('Новый стол').selectOption(destination.id);
    await move.getByRole('button', { name: 'Перенести бронь' }).click();
    const reseat = desk.getByRole('button', { name: 'Посадить других гостей' });
    await expect(reseat).toBeVisible();
    await reseat.click();
    await expect(seat.getByRole('button', { name: 'Закрыть форму' })).toBeVisible();
    await seat.getByRole('button', { name: 'Закрыть форму' }).click();
    await expect(seat).toBeHidden();
    await expect(desk).toBeVisible();
    await expect(navigation).toBeInViewport();
    await navigation.getByRole('button', { name: 'Брони', exact: true }).click();
    await desk.getByRole('searchbox', { name: 'Поиск брони' }).fill('Алексей');
    await desk.getByRole('button', { name: /Алексей/ }).click();
    await desk.getByRole('button', { name: 'Отменить бронь', exact: true }).click();
    const cancel = desk.getByRole('form', { name: 'Отменить бронь' });
    await cancel.getByLabel('Причина отмены').selectOption('Не придёт');
    await cancel.getByRole('button', { name: 'Отменить бронь' }).click();
    await expect(reseat).toBeVisible();
    await reseat.click();
    await expect(seat.getByText('Стол 2', { exact: false })).toBeVisible();

    await seat.getByRole('button', { name: 'Закрыть форму' }).click();
    await expect(seat).toBeHidden();
    await expect(desk).toBeVisible();
    await expect(navigation).toBeInViewport();
    await navigation.getByRole('button', { name: 'Брони', exact: true }).click();
    await desk.getByRole('searchbox', { name: 'Поиск брони' }).fill('Алексей');
    await checkBookingStatus('Отменена', 'list');
    await desk.getByRole('button', { name: /Алексей/ }).click();
    await checkBookingStatus('Отменена', 'card');
    await desk.getByRole('region', { name: 'Карточка брони' }).getByRole('button', { name: 'Назад' }).click();
    const managementPage = await browser.newPage(mobile);
    try {
      await open(managementPage, clubManager, '/app?mode=cabinet');
      const managerDesk = managementPage.getByRole('region', { name: 'Рабочая ночь' });
      await expect(managerDesk.getByRole('heading', { name: club.name, exact: true })).toBeVisible();
      await telegramTheme(managementPage, 'dark');
      await expect(managementPage.getByRole('heading', { name: 'Мои заведения' })).toHaveCount(0);
      await managerDesk.getByRole('button', { name: 'Управление клубом' }).click();
      await expect(managementPage.getByRole('heading', { name: 'Управление клубом' })).toBeVisible();
      await expect(managementPage.getByRole('button', { name: 'Расписание' })).toBeVisible();
      await expect(managementPage.getByRole('button', { name: 'Команда' })).toBeVisible();
      const settings = managementPage.getByText('Настройки заведения', { exact: true });
      await expect(settings).toBeVisible();
      await settings.click();
      await expect(managementPage.getByRole('button', {name: 'Правила бронирования'})).toBeVisible();
      await settings.click();
      await shot(managementPage, 'floor-management.png');
      await managementPage.getByRole('button', { name: /^Условия столов/ }).click();
      await expect(managementPage.getByRole('heading', { name: 'Условия столов' })).toBeVisible();
      const table = managementPage.getByRole('button', { name: /^Стол 1 / });
      await expect(table).toContainText('Гостевой максимум');
      await shot(managementPage, 'floor-table-conditions.png');
      await telegramTheme(managementPage, 'light');
      await shot(managementPage, 'floor-table-conditions-light.png');
      await managementPage.getByRole('button', { name: 'Условия на отдельную ночь' }).click();
      await expect(managementPage.getByLabel('Ночь', { exact: true })).not.toHaveValue('');
      await expect(table).toBeVisible();
      await table.click();
      await expect(managementPage.getByRole('heading', { name: 'Условия на отдельную ночь' })).toBeVisible();
      await expect(managementPage.getByText('Как в настройках стола', { exact: true })).toBeVisible();
      await managementPage.getByRole('button', { name: 'К столам', exact: true }).click();
      await managementPage.getByRole('button', { name: 'Назад', exact: true }).click();
      await table.click();
      await expect(managementPage.getByRole('heading', { name: 'Настройки стола' })).toBeVisible();
      const editor = managementPage.locator('.tds-screen');
      await expect(editor).toHaveCSS('color-scheme', 'light');
      await shot(managementPage, 'floor-table-edit-light.png');
      await telegramTheme(managementPage, 'dark');
      await expect(editor).toHaveCSS('color-scheme', 'dark');
      await shot(managementPage, 'floor-table-edit.png');
      const deposit = managementPage.getByLabel('Фиксированный депозит, ₽');
      await expect(deposit).toBeVisible();
      const previousDeposit = await deposit.inputValue();
      expect(previousDeposit).toBe('0');
      await deposit.focus();
      await expect(deposit).toHaveValue('');
      await managementPage.getByRole('heading', { name: 'Настройки стола' }).click();
      await expect(deposit).toHaveValue('0');
      await managementPage.setViewportSize({ width, height: 430 });
      await deposit.focus();
      await deposit.scrollIntoViewIfNeeded();
      await deposit.fill('34567,89');
      await expect(deposit).toHaveValue('34567,89');
      await shot(managementPage, 'floor-money-input.png', false, deposit);
      await deposit.fill(previousDeposit);
      const save = managementPage.getByRole('button', { name: 'Сохранить', exact: true });
      await save.scrollIntoViewIfNeeded();
      await expect(save).toBeInViewport({ ratio: 1 });
      await managementPage.setViewportSize({ width, height: mobile.viewport.height });
      await managementPage.getByRole('button', { name: 'К столам', exact: true }).click();
      await managementPage.getByRole('button', { name: 'Назад', exact: true }).click();
      await expect(managementPage.getByRole('heading', { name: 'Управление клубом' })).toBeVisible();
      await telegramTheme(managementPage, 'light');
      await shot(managementPage, 'floor-management-light.png');
      expect(await managementPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await managementPage.getByRole('button', { name: 'Показатели' }).click();
      await expect(managementPage.getByRole('heading', { name: 'Операционные данные' })).toBeVisible();
      await expect(managementPage.getByRole('heading', { name: 'Финансовые итоги' })).toHaveCount(0);
    } finally {
      await managementPage.close();
    }
    const secondClub = await api(request, owner, '/api/client/clients/' + issued.clientId + '/clubs', {
      venueName: 'Другой клуб с длинным названием для проверки переноса ' + suffix, countryCode: 'RU', cityId: '524901', address: 'Второй синтетический адрес',
    });
    const secondRoster = '/api/client/clubs/' + secondClub.id + '/managers';
    const secondTeam = await api(request, owner, secondRoster);
    const secondInvite = await api(request, owner, secondRoster, {
      action: 'invite', expectedVersion: secondTeam.version, recipientLabel: 'Другой кабинет', role: 'CLUB_MANAGER',
    });
    const secondPreview = await api(request, floor, '/api/client/manager-invitations/resolve', { token: secondInvite.token });
    await api(request, floor, '/api/client/manager-invitations/' + secondPreview.id + '/claim', {
      token: secondInvite.token, expectedVersion: secondPreview.version,
    });
    await open(page, floor, '/app?mode=cabinet');
    await expect(page.getByRole('heading', { name: 'Мои заведения' })).toBeVisible();
    await page.getByRole('button', { name: club.name, exact: true }).click();
    await openShift();
    await desk.getByRole('button', { name: 'Меню кабинета' }).click();
    await desk.getByRole('combobox', { name: 'Клуб', exact: true }).selectOption(secondClub.id);
    await expect(desk.getByRole('heading', { name: secondClub.name, exact: true })).toBeVisible();
    await desk.getByRole('button', { name: 'Управление клубом' }).click();
    await expect(page.getByRole('heading', { name: 'Управление клубом' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Показатели' })).toBeVisible();
    await shot(page, 'floor-management-no-night.png');
    await page.getByRole('button', { name: /^К работе/ }).click();
    await desk.getByRole('combobox', { name: 'Клуб', exact: true }).selectOption(club.id);
    await openShift();
    await expect(desk.getByRole('heading', { name: club.name, exact: true })).toBeVisible();

    const latestSecondTeam = await api(request, owner, secondRoster);
    const secondAssignment = latestSecondTeam.assignments.find((entry: { role: string }) => entry.role === 'CLUB_MANAGER');
    expect(secondAssignment).toBeDefined();
    await api(request, owner, secondRoster, {
      action: 'revoke_assignment', expectedVersion: latestSecondTeam.version, confirmed: true,
      assignmentId: secondAssignment.id, expectedAssignmentVersion: secondAssignment.version,
      reason: 'Проверка завершена',
    });
    // After another party takes the same table, history still addresses the original seating.
    const originalSession = released.halls[0].tables[0].lastSessionId;
    await api(request, floor, operations, {
      action: 'seat', nightId, tableId: table.id, mode: 'CLUB', expectedLastSessionId: originalSession,
    });
    // Client shifts reject the legacy fixture closer. Exercise the current scoped finance API.
    const finance = await identity(request, 'staff');
    const financeInvite = await invite(clubManager, 'FINANCE_MANAGER');
    const financePreview = await api(request, finance, '/api/client/manager-invitations/resolve', {
      token: financeInvite.token,
    });
    await api(request, finance, '/api/client/manager-invitations/' + financePreview.id + '/claim', {
      token: financeInvite.token, expectedVersion: financePreview.version,
    });
    const financePath = clubApi + '/finance/shifts';
    const report = await api(request, finance, financePath + '/' + nightId);
    expect(report.status).toBe('DRAFT');
    const counts = (fields: { id: string; editable: boolean }[], zero: number | string) =>
      Object.fromEntries(fields.filter((item) => item.editable).map(({ id }) => [id, zero]));
    await api(request, finance, financePath, {
      action: 'submit', nightId, revision: report.revision,
      people: { women: 0, men: 0, rejected: 0 },
      bracelets: counts(report.bracelets, 0), articles: counts(report.articles, '0'),
    });
    const submitted = await api(request, finance, financePath + '/' + nightId);
    expect(submitted.closeProblems).toEqual([]);
    const closed = await api(request, finance, financePath, {
      action: 'close', nightId, revision: submitted.revision, confirmed: true,
    });
    expect(closed.status).toBe('CLOSED');
    const team = await api(request, clubManager, roster);
    const floorAssignment = team.assignments.find((entry: { role: string }) => entry.role === 'FLOOR_MANAGER');
    expect(floorAssignment).toBeDefined();
    await open(page, floor, '/app?mode=client&screen=club&resource=' + club.id + '&night=' + nightId);
    await openShift();
    await desk.getByRole('button', { name: 'Финансы', exact: true }).click();
    const history = desk.getByRole('region', { name: 'История посадок' });
    await history.getByLabel('Посадка').selectOption(originalSession);
    await expect(history.getByText(/нужен отдельный допуск/)).toBeVisible();
    const ownerPage = await browser.newPage(mobile);
    try {
      await open(ownerPage, owner, '/app?mode=client&screen=closed-correction-access&resource=' + club.id);
      const accessPath = operations + '/closed-correction-access';
      const grants = (await api(request, owner, accessPath)).assignments;
      const index = grants.findIndex((entry: { id: string }) => entry.id === floorAssignment.id);
      expect(index).toBeGreaterThanOrEqual(0);
      ownerPage.on('dialog', (dialog) => dialog.accept());
      const grant = ownerPage.getByRole('button', { name: 'Выдать доступ', exact: true }).nth(index);
      await grant.click();
      await expect(ownerPage.getByText('Может исправлять поступления закрытой смены.')).toHaveCount(1);
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await history.getByRole('button', { name: /Исправить поступление 30\s000/ }).click();
      await history.getByLabel('Фактически получено, ₽').fill('27500');
      await history.getByLabel('Причина исправления').fill('Закрытую смену сверили с выпиской');
      await history.getByRole('button', { name: 'Подтвердить исправление' }).click();
      await expect(history.getByRole('button', { name: /Исправить поступление 27\s500/ })).toBeVisible();
      const closed = (await api(request, floor, operations + '/nights/' + nightId)).closedDeposits;
      expect(closed.original.amountMinor).toBe('3050000');
      expect(closed.current.amountMinor).toBe('2800000');
      await ownerPage.getByRole('button', { name: 'Отозвать доступ', exact: true }).click();
      await expect(ownerPage.getByRole('button', { name: 'Отозвать доступ', exact: true })).toHaveCount(0);
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect(history.getByText(/нужен отдельный допуск/)).toBeVisible();
    } finally {
      await ownerPage.close();
    }
    await api(request, clubManager, roster, {
      action: 'revoke_assignment', expectedVersion: team.version, confirmed: true,
      assignmentId: floorAssignment.id, expectedAssignmentVersion: floorAssignment.version,
      reason: 'Смена завершена',
    });
    expect((await request.get(operations, { headers })).status()).toBe(404);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(desk).toHaveCount(0);

  } catch (error) {
    await page.screenshot({ path: test.info().outputPath('workspace-failure.png'), timeout: 2000 }).catch(() => undefined);
    throw error;
  } finally {
    await page.close();
  }
});

test('working roles keep booking and seating in the selected club after Telegram resumes', async ({
  page, request, browser, baseURL,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: test.info().project.name === 'webkit' ? 320 : 390, height: 844 });
  const platform = await identity(request, 'owner');
  const business = await identity(request, 'recipient');
  const manager = await identity(request, 'foreign');
  const floor = await identity(request, 'second-manager');
  const promoter = await identity(request, 'staff');
  const issued = await api(request, platform, '/api/platform/onboarding/invitations', {
    clientName: 'Рабочий путь ' + randomUUID().slice(0, 6), recipientLabel: 'Владелец', allowedClubs: 1,
  });
  await api(request, business, '/api/client/invitations/' + issued.id + '/claim', {
    token: issued.token, expectedVersion: issued.version,
  });
  const org = '/api/platform/onboarding/clients/' + issued.clientId;
  const owner = (await api(request, platform, org)).members.find(
    (member: { telegramUserId: string }) => member.telegramUserId === '998102',
  );
  await api(request, platform, org + '/members/' + owner.userId + '/business-owner', {
    expectedVersion: owner.version,
  });
  const club = await api(request, business, '/api/client/clients/' + issued.clientId + '/clubs', {
    venueName: 'Проверка рабочего входа', countryCode: 'RU', cityId: '524901', address: 'Тестовый адрес',
  });
  const root = '/api/client/clubs/' + club.id;
  const roster = root + '/managers';
  for (const [issuer, recipient, role] of [
    [business, manager, 'CLUB_MANAGER'], [manager, floor, 'FLOOR_MANAGER'], [manager, promoter, 'PROMOTER'],
  ]) {
    const current = await api(request, issuer, roster);
    const invitation = await api(request, issuer, roster, {
      action: 'invite', expectedVersion: current.version, recipientLabel: 'Сотрудник', role,
    });
    const preview = await api(request, recipient, '/api/client/manager-invitations/resolve', { token: invitation.token });
    await api(request, recipient, '/api/client/manager-invitations/' + preview.id + '/claim', {
      token: invitation.token, expectedVersion: preview.version,
    });
  }
  let hall = (await api(request, manager, root + '/halls', { name: 'Главный зал' })).halls[0];
  for (const number of [1, 2]) {
    hall = (await api(request, manager, root + '/halls/' + hall.id + '/tables', {
      label: 'Стол ' + number, tableNumber: number, capacity: 4, expectedVersion: hall.layoutRevision,
    })).halls[0];
  }
  const calendar = await api(request, manager, root + '/calendar');
  const start = new Date(Date.now() - 5 * 60_000);
  const end = new Date(start.getTime() + 6 * 3600_000);
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: calendar.timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: calendar.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const scheduled = await api(request, manager, root + '/calendar', {
    expectedVersion: calendar.version, timezone: calendar.timezone, weekly: [], holidays: [],
    exceptions: [{ date: date.format(start), mode: 'open', open: time.format(start), close: time.format(end),
      nextDay: date.format(start) !== date.format(end) }],
  }, 'PATCH');
  const nightId = scheduled.nights.find((night: { businessDate: string }) => night.businessDate === date.format(start)).nightId;
  await api(request, floor, root + '/operations', {
    action: 'create_booking', nightId, tableId: hall.tables[0].id, guestName: 'Гость проверки',
    guests: 2, bookingDepositMinor: '0', arrivalBy: new Date(Date.now() + 10 * 60_000).toISOString(),
  });

  const nativeBack = () => page.evaluate(() => {
    const telegram = window as unknown as { Telegram: { WebView: { receiveEvent: (name: string) => void } } };
    telegram.Telegram.WebView.receiveEvent('back_button_pressed');
  });
  for (const credential of [manager, floor]) {
    await open(page, credential, '/app?mode=cabinet&screen=club&resource=' + club.id + '&night=' + nightId);
    if (credential === floor) await page.getByRole('button', { name: 'Смена', exact: true }).click();
    const desk = page.getByRole('region', { name: 'Рабочая ночь' });
    const newBooking = desk.getByRole('button', { name: 'Новая бронь', exact: true });
    const actions = desk.getByRole('button', { name: 'Действия', exact: true });
    if (credential === manager) {
      await expect(actions).toBeVisible();
      await expect(newBooking).toHaveCount(0);
      await actions.click();
    } else await expect(actions).toHaveCount(0);
    await expect(newBooking).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(desk.getByRole('heading',{name:club.name,exact:true})).toBeVisible();
    await expect(page).toHaveURL(new RegExp('night=' + nightId));
    await desk.getByRole('button', { name: 'Брони', exact: true }).click();
    await desk.getByRole('button', { name: /Гость проверки/ }).click();
    const card = desk.getByRole('region', { name: 'Карточка брони' });
    await expect(card.getByText('Ожидание до')).toBeVisible();
    await expect(card.getByText('Депозит по брони')).toBeVisible();
    await nativeBack();
    await expect(card).toBeHidden();
    await desk.getByRole('button', { name: 'Смена', exact: true }).click();
    if (credential === manager) await actions.click();
    await newBooking.click();
    await expect(desk.getByText('Новая бронь · выберите свободный стол')).toBeVisible();
    await nativeBack();
    if (credential === manager) await actions.click();
    await desk.getByRole('button', { name: 'Посадить гостей', exact: true }).click();
    if (credential === manager) {
      await expect(desk.getByRole('button', { name: 'По брони · 1', exact: true })).toHaveAttribute('aria-pressed','true');
      await desk.getByRole('button', { name: /Гость проверки/ }).click();
      const seating = desk.getByRole('form', {name:'Посадка гостей'});
      await expect(seating).toContainText('По брони · Гость проверки');
      await seating.getByRole('button',{name:'Закрыть форму'}).click();
      await desk.getByRole('button',{name:/^Без брони · /}).click();
      await expect(desk.getByRole('button',{ name:'Стол 2', exact:true })).toBeEnabled();
    } else {
      await expect(desk.getByRole('button', { name: 'По брони · 1', exact: true })).toBeVisible();
      await desk.getByRole('button', { name: /^Без брони · / }).click();
    }
    await expect(desk.getByRole('heading',{name:club.name,exact:true})).toBeVisible();
    if (credential !== floor) continue;

    await nativeBack();
    await newBooking.click();
    await desk.getByRole('button', { name: 'Стол 2', exact: true }).click();
    const form = desk.getByRole('form', { name: 'Создать бронь' });
    await expect(form.getByLabel('Плановое число гостей')).toHaveValue('');
    await expect(form.getByLabel('Плановое число гостей')).not.toHaveAttribute('required');
    await expect(form.getByLabel('Ожидаемый приход', { exact: false })).toHaveValue('');
    const photo = (name: string) => form.screenshot({
      path: process.env.CLB_BOOKING_ACCEPTANCE_SCREENSHOTS
        ? join(process.env.CLB_BOOKING_ACCEPTANCE_SCREENSHOTS, test.info().project.name + '-' + name)
        : test.info().outputPath(name),
    });
    await photo('booking-required.png');
    await form.getByLabel('Источник бронирования').selectOption('PROMOTER');
    const picker = form.getByRole('combobox', { name: /^Промоутер/ });
    await expect(picker.locator('option')).toHaveCount(2);
    await picker.selectOption({ index: 1 });
    await form.getByLabel('Имя гостя').fill('Бронь через промоутера');
    const viewport = page.viewportSize()!;
    const captureDirectory = process.env.CLB_BOOKING_ACCEPTANCE_SCREENSHOTS;
    if (captureDirectory) await page.screenshot({
      path: join(captureDirectory, test.info().project.name + '-create-form.png'),
    });
    const phoneDetails = form.getByText('Телефон и комментарий (по желанию)');
    await phoneDetails.click();
    const phone = form.getByLabel('Телефон для брони (по желанию)');
    await phone.fill('+79990000000');
    await page.setViewportSize({ width: viewport.width, height: 320 });
    await expect(phone).toBeInViewport({ ratio: 1 });
    await expect(phone).toBeFocused();
    await expect(desk.getByRole('navigation', { name: 'Разделы рабочей ночи' })).toHaveCount(0);
    await expect(desk.getByRole('button', { name: 'Меню кабинета' })).toHaveCount(0);
    await expect(form.getByLabel('Плановое число гостей')).toHaveAttribute('inputmode', 'numeric');
    const action = form.getByRole('button', { name: 'Создать бронь', exact: true });
    if (captureDirectory) await page.screenshot({
      path: join(captureDirectory, test.info().project.name + '-create-compact.png'),
    });
    await page.setViewportSize(viewport);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(phone).toHaveValue('+79990000000');
    await expect(form.getByLabel('Имя гостя')).toHaveValue('Бронь через промоутера');
    await action.click();
    await expect(desk.getByText(/бронь создана/)).toBeVisible();
    const records = (await api(request, floor, root + '/operations')).bookings;
    expect(records.find((item: { guestName: string }) => item.guestName === 'Бронь через промоутера'))
      .toMatchObject({ guests: null, arrivalBy: null, source: 'PROMOTER', bookingDepositMinor: '0' });

    const bookingsTab = desk.getByRole('button', { name: 'Брони', exact: true });
    await expect(bookingsTab).toBeVisible();
    await bookingsTab.click();
    const bookingCard = desk.getByRole('region', { name: 'Карточка брони' });
    if (!await bookingCard.isVisible()) await desk.getByRole('button', { name: /Бронь через промоутера/ }).click();
    await bookingCard.getByRole('button', { name: 'Изменить бронь' }).click();
    const edit = desk.getByRole('form', { name: 'Изменить бронь' });
    const party = edit.getByLabel('Плановое число гостей');
    if (captureDirectory) await page.screenshot({
      path: join(captureDirectory, test.info().project.name + '-edit-form.png'),
    });
    await party.fill('3');
    await page.setViewportSize({ width: viewport.width, height: 340 });
    await expect(party).toBeInViewport({ ratio: 1 });
    await expect(edit.getByLabel('Имя гостя')).toHaveValue('Бронь через промоутера');
    if (captureDirectory) await page.screenshot({
      path: join(captureDirectory, test.info().project.name + '-edit-compact.png'),
    });
    await edit.getByRole('button', { name: 'Изменить бронь' }).click();
    await expect(edit).toHaveCount(0);
    await page.setViewportSize(viewport);
  }
  // Use the same PostgreSQL-backed night for the guest and the working role.
  expect((await request.post('/fixture/publish/' + club.id)).status()).toBe(204);
  const guestCredential = await identity(request, 'guest');
  const programme = await browser.newPage({ baseURL, ignoreHTTPSErrors: baseURL?.startsWith('https://127.0.0.1:') });
  const guest = await browser.newPage({ baseURL, ignoreHTTPSErrors: baseURL?.startsWith('https://127.0.0.1:') });
  programme.setDefaultTimeout(10_000);
  guest.setDefaultTimeout(10_000);
  page.setDefaultTimeout(10_000);
  try {
    await open(programme, promoter, '/app?mode=client&screen=club&resource=' + club.id);
    await expect(programme.getByRole('button', { name: 'Брони клуба' })).toHaveCount(0);
    const readInvites = programme.waitForResponse(response =>
      new URL(response.url()).pathname === '/api/guest-cabinet-invitations/staff/clubs/' + club.id);
    await programme.getByRole('button', { name: 'Приглашения', exact: true }).click();
    const invited = await readInvites;
    expect(new URL(invited.url()).search).toBe('?scope=promoter');
    expect(invited.status(), invited.ok() ? undefined : (await invited.json()).code).toBe(200);
    await expect(programme.getByRole('heading', { name: 'Приглашения', exact: true })).toBeVisible();
    await expect(programme.getByRole('heading', { name: 'Новое приглашение', exact: true })).toBeVisible();
    await expect(programme.getByText('От своего имени · вне гостевого списка')).toBeVisible();
    await expect(programme.getByText('Доставить в Telegram')).toHaveCount(0);
    await expect(programme.getByLabel('ФИО гостя', { exact: true })).toBeVisible();
    await programme.setViewportSize({ width: test.info().project.name === 'webkit' ? 390 : 320, height: 844 });
    await telegramTheme(programme, 'dark');
    await shot(programme, 'floor-palette-promoter-dark.png');
    await telegramTheme(programme, 'light');
    await shot(programme, 'floor-palette-promoter-light.png');
    await programme.getByRole('combobox', { name: 'Ночь', exact: true }).selectOption(nightId);
    await expect(programme.getByText(/^Событие · /)).toBeVisible();
    await programme.getByLabel('ФИО гостя', { exact: true }).fill('Гость по приглашению');
    await programme.getByRole('button', { name: 'Создать приглашение' }).click();
    const link = programme.getByLabel('Персональная ссылка');
    await expect(link).toHaveValue(/^https:\/\/t.me\//);
    const guestLaunch = await identity(request, 'guest', new URL(await link.inputValue()).searchParams.get('startapp')!);
    await open(guest, guestLaunch, '/app?mode=guest-cabinet');
    await guest.getByRole('button', { name: 'Принять приглашение' }).click();
    await guest.getByRole('button', { name: 'Показать QR для входа' }).click();
    await expect(guest.locator('canvas')).toBeVisible();

    // Release the test booking on table 2 before the guest claims it.
    const operations = root + '/operations';
    const booked = (await api(request, floor, operations)).bookings.find(
      (record: { guestName: string }) => record.guestName === 'Бронь через промоутера',
    );
    await api(request, floor, operations, {
      action: 'cancel_booking', nightId, tableId: hall.tables[1].id, bookingId: booked.id,
      expectedUpdatedAt: booked.updatedAt, reason: 'Освободили стол для гостевой проверки',
    });
    const currentHall = (await api(request, manager, root + '/layout')).halls[0];
    await api(request, manager, root + '/halls/' + hall.id + '/tables/' + hall.tables[1].id, {
      expectedVersion: currentHall.layoutRevision, capacity: 10, recommendedCapacity: 6, staffCapacity: 12,
      depositRule: { mode: 'FIXED', baseMinor: '4000000', includedGuests: null, extraMinor: '0' },
    }, 'PATCH');
    await guest.setViewportSize({ width: test.info().project.name === 'webkit' ? 320 : 390, height: 844 });
    await open(guest, guestCredential, '/app?mode=guest-cabinet&club=' + club.id);
    await guest.getByRole('button', { name: 'Выбрать стол', exact: true }).click();
    await guest.getByRole('button', { name: /Стол 2/ }).click();
    await expect(guest.getByText(/На оформление осталось/)).toBeVisible();
    await open(page, floor, '/app?mode=cabinet&screen=club&resource=' + club.id + '&night=' + nightId);
    await page.getByRole('button', { name: 'Смена', exact: true }).click();
    const desk = page.getByRole('region', { name: 'Рабочая ночь' });
    await desk.getByRole('button', { name: 'Столы', exact: true }).click();
    await expect(desk.getByRole('button', { name: 'Стол 2', exact: true })).toHaveAccessibleDescription('Оформляется');
    await telegramTheme(page, 'dark');
    await shot(page, 'floor-palette-staff-dark.png');
    await telegramTheme(page, 'light');
    await shot(page, 'floor-palette-staff-light.png');

    const guestCount = guest.getByLabel('Гостей', { exact: true });
    await guestCount.fill('11');
    await expect(guest.getByRole('button', { name: 'Выбрать другой стол' })).toBeVisible();
    await expect(guest.getByRole('button', { name: 'Подтвердить бронь' })).toBeDisabled();
    await guestCount.fill('10');
    await expect(guest.getByText(/Для комфортной посадки рекомендуем до 6 гостей/)).toBeVisible();
    await expect(guest.getByText(/40\s000/).first()).toBeVisible();
    await guest.getByLabel('Время приезда').fill(time.format(new Date(Date.now() + 10 * 60_000)));
    const guestSurface = guest.locator('.gc-shell');
    const confirm = guest.getByRole('button', { name: 'Подтвердить бронь' });
    const guestViewport = guest.viewportSize()!;
    const nav = guest.locator('.gc-nav');
    await guest.evaluate(() => {
      document.documentElement.style.setProperty('--tg-content-safe-area-inset-bottom', '16px');
    });
    await guest.setViewportSize({ ...guestViewport, height: 430 });
    // Finish the keyboard resize and focus adjustment before the user's scroll.
    await expect(guestSurface).toHaveAttribute('data-keyboard', 'true');
    await expect(nav).toBeHidden();
    await expect(guest.getByLabel('Время приезда')).toBeInViewport({ ratio: 1 });
    await guest.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => {
      window.scrollTo(0, document.documentElement.scrollHeight);
      resolve();
    })));
    await expect(confirm).toBeInViewport({ ratio: 1 });
    await expect.poll(() => confirm.evaluate(button => {
      const r = button.getBoundingClientRect();
      return [r.top + 2, r.bottom - 2].every(y =>
        button.contains(document.elementFromPoint(r.left + r.width / 2, y)));
    })).toBe(true);
    await guest.getByLabel('Время приезда').blur();
    await guest.setViewportSize(guestViewport);
    await expect(nav).toBeVisible();
    await guest.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(confirm).toBeInViewport({ ratio: 1 });
    const confirmBounds = (await confirm.boundingBox())!;
    expect(confirmBounds.y + confirmBounds.height).toBeLessThanOrEqual((await nav.boundingBox())!.y);
    for (const scheme of ['dark', 'light'] as const) {
      await telegramTheme(guest, scheme, guestSurface);
      await expect(guestSurface).toHaveCSS('background-color', scheme === 'dark' ? 'rgb(16, 25, 27)' : 'rgb(244, 246, 242)');
      if (process.env.CLB_BOOKING_ACCEPTANCE_SCREENSHOTS) {
        const prefix = test.info().project.name + '-' + guestViewport.width + '-guest-checkout-' + scheme;
        await guest.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await guest.screenshot({ path: join(process.env.CLB_BOOKING_ACCEPTANCE_SCREENSHOTS, prefix + '-actions.png') });
        await guest.evaluate(() => window.scrollTo(0, 0));
        await guest.screenshot({ path: join(process.env.CLB_BOOKING_ACCEPTANCE_SCREENSHOTS, prefix + '.png') });
      }
    }
    let confirmations = 0;
    await guest.route('**/api/guest-cabinet/clubs/' + club.id + '/bookings', async (route) => {
      confirmations++;
      if (confirmations === 1) {
        const committed = await route.fetch();
        expect(committed.ok(), !committed.ok() ? (await committed.json()).code : undefined).toBe(true);
        await route.abort();
      } else {
        await route.continue();
      }
    });
    await confirm.evaluate((button: HTMLButtonElement) => {
      button.click();
      button.click();
    });
    await guest.getByRole('button', { name: 'Проверить результат' }).click();
    await expect(guest.getByRole('heading', { name: 'Бронь подтверждена' })).toBeVisible();
    expect(confirmations).toBe(1);

    const guestBooking = (await api(request, floor, operations)).bookings.filter(
      (record: { source: string }) => record.source === 'MINI_APP',
    );
    expect(guestBooking).toHaveLength(1);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await desk.getByRole('button', { name: 'Брони', exact: true }).click();
    const arrivingGuest = guestBooking[0].guestName ?? 'Гость без имени';
    await desk.getByRole('button', { name: new RegExp(arrivingGuest + '.*Стол 2') }).click();
    await desk.getByRole('button', { name: 'Посадить по брони', exact: true }).click();
    const seating = desk.getByRole('form', { name: 'Посадка гостей' });
    await seating.getByLabel('Режим посадки').selectOption('CLUB');
    await seating.getByRole('button', { name: 'Посадить гостей', exact: true }).click();
    const card = desk.getByRole('region', { name: 'Карточка посадки' });
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: 'Изменить посадку' }).click();
    await card.getByRole('button', { name: /Чей стол.*Клуб/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: /Даниил/ }).click();
    await card.getByLabel('Фактическое число гостей').fill('2');
    await card.getByLabel('Причина исправления').fill('Уточнили источник при посадке');
    const review = card.getByRole('region', { name: 'Проверка исправления' });
    await expect(review).toContainText('За столом');
    await expect(review).toContainText(/БылоКлуб.*СтанетДаниил/);
    await card.getByRole('button', { name: /^Исправить посадку №\d+$/ }).click();
    await expect(card.getByText(/Гостей: 2 · Чей стол · Даниил · №\d+/)).toBeVisible();
    await card.getByText(/^История исправлений/).click();
    await expect(card.getByText(/Клуб → Даниил · №\d+/)).toBeVisible();
    const current = await api(request, floor, operations);
    expect(current.seatings[0].details.promoterId).toBeTruthy();
    expect(current.seatings[0].details.guests).toBe(2);
    expect(current.seatings[0].payments).toHaveLength(0);
    expect(current.bookings.find((record: { id: string }) => record.id === guestBooking[0].id).source).toBe('MINI_APP');

    // Match the V123 combination of independent sources without copying any real employee details.
    const team = await api(request, manager, roster);
    const personal = team.assignments.find((a: { role: string }) => a.role === 'PROMOTER');
    const offer = await api(request, manager, roster, {
      action: 'invite', expectedVersion: team.version, recipientLabel: 'Редактор', role: 'FLOOR_MANAGER',
      positionTitle: 'Редактор афиш', managerActions: ['client.club.posters.write', 'music.upload', 'music.publish'],
    });
    const preview = await api(request, promoter, '/api/client/manager-invitations/resolve', { token: offer.token });
    await api(request, promoter, '/api/client/manager-invitations/' + preview.id + '/claim', {
      token: offer.token, expectedVersion: preview.version,
    });
    const clubUrl = '/app?mode=client&screen=club&resource=' + club.id;
    await open(programme, promoter, clubUrl);
    const workspace = programme.getByRole('region', { name: 'Рабочий кабинет' });
    const entry = (name: string) => workspace.getByRole('button', { name, exact: true });
    await expect(entry('Музыка')).toBeEnabled();
    await expect(entry('Календарь ночей')).toBeEnabled();
    await expect(workspace.getByRole('button', { name: /Поручения/ })).toBeVisible();
    await expect(entry('Приглашения')).toHaveCount(1);
    await expect(entry('Гостевая программа')).toHaveCount(0);
    await expect(entry('Мои бронирования')).toHaveCount(0);
    await expect(entry('Брони клуба')).toHaveCount(0);
    await expect(entry('Финансовая смена')).toHaveCount(0);
    await expect(entry('Публикации в каналах')).toHaveCount(0);
    for (const theme of ['light', 'dark'] as const) {
      await telegramTheme(programme, theme);
      await shot(programme, 'floor-combined-' + theme + '.png');
    }
    const access = { assignmentId: personal.id, expectedAssignmentVersion: personal.version, confirmed: true };
    const resume = async () => {
      await programme.evaluate(() => {
        window.dispatchEvent(new Event('blur'));
        window.dispatchEvent(new Event('client-session-resumed'));
      });
    };
    await api(request, manager, roster, {
      ...access, action: 'delegate', expectedVersion: (await api(request, manager, roster)).version,
      permission: 'client.club.promoter.booking',
    });
    await resume();
    await entry('Мои бронирования').click();
    const personalBookings = programme.getByRole('listitem');
    await expect(personalBookings).toHaveCount(1);
    await expect(personalBookings).toContainText('Бронь через промоутера · стол 2');
    await expect(personalBookings).toContainText('Отменён');
    const teamPage = await browser.newPage({baseURL, ignoreHTTPSErrors:true, viewport:{width:320,height:640}});
    try {
      await open(teamPage, await identity(request,'foreign'), clubUrl);
      await teamPage.getByRole('button',{name:'Управление клубом'}).click();
      await teamPage.getByRole('button',{name:/^Команда/}).click();
      const combined = teamPage.getByRole('button',{name:/Редактор афиш/});
      await expect(combined).toHaveCount(1);
      await combined.click();
      await teamPage.getByRole('button',{name:'Открыть · Промоутер'}).click();
      const revoke = teamPage.getByRole('button',{name:'Отозвать назначение промоутера'});
      await revoke.click();
      await expect(teamPage.getByText('Сохранится другое назначение')).toBeVisible();
      await teamPage.getByLabel('Причина отзыва').fill('Отзыв только назначения промоутера');
      await teamPage.getByRole('button',{name:'Проверить отзыв'}).click();
      await expect(teamPage.getByText(/Останется · Менеджер/)).toBeVisible();
      const result = teamPage.waitForResponse(r=>r.url().endsWith(roster)&&r.request().method()==='POST');
      await revoke.click();
      expect((await result).ok()).toBe(true);
      const after = await api(request,manager,roster);
      expect(after.assignments.filter((a:{userId:string})=>a.userId===personal.userId)
        .map((a:{role:string})=>a.role)).toEqual(['FLOOR_MANAGER']);
    } finally {await teamPage.close()}
    await resume();
    await expect(entry('Афиши вечеринок')).toBeEnabled();
    await expect(entry('Музыка')).toBeEnabled();
    await expect(entry('Мои бронирования')).toHaveCount(0);
    await expect(entry('Приглашения')).toHaveCount(0);
    await expect(workspace.getByRole('button', { name: /Поручения/ })).toHaveCount(0);
    await expect(programme.getByText('Бронь через промоутера · стол 2')).toHaveCount(0);
    for (const denied of ['/operations', '/promoter']) {
      const response = await request.get(root + denied, { headers: { 'X-Telegram-Init-Data': promoter } });
      expect(response.status()).toBe(404);
    }
  } catch (error) {
    await Promise.all([programme, guest, page].map((tab, index) =>
      tab.screenshot({ path: test.info().outputPath('guest-handoff-' + index + '.png'), timeout: 2000 }).catch(() => undefined),
    ));
    throw error;
  } finally {
    await programme.close();
    await guest.close();
  }

});


test('a second club can be configured from its own readiness screen without guest publication', async ({ page, request }) => {
  test.setTimeout(120_000);
  page.setDefaultTimeout(8_000);
  const platform = await identity(request, 'owner');
  const owner = await identity(request, 'recipient');
  const manager = await identity(request, 'foreign');
  const entrance = await identity(request, 'second-manager');
  const invitation = await api(request, platform, '/api/platform/onboarding/invitations', {
    clientName: 'Две площадки ' + randomUUID().slice(0, 6), recipientLabel: 'Владелец', allowedClubs: 2,
  });
  await api(request, owner, '/api/client/invitations/' + invitation.id + '/claim', {
    token: invitation.token, expectedVersion: invitation.version,
  });
  const organization = '/api/platform/onboarding/clients/' + invitation.clientId;
  const member = (await api(request, platform, organization)).members.find(
    (item: { telegramUserId: string }) => item.telegramUserId === '998102',
  );
  await api(request, platform, organization + '/members/' + member.userId + '/business-owner', {
    expectedVersion: member.version,
  });
  const first = await createClub(page, owner, invitation.clientId, 'Первая площадка проверки');
  const club = await createClub(page, owner, invitation.clientId, 'Вторая площадка проверки');
  const root = '/api/client/clubs/' + club.id;
  const firstRoot = '/api/client/clubs/' + first.id;
  async function assign(sender: string, recipient: string, role: string) {
    const roster = await api(request, sender, root + '/managers');
    const invite = await api(request, sender, root + '/managers', {
      action: 'invite', expectedVersion: roster.version, recipientLabel: 'Синтетический сотрудник', role,
    });
    const preview = await api(request, recipient, '/api/client/manager-invitations/resolve', { token: invite.token });
    await api(request, recipient, '/api/client/manager-invitations/' + preview.id + '/claim', {
      token: invite.token, expectedVersion: preview.version,
    });
  }
  await assign(owner, manager, 'CLUB_MANAGER');
  await assign(manager, entrance, 'ENTRANCE_MANAGER');

  const address = '/app?mode=client&screen=management&resource=' + club.id;
  const readiness = page.getByRole('region', { name: 'Подготовка клуба' });
  const check = (title: string) => readiness.getByRole('listitem').filter({
    has: page.getByRole('heading', { name: title, exact: true }),
  });
  await open(page, manager, address);
  await page.getByRole('button', { name: 'Проверка готовности', exact: true }).click();
  await expect(readiness.getByText('Клуб не опубликован в гостевой витрине')).toBeVisible();
  await expect(check('Рабочая ночь и столы').getByText('Сформируйте ближайшую операционную ночь.')).toBeVisible();
  await check('Профиль клуба').getByRole('button', { name: 'Редактировать профиль' }).click();
  await page.getByLabel('Описание клуба').fill('Самостоятельная подготовка второго клуба.');
  await page.getByRole('button', { name: 'Сохранить профиль' }).click();
  await expect(page.getByText('Сохранено', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Настройки клуба', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Управление клубом', exact: true })).toBeVisible();

  const hall = (await api(request, manager, root + '/halls', { name: 'Зал второго клуба' })).halls[0];
  const mapped = (await api(request, manager, root + '/halls/' + hall.id + '/tables', {
    label: 'У окна', tableNumber: 1, capacity: 4, minDeposit: '0', x: 0.5, y: 0.5, expectedVersion: hall.layoutRevision,
  })).halls[0];
  const plan = await page.screenshot({ clip: { x: 0, y: 0, width: 80, height: 80 } });
  const upload = await request.post(root + '/halls/' + hall.id + '/plan', {
    headers: {
      'X-Telegram-Init-Data': manager, 'X-Layout-Version': mapped.layoutRevision,
      'Idempotency-Key': randomUUID(), 'Content-Type': 'image/png',
    },
    data: plan,
  });
  expect(upload.ok()).toBe(true);

  const calendar = await api(request, manager, root + '/calendar');
  const tomorrow = new Intl.DateTimeFormat('en-CA', {
    timeZone: calendar.timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(Date.now() + 86_400_000));
  const schedule = await api(request, manager, root + '/calendar', {
    expectedVersion: calendar.version, timezone: calendar.timezone, weekly: [], holidays: [],
    exceptions: [{ date: tomorrow, mode: 'open', open: '22:00', close: '06:00', nextDay: true }],
  }, 'PATCH');
  expect(schedule.nights.find((night: { businessDate: string }) => night.businessDate === tomorrow)?.nightId).toBeTruthy();
  const rules = await api(request, manager, root + '/booking-rules');
  await api(request, manager, root + '/booking-rules', {
    expectedVersion: rules.version, cutoffMinutes: 60, holdMinutes: 10, retentionMinutes: 15,
  }, 'PATCH');

  const finance = root + '/finance/template';
  const template = await api(request, manager, finance);
  const group = await api(request, manager, finance, {
    action: 'create', entity: 'group', name: 'Бар второй площадки', orderIndex: 0, expectedVersion: template.version,
  });
  await api(request, manager, finance, {
    action: 'create', entity: 'article', name: 'Барные продажи', groupId: group.revenueGroups[0].id,
    orderIndex: 0, includeInTotal: true, showSeparately: false, expectedVersion: group.version,
  });
  const readinessUrl = '/app?mode=client&screen=readiness&resource=' + club.id;
  await open(page, manager, readinessUrl);
  await expect(check('Залы и отдельные схемы').getByText('Зал второго клуба · Схема сохранена')).toBeVisible();
  await expect(check('Депозиты столов').getByText(/Минимум сохранён для 1 из 1/)).toBeVisible();
  await expect(check('Правила бронирования').getByText('Настроено')).toBeVisible();
  await expect(check('Рабочая ночь и столы').getByText('Готовность подтверждена')).toBeVisible();
  await expect(check('Назначения сотрудников').getByText('Менеджер входа: 1')).toBeVisible();
  await expect(check('Финансовый шаблон').getByText('Барные продажи')).toBeVisible();
  await check('Финансовый шаблон').getByRole('button', { name: 'Финансовые настройки' }).click();
  await page.getByRole('button', { name: 'Изменить Барные продажи' }).click();
  await page.getByLabel('Источник показателя для новых смен').selectOption('MANUAL');
  await page.getByRole('button', { name: 'Сохранить настройку' }).click();
  await expect.poll(async () => (await api(request, manager, finance)).automaticReady).toBe(true);
  await page.getByRole('button', { name: 'Назад', exact: true }).click();
  await page.getByRole('button', { name: 'Проверка готовности', exact: true }).click();
  await expect(check('Финансовый шаблон').getByText('Источники выручки заданы для новых смен.')).toBeVisible();
  await expect(readiness.getByText('Клуб не опубликован в гостевой витрине')).toBeVisible();
  await expect(check('Рабочая ночь и столы').getByText(/Ближайшая ночь подготовлена/)).toBeVisible();
  expect((await api(request, owner, firstRoot + '/layout')).halls).toEqual([]);
  expect((await api(request, owner, firstRoot + '/calendar')).nights).toEqual([]);
  for (const path of ['/profile', '/layout', '/calendar', '/finance/template', '/managers']) {
    expect((await request.get(firstRoot + path, { headers: { 'X-Telegram-Init-Data': manager } })).status()).toBe(404);
  }
  expect((await request.get(finance, { headers: { 'X-Telegram-Init-Data': entrance } })).status()).toBe(404);
  expect((await api(request, manager, root + '/profile')).guestPublished).toBe(false);
  await page.setViewportSize({ width: 320, height: 740 });
  await telegramTheme(page, 'light');
  await shot(page, 'second-club-readiness-light-320.png');
  await page.setViewportSize({ width: 390, height: 844 });
  await telegramTheme(page, 'dark');
  await shot(page, 'second-club-readiness-dark-390.png');
});

test('legacy catalogue and standalone plan follow the shared palette', async ({ page }) => {
  const width = test.info().project.name === 'webkit' ? 390 : 320;
  await page.setViewportSize({ width, height: 744 });
  await page.emulateMedia({ colorScheme: 'light' });
  for (const { url, heading } of [
    { url: '/app', heading: 'Куда пойдём?' },
    { url: '/app/layout.html', heading: 'Схема клуба' },
  ]) {
    await page.goto(url);
    await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
    const header = page.locator('header');
    await expect(header).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(header).toHaveCSS('background-color', 'rgb(25, 36, 38)');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(header).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  }
});

async function publishManagerShowcase(page: Page) {
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  const upload = async (name: string, file: string) => {
    await page.getByLabel('Загрузить · ' + name, { exact: true }).setInputFiles(
      join(process.cwd(), 'prototypes/guest-showcase/media', file));
    await expect(page.getByRole('region', { name, exact: true }).locator('img')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Предпросмотр', exact: true })).toBeEnabled();
  };
  const publish = async () => {
    await click('Сохранить черновик');
    const versions = page.locator('.cse-version');
    await expect(versions).toContainText('Сохранены неопубликованные изменения');
    const heading = await versions.getByRole('heading').innerText();
    const version = heading.match(/Черновик · версия (\d+)/)?.[1];
    expect(version).toBeTruthy();
    await click('Опубликовать');
    await click('Подтвердить');
    await expect(versions.getByText('Для гостей опубликована версия ' + version, { exact: true })).toBeVisible();
    await expect(versions).not.toContainText('Сохранены неопубликованные изменения');
  };
  await click('Управление клубом');
  await page.getByText('Оформление и контент',{exact:true}).click();
  await page.getByRole('button', { name: /Оформление клуба/ }).click();
  await upload('Логотип', 'logo.webp');
  await upload('Обложка', 'cover.webp');
  await page.getByLabel('Добавить фотографии').setInputFiles(
    join(process.cwd(), 'prototypes/guest-showcase/media', 'room.webp'));
  await expect(page.getByRole('region', { name: 'Фото 1', exact: true }).locator('img')).toBeVisible();
  await publish();
  for (const [index, [title, poster]] of [
    ['Частота', 'frequency-poster.webp'], ['После полуночи', 'after-hours-poster.webp'],
  ].entries()) {
    await page.locator('.cse-night-picker summary').click();
    await page.locator('.cse-night-picker button').nth(index).click();
    await page.getByLabel('Название ночи').fill(title);
    await upload('Афиша', poster);
    await publish();
    if (index === 0) await page.getByRole('button', { name: /Назад/ }).first().click();
  }
}

test('club manager switches between the same workspace and real guest account until revoked', async ({
  page, request, browser, baseURL,
}) => {
  test.setTimeout(150_000);
  page.setDefaultTimeout(12_000);
  const platform = await identity(request, 'owner');
  const business = await identity(request, 'recipient');
  const ordinary = await identity(request, 'guest');
  async function create(label: string) {
    const invite = await api(request, platform, '/api/platform/onboarding/invitations', {
      clientName: label + ' ' + randomUUID().slice(0, 6), recipientLabel: 'Владелец', allowedClubs: 1,
    });
    await api(request, business, '/api/client/invitations/' + invite.id + '/claim', {
      token: invite.token, expectedVersion: invite.version,
    });
    const org = '/api/platform/onboarding/clients/' + invite.clientId;
    const member = (await api(request, platform, org)).members.find(
      (value: { telegramUserId: string }) => value.telegramUserId === '998102',
    );
    await api(request, platform, org + '/members/' + member.userId + '/business-owner', {
      expectedVersion: member.version,
    });
    return api(request, business, '/api/client/clients/' + invite.clientId + '/clubs', {
      venueName: 'Микс', countryCode: 'RU', cityId: '524901', address: label,
    });
  }
  // Only simulate temporary unavailability of the SDK getter. Keep Ktor's
  // original signed launch and all requests intact.
  await page.addInitScript(() => {
    let sdk: object;
    const telegram = {};
    Object.defineProperty(telegram, 'WebApp', {
      get: () => sdk,
      set: (value: object) => {
        sdk = new Proxy(value, {
          get(target, key) {
            if (key === 'initData' && document.documentElement.dataset.sdkPending) return '';
            return Reflect.get(target, key);
          },
        });
      },
    });
    Object.assign(window, { Telegram: telegram });
  });
  const club = await create('Улица Мира, 9');
  const other = await create('Улица Мира, 12');
  expect(other.clientId).not.toBe(club.clientId);
  const owner = await browser.newPage({ baseURL, ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 } });
  const root = '/api/client/clubs/' + club.id;
  const url = '/app?mode=cabinet&screen=club&resource=';
  const button = (target: Page, name: string) => target.getByRole('button', { name, exact: true });
  const desk = page.getByRole('region', { name: 'Рабочая ночь' });
  const guest = page.getByRole('navigation', { name: 'Разделы гостевого кабинета' });
  const modes = page.getByRole('navigation', { name: 'Режим кабинета' });
  const asGuest = button(page, 'Как гость');
  const manage = button(page, 'Управление');
  const status = async (credential: string, path: string) =>
    (await request.get(path, { headers: { 'X-Telegram-Init-Data': credential } })).status();
  const nativeBack = () => page.evaluate(() => {
    const bridge = window as unknown as { Telegram: { WebView: { receiveEvent: (event: string) => void } } };
    bridge.Telegram.WebView.receiveEvent('back_button_pressed');
  });
  const capture = async (name: string) => {
    const working = name.endsWith('-work') || name.endsWith('-return');
    if (working) await expect(desk).toBeVisible();
    else await expect(modes).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    for (const option of working ? [asGuest] : [asGuest, manage]) {
      const box = await option.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(44);
      expect(await contrast(option)).toBeGreaterThanOrEqual(4.5);
    }
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].map(image => image.decode()));
    });
    const dir = process.env.CLB_SWITCH_SCREENSHOTS;
    if (dir) await page.screenshot({ path: join(dir, test.info().project.name + '-' + name + '.png') });
  };
  await open(owner, business, url + club.id);
  await owner.getByRole('button',{name:/^Команда/}).click({timeout:8000});
  await owner.getByRole('button',{ name: /^Управляющие/ }).click({timeout:8000});
  await button(owner, 'Пригласить управляющего').click();
  await owner.getByLabel('Имя получателя').fill('Анна');
  await owner.getByLabel('Роль управляющего').selectOption('CLUB_MANAGER');
  await button(owner, 'Создать приглашение').click();
  const start = new URL(await owner.getByLabel('Ссылка для управляющего').inputValue()).searchParams.get('startapp')!;
  expect(start).toMatch(/^cm_[A-Za-z0-9_-]{43}$/);
  const manager = await identity(request, 'switch-manager', start);
  await open(page, manager, '/app');
  await expect(button(page, 'Принять приглашение')).toBeVisible();
  expect(await status(manager, root + '/profile')).toBe(404);
  await button(page, 'Принять приглашение').click();
  await expect(desk).toBeVisible();
  await expect(modes).toHaveCount(0);
  await expect(asGuest).toHaveCount(0);
  expect(await status(manager, '/api/guest-cabinet?club=' + club.id)).toBe(404);
  expect((await request.post('/fixture/publish/' + club.id)).status()).toBe(204);
  const profile = await api(request, manager, root + '/profile');
  expect(profile.businessRole).toBe('CLUB_MANAGER');
  expect(profile.guestPublished).toBe(true);
  await open(page, await identity(request, 'switch-manager'), '/app?mode=cabinet');
  await expect(desk).toBeVisible();
  await expect(asGuest).toBeEnabled();
  const guestPath = '/api/guest-cabinet?club=' + club.id;
  const hall = (await api(request, manager, root + '/halls', { name: 'Главный зал' })).halls[0];
  await api(request, manager, root + '/halls/' + hall.id + '/tables', {
    label: 'Стол 214', tableNumber: 214, capacity: 4, expectedVersion: hall.layoutRevision,
  });
  const calendar = await api(request, manager, root + '/calendar');
  const opens = new Date(Date.now() - 5 * 60_000);
  const closes = new Date(opens.getTime() + 6 * 3600_000);
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: calendar.timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: calendar.timezone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  await api(request, manager, root + '/calendar', {
    expectedVersion: calendar.version, timezone: calendar.timezone, weekly: [], holidays: [],
    exceptions: [0, 1].map(offset => ({
      date: date.format(opens.getTime() + offset * 86_400_000), mode: 'open', open: time.format(opens),
      close: time.format(closes), nextDay: date.format(opens) !== date.format(closes),
    })),
  }, 'PATCH');
  await publishManagerShowcase(page);
  const ordinaryHome = await api(request, ordinary, guestPath);
  expect(ordinaryHome.nights).toMatchObject([{ title: 'Частота' }, { title: 'После полуночи' }]);
  expect(ordinaryHome.media.cover).toBeTruthy();
  expect(ordinaryHome.media.logo).toBeTruthy();
  await open(page, await identity(request, 'switch-manager'), '/app?mode=cabinet');
  await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
  await button(page, 'Действия').click();
  await expect(button(page, 'Новая бронь')).toBeVisible();
  await button(page, 'Действия').click();
  const workspace = page.url();
  for (const width of [320, 390]) {
    for (const scheme of ['light', 'dark'] as const) {
      const title = width + '-' + scheme;
      await page.setViewportSize({ width, height: width === 320 ? 680 : 844 });
      await telegramTheme(page, scheme);
      await expect(asGuest).toBeEnabled();
      await expect(desk.getByRole('heading',{name:'Микс',exact:true})).toBeVisible();
      await expect(desk.locator('.mn-counts')).toBeVisible();
      expect(await desk.locator('.mn-counts button').evaluateAll((items) =>
        items.every((item) => item.scrollWidth <= item.clientWidth))).toBe(true);
      await capture(title + '-work');
      await button(page, 'Брони').click();
      const home = page.waitForResponse((response) => response.url().endsWith(guestPath) && response.status() === 200);
      await asGuest.click();
      const actual = await (await home).json();
      expect(actual.clubId).toBe(club.id);
      expect(actual.name).toBe(ordinaryHome.name);
      expect(actual.address).toBe(ordinaryHome.address);
      expect(actual.nights).toEqual(ordinaryHome.nights);
      expect(actual.guestId).not.toBe(ordinaryHome.guestId);
      await expect(desk).toHaveCount(0);
      await expect(guest).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Микс', exact: true })).toBeVisible();
      expect(actual.media).toEqual(ordinaryHome.media);
      await expect(page.locator('img.gs-cover')).toBeVisible();
      await expect(page.locator('img.gs-logo')).toBeVisible();
      await expect(page.locator('.gs-feature .gc-hero-title')).toHaveText(['Частота', 'После полуночи']);
      await expect(page.locator('img.gs-preview')).toHaveCount(2);
      await capture(title + '-guest');
      const second = page.getByRole('region', { name: 'После полуночи', exact: true });
      await second.evaluate(node => node.scrollIntoView({ block: 'center' }));
      await expect(second.locator('img.gs-preview')).toBeVisible();
      await expect(second.getByRole('button', { name: 'Выбрать стол' })).toBeInViewport({ ratio: 1 });
      await capture(title + '-nights');
      await second.locator('.gs-night-open').click();
      await expect(page.locator('.gs-detail h1')).toHaveText('После полуночи');
      await expect(page.locator('img.gs-poster')).toBeVisible();
      await capture(title + '-details');
      await button(page, 'Мои брони').click();
      await expect(page.getByRole('heading', { name: 'Мои брони', exact: true })).toBeVisible();
      if (width === 320) {
        await nativeBack();
        await expect(page.getByRole('heading', { name: 'Микс', exact: true })).toBeVisible();
        await nativeBack();
      } else {
        await manage.click();
      }
      await expect(desk).toBeVisible();
      await expect(button(page, 'Брони')).toHaveAttribute('aria-current', 'page');
      await expect(page).toHaveURL(workspace);
      await button(page, 'Смена').click();
    }
  }
  await asGuest.click();
  await expect(guest).toBeVisible();
  const gallery = page.getByRole('region', { name: 'Фотографии клуба', exact: true });
  await gallery.scrollIntoViewIfNeeded();
  await expect(gallery.locator('img.gs-photo')).toBeVisible();
  await capture('390-dark-gallery');
  await gallery.getByRole('button', { name: /Открыть фотографию 1/ }).click();
  const photo = page.getByRole('dialog', { name: 'Фотографии клуба' });
  await expect(photo.locator('img.gs-photo-full')).toBeVisible();
  await nativeBack();
  await expect(photo).toHaveCount(0);
  await expect(gallery).toBeVisible();
  await expect(desk).toHaveCount(0);
  await nativeBack();
  await expect(desk).toBeVisible();
  await asGuest.click();
  await expect(guest).toBeVisible();
  const workSignals: string[] = [];
  page.on('request', (req) => {
    if (req.url().endsWith('/api/client/work-session') || req.headers()['x-club-work-activity'])
      workSignals.push(req.method());
  });
  await page.clock.setFixedTime(new Date(Date.now() + 65_000));
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  await page.keyboard.press('ArrowDown');
  const resume = page.waitForResponse((response) => response.url().endsWith(guestPath));
  await page.evaluate(() => {
    document.documentElement.dataset.sdkPending = '1';
    window.dispatchEvent(new Event('focus'));
    setTimeout(() => { delete document.documentElement.dataset.sdkPending; }, 1_200);
  });
  await expect(guest).toBeHidden();
  expect((await resume).status()).toBe(200);
  await expect(guest).toBeVisible();
  await expect(manage).toBeEnabled();
  expect(workSignals).toEqual([]);
  await manage.click();
  await expect(desk).toBeVisible();
  await button(page, 'Смена').click();
  await expect.poll(() => workSignals.includes('POST')).toBe(true);
  await page.clock.setFixedTime(new Date());

  const visitor = await browser.newPage({ baseURL, ignoreHTTPSErrors: true });
  await visitor.setViewportSize({ width: 390, height: 844 });
  await open(visitor, ordinary, '/app?mode=guest-cabinet&club=' + club.id);
  await expect(visitor.locator('.gc-nav')).toBeVisible();
  await expect(visitor.locator('img.gs-cover')).toBeVisible();
  await expect(visitor.locator('img.gs-logo')).toBeVisible();
  await expect(visitor.locator('.gs-feature .gc-hero-title')).toHaveText(['Частота', 'После полуночи']);
  await expect(visitor.locator('.working-mode-switch')).toHaveCount(0);
  await expect(visitor.locator('img.gs-preview')).toHaveCount(2);
  if (process.env.CLB_SWITCH_SCREENSHOTS) {
    await visitor.evaluate(async () => { await Promise.all([...document.images].map(image => image.decode())); });
    await visitor.screenshot({ path: join(process.env.CLB_SWITCH_SCREENSHOTS, test.info().project.name + '-ordinary.png') });
  }

  // The switched view performs a real guest action with the manager's own guest identity.
  await asGuest.click();
  await page.getByRole('region', { name: 'Частота', exact: true }).getByRole('button', { name: 'Выбрать стол' }).click();
  await page.getByRole('button', { name: /Стол 214/ }).click();
  await page.getByLabel('Гостей', { exact: true }).fill('2');
  await page.getByLabel('Время приезда').fill(time.format(new Date(Date.now() + 15 * 60_000)));
  const confirm = button(page, 'Подтвердить бронь');
  await confirm.evaluate(node => node.scrollIntoView({ block: 'center' }));
  await expect(confirm).toBeInViewport({ ratio: 1 });
  await capture('390-dark-checkout');
  await confirm.click();
  await expect(page.getByRole('heading', { name: 'Бронь подтверждена' })).toBeVisible();
  await capture('390-dark-booked');
  const booked = (await api(request, manager, guestPath)).bookings;
  expect(booked).toHaveLength(1);
  expect((await api(request, ordinary, guestPath)).bookings).toHaveLength(0);
  await manage.click();
  await expect(desk).toBeVisible();
  await expect(desk.locator('.mn-counts')).toBeVisible();
  await capture('390-dark-return');
  const record = (await api(request, manager, root + '/operations')).bookings;
  expect(record).toContainEqual(expect.objectContaining({ id: booked[0].id, source: 'MINI_APP' }));
  expect(await status(manager, '/api/client/clubs/' + other.id + '/profile')).toBe(404);
  expect(await status(manager, '/api/guest-cabinet?club=' + other.id)).toBe(404);
  expect(await status(ordinary, root + '/profile')).toBe(404);
  // The last table of the first night has now been booked. Its absence
  // for another guest comes from availability, independently of the switch.
  await visitor.reload();
  await expect(visitor.locator('.gs-feature .gc-hero-title')).toHaveText(['После полуночи']);
  await expect(visitor.locator('.working-mode-switch')).toHaveCount(0);
  await expect(visitor.locator('.gc-home-booking')).toHaveCount(0);
  await visitor.close();

  // A floor manager also has operations.read, but does not get the switch.
  const floor = await identity(request, 'second-manager');
  const roster = root + '/managers';
  const team = await api(request, manager, roster);
  const invite = await api(request, manager, roster, {
    action: 'invite', expectedVersion: team.version, recipientLabel: 'Менеджер', role: 'FLOOR_MANAGER',
  });
  const preview = await api(request, floor, '/api/client/manager-invitations/resolve', { token: invite.token });
  await api(request, floor, '/api/client/manager-invitations/' + preview.id + '/claim', {
    token: invite.token, expectedVersion: preview.version,
  });
  const floorPage = await browser.newPage({ baseURL, ignoreHTTPSErrors: true });
  await open(floorPage, floor, url + club.id);
  await expect(floorPage.getByRole('region', { name: 'Рабочий кабинет' })).toBeVisible();
  await expect(floorPage.locator('.working-mode-switch')).toHaveCount(0);
  await floorPage.getByRole('button', { name: 'Смена', exact: true }).click();
  await expect(floorPage.getByRole('region', { name: 'Рабочая ночь' })).toBeVisible();
  await expect(floorPage.locator('.working-mode-switch')).toHaveCount(0);
  await floorPage.close();

  await asGuest.click();
  await expect(guest).toBeVisible();
  await button(owner, 'Назад').click();
  await owner.getByRole('region', { name: 'Действующие сотрудники' }).getByRole('button').click();
  await button(owner, 'Отозвать назначение').click();
  await owner.getByLabel('Причина отзыва').fill('Проверка отзыва');
  await button(owner, 'Подтвердить отзыв').click();
  await expect(owner.getByText('Управляющие пока не назначены.')).toBeVisible();
  expect(await status(manager, root + '/profile')).toBe(404);
  const reread = page.waitForResponse((response) => response.url().endsWith(root + '/profile'));
  await manage.click();
  expect((await reread).status()).toBe(404);
  await expect(page.getByText(/Доступ утрачен или запись недоступна/)).toBeVisible();
  await expect(desk).toHaveCount(0);
  await expect(modes).toHaveCount(0);
  await expect(asGuest).toHaveCount(0);
  expect(await status(manager, guestPath)).toBe(200);
  expect(await status(manager, root + '/operations')).toBe(404);
  await owner.close();
});

test.describe('network owner', () => {
  test.use({ locale: 'ru-RU' });
  for (const scheme of ['light', 'dark'] as const) {
    test('owner configuration templates · ' + scheme, async ({ page, request, baseURL }, info) => {
      test.setTimeout(90_000);
      expect(new URL(baseURL!).hostname).toBe('127.0.0.1');
      const platform = await identity(request, 'owner');
      const owner = await identity(request, 'recipient');
      const issued = await api(request, platform, '/api/platform/onboarding/invitations', {
        clientName: 'Север · ' + randomUUID().slice(0, 5),
        recipientLabel: 'Владелец бизнеса',
        allowedClubs: 2,
      });
      await api(request, owner, '/api/client/invitations/' + issued.id + '/claim', {
        token: issued.token, expectedVersion: issued.version,
      });
      const org = '/api/platform/onboarding/clients/' + issued.clientId;
      const member = (await api(request, platform, org)).members[0];
      await api(request, platform, org + '/members/' + member.userId + '/business-owner', {
        expectedVersion: member.version,
      });
      const width = info.project.name === 'webkit' ? 320 : 390;
      await page.setViewportSize({ width, height: width === 320 ? 690 : 844 });
      const directory = process.env.CLB_WORKSPACE_SCREENSHOTS ?? info.outputDir;
      const save = async (name: string, bottom = false) => {
        await page.evaluate(async end => {
          await document.fonts.ready;
          for (const element of [document.scrollingElement, document.querySelector('main'), document.querySelector('.night-work-content')]) {
            if (element) element.scrollTop = end ? element.scrollHeight : 0;
          }
        }, bottom);
        await expect(page.locator('.po-main')).toBeVisible();
        expect(await page.locator('.po-main').evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
        await page.screenshot({ path: join(directory, [info.project.name, scheme, name].join('-') + '.png'), animations: 'disabled' });
      };
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const home = '/app?mode=client&screen=client-space&resource=' + issued.clientId;
      await open(page, owner, home);
      await telegramTheme(page, scheme);
      await button('Шаблоны заведений').click();
      await button('Новый шаблон').click();
      await page.getByLabel('Название шаблона').fill('Вечерний бар');
      await page.getByLabel('Рабочие дни').check();
      await button('Чт').click();
      await page.getByLabel('Бронирование', { exact: true }).check();
      const opens = page.getByLabel('Открытие', { exact: true });
      const closes = page.getByLabel('Закрытие', { exact: true });
      expect(await page.evaluate(() => navigator.language.split('-')[0])).toBe('ru');
      for (const input of [opens, closes]) {
        await expect(input).toHaveAttribute('type', 'text');
        await expect(input).toHaveAttribute('inputmode', 'numeric');
      }
      await expect(opens).toHaveValue('22:00');
      await expect(closes).toHaveValue('05:00');
      await opens.fill('2400');
      await button('Сохранить черновик').click();
      expect(await opens.evaluate((input: HTMLInputElement) => input.validity.valid)).toBe(false);
      await opens.fill('');
      await opens.pressSequentially('2230');
      await closes.fill('05:15');
      await expect(opens).toHaveValue('22:30');
      await expect(closes).toHaveValue('05:15');
      await expect(page.getByText(/Закрытие на следующий день/)).toBeVisible();
      await save('editor');
      await page.getByLabel('Зал и столы').check();
      await page.getByLabel('Минимальный депозит за стол, ₽').fill('3500');
      await page.getByLabel('Финансовые справочники').check();
      await page.getByLabel('Группа выручки').fill('Ресторан');
      await page.getByLabel('Статьи, по одной на строку').fill('Кухня\nБар');
      await page.getByLabel('Типы браслетов, если нужны').fill('Стандарт\nVIP');
      await page.getByLabel('Ранний приход', { exact: true }).check();
      await save('finance', true);
      await button('Сохранить черновик').click();
      await expect(button('Опубликовать шаблон')).toBeEnabled();
      await save('draft');
      await button('Опубликовать шаблон').click();
      await expect(button('Подтвердить публикацию')).toBeVisible();
      await save('publish', true);
      await button('Подтвердить публикацию').click();
      await expect(page.getByText('Версия 1 · Опубликована')).toBeVisible();
      await button('Создать новую версию').click();
      await expect(opens).toHaveValue('22:30');
      await expect(closes).toHaveValue('05:15');
      await page.getByLabel('Столов', { exact: true }).fill('12');
      await button('Сохранить черновик').click();
      await expect(page.getByText('Версия 2 · Черновик')).toBeVisible();
      await save('history', true);
      await page.evaluate(() => {
        (window as unknown as {Telegram: {WebView: {receiveEvent: (name: string, data: object) => void}}})
          .Telegram.WebView.receiveEvent('back_button_pressed', {});
      });
      await expect(button('Новый шаблон')).toBeVisible();
      await expect(page.getByText('Вечерний бар', {exact: true})).toBeVisible();
      await save('library');
      await open(page, owner, home);
      await telegramTheme(page, scheme);
      await button('Создать заведение').click();
      await button('Выбрать шаблон').click();
      const select = page.getByLabel('Опубликованный шаблон');
      await expect(select.locator('option')).toHaveCount(2);
      await select.selectOption({ label: 'Вечерний бар · Версия 1' });
      await page.getByLabel('Название заведения').fill('Линия');
      await page.getByLabel('Страна', { exact: true }).selectOption('RU');
      await page.getByLabel('Город', { exact: true }).fill('Москва');
      await page.getByLabel('Город и регион').selectOption('524901');
      await page.getByLabel('Полный адрес').fill('ул. Лесная, 12');
      await save('select');
      await button('Проверить и продолжить').click();
      await expect(button('Подтвердить и создать')).toBeEnabled();
      await expect(page.getByText(/столов 8,/)).toBeVisible();
      await expect(page.getByText('22:30 — 05:15 следующего дня')).toBeVisible();
      await save('preview');
      await save('confirm', true);
      const applied = page.waitForResponse(r => r.url().endsWith('/templates/apply'));
      await button('Подтвердить и создать').click();
      const response = await applied;
      expect(response.status()).toBe(200);
      const created = await response.json();
      expect(created.clientId).toBe(issued.clientId);
      await expect(page.getByRole('heading', { name: 'Линия', exact: true, level: 1 })).toBeVisible();
      await save('created');
      // A clean browser reload has no Telegram launch identity. Reopen with a fresh signed launch.
      await page.goto('about:blank');
      await open(page, await identity(request, 'recipient'), '/app?mode=client&screen=club&resource=' + created.id);
      await expect(page.getByRole('heading', { name: 'Линия', exact: true, level: 1 })).toBeVisible();
    });
  }
});
