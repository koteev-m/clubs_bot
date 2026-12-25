import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';
import { telegramTheme } from './telegram-theme';

const path = '/api/client/clubs/42';
const root =
  '/app?mode=client&screen=club&resource=42#tgWebAppData=' +
  encodeURIComponent(
    new URLSearchParams({
      user: JSON.stringify({ id: 887121, first_name: 'Synthetic' }),
      auth_date: '1',
      hash: 'fixture',
    }).toString(),
  ) +
  '&tgWebAppVersion=7.10&tgWebAppPlatform=ios';
const night = {
  id: '11',
  title: 'Город после полуночи',
  date: '2026-12-25',
  start: '2026-12-25T19:00:00Z',
  cutoff: '2026-12-25T20:00:00Z',
  until: '2026-12-25T23:00:00Z',
  end: '2026-12-26T03:00:00Z',
  timezone: 'Europe/Moscow',
  conditions: 'На входе покажите QR или назовите имя.',
  rule: 'OPEN',
  enabled: true,
  open: true,
};
const report = {
  manual: 3,
  named: 1,
  electronic: 4,
  arrivals: 2,
  bookings: { BOOKED: 1 },
};
const another = {
  ...night,
  id: '12',
  title: 'Диско на крыше',
  date: '2026-12-26',
  start: '2026-12-26T19:00:00Z',
  cutoff: '2026-12-26T20:00:00Z',
  until: '2026-12-26T23:00:00Z',
  end: '2026-12-27T03:00:00Z',
};
async function mock(page: Page, role: 'combined' | 'club' | 'simple', fresh = false) {
  let savedOnSecondNight = 0;
  const boss = role !== 'combined';
  const changes: Record<string, unknown>[] = [];
  const posterUrl = '/api/guest-cabinet/clubs/42/showcase/11/43afb3fe-56a1-4c03-8d43-cf7c77703592/full';
  const poster = {
    url: posterUrl,
    alt: 'Афиша вечеринки',
    width: 560,
    height: 280,
  };
  const image = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 560;
    canvas.height = 280;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#171023';
    ctx.fillRect(0, 0, 560, 280);
    ctx.strokeStyle = '#c68ffc';
    ctx.lineWidth = 3;
    for (let i = 0; i < 23; i++) {
      ctx.beginPath();
      ctx.ellipse(428 + i * 4, 164 - i * 3, 82 + i, 130 + i * 2, 0.45 + i * 0.035, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = '#f4e8ff';
    ctx.font = 'bold 26px sans-serif';
    ctx.fillText('МИКС   /   25 ДЕК', 34, 50);
    ctx.font = 'bold 46px sans-serif';
    ctx.fillText('ГОРОД', 33, 131);
    ctx.fillText('ПОСЛЕ', 33, 182);
    ctx.fillText('ПОЛУНОЧИ', 33, 233);
    return canvas.toDataURL().split(',')[1];
  });
  let revoked = false;
  let music = false;
  let lists = true;
  let personal = true;
  let editing = boss;
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname;
    if (p === posterUrl)
      return route.fulfill({
        contentType: 'image/png',
        body: Buffer.from(image, 'base64'),
      });
    if (p.endsWith('/context')) return route.fulfill({ json: { clients: [] } });
    if (p === path + '/promoter/guest-lists')
      return route.fulfill({ json: { timezone: night.timezone, nights: [], lists: [] } });
    if (p === '/api/guest-cabinet-invitations/staff/clubs/42' && url.searchParams.get('scope') === 'promoter')
      return route.fulfill({ json: { canIssue: true, canAdmit: false, nights: [], invitations: [] } });
    if (p === '/api/guest-club-music/42/staff' && music && req.method() === 'GET')
      return route.fulfill({
        json: {
          upload: true,
          publish: false,
          catalogue: { items: [], next: null },
          nights: [night, another].map(({ id, title, date }) => ({ id, title, date })),
        },
      });
    if (p === path + '/profile')
      return route.fulfill({
        json: {
          id: '42',
          clientId: '7',
          name: role === 'simple' ? 'Клуб на набережной' : 'Микс',
          clientName: 'Клубы',
          timezone: night.timezone,
          availableActions: [],
          clubBotService: false,
          promoDesk: lists,
          businessRole: boss ? 'CLUB_MANAGER' : 'FLOOR_MANAGER',
          promoterAssigned: !boss,
          managerProfile: !boss,
          positionTitle: boss ? undefined : 'Координатор зала',
          permissions: [
            'client.club.read',
            ...(boss ? ['client.club.calendar.write'] : []),
            'client.club.operations.read',
            'client.club.operations.seat',
            ...(!boss ? ['client.club.promoter.booking'] : []),
            ...(!boss && lists && personal ? ['client.club.promoter.guest_lists'] : []),
          ],
          guestProgramPermissions: boss
            ? []
            : [...(lists && personal ? ['invitations.issue'] : []), ...(music ? ['music.upload'] : [])],
          staffTaskPendingCount: 2,
        },
      });
    if (p === path + '/channel-posts/access') return route.fulfill({ json: { allowed: false } });
    if (p === path + '/calendar' && req.method() === 'GET')
      return route.fulfill({
        json: {
          clubId: '42',
          name: 'Микс',
          timezone: night.timezone,
          version: '1',
          canWrite: true,
          promoDesk: boss,
          weekly: [],
          holidays: [],
          exceptions: [],
          invalidDates: [],
          reconciliation: { businessDate: night.date, storedDates: [] },
          nights: [night, another].map((n) => ({
            businessDate: n.date,
            timezone: n.timezone,
            opensAt: n.date + 'T22:00+03:00',
            closesAt: n.end.slice(0, 10) + 'T06:00+03:00',
            nightId: n.id,
            source: 'WEEKEND_RULE',
          })),
        },
      });
    if (p === path + '/promo') {
      if (revoked || !lists) return route.fulfill({ status: 404, json: { code: 'not_found' } });
      const setup = fresh && !changes.length;
      const nights = [night, another].map((n) =>
        fresh && !changes.some((c) => c.night === n.id)
          ? { ...n, open: false, enabled: false, rule: 'INHERIT' }
          : n,
      );
      const focus = nights[url.searchParams.get('night') === '12' ? 1 : 0];
      if (req.method() === 'POST') {
        const body = req.postDataJSON();
        changes.push(body);
        if (body.action === 'manual' && body.night === '12') savedOnSecondNight += body.names.length;
        if (body.action === 'resolve')
          return route.fulfill({
            json: { team: 'Ритм', club: 'Микс', lead: false, joined: false },
          });
        if (body.action === 'prepare')
          return route.fulfill({
            json: {
              prepared: 'prepared-test',
              link: 'https://t.me/ExampleBot?startapp=gc_42_s_example',
            },
          });
        if (body.action === 'source')
          return route.fulfill({
            json: {
              kind: 'source',
              poster: { preview: poster, full: poster },
              list: '5',
              linkId: 'abc',
              link: 'https://t.me/ExampleBot?startapp=gc_42_s_example',
              title: night.title,
              author: body.shared ? 'Ритм' : 'Мария Соколова',
              until: night.until,
              cutoff: night.cutoff,
              conditions: night.conditions,
            },
          });
        return route.fulfill({ json: { kind: 'saved' } });
      }
      return route.fulfill({
        json: {
          clubId: '42',
          club: role === 'simple' ? 'Клуб на набережной' : 'Микс',
          days: setup ? '' : '56',
          boss: boss && editing,
          edit: editing,
          personal: !boss && personal,
          revision: '3',
          roster: '2',
          focus,
          nights,
          teams:
            role === 'simple'
              ? []
              : [
                  {
                    id: '3',
                    name: 'Ритм',
                    edit: editing,
                    enabled: !setup,
                    open: !setup,
                    lead: !boss,
                    member: boss ? undefined : '55',
                    sales: 'ALL',
                    used: setup ? 0 : 8 + (focus.id === another.id ? savedOnSecondNight : 0),
                    quota: setup ? undefined : '15',
                    report,
                    until: focus.until,
                    cutoff: focus.cutoff,
                    conditions: focus.conditions,
                    people: [
                      {
                        id: '55',
                        name: 'Мария Соколова',
                        lead: true,
                        booking: 'on',
                        report,
                      },
                      {
                        id: '56',
                        name: 'Лев Мартынов',
                        booking: 'off',
                        report,
                      },
                      {
                        id: '57',
                        name: 'Юлия Светлова',
                        booking: 'off',
                        report,
                      },
                    ],
                  },
                ],
        },
      });
    }
    if (p === path + '/operations')
      return route.fulfill({
        json: {
          actorId: '212',
          clubId: '42',
          clientId: '7',
          permissions: ['client.club.operations.read'],
          halls: [],
          night: {
            id: '11',
            businessDate: night.date,
            opensAt: night.start,
            closesAt: night.end,
          },
          categories: {
            version: '1',
            primary: { id: '1', name: 'Бар' },
            extras: [],
          },
        },
      });
    return route.fulfill({ status: 404 });
  });
  return {
    changes,
    errors,
    sections: (own: boolean, editor: boolean) => {
      personal = own;
      editing = editor;
    },
    access: (allowMusic: boolean, allowLists: boolean) => {
      music = allowMusic;
      lists = allowLists;
    },
    revoke: () => {
      revoked = true;
    },
  };
}

