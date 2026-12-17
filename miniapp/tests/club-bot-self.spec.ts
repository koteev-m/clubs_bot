import { randomUUID } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import { join } from 'node:path';
import { telegramTheme } from './telegram-theme';

const signed = (credential: string) => '#' + new URLSearchParams({
  tgWebAppData: credential, tgWebAppVersion: '9.6', tgWebAppPlatform: 'ios',
});
const hook = (secret: string) => ({ 'X-Telegram-Bot-Api-Secret-Token': secret });
const actor = (credential: string) => ({ 'X-Telegram-Init-Data': credential });

async function photo(page: Page, step: string) {
  for (const [width, theme] of [[320, 'light'], [390, 'dark']] as const) {
    await page.setViewportSize({ width, height: 844 });
    await telegramTheme(page, theme, page.locator(step === 'guest' ? '.gc-shell' : '.client-cabinet'));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    if (step === 'closed-pause' || step === 'menu-retry') {
      const alert = page.getByRole('alert').filter({ hasText: step === 'closed-pause' ? 'Приостановить бота?' : 'Требуется проверка' });
      await alert.scrollIntoViewIfNeeded();
      await expect(alert).toBeInViewport({ ratio: 0.9 });
    }
    if (process.env.CLB_BOT_SHOTS) await page.screenshot({
      path: join(process.env.CLB_BOT_SHOTS, test.info().project.name + '-' + step + '-' + width + '.png'), fullPage: true,
    });
  }
}

