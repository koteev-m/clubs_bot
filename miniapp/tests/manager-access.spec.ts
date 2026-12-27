import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';
import { telegramTheme } from './telegram-theme';
import { managerActions, presets } from '../src/modules/client/managerCapabilities';

const rosterPath = '/api/client/clubs/42/managers';
const actions = Object.keys(managerActions);
const title = 'Редактор афиш';
const selection = presets[0].codes;
const entry = (screen: string) => {
  const auth = new URLSearchParams({
    user: JSON.stringify({ id: 887121, first_name: 'Synthetic' }), auth_date: '1', hash: 'synthetic',
  });
  return '/app?mode=client&screen=' + screen + '&resource=42#tgWebAppData=' + encodeURIComponent(auth.toString()) +
    '&tgWebAppVersion=7.10&tgWebAppPlatform=ios';
};

async function shot(page: Page, file: string) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(Array.from(document.images).map(img => img.decode()));
  });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  if (process.env.CLB_MANAGER_SHOTS) {
    await page.screenshot({ path: join(process.env.CLB_MANAGER_SHOTS, file + '.png'), animations: 'disabled' });
  }
}

for (const scheme of ['dark', 'light'] as const) {
  test('manager invitation, scoped changes and content-only cabinet ' + scheme, async ({ page }, info) => {
    const prefix = info.project.name + '-' + scheme + '-';
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await page.setViewportSize({ width: scheme === 'dark' ? 390 : 360, height: 844 });
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    let posts = 0;
    let accepted = false;
    let finance = false;
    let prior = false;
    let deskFetches = 0;
    let saved = [...selection];
    let currentTitle = title;
    const roster = () => ({
      clubId: '42', clientId: '7', version: String(7 + posts), canWrite: true, name: 'Микс',
      roles: ['FLOOR_MANAGER', 'ENTRANCE_MANAGER', 'FINANCE_MANAGER', 'PROMOTER'],
      managerOptions: actions, invitations: [], legacyAssignments: [],
      assignments: [{
        id: '5fd071fd-001c-4830-8b76-d882ebadd573', role: 'FLOOR_MANAGER', userId: '212',
        recipientLabel: 'Алина', displayName: 'Алина', positionTitle: currentTitle, version: '1', canRevoke: true,
        accessOptions: actions.map(permission => ({ permission, enabled: saved.includes(permission) })),
      }, ...['ENTRANCE_MANAGER', 'FINANCE_MANAGER'].map((role, n) => ({
        id: '5fd071fd-001c-4830-8b76-d882ebadd57' + (4 + n), role, userId: '212',
        displayName: 'Алина', version: String(5 + n), canRevoke: true,
        accessOptions: actions.map(permission => ({ permission,
          enabled: posts < 2 && permission === (n ? 'client.club.finance.shift.manage' : 'client.club.entrance.work'),
        })),
      }))],
    });
    await page.route('**/api/**', async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path.endsWith('/context')) return route.fulfill({ json: { clients: [] } });
      if (path.startsWith('/api/client/manager-invitations/')) {
        const claim = path.endsWith('/91/claim');
        expect(path.endsWith('/resolve') || claim).toBe(true);
        if (claim) {
          expect(req.postDataJSON().expectedVersion).toBe('1');
          accepted = true;
        }
        return route.fulfill({ json: {
          id: '91', clubId: '42', clientId: '7', clientName: 'Клубы', clubName: 'Микс',
          acceptanceMode: 'manager', acceptanceFlow: 'direct', role: prior ? 'FINANCE_MANAGER' : 'FLOOR_MANAGER',
          version: accepted ? '2' : '1', status: accepted ? 'accepted' : 'issued',
          positionTitle: prior ? undefined : title, permissions: prior ? ['client.club.read',
            'client.club.finance.shift.manage', 'client.club.finance.shift.close'] : ['client.club.read', ...selection],
          clubs: [{ id: '42', name: 'Микс' }], availableActions: accepted ? [] : ['claim'],
          expiresAt: '2035-01-01T00:00:00Z',
        } });
      }
      if (path === rosterPath) {
        if (req.method() === 'POST') {
          const body = req.postDataJSON();
          expect(body.expectedVersion).toBe(String(7 + posts));
          posts++;
          if (body.action === 'invite') {
            expect(body.role).toBe('FLOOR_MANAGER');
            expect(body.positionTitle).toBe(title);
            expect(body.managerActions).toEqual(selection);
          } else {
            expect(body.action).toBe('access_set');
            expect(body.confirmed).toBe(true);
            expect(body.assignmentId).toBe(roster().assignments[0].id);
            expect(body.expectedAssignmentVersion).toBe('1');
            expect(body.managerSources).toEqual(Object.fromEntries(roster().assignments.map(s => [s.id, s.version])));
            expect(body.changes).toContainEqual({ permission: 'client.club.entrance.work', enabled: false });
            expect(body.changes).not.toContainEqual({ permission: 'client.club.finance.shift.manage', enabled: false });
            currentTitle = body.positionTitle;
            for (const change of body.changes) {
              saved = saved.filter(code => code !== change.permission);
              if (change.enabled) saved.push(change.permission);
            }
          }
        }
        return route.fulfill({ json: roster() });
      }
      if (path.endsWith('/profile')) return route.fulfill({ json: {
        id: '42', clientId: '7', name: 'Микс', clientName: 'Клубы', description: 'Музыка и танцы',
        countryCode: 'RU', city: 'Москва', address: 'Тестовая улица', unit: '', version: '1', savedAt: null,
        timezone: 'Europe/Moscow', businessRole: 'FLOOR_MANAGER', positionTitle: title, managerProfile: true, clubBotService: false, availableActions: [],
        permissions: ['client.club.read', ...selection.filter(c => c.startsWith('client.')),
          ...(finance ? ['client.club.finance.shift.manage'] : [])],
        guestProgramPermissions: selection.filter(c => !c.startsWith('client.')),
      } });
      if (path.endsWith('/operations')) deskFetches++;
      if (path.endsWith('/channel-posts/access')) return route.fulfill({ json: { allowed: false } });
      if (path.endsWith('/finance/shifts')) return route.fulfill({ json: { nights: [] } });
      return route.fulfill({ status: 404, json: { code: 'not_found' } });
    });

    await page.goto(entry('invite-manager'));
    await page.getByLabel('Имя получателя').fill('Алина');
    await telegramTheme(page, scheme);
    await page.getByLabel(/Должность/).fill(title);
    await expect(page.locator('option').filter({ hasText: /^Менеджер$/ })).toHaveCount(1);
    await button('Входная группа').click();
    await button('Финансы').click();
    await button('Реклама и контент').click();
    await expect(page.getByLabel('Итоговые полномочия')).toContainText('Вести финансовую смену');
    await expect(page.getByLabel('Итоговые полномочия')).not.toContainText('Закрывать финансовую смену');
    await button('Финансы').click();
    await expect(button('Входная группа')).toHaveAttribute('aria-pressed', 'true');
    await button('Входная группа').click();
    await page.getByLabel(/Должность/).blur();
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, prefix + 'invite');
    await page.locator('summary').filter({ hasText: 'Витрина и контент' }).click();
    await page.locator('.ma-heading').evaluate(el => el.scrollIntoView({ block: 'start' }));
    await shot(page, prefix + 'options');
    await expect(page.locator('.ma-fields input:checked')).toHaveCount(6);
    const included = page.locator('[aria-label="Права в составе настроек"]');
    await expect(included).toHaveCount(0);
    await expect(page.getByLabel('Итоговые полномочия')).not.toContainText('Видеть брони');
    await button('Создать приглашение').click();
    await expect.poll(() => posts).toBe(1);

    await page.goto(entry('managers'));
    await expect(page.getByRole('button', {name: /Алина/})).toHaveCount(1);
    await telegramTheme(page, scheme);
    await expect(page.getByRole('button', {name: /Алина/})).toContainText(title);
    await shot(page, prefix + 'team');
    await page.getByRole('button', {name: /Алина/}).click();
    await telegramTheme(page, scheme);
    await shot(page, prefix + 'card');
    await page.locator('summary').filter({ hasText: 'Настройки клуба' }).click();
    await page.getByLabel(/Изменять расписание/).check();
    await page.getByLabel(/Изменять профиль/).check();
    await page.locator('summary').filter({ hasText: 'Витрина и контент' }).click();
    await page.getByLabel(/Оформлять и публиковать афиши/).uncheck();
    await page.getByLabel(/Публиковать и скрывать фотоотчёты/).uncheck();
    await button('Проверить изменения').click();
    await expect(included).toContainText('афиши вечеринок · изменение расписания');
    await expect(included).toContainText('фотоотчёты · изменение профиля клуба');
    await expect(page.getByText('Отозвать', { exact: true })).toHaveCount(0);
    await page.getByText('Проверьте изменения').scrollIntoViewIfNeeded();
    await shot(page, prefix + 'retained');
    await button('Вернуться к выбору').click();
    await button('Зал и посадка').click();
    await page.locator('summary').filter({ hasText: 'Депозиты и показатели' }).click();
    await page.getByLabel('Записывать депозит при посадке').check();
    await expect(page.getByLabel('Видеть поступления по столам')).toBeChecked();
    await page.locator('.ma-heading').evaluate(el => el.scrollIntoView({ block: 'start' }));
    await shot(page, prefix + 'deposit');
    await button('Бронирования').click();
    await expect(page.getByLabel('Записывать депозит при посадке')).toBeChecked();
    await page.getByLabel('Видеть поступления по столам').uncheck();
    await expect(page.getByLabel('Записывать депозит при посадке')).not.toBeChecked();
    await page.locator('summary').filter({ hasText: 'Входная группа' }).click();
    await page.getByLabel('Вести входную группу и проверять приглашения').uncheck();
    await page.locator('summary').filter({ hasText: 'Финансовая смена' }).click();
    await expect(page.getByLabel('Вести финансовую смену и сверять поступления')).toBeChecked();
    await expect(page.getByLabel('Закрывать финансовую смену')).not.toBeChecked();
    await page.locator('summary').filter({ hasText: 'Финансовая смена' }).evaluate(el => el.scrollIntoView({block: 'center'}));
    await shot(page, prefix + 'finance');
    await page.locator('summary').filter({ hasText: 'Депозиты и показатели' }).click();
    await page.getByLabel(/Должность/).fill('Менеджер по бронированиям');
    await page.locator('summary').filter({ hasText: 'Бронирования и зал' }).click();
    await page.getByLabel('Освобождать столы').check();
    await page.locator('.ma-presets').evaluate(el => el.scrollIntoView({ block: 'start' }));
    await shot(page, prefix + 'booking');
    page.once('dialog', async dialog => {
      expect(dialog.message()).toContain('несохранённые изменения');
      await dialog.dismiss();
    });
    await button('Назад').click();
    await expect(page.getByLabel('Освобождать столы')).toBeChecked();
    await button('Проверить изменения').click();
    await expect(page.getByText('Проверьте изменения')).toBeVisible();
    expect(posts).toBe(1);
    await expect(page.getByLabel('Итоговые полномочия')).toContainText('останавливать и возобновлять продажи столов');
    await expect(page.getByLabel('Итоговые полномочия')).not.toContainText('Закрывать финансовую смену');
    const heading = page.getByText('Проверьте изменения');
    await expect.poll(() => heading.evaluate(el => {
      const box = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(box.x + 12, box.y + box.height / 2));
    })).toBe(true);
    await shot(page, prefix + 'review');
    const confirm = button('Подтвердить доступы');
    await confirm.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await expect(confirm).toBeInViewport({ ratio: 1 });
    await confirm.click({ trial: true });
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await shot(page, prefix + 'confirm');
    await confirm.click();
    await expect.poll(() => posts).toBe(2);
    expect(saved).toEqual(expect.arrayContaining([...presets[2].codes, 'client.club.operations.release']));
    expect(saved).not.toContain('client.club.operations.deposit.record');
    await expect(page.getByText('Менеджер по бронированиям', {exact: true})).toBeVisible();

    const invitation = '/app?startapp=cm_' + 'a'.repeat(43) + '#' + entry('club').split('#')[1];
    await page.goto(invitation);
    await page.getByText('Полномочия в приглашении').click();
    await telegramTheme(page, scheme);
    await expect(page.locator('.ma-invited')).toContainText('Оформлять и публиковать витрину');
    await expect(page.locator('.ma-invited')).not.toContainText('брон');
    await expect(page.locator('.ma-invited')).not.toContainText('депозит');
    await page.locator('.ma-invited').evaluate(el => el.closest('.ob-card')?.scrollIntoView({block:'center'}));
    await shot(page, prefix + 'recipient');
    await button('Принять приглашение').click();
    await expect.poll(() => accepted).toBe(true);
    await expect(button('Мои разделы клуба')).toHaveCount(0);
    await telegramTheme(page, scheme);
    await expect(page.getByText('Оформление клуба')).toBeVisible();
    await expect(button('Гостевая программа')).toHaveCount(0);
    await expect(page.getByText('Финансовая смена')).toHaveCount(0);
    await expect(page.getByText('Публикации в каналах')).toHaveCount(0);
    await expect(page.getByText('Расписание и ночи')).toHaveCount(0);
    await expect(page.getByText(title, { exact: true })).toBeVisible();
    await shot(page, prefix + 'work');
    finance = true;
    await page.evaluate(() => window.dispatchEvent(new Event('client-session-resumed')));
    await expect(button('Оформление клуба')).toBeVisible();
    await expect(button('Гостевая программа')).toHaveCount(0);
    await button('Финансовая смена').click();
    await page.locator('.finance-shift-back').click();
    await expect(button('Оформление клуба')).toBeVisible();
    expect(deskFetches).toBe(0);
    prior = true;
    accepted = false;
    await page.goto(invitation);
    await expect(page.getByText('Роль: Менеджер · финансы')).toBeVisible();
    await expect(page.getByText('Закрывать финансовую смену')).toBeVisible();
    await telegramTheme(page, scheme);
    await shot(page, prefix + 'legacy');
    expect(errors).toEqual([]);
  });
}