for (const [width, scheme] of [
  [320, 'dark'],
  [390, 'light'],
  [430, 'dark'],
] as const) {
  for (const role of ['club', 'simple', 'combined'] as const)
    test(role + ' collections ' + width, async ({ page }, info) => {
      const shot = async (scene: string) => {
        await page.evaluate(async () => {
          await document.fonts.ready;
          await Promise.all(Array.from(document.images, (i) => i.decode()));
        });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        if (process.env.CLB_PROMO_SHOTS)
          await page.screenshot({
            path: join(
              process.env.CLB_PROMO_SHOTS,
              [info.project.name, width, role, scene].join('-') + '.png',
            ),
            animations: 'disabled',
          });
      };
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await page.setViewportSize({ width, height: 844 });
      const server = await mock(page, role);
      await page.goto(root);
      await telegramTheme(page, scheme);
      if (role === 'combined') {
        const launch = button('Приглашения и списки');
        await expect(launch).toBeInViewport();
        await shot('home');
        await launch.click();
        await expect(button('Пригласить друзей')).toBeVisible();
        await shot('actions');
        await page.getByLabel('Выберите вечеринку').selectOption('12');
        await expect(page.getByRole('heading', { name: another.title })).toBeVisible();
        await button('Вставить список').click();
        await page.getByLabel('От чьего имени').selectOption('55');
        const names = [
          'Дарья Жукова',
          'Виктор Крылов',
          'Лиза Власова',
          'Павел Петров',
          'Марк Орлов',
          'Алина Шмидт',
          'Елена Петрова',
          'Пётр Белов',
          'Лика Кузнецова',
          'Артём Жуков',
          'Юрий Фёдоров',
          'Ольга Смирнова',
        ];
        await page.getByLabel('По одному гостю на строку').fill(names.join('\n'));
        await button('Проверить список').click();
        await expect(button('Добавить выбранных · 0')).toBeDisabled();
        await button('Выбрать первые 7 подходящих').click();
        await shot('bulk');
        const commitNames = button('Добавить выбранных · 7');
        await commitNames.scrollIntoViewIfNeeded();
        await commitNames.click({ trial: true });
        await shot('selected');
        await button('Добавить выбранных · 7').click();
        await expect(page.getByText('Сохранено 7 · осталось строк 5')).toBeVisible();
        expect(server.changes[0]).toMatchObject({
          names: names.slice(0, 7),
          member: '55',
          night: '12',
        });
        await expect(page.getByLabel('По одному гостю на строку')).toHaveValue(names.slice(7).join('\n'));
        await shot('remainder');
        const refreshed = page.waitForResponse((r) => r.url().includes('/promo?night=12'));
        await page.evaluate(() => window.dispatchEvent(new Event('client-session-resumed')));
        await refreshed;
        await expect(page.getByText('Занято 15 из 15')).toBeVisible();
        await expect(page.getByLabel('По одному гостю на строку')).toHaveValue(names.slice(7).join('\n'));
        page.once('dialog', (d) => d.accept());
        await button('Назад').click();
        await expect(page.getByRole('heading', { name: another.title })).toBeVisible();
        await page.getByLabel('Выберите вечеринку').selectOption('11');
        await expect(page.getByRole('heading', { name: night.title })).toBeVisible();
        await button('Поделиться записью').click();
        await page.getByLabel('От чьего имени').selectOption('55');
        await button('Общая ссылка команды').click();
        await expect(button('Скопировать текст и ссылку')).toBeVisible();
        await expect(page.getByAltText('Афиша вечеринки')).toBeVisible();
        await shot('card');
        await page.getByText('Скачать афишу').scrollIntoViewIfNeeded();
        await shot('card-bottom');
        expect(server.changes[1]).toMatchObject({
          action: 'source',
          shared: true,
          member: '55',
        });
        server.revoke();
        await page.evaluate(() => window.dispatchEvent(new Event('client-session-resumed')));
        await expect(button('Скопировать текст и ссылку')).toHaveCount(0);
      } else {
        await page.locator('.pc-access').first().click();
        await button('Постоянное расписание').click();
        await expect(button('Все рабочие ночи')).toBeVisible();
        await shot('schedule');
        await button('Назад').click();
        await page.locator('.pc-access').click();
        await expect(page.getByLabel('Вход по списку до')).toHaveValue('2026-12-26T02:00');
        await expect(page.getByText('26 декабря 2026 · 02:00', { exact: true })).toBeVisible();
        await shot('rule');
        const save = button('Сохранить на 25.12.2026');
        await save.scrollIntoViewIfNeeded();
        await shot('save');
        await save.click();
        await expect(page.getByText('Сохранено', { exact: true })).toBeVisible();
        expect(server.changes[0]).toMatchObject({
          night: '11',
          cutoff: new Date(night.cutoff).toISOString(),
          until: new Date(night.until).toISOString(),
        });
        if (role === 'club') {
          await button('Назад').click();
          await button('Команды и результаты').click();
          await expect(page.getByText('Осталось 7')).toBeVisible();
          await shot('team');
          await page.getByText('Бронирование столов').click();
          await page.getByLabel(/Лев Мартынов/).check();
          await page.getByLabel(/Юлия Светлова/).check();
          const grant = button('Выдать · 2');
          await grant.scrollIntoViewIfNeeded();
          await shot('grant');
          page.once('dialog', (d) => d.accept());
          await grant.click();
          await expect.poll(() => server.changes.length).toBe(2);
          expect(server.changes[1]).toMatchObject({
            people: ['56', '57'],
            grant: true,
            confirmed: true,
          });
        }
      }
      expect(server.errors).toEqual([]);
    });
}