test('create, connect, private owner visit, publish, scoped guest and disconnect on Ktor', async ({ page, request, context }, info) => {
  const engine = info.project.name;
  const bot = engine === 'chromium' ? 803001 : 803002;
  const [club] = await (await request.get('/fixture/managed/seed/' + engine)).json();
  const owner = (await (await request.get('/fixture/managed/identity/owner')).json()).initData;
  const api = '/api/client/clubs/' + club.clubId + '/telegram-bot';
  const get = async () => (await request.get(api, { headers: actor(owner) })).json();
  const identity = async (person: string) => (await request.get('/fixture/club-bot/' + bot + '/' + person)).json();
  await context.addInitScript(() => {
    Object.assign(window, { TelegramWebviewProxy: {
      postEvent(kind: string, raw: string) {
        if (kind === 'web_app_open_tg_link') sessionStorage.setItem('opened', JSON.parse(raw).path_full);
      },
    } });
  });
  await context.route('https://t.me/**', route => route.abort());
  const enter = async () => {
    await page.goto('/app?mode=client&screen=management&resource=' + club.clubId + signed(owner));
    await page.getByRole('button', { name: /Отдельный бот клуба/ }).click();
  };
  await enter();
  await expect(page.getByRole('heading', { name: 'Свой бот для гостей' })).toBeVisible();
  await photo(page, 'create');
  await page.getByRole('button', { name: 'Создать бота' }).click();
  await expect(page.getByText('Завершите создание в Telegram')).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('opened'))).toMatch(/^\/newbot\/RiverManagerBot\/.+\?name=/);
  const candidate = { update_id: bot, managed_bot: {
    user: { id: 998102, is_bot: false, first_name: 'Owner' },
    bot: { id: bot, is_bot: true, first_name: 'River', username: 'River' + bot + 'Bot' },
  } };
  const event = await request.post('/telegram/club-manager', { headers: hook('M'.repeat(48)), data: candidate });
  expect(event.status()).toBe(200);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.getByRole('button', { name: 'Подключить @River' + bot + 'Bot' }).click();
  await expect(page.getByText('Готов к проверке')).toBeVisible({ timeout: 20000 });
  await photo(page, 'check');
  const state = await get();
  const verifier = await identity('owner');
  const launch = new URL(state.preview);
  await page.getByRole('button', { name: 'Открыть своего бота' }).click();
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('opened'))).toContain(launch.search);
  const start = await request.post('/telegram/club-bot/' + verifier.entry, {
    headers: hook(verifier.webhook), data: { update_id: 1, message: {
      chat: { id: verifier.user, type: 'private' }, from: { id: verifier.user, is_bot: false },
      date: Math.floor(Date.now() / 1000), text: '/start ' + launch.searchParams.get('start'),
    } },
  });
  expect(start.status()).toBe(200);
  const href = new URL((await start.json()).reply_markup.inline_keyboard[0][0].web_app.url);
  expect(href.pathname).toBe('/club-bot/' + verifier.entry);
  const guest = await context.newPage();
  const routes: string[] = [];
  guest.on('request', r => { if (r.url().includes('/api/')) routes.push(new URL(r.url()).pathname); });
  // Telegram auth_date is second-granularity. A signature from the binding second is intentionally stale.
  const boundary = Math.floor(Date.now() / 1000);
  await expect.poll(() => Math.floor(Date.now() / 1000)).toBeGreaterThan(boundary);
  expect(href.hash).toMatch(/^#visit=[0-9a-f-]{36}$/);
  await guest.goto(href.pathname + href.hash + '&' + signed((await identity('owner')).initData).slice(1));
  await expect(guest.locator('.gc-shell')).toContainText('First');

  // The supervisor installs the menu while the owner is away. Telegram accepts it but readback fails.
  const calls = async (): Promise<string[]> => (await request.get('/fixture/club-menu/calls')).json();
  const beforeMenu = (await calls()).length;
  expect((await request.post('/fixture/club-menu/readback')).status()).toBe(204);
  const failed = await get();
  expect(failed.pending).toBe('OPEN_BUTTON');
  expect(failed.issue).toBe('UNAVAILABLE');
  const recovery: string[] = [];
  page.on('request', req => {
    if (req.url().endsWith(api + '/commands')) recovery.push(req.postDataJSON().action);
    if (req.url().endsWith(api + '/sync')) recovery.push('sync');
  });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const retry = page.getByRole('button', { name: 'Повторить настройку' });
  await expect(retry).toBeEnabled();
  expect(recovery).toEqual([]);
  await page.getByRole('button', { name: 'Обновить состояние' }).click();
  await expect(retry).toBeEnabled();
  expect((await get()).pending).toBe('OPEN_BUTTON');
  await page.getByText('Если кнопка не появилась').click();
  await expect(page.getByText(/Права сотрудникам придётся выдать снова/)).toBeVisible();
  await photo(page, 'menu-retry');
  await retry.click();
  await expect(page.getByRole('button', { name: 'Обновить состояние' })).toBeEnabled();
  const menuCalls = (await calls()).slice(beforeMenu).filter(name =>
    ['getChatMenuButton', 'setChatMenuButton', 'getMyName', 'setMyName'].includes(name));
  expect(recovery).toEqual(['sync', 'RETRY', 'sync']);
  expect(menuCalls).toEqual([
    'getChatMenuButton', 'setChatMenuButton', 'getChatMenuButton',
    'getChatMenuButton', 'getChatMenuButton', 'getMyName', 'setMyName', 'getMyName',
  ]);
  const restored = await get();
  expect(restored.proofUntil).toBe(failed.proofUntil);
  expect(restored.ready).toBe(true);
  expect(restored.issue).toBe('');
  expect(restored.pending).toBe('');
  await page.getByRole('button', { name: 'Опубликовать бота' }).click();
  await expect(page.getByText('Бот опубликован')).toBeVisible();
  await expect(page.getByText(/Продлевать доступ не нужно/)).toBeVisible();
  await expect(page.getByText(/Закрытая проверка действует/)).toHaveCount(0);
  await photo(page,'published');
  await page.getByText('Безопасность и отключение').click();
  await page.getByRole('button', { name: 'Приостановить', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('После проверки опубликуйте бота');
  await page.getByRole('button', { name: 'Оставить как есть' }).click();
  await page.getByText('Безопасность и отключение').click();
  const guestLink = new URL(await page.getByLabel('Гостевая ссылка').inputValue());
  expect(guestLink.origin + guestLink.pathname).toBe('https://t.me/River' + bot + 'Bot');
  expect(guestLink.search).toMatch(/^\?start=club_[a-f0-9]{20}$/);
  expect(guestLink.hash).toBe('');
  expect(guestLink.href).not.toContain(verifier.entry);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Скачать QR' }).click();
  const qr = await download;
  if (process.env.CLB_BOT_SHOTS) {
    await qr.saveAs(join(process.env.CLB_BOT_SHOTS, engine + '-qr.png'));
    console.log('synthetic QR expected', engine, guestLink.href);
  }
  const published = Math.floor(Date.now() / 1000);
  await expect.poll(() => Math.floor(Date.now() / 1000)).toBeGreaterThan(published);
  const guestA = await identity('guest-a');
  const publicStart = await request.post('/telegram/club-bot/' + verifier.entry, {
    headers: hook(verifier.webhook), data: { update_id: 2, message: {
      chat: { id: guestA.user, type: 'private' }, from: { id: guestA.user, is_bot: false },
      date: Math.floor(Date.now() / 1000), text: '/start ' + guestLink.searchParams.get('start'),
    } },
  });
  const welcome = await publicStart.json();
  expect(welcome.chat_id).toBe(guestA.user);
  const opened = new URL(welcome.reply_markup.inline_keyboard[0][0].web_app.url);
  expect(opened.href).toBe(href.origin + href.pathname);
  await guest.goto("about:blank");
  await guest.goto(opened.pathname + signed(guestA.initData));
  await expect(guest.locator('.gc-shell')).toContainText('First');
  await photo(guest,'guest');
  const branded = '/api/branded/' + verifier.entry + '/guest-cabinet';
  const current = await request.get(branded + '?club=' + club.clubId, { headers: actor(guestA.initData) });
  const home = await current.json();
  expect(home.bookings.map((v: { id: string }) => v.id)).toEqual([club.guestA]);
  expect(routes.length).toBeGreaterThan(2);
  expect(routes.every(url => url.startsWith('/api/branded/' + verifier.entry + '/'))).toBeTruthy();
  const id = club.clubId;
  const guestB = await identity('guest-b');
  const platformUser = (await (await request.get('/fixture/managed/identity/guest-a')).json()).initData;
  const root = '/api/branded/' + verifier.entry;
  const invoke = async (path: string, method = 'GET', data?: object, code = 200, auth = guestA.initData, key = randomUUID()) => {
    const result = await request.fetch(path, { method, data, headers: { ...actor(auth), 'Idempotency-Key': key } });
    const response = await result.json().catch(() => ({}));
    expect(result.status(), method + ' ' + path.split('/').slice(-2).join('/') + ' ' + (response.code ?? '')).toBe(code);
    return response;
  };
  const cabinet = branded + '/clubs/' + id;
  await invoke(cabinet + '/bookings/' + club.guestA + '/cancel', 'POST', {});
  const hold = await invoke(cabinet + '/holds', 'POST', { nightId: club.night, tableId: club.table });
  const body = { nightId: club.night, holdId: hold.id, arrivalAt: new Date(Date.now() + 900000).toISOString(),
    guests: 2, depositVersion: hold.depositRule.version, expectedDepositMinor: hold.depositRule.baseMinor };
  const idem = randomUUID();
  const booking = await invoke(cabinet + '/bookings', 'POST', body, 200, guestA.initData, idem);
  expect((await invoke(cabinet + '/bookings', 'POST', body, 200, guestA.initData, idem)).id).toBe(booking.id);
  await invoke(cabinet + '/bookings/' + booking.id + '/cancel', 'POST', {});
  const invites = root + '/guest-cabinet-invitations/clubs/' + id;
  await invoke(invites + '/resolve', 'POST', { token: club.invitation });
  await invoke(invites + '/accept', 'POST', { token: club.invitation });
  const lists = root + '/guest-list-registration/clubs/' + id;
  await invoke(lists + '/preview', 'POST', { token: club.list }, 200, guestB.initData);
  await invoke(lists + '/confirm', 'POST', { token: club.list, name: 'Анна Иванова' }, 200, guestB.initData);
  const support = root + '/guest-club-support/' + id + '/tickets';
  const ticket = await invoke(support, 'POST', { clubId: Number(id), topic: 'booking', text: 'Можно уточнить время?' }, 201);
  await invoke(support + '/my/' + ticket.id);
  await invoke(support + '/my/' + ticket.id, 'GET', undefined, 404, guestB.initData);
  for (const [prefix, auth] of [[root, guestA.initData], ['/api', platformUser]]) {
    const news = prefix + '/guest-club-news/clubs/' + id;
    const music = prefix + '/guest-club-music/' + id + '/' + club.track + '/favourite';
    const settings = await invoke(news, 'GET', undefined, 200, auth);
    const topics = prefix === root ? ['EVENTS'] : [];
    await invoke(news, 'PUT', { version: settings.version, topics, quietMode: 'NONE' }, 200, auth);
    expect((await invoke(news, 'GET', undefined, 200, auth)).topics).toEqual(topics);
    const saved = prefix === root;
    expect((await invoke(music, 'PUT', { saved }, 200, auth)).favourite).toBe(saved);
    expect((await invoke(music.slice(0, -'/favourite'.length), 'GET', undefined, 200, auth)).favourite).toBe(saved);
    if (process.env.CLB_LOCAL_CADDY === '1') {
      for (const [method, path] of [['PUT', news + '/extra'], ['PUT', music + '/'], ['PUT', support],
        ['DELETE', news], ['PATCH', music], ['PUT', news.replace('/clubs/', '/clubs%2F')]]) {
        await invoke(path, method, {}, 405, auth);
      }
    }
  }
  console.log('verified booking + replay/cancel, invitation, registration, support isolation, branded/platform subscriptions & favourites, proxy method restrictions');
  await page.getByRole('button', { name: 'Оформление и меню' }).click();
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const c = canvas.getContext('2d')!;
    c.fillStyle = '#124453'; c.fillRect(0, 0, 256, 256);
    c.fillStyle = '#d9ff92'; c.beginPath(); c.arc(128,128,90,0,Math.PI * 2); c.fill();
    c.fillStyle = '#124453'; c.font = 'bold 95px sans-serif'; c.fillText('R', 94, 162);
    return canvas.toDataURL().split(',')[1];
  });
  await page.locator('input[type=file]').setInputFiles({ name: 'river.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await expect(page.getByAltText('Примерка фото')).toBeVisible();
  await page.getByAltText('Примерка фото').scrollIntoViewIfNeeded();
  await page.locator('input[type=file]').setInputFiles({ name: 'river.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await page.locator('input[type=file]').setInputFiles({ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from([0]) });
  await expect(page.getByText(/Не удалось открыть фото/)).toBeVisible();
  await expect(page.getByAltText('Примерка фото')).toBeVisible();
  await page.getByLabel('Приветствие').fill('Несохранённый вариант');
  const parallel = await get();
  const commandId = randomUUID();
  await invoke(api + '/commands', 'POST', {
    action: 'SAVE', commandId, version: parallel.version, field: 'WELCOME', value: 'Сохранено на другом устройстве',
  }, 200, owner, commandId);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByText(/Это поле изменилось/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Сохранить', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Сохранить фото' })).toBeEnabled();
  await page.getByRole('button', { name: 'Взять сохранённое' }).click();
  await expect(page.getByLabel('Приветствие')).toHaveValue('Сохранено на другом устройстве');
  await page.getByLabel('Приветствие').fill('До встречи на танцполе!');
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect.poll(async () => (await get()).settings.WELCOME).toBe('До встречи на танцполе!');
  await expect(page.getByLabel('Приветствие')).toBeEnabled();
  await expect(page.getByAltText('Примерка фото')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Сохранить фото' })).toBeEnabled();
  await expect(page.getByLabel('Выбрать другое фото')).toBeVisible();
  await page.getByAltText('Примерка фото').evaluate(el => el.scrollIntoView({ block: 'center' }));
  await photo(page,'settings');
  await page.getByRole('button', { name: 'Сохранить фото' }).click();
  await expect(page.getByText('Фото подтверждено')).toBeVisible();
  await expect(page.getByLabel('Выбрать фото бота')).toBeVisible();
  expect((await get()).applied).toContain('AVATAR');
  await page.evaluate(() => (window as unknown as { Telegram: { WebView: { receiveEvent: (k: string) => void } } }).Telegram.WebView.receiveEvent('back_button_pressed'));
  await page.getByRole('button', { name: 'Доступы' }).click();
  await expect(page.getByText(/Управляющий ·/)).toBeVisible();
  await photo(page,'access');
  await page.getByRole('button', { name: 'Назад' }).first().click();
  // Both engines share the manager's update sequence. Replay first, then use a distinct lower number.
  const previous = await get();
  expect((await request.post('/telegram/club-manager', { headers: hook('M'.repeat(48)), data: candidate })).status()).toBe(200);
  expect((await get()).version).toBe(previous.version);
  const delayed = { ...candidate, update_id: bot - 100 };
  for (let i = 0; i < 2; i++) {
    expect((await request.post('/telegram/club-manager', {
      headers: hook('M'.repeat(48)), data: delayed,
    })).status()).toBe(200);
  }
  await page.getByRole('button', { name: 'Обновить состояние' }).click();
  await expect(page.getByText('Доступ приостановлен')).toBeVisible();
  await expect(page.getByLabel('Гостевая ссылка')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Скачать QR' })).toHaveCount(0);
  expect((await request.get(branded + '/entry', { headers: actor(guestA.initData) })).status()).toBe(404);
  expect((await get()).publicationApproved).toBe(true);
  await expect(page.getByText(/После проверки опубликуйте бота/)).toBeVisible();
  await photo(page, 'paused');
  await page.getByRole('button', { name: 'Проверить подключение' }).click();
  await expect(page.getByText('Готов к проверке')).toBeVisible();
  expect((await identity('owner')).entry).not.toBe(verifier.entry);
  await expect(page.getByRole('button', { name: 'Опубликовать бота' })).toHaveCount(0);
  console.log('verified delayed event, duplicate, pause, QR removed, old guest denied, fresh check required');
  await page.getByText('Безопасность и отключение').click();
  await page.getByRole('button', { name: 'Отключить бота' }).click();
  await page.getByRole('alert').getByRole('button', { name: 'Отключить бота' }).click();
  await expect(page.getByText('Бот отключён')).toBeVisible();
  expect((await request.get(branded + '/entry', { headers: actor(guestA.initData) })).status()).toBe(404);

  // No intermediate read of DISABLED or PREPARING on the editing device.
  const external = async (action: string, fields = {}) => {
    const commandId = randomUUID();
    await invoke(api + '/commands', 'POST', {
      action, commandId, version: (await get()).version, ...fields,
    }, 200, owner, commandId);
  };
  const sync = async () => invoke(api + '/sync', 'POST', { version: (await get()).version }, 200, owner);
  const bind = async (id: number, update: number) => {
    const username = 'River' + id + 'Bot';
    await external('REQUEST', { username, settings: { WELCOME: 'Одинаковый текст' } });
    const choice = (await get()).candidates.find((c: { username: string }) => c.username === username);
    await external('BIND', { candidate: choice.key });
    await sync();
    const launched = await (await request.get('/fixture/club-bot/' + id + '/owner')).json();
    const challenge = new URL((await get()).preview).searchParams.get('start');
    const reply = await request.post('/telegram/club-bot/' + launched.entry, {
      headers: hook(launched.webhook), data: { update_id: update, message: {
        chat: { id: launched.user, type: 'private' }, from: { id: launched.user, is_bot: false },
        date: Math.floor(Date.now() / 1000), text: '/start ' + challenge,
      } },
    });
    expect((await reply.json()).method).toBe('sendMessage');
    await sync();
    expect((await get()).started).toBe(true);
  };
  const focus = () => page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await bind(bot, 12);
  await focus();
  await expect(page.getByText('Готов к проверке')).toBeVisible();
  for (const id of [bot, bot + 100]) {
    const before = await get();
    await page.getByRole('button', { name: 'Оформление и меню' }).click();
    await page.getByLabel('Приветствие').fill('Черновик подключения A');
    await page.locator('input[type=file]').setInputFiles({ name: 'river.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
    await expect(page.getByAltText('Примерка фото')).toBeVisible();
    const read = page.waitForResponse(r => r.url().endsWith(api) && r.request().method() === 'GET');
    await focus();
    await read;
    await expect(page.getByLabel('Приветствие')).toHaveValue('Черновик подключения A');
    await external('DISCONNECT');
    if (id !== bot) {
      const replacement = { ...candidate, update_id: id, managed_bot: { ...candidate.managed_bot,
        bot: { ...candidate.managed_bot.bot, id, username: 'River' + id + 'Bot' } } };
      expect((await request.post('/telegram/club-manager', { headers: hook('M'.repeat(48)), data: replacement })).status()).toBe(200);
    }
    await bind(id, 13);
    expect((await get()).editorScope).not.toBe(before.editorScope);
    await focus();
    await expect(page.getByText(/Прежний черновик закрыт/)).toBeVisible();
    await expect(page.getByLabel('Приветствие')).toHaveCount(0);
    await page.getByRole('button', { name: 'Оформление и меню' }).click();
    await expect(page.getByLabel('Приветствие')).toHaveValue('Одинаковый текст');
    await expect(page.getByAltText('Примерка фото')).toHaveCount(0);
    await page.getByRole('button', { name: 'Назад' }).first().click();
  }
  console.log('editor keeps draft on refresh, discards draft and photo on rebind and replacement');
  await page.getByText('Безопасность и отключение').click();
  expect((await get()).publicationApproved).toBe(false);
  await page.getByRole('button', { name: 'Приостановить', exact: true }).click();
  const pause = page.getByRole('alert').filter({ hasText: 'Приостановить бота?' });
  await expect(pause).toBeVisible();
  await expect(pause).not.toContainText(/опубликуйте/i);
  await expect(pause).toContainText('Публикация пока недоступна');
  await photo(page, 'closed-pause');
  await pause.getByRole('button', { name: 'Оставить как есть' }).click();
  await page.getByRole('button', { name: 'Обновить защиту' }).click();
  await page.getByRole('alert').getByRole('button', { name: 'Обновить защиту' }).click();
  await expect(page.getByText('Доступ приостановлен')).toBeVisible();
  await expect(page.getByText('Повторить настройку')).toHaveCount(0);
  expect((await get()).started).toBe(false);
  expect((await get()).publicationApproved).toBe(false);
  await expect(page.getByText(/опубликуйте/i)).toHaveCount(0);
  await expect(page.getByText(/Пройдите закрытую проверку заново/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Проверить подключение' })).toBeVisible();
  await photo(page, 'closed-paused');
  await external('DISCONNECT');
});