for (const scheme of ['light', 'dark'] as const) {
  test('hall employee seats a prepaid guest without amounts ' + scheme, async ({ page }, info) => {
    const prefix = info.project.name + '-' + scheme + '-';
    await page.setViewportSize({ width: scheme === 'light' ? 360 : 390, height: 844 });
    const permissions = ['client.club.operations.read', 'client.club.operations.seat'];
    const now = Date.now();
    let seated = false;
    let support = false;
    await page.route('**/api/**', route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path.endsWith('/context')) return route.fulfill({ json: { clients: [] } });
      if (path.endsWith('/profile')) return route.fulfill({ json: {
        id: '42', clientId: '7', name: 'Микс', clientName: 'Клубы', description: 'Музыка и танцы',
        countryCode: 'RU', city: 'Москва', address: 'Тестовая улица', unit: '', version: '1', savedAt: null,
        timezone: 'Europe/Moscow', businessRole: 'ENTRANCE_MANAGER', managerProfile: true, clubBotService: false,
        positionTitle: support ? 'Координатор поддержки' : 'Координатор зала', canViewSupport: support,
        permissions: ['client.club.read', ...(support ? [] : permissions)], availableActions: [],
      } });
      if (path.endsWith('/operations')) {
        expect(support).toBe(false);
        if (request.method() === 'POST') {
          expect(request.postDataJSON()).toEqual({
            action: 'seat', nightId: '7', tableId: '1', bookingId: 'book', mode: 'DEPOSIT', expectedLastSessionId: null,
          });
          seated = true;
          return route.fulfill({ json: { action: 'seat', nightId: '7', tableId: '1', sessionId: '57', bookingId: 'book' } });
        }
        return route.fulfill({ json: {
          actorId: '212', clubId: '42', clientId: '7', permissions,
          night: { id: '7', businessDate: new Date(now).toISOString().slice(0, 10),
            opensAt: new Date(now - 3600000).toISOString(), closesAt: new Date(now + 3600000).toISOString() },
          categories: { version: '1', primary: {id: '1', name: 'Бар'}, extras: [] },
          halls: [{ id: '5', name: 'Основной зал', tables: [{
            id: '1', number: 1, label: 'Стол 1', capacity: 6, status: seated ? 'seated' : 'reserved',
            sessionId: seated ? '57' : null, lastSessionId: seated ? '57' : null, bookingId: 'book',
            hasRecordedPayment: seated ? undefined : true,
          }] }],
          bookings: [{ id: 'book', tableId: '1', guestName: 'Анна', guests: 3, status: seated ? 'SEATED' : 'BOOKED',
            source: 'CLUB', updatedAt: new Date(now).toISOString() }],
        } });
      }
      return route.fulfill({status: 404, json: {code: 'not_found'}});
    });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await page.goto(entry('club'));
    await expect(button('Столы')).toHaveAttribute('aria-current','page');
    await expect(button('Посадить гостей')).toBeVisible();
    await expect(button('Финансы')).toHaveCount(0);
    await button('К разделам').click();
    await expect(page.getByText('Координатор зала', { exact: true })).toBeVisible();
    await telegramTheme(page, scheme);
    await expect(button('Финансовая смена')).toHaveCount(0);
    await expect(button('Поступления по столам')).toHaveCount(0);
    await shot(page, prefix + 'hall-home');
    await button('Брони клуба').click();
    await page.getByRole('button', { name: /Анна/ }).click();
    await expect(page.locator('body')).not.toContainText('₽');
    await shot(page, prefix + 'hall');
    await button('Посадить по брони').click();
    await expect(page.getByText('Платёж по брони зарегистрирован. При посадке деньги повторно не записываются.')).toBeVisible();
    await expect(page.locator('body')).not.toContainText('₽');
    await page.getByRole('form', {name:'Посадка гостей'}).evaluate(el => el.scrollIntoView({block:'center'}));
    await shot(page, prefix + 'seat');
    await page.getByRole('form', {name:'Посадка гостей'}).getByRole('button', { name: 'Посадить гостей' }).click();
    await expect.poll(() => seated).toBe(true);
    await expect(page.getByText('Стол 1 · гости посажены')).toBeVisible();
    await shot(page, prefix + 'seated');
    support = true;
    await page.goto('about:blank');
    await page.goto(entry('club'));
    await telegramTheme(page, scheme);
    await expect(button('Обращения гостей')).toBeVisible();
    await expect(button('Брони клуба')).toHaveCount(0);
    await expect(button('Входная группа')).toHaveCount(0);
    await shot(page, prefix + 'support');
  });
}