test('external user checks the team and must personally accept before opening it', async ({ page }) => {
  const server = await mock(page, 'combined');
  const code = 'b'.repeat(32);
  const launch = 'pm_42_' + code;
  const init = new URLSearchParams({
    start_param: launch,
    user: JSON.stringify({ id: 887121 }),
    hash: 'fixture',
  }).toString();
  await page.goto(
    '/app?mode=cabinet#' +
      new URLSearchParams({
        tgWebAppData: init,
        tgWebAppStartParam: launch,
        tgWebAppVersion: '7.10',
        tgWebAppPlatform: 'ios',
      }),
  );
  await expect(page.getByText('Микс · Участник')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Ритм' })).toBeVisible();
  expect(server.changes).toEqual([{ action: 'resolve', code }]);
  await page.getByRole('button', { name: 'Принять приглашение' }).click();
  await expect(page.getByRole('heading', { name: night.title })).toBeVisible();
  expect(server.changes).toEqual([
    { action: 'resolve', code },
    { action: 'join', code },
  ]);
  expect(server.errors).toEqual([]);
});

test('only explicit user choice opens the prepared message, cancelling is not delivery', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 320, height: 844 });
  const server = await mock(page, 'combined');
  await page.goto(root.replace('Version=7.10', 'Version=8.0'));
  await telegramTheme(page, 'dark');
  await page.evaluate(() => {
    const app = (window as unknown as { Telegram: { WebApp: { shareMessage: unknown } } }).Telegram.WebApp;
    app.shareMessage = (id: string, done: (value: boolean) => void) => {
      if (id !== 'prepared-test') throw new Error('Wrong prepared card');
      done(false);
    };
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Приглашения и списки').click();
  await button('Пригласить друзей').click();
  await page.getByLabel('От чьего имени').selectOption('55');
  await button('Подготовить ссылку').click();
  await expect(button('Выбрать чаты в Telegram')).toBeVisible();
  expect(server.changes).toHaveLength(1);
  const share = button('Выбрать чаты в Telegram');
  await expect(page.getByAltText('Афиша вечеринки')).toBeVisible();
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(Array.from(document.images, (i) => i.decode()));
  });
  await share.click({ trial: true });
  if (process.env.CLB_PROMO_SHOTS)
    await page.screenshot({
      path: join(process.env.CLB_PROMO_SHOTS, info.project.name + '-320-telegram.png'),
      animations: 'disabled',
    });
  await share.click();
  await expect(page.getByText('Выбор чата отменён.')).toBeVisible();
  expect(server.changes[1]).toEqual({
    action: 'prepare',
    list: '5',
    linkId: 'abc',
  });
  expect(server.errors).toEqual([]);
});

test('long input requires explicit selection and preserves every remaining name', async ({ page }) => {
  const server = await mock(page, 'combined');
  await page.goto(root);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Приглашения и списки').click();
  await button('Вставить список').click();
  await page.getByLabel('От чьего имени').selectOption('own');
  const input = page.getByLabel('По одному гостю на строку');
  const names = Array.from(
    { length: 53 },
    (_, i) => 'Анна ' + String.fromCharCode(65 + Math.floor(i / 26), 65 + (i % 26)),
  );
  await input.fill(names.join('\n'));
  await button('Проверить список').click();
  await expect(button('Добавить выбранных · 0')).toBeDisabled();
  await button('Выбрать первые 50 подходящих').click();
  await button('Добавить выбранных · 50').click();
  await expect(input).toHaveValue(names.slice(50).join('\n'));
  await button('Проверить список').click();
  await button('Добавить выбранных · 3').click();
  await expect(input).toHaveValue('');
  expect(server.changes.map((c) => c.names)).toEqual([names.slice(0, 50), names.slice(50)]);
});

test('a new team collection opens directly on the chosen party without changing the other night', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const server = await mock(page, 'club', true);
  await page.goto(root.replace('screen=club', 'screen=calendar'));
  await telegramTheme(page, 'light');
  const entry = page.getByRole('button', {
    name: /Гостевые списки.*Запись закрыта/,
  });
  await expect(entry).toHaveCount(2);
  await entry.last().scrollIntoViewIfNeeded();
  await entry.last().click({ trial: true });
  if (process.env.CLB_PROMO_SHOTS)
    await page.screenshot({
      path: join(process.env.CLB_PROMO_SHOTS, info.project.name + '-390-calendar.png'),
      animations: 'disabled',
    });
  await entry.last().click();
  await expect(page.getByRole('heading', { name: another.title })).toBeVisible();
  await page.getByRole('button', { name: 'Открыть', exact: true }).click();
  await page.getByLabel('Ритм', { exact: true }).check();
  await page.getByLabel('Мест в списке', { exact: false }).fill('15');
  await page.getByRole('button', { name: 'Сохранить на 26.12.2026' }).click();
  await expect(page.getByText('Сохранено', { exact: true })).toBeVisible();
  expect(server.changes).toHaveLength(1);
  expect(server.changes[0]).toMatchObject({
    action: 'date',
    rule: 'OPEN',
    night: '12',
    slots: [{ team: '3', enabled: true, quota: '15' }],
  });
  await page.getByRole('button', { name: 'Назад', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Календарь клуба' })).toBeVisible();
  await expect(entry).toHaveCount(1);
  await expect(page.getByRole('button', { name: /Гостевые списки.*Запись открыта/ })).toHaveCount(1);
  expect(server.errors).toEqual([]);
});

for (const scheme of ['light', 'dark'] as const) {
  test('employee music and lists keep separate state and grants · ' + scheme, async ({ page }, info) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const server = await mock(page, 'combined');
    server.access(true, true);
    await page.goto(root);
    await telegramTheme(page, scheme);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const music = button('Музыка');
    const lists = button('Приглашения и списки');
    const date = page.getByLabel('Сменить дату');
    const resume = () =>
      page.evaluate(() => {
        window.dispatchEvent(new Event('blur'));
        window.dispatchEvent(new Event('client-session-resumed'));
      });
    const capture = async (name: string) => {
      if (!process.env.CLB_PROMO_SHOTS) return;
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(Array.from(document.images, (i) => i.decode()));
      });
      await page.screenshot({
        path: join(process.env.CLB_PROMO_SHOTS, [info.project.name, scheme, name].join('-') + '.png'),
        animations: 'disabled',
      });
    };
    await expect(music).toBeVisible();
    await expect(lists).toBeVisible();
    await date.selectOption(another.id);
    await expect(page.getByRole('heading', { name: another.title })).toBeVisible();
    await capture('selected');
    await lists.click();
    await expect(page.getByRole('heading', { name: another.title })).toBeVisible();
    await expect(button('Пригласить друзей')).toBeVisible();
    await capture('lists');
    await button('Назад').click();
    await expect(date).toHaveValue(another.id);
    await music.scrollIntoViewIfNeeded();
    await music.click({ trial: true });
    await capture('work');
    await music.click();
    await button('Добавить трек или DJ-сет').click();
    await button('DJ-сет').click();
    const title = page.getByLabel('Название', { exact: true });
    await title.fill('Эхо города');
    await title.blur();
    await capture('editor');
    const dialogs: string[] = [];
    const dismiss = async (dialog: import('@playwright/test').Dialog) => {
      dialogs.push(dialog.message());
      await dialog.dismiss();
    };
    page.on('dialog', dismiss);
    await button('Назад').click();
    await expect(title).toHaveValue('Эхо города');
    await page.evaluate(() => {
      const bridge = (
        window as unknown as {
          Telegram: { WebView: { receiveEvent: (name: string, value: object) => void } };
        }
      ).Telegram.WebView;
      bridge.receiveEvent('back_button_pressed', {});
    });
    await expect(title).toHaveValue('Эхо города');
    expect(dialogs).toHaveLength(2);
    page.off('dialog', dismiss);
    page.once('dialog', (dialog) => dialog.accept());
    await button('Назад').click();
    await expect(date).toHaveValue(another.id);
    await music.click();
    await expect(button('Добавить трек или DJ-сет')).toBeVisible();
    server.access(false, true);
    await resume();
    await expect(lists).toBeVisible();
    await expect(music).toHaveCount(0);
    await lists.click();
    await expect(button('Пригласить друзей')).toBeVisible();
    server.access(true, false);
    await resume();
    await expect(music).toBeVisible();
    await expect(lists).toHaveCount(0);
    server.access(true, true);
    await resume();
    await expect(lists).toBeVisible();
    await expect(music).toBeVisible();
    await expect(date).toHaveValue(night.id);
    expect(server.changes).toEqual([]);
    expect(server.errors).toEqual([]);
  });
}