for (const scheme of ['light', 'dark'] as const) {
  test('employee home follows live assignments and keeps personal and club bookings separate ' + scheme, async ({ page }, info) => {
    const prefix = info.project.name + '-' + scheme + '-';
    await page.setViewportSize({ width: scheme === 'light' ? 360 : 390, height: 844 });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const home = page.getByRole('region', { name: 'Рабочий кабинет' });
    const reads: string[] = [];
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    const root = '/api/client/clubs/42';
    const club = {
      id: '42', clientId: '7', name: 'Микс', clientName: 'Клубы', timezone: 'Europe/Moscow',
      availableActions: [], clubBotService: false,
    };
    const work = ['client.club.operations.read', 'client.club.operations.seat', 'client.club.operations.booking.write'];
    const promoter = ['client.club.promoter.booking', 'client.club.promoter.guest_lists'];
    let assigned = true;
    let manager = false;
    let booking = true;
    let foreign = false;
    let channels = false;
    const resume = async () => {
      const response = page.waitForResponse(r => new URL(r.url()).pathname === root + '/profile');
      await page.evaluate(() => {
        window.dispatchEvent(new Event('blur'));
        window.dispatchEvent(new Event('client-session-resumed'));
      });
      await response;
    };
    await page.route('**/api/**', async route => {
      const { pathname, search } = new URL(route.request().url());
      if (pathname.endsWith('/context')) return route.fulfill({ json: { clients: [] } });
      if (pathname === root + '/profile') return route.fulfill({ json: {
        ...club, id: foreign ? '43' : '42', businessRole: manager ? 'FLOOR_MANAGER' : 'PROMOTER',
        managerProfile: manager, promoterAssigned: assigned, positionTitle: manager ? 'Координатор зала' : undefined,
        permissions: ['client.club.read', ...(manager ? work.concat(selection.filter(c => c.startsWith('client.'))) : []),
          ...(assigned && booking ? promoter : [])],
        guestProgramPermissions: [...(assigned ? ['invitations.issue'] : []),
          ...(manager ? selection.filter(c => !c.startsWith('client.')) : [])],
        staffTaskPendingCount: assigned ? 2 : undefined, staffNoticeCategories: manager ? ['BOOKINGS'] : [],
      } });
      if (pathname === root + '/channel-posts/access') return route.fulfill({ json: { allowed: channels } });
      if (pathname === root + '/promoter') {
        reads.push('own');
        return route.fulfill({ json: { canBook: booking, timezone: club.timezone, nights: [], bookings: [
          { id: 'own', date: '2026-12-25', guestName: 'Гость промоутера', tableNumber: '5', status: 'BOOKED' },
        ] } });
      }
      if (pathname.endsWith('/staff/clubs/42')) {
        reads.push(search);
        return route.fulfill({ json: { canIssue: true, nights: [], invitations: [] } });
      }
      if (pathname === root + '/operations' || pathname === root + '/operations/nights/7') {
        reads.push('club');
        const now = Date.now();
        return route.fulfill({ json: {
          actorId: '212', clubId: '42', clientId: '7', permissions: work,
          night: { id: '7', businessDate: new Date(now).toISOString().slice(0, 10),
            opensAt: new Date(now - 3600000).toISOString(), closesAt: new Date(now + 3600000).toISOString() },
          categories: { version: '1', primary: { id: '1', name: 'Бар' }, extras: [] },
          halls: [{ id: '5', name: 'Основной зал', tables: [{
            id: '1', number: 1, label: 'Стол 1', capacity: 6, status: 'reserved', bookingId: 'club',
          }] }],
          bookings: [{ id: 'club', tableId: '1', guestName: 'Гость клуба', guests: 3,
            status: 'BOOKED', source: 'PHONE', updatedAt: new Date(now).toISOString() }],
        } });
      }
      return route.fulfill({ status: 404, json: { code: 'not_found' } });
    });
    await page.goto(entry('club'));
    await telegramTheme(page, scheme);
    await expect(button('Мои бронирования')).toBeEnabled();
    await expect(button('Брони клуба')).toHaveCount(0);
    await expect(button('Гостевая программа')).toHaveCount(0);
    await expect(home.getByRole('button', { name: /Приглашения/ })).toHaveCount(1);
    await shot(page, prefix + 'promoter');
    await button('Приглашения').click();
    await expect(page.getByText('Приглашений пока нет.')).toBeVisible();
    expect(reads).toEqual(['?scope=promoter']);
    await button('Назад').click();
    await expect(home).toBeVisible();
    manager = true;
    await resume();
    await expect(button('Брони клуба')).toBeEnabled();
    await expect(button('Кабинет промоутера')).toHaveCount(0);
    await expect(button('Финансовая смена')).toHaveCount(0);
    await expect(button('Публикации в каналах')).toHaveCount(0);
    await expect(home.getByRole('button', { name: /Приглашения/ })).toHaveCount(1);
    await expect(home.getByRole('button', { name: /Поручения.*2/ })).toHaveCount(1);
    await shot(page, prefix + 'combined');
    for (const [name, suffix] of [['Мои бронирования', 'promo'], ['Фотоотчёты', 'content'], ['Рабочие уведомления', 'end']]) {
      const card = button(name);
      await card.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await expect(card).toBeInViewport({ ratio: 1 });
      await card.click({ trial: true });
      await shot(page, prefix + 'combined-' + suffix);
    }
    expect(reads).toEqual(['?scope=promoter']);
    await button('Мои бронирования').click();
    await expect(page.getByText('Гость промоутера · стол 5')).toBeVisible();
    await expect(page.getByText('Гость клуба')).toHaveCount(0);
    expect(reads).toEqual(['?scope=promoter', 'own']);
    await button('Назад').click();
    await button('Брони клуба').click();
    await expect(page.getByRole('button', { name: /Гость клуба/ })).toBeVisible();
    await expect(page.getByText(/Гость промоутера/)).toHaveCount(0);
    await button('К разделам').click();
    await expect(button('Мои бронирования')).toBeEnabled();
    expect(reads.at(-1)).toBe('club');
    await button('Мои бронирования').click();
    await expect(page.getByText('Гость промоутера · стол 5')).toBeVisible();
    booking = false;
    await resume();
    await expect(home).toBeVisible();
    await expect(page.getByText(/Гость промоутера/)).toHaveCount(0);
    await expect(button('Мои бронирования')).toHaveCount(0);
    await expect(button('Календарь ночей')).toBeEnabled();
    channels = true;
    assigned = false;
    await resume();
    await expect(button('Публикации в каналах')).toBeEnabled();
    await expect(button('Брони клуба')).toBeEnabled();
    await expect(button('Календарь ночей')).toHaveCount(0);
    await expect(button('Приглашения')).toHaveCount(0);
    await expect(home.getByRole('button', { name: /Поручения/ })).toHaveCount(0);
    channels = false;
    await resume();
    await expect(button('Публикации в каналах')).toHaveCount(0);
    await expect(button('Брони клуба')).toBeEnabled();
    foreign = true;
    await resume();
    await expect(home).toHaveCount(0);
    await expect(button('Брони клуба')).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

test('hall overview keeps both alerts visible and corrects the departed party by session ID', async ({ page }) => {
  const permissions = ['client.club.operations.read', 'client.club.operations.seat'];
  const now = Date.now();
  const at = (minutes: number) => new Date(now + minutes * 60000).toISOString();
  const session = (id: string, promoterId: string, status: string) => ({
    id, tableId: '5', tableNumber: 5, status, openedAt: at(id === '801' ? -120 : -20),
    capacity: 6, version: '3', canEdit: true, corrections: [],
    details: { guests: 4, note: 'Тихий стол', sourceKind: 'PROMOTER', promoterId },
  });
  const reserved = [1, 2, 4, 7, 8, 11, 14, 15, 17, 19, 23, 24, 26];
  const payload = {
    clientId: '7', clubId: '42', actorId: '212', permissions, canEditSeatings: true, seatingSourceSupported: true,
    night: { id: '7', businessDate: at(-180).slice(0, 10), opensAt: at(-180), closesAt: at(240) },
    categories: { version: '1', primary: { id: '1', name: 'Бар' }, extras: [] },
    halls: ['Основной зал', 'Лаунж', 'Веранда'].map((name, i) => ({
      name, id: String(i + 1), tables: Array.from({ length: 10 }, (_, j) => {
        const number = i * 10 + j + 1;
        return {
          number, capacity: 6, id: String(number), label: 'Стол ' + number,
          status: reserved.includes(number) ? 'reserved' : number === 5 ? 'seated' : 'free',
          bookingId: reserved.includes(number) ? 'b' + number : null, sessionId: number === 5 ? '802' : null,
        };
      }),
    })),
    bookings: reserved.map(n => ({
      id: 'b' + n, tableId: String(n), guestName: 'Гость ' + n, status: 'BOOKED', source: 'CLUB',
      arrivalBy: at(n === 1 ? -30 : 5), waitUntil: at(n === 1 ? -10 : 25),
      entryStatus: n === 11 ? 'DENIED' : null, updatedAt: at(-50),
    })),
    seatings: [session('801', '314', 'CLOSED'), session('802', '322', 'OPEN')],
    promoters: [{ id: '314', name: 'Анна Орлова' }, { id: '322', name: 'Борис Волков' }, { id: '335', name: 'Лев Петров' }],
  };
  const writes: unknown[] = [];
  await page.route('**/api/**', (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path.endsWith('/context')) return route.fulfill({ json: { clients: [] } });
    if (path.endsWith('/profile')) return route.fulfill({ json: {
      id: '42', clientId: '7', name: 'Полюс', clientName: 'Клубы', version: '1',
      timezone: 'Europe/Moscow', businessRole: 'FLOOR_MANAGER', managerProfile: true,
      permissions: ['client.club.read', ...permissions], availableActions: [],
    } });
    if (path.endsWith('/operations')) {
      if (req.method() === 'GET') return route.fulfill({ json: payload });
      writes.push(req.postDataJSON());
      return route.fulfill({ status: 409, json: { code: 'version_conflict' } });
    }
    return route.fulfill({ status: 404, json: { code: 'not_found' } });
  });
  await page.goto(entry('club'));
  const button = (name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
  const tiles = page.locator('.night-grid-tile');
  await expect(tiles).toHaveCount(30);
  for (const n of [1, 11]) {
    await expect(button('Стол ' + n)).toHaveAccessibleDescription(/Требует внимания/);
    await expect(button('Стол ' + n).locator('.staff-tile-alert')).toBeInViewport({ ratio: 1 });
  }
  const area = await page.locator('.night-work-content').boundingBox();
  const full = await tiles.evaluateAll((nodes, box) => nodes.filter(el => {
    const rect = el.getBoundingClientRect();
    return rect.top >= box.y && rect.bottom <= box.y + box.height;
  }).length, area!);
  expect(full).toBeGreaterThanOrEqual(18);
  await button('Стол 11').click();
  await expect(page.getByText('Вход запрещён', { exact: true })).toBeVisible();
  await button('К столам').click();
  await button('Стол 1').click();
  await expect(page.getByText(/Срок ожидания истёк.*бронь действует/)).toBeVisible();
  await button('К столам').click();
  await expect(button('Финансы')).toHaveCount(0);
  await button('История посадок').click();
  await button(/№801/).click();
  await button('Изменить посадку').click();
  await button(/Чей стол.*Анна/).click();
  await button(/Лев Петров/).click();
  const review = page.getByRole('region', { name: 'Проверка исправления' });
  await expect(review).toContainText(/Стол №5.*\d\d:\d\d.*Посадка №801 · Гости ушли/);
  await expect(review).toContainText(/Анна Орлова.*Лев Петров.*№802.*Борис Волков.*без изменений/);
  const submit = button('Исправить посадку №801');
  await expect(submit).toBeDisabled();
  await page.getByLabel('Причина исправления').fill('Сверили у компании');
  await submit.click();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toEqual({
    action: 'correct_seating', tableId: '5', nightId: '7', sessionId: '801', sourceAction: 'CHOOSE',
    promoterId: '335', guests: 4, note: 'Тихий стол', expectedVersion: '3', reason: 'Сверили у компании',
  });
});