test('individual sections close on partial revocation without losing the team or selected night', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const server = await mock(page, 'combined');
  server.sections(true, true);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const invite = button('Личные приглашения · вне списка');
  const own = button('Мои списки');
  const editor = page.locator('.pc-access');
  const refresh = async (enabled: boolean) => {
    server.sections(enabled, enabled);
    await page.evaluate(() => {
      window.dispatchEvent(new Event('blur'));
      window.dispatchEvent(new Event('client-session-resumed'));
    });
    await expect(button('Команды и результаты')).toBeVisible();
    await expect(page.getByLabel('Выберите вечеринку')).toHaveValue(another.id);
    for (const section of [invite, own, editor]) await expect(section).toHaveCount(enabled ? 1 : 0);
  };
  await page.goto(root);
  await telegramTheme(page, 'light');
  await page.getByLabel('Сменить дату').selectOption(another.id);
  await button('Гостевые списки').click();
  await invite.click();
  await expect(page.getByText('Приглашений пока нет.')).toBeVisible();
  await refresh(false);
  await refresh(true);
  await own.click();
  await expect(page.getByText('Списков пока нет.')).toBeVisible();
  await refresh(false);
  await refresh(true);
  await editor.click();
  await expect(page.getByLabel('Вход по списку до')).toBeVisible();
  await refresh(false);
  await refresh(true);
  expect(server.errors).toEqual([]);
  expect(server.changes).toEqual([]);
});

test('regular schedule closes if the club authority ends but team access survives', async ({ page }) => {
  const server = await mock(page, 'club');
  await page.goto(root);
  await telegramTheme(page, 'dark');
  await page.locator('.pc-access').first().click();
  await page.getByRole('button', { name: 'Постоянное расписание' }).click();
  await expect(page.getByRole('button', { name: 'Все рабочие ночи' })).toBeVisible();
  server.sections(false, false);
  await page.evaluate(() => window.dispatchEvent(new Event('client-session-resumed')));
  await expect(page.getByRole('button', { name: 'Команды и результаты' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Постоянное расписание' })).toHaveCount(0);
  expect(server.changes).toEqual([]);
});
