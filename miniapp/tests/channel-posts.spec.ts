import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { telegramTheme } from './telegram-theme';

const base = '/api/client/clubs/42/channel-posts';
const title = 'Контур · Афиша';
const username = 'kontur_music';
const intro = 'Встречаемся на танцполе!\nВ эту субботу — диско и хаус на виниле.';
const text = intro + '\n\nКонтур\nЧастота\nНачало — 26.12.2026 23:00';
const photo = 'data:image/webp;base64,' + readFileSync('prototypes/guest-showcase/media/frequency-poster.webp').toString('base64');

async function enter(page: Page, role: string) {
  const credential = new URLSearchParams({
    user: JSON.stringify({ id: 880062091, first_name: 'Synthetic' }), auth_date: '1', hash: 'synthetic',
  }).toString();
  const telegram = '#tgWebAppData=' + encodeURIComponent(credential) + '&tgWebAppVersion=7.10&tgWebAppPlatform=ios';
  await page.goto('/app?mode=client&screen=club&resource=42' + telegram);
  if (role !== 'BUSINESS_OWNER') await page.getByRole('button', { name: 'Меню кабинета' }).click();
  const entry = page.getByRole('button', { name: 'Публикации в каналах' });
  if (role === 'NONE') {
    await expect(entry).toHaveCount(0);
    return;
  }
  await entry.click();
}

for (const scheme of ['dark', 'light'] as const) {
  test('channel ownership, draft and explicit publication ' + scheme, async ({ page }, info) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    const width = scheme === 'dark' ? 390 : 360;
    await page.setViewportSize({ width, height: 830 });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const key = randomUUID();
    const privateBinding = randomUUID();
    let connected = false;
  let duplicates = false;
  let previews = 0;
    let confirmations = 0;
    let releaseSend!: () => void;
    const holdSend = new Promise<void>(resolve => { releaseSend = resolve; });
    let grant = 'OFF';
    let selected = false;
    let role = 'BUSINESS_OWNER';
    const receipt = { stage: 'SENT', text, at: '2026-12-23T21:02:00Z', timezone: 'Europe/Moscow', author: 'Анна Лебедева', id: 'p2' };
    await page.route('**/api/**', async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      const permissions = role === 'BUSINESS_OWNER' ? ['client.club.read'] : ['client.club.read', 'client.club.operations.read'];
      if (path.endsWith('/context')) return route.fulfill({ json: { clients: [] } });
      if (path.endsWith('/preparation')) return route.fulfill({ status: 404, json: { code: 'not_found' } });
      if (path.endsWith('/profile')) return route.fulfill({ json: {
        id: '42', clientId: '7', name: 'Контур', clientName: 'Ночная сеть', description: 'Танцевальный клуб',
        countryCode: 'RU', city: 'Москва', address: 'Тестовая улица', unit: '', version: '1', savedAt: null,
        timezone: 'Europe/Moscow', permissions, availableActions: [],
        businessRole: role === 'NONE' ? 'CLUB_MANAGER' : role, clubBotService: false,
      } });
      if (path.endsWith('/operations')) return route.fulfill({ json: {
        clubId: '42', clientId: '7', actorId: '17', permissions, blocked: 'no_current_night',
        halls: [], recentNights: [], upcomingNights: [], bookings: [],
      } });
      if (path === base + '/access') return route.fulfill({ json: { allowed: role !== 'NONE' } });
      if (path !== base) return route.fulfill({ json: {} });
      if (req.method() === 'GET') {
        const owner = role === 'BUSINESS_OWNER';
        const people = owner
          ? [{ role: 'CLUB_MANAGER', name: 'Анна', source: 'src1', canGrant: true, granted: grant !== 'OFF', delegation: grant === 'DELEGATE' }]
          : [{ role: 'FLOOR_MANAGER', name: 'Мария', source: 'src2', canGrant: true, granted: false, delegation: false }];
        const privateChannel = { title: 'Ночной канал', network: false, history: [], access: {} };
        const other = duplicates ? [
          { ...privateChannel, key: '11112222-aaaa' },
          { ...privateChannel, key: '11112222-bbbb', title: 'Ночной  канал' },
          { ...privateChannel, key: privateBinding, title: 'Один закрытый канал' },
        ] : [];
        return route.fulfill({ json: { owner, published: true,
          selection: !connected && selected ? { key, title, username, network: false } : undefined,
          channels: connected ? [{ key, title, username, network: false, history: confirmations ? [receipt] : [],
            access: { version: grant, people } }, ...other] : [], items: [{ id: '117', title: '26.12.2026 23:00 · Частота' }],
        } });
      }
      const body = req.postDataJSON();
      if (body.action === 'CONNECT') {
        expect(body).toEqual({ action: 'CONNECT', key });
        connected = true;
      } else if (body.action === 'GRANT') {
        expect(body).toMatchObject({ key, source: 'src1', version: grant });
        grant = body.mode;
      } else if (body.action === 'PREVIEW') {
        expect(body).toEqual({ action: 'PREVIEW', key, night: '117', style: 'CUSTOM', text: intro });
        previews++;
        return route.fulfill({ json: { title, id: 'p' + previews, text, photo, expires: new Date(Date.now() + 600000).toISOString(),
          url: 'https://t.me/fixture_bot?startapp=gc_42_e_117' } });
      } else if (body.action === 'CONFIRM') {
        expect(body).toEqual({ action: 'CONFIRM', id: 'p2' });
        confirmations++;
        await holdSend;
        return route.fulfill({ json: receipt });
      } else throw new Error('Unexpected command');
      return route.fulfill({ json: {} });
    });
    async function shot(name: string) {
      await page.locator('.cp-flow img').evaluateAll(async imgs => Promise.all(imgs.map(i => (i as HTMLImageElement).decode())));
      await page.evaluate(() => document.fonts.ready);
      expect(await page.locator('.cp-flow').evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBeTruthy();
      const dir = process.env.CLB_CHANNEL_SHOTS;
      if (dir) await page.screenshot({ path: join(dir, info.project.name + '-' + scheme + '-' + name + '.png'), animations: 'disabled' });
    }
    await enter(page, role);
    await telegramTheme(page, scheme);
    await button('Подключить канал').click();
    await expect(button('Канал клуба')).toBeVisible();
    await shot('connect');
    selected = true;
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.getByText('Канал клуба · @kontur_music')).toBeVisible();
    await button('Подтвердить подключение').click();
    await expect(button('Подготовить пост')).toBeVisible();
    await expect(page.getByText('Канал клуба · @kontur_music')).toBeVisible();
    await expect(page.locator('.cp-flow')).not.toContainText(key.slice(0, 8), { ignoreCase: true });
    await shot('ready');
    await button('Кто публикует').click();
    await button('Разрешить публикацию').click();
    await button('Разрешить делегирование').click();
    await expect(button('Отозвать делегирование')).toBeVisible();
    await shot('access');
    await button('Назад').first().click();
    await button('Подготовить пост').click();
    await expect(button('Предпросмотр')).toBeDisabled();
    await page.getByRole('combobox', { name: 'Вечеринка' }).selectOption('117');
    await page.getByRole('combobox', { name: 'Вступление' }).selectOption('DANCE');
    const editor = page.getByRole('textbox', { name: 'Текст анонса' });
    await expect(editor).toHaveValue('Встречаемся на танцполе!');
    await editor.fill(intro);
    await page.getByRole('combobox', { name: 'Вступление' }).selectOption('BRIEF');
    await expect(editor).toHaveValue('');
    await page.getByRole('combobox', { name: 'Вступление' }).selectOption('CUSTOM');
    await expect(editor).toHaveValue(intro);
    await shot('compose');
    await button('Предпросмотр').click();
    await expect(page.locator('.cp-message p')).toHaveText(text);
    await button('Изменить пост').click();
    await expect(editor).toHaveValue(intro);
    await editor.fill('');
    await expect(button('Предпросмотр')).toBeDisabled();
    await editor.fill(intro);
    await button('Предпросмотр').click();
    await expect(page.getByText('Открыть вечеринку', { exact: true })).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(button('Подтвердить публикацию')).toBeEnabled();
    await shot('preview');
    expect(confirmations).toBe(0);
    await button('Подтвердить публикацию').scrollIntoViewIfNeeded();
    await button('Подтвердить публикацию').click({ trial: true });
    await shot('confirm');
    await button('Подтвердить публикацию').click();
    await expect.poll(() => confirmations).toBe(1);
    await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
    await expect(button('Подтвердить публикацию')).toBeDisabled();
    releaseSend();
    await expect(page.getByText('Опубликовано', { exact: true })).toBeVisible();
    await shot('success');
    await button('Журнал публикаций').click();
    await expect(button('Обновить журнал')).toBeVisible();
    await expect(page.getByText('Анна Лебедева')).toBeVisible();
    await expect(page.locator('.cp-receipt time')).toHaveText('24.12.2026, 00:02');
    await expect(page.getByText('Опубликовано', { exact: true })).toBeVisible();
    await shot('journal');
    duplicates = true;
    await button('Назад').first().click();
    await expect(page.getByText('Канал клуба · 11112222-A')).toBeVisible();
    await expect(page.getByText('Канал клуба · 11112222-B')).toBeVisible();
    await expect(page.locator('.cp-flow')).not.toContainText(privateBinding.slice(0, 8), { ignoreCase: true });
    duplicates = false;
    expect(confirmations).toBe(1);
    role = 'CLUB_MANAGER';
    await page.goto('about:blank');
    await enter(page, role);
    await telegramTheme(page, scheme);
    await expect(button('Отключить канал')).toHaveCount(0);
    await button('Кто публикует').click();
    await expect(button('Разрешить публикацию')).toBeVisible();
    await expect(button('Разрешить делегирование')).toHaveCount(0);
    await shot('manager');
    receipt.timezone = 'Unknown/NewZone';
    const refresh = page.waitForResponse(res => res.url().endsWith(base) && res.request().method() === 'GET');
    await button('Назад').first().click();
    await refresh;
    await button('Журнал публикаций').click();
    await expect(page.locator('.cp-receipt time')).toHaveText('23.12.2026, 21:02 UTC');
    role = 'NONE';
    await page.goto('about:blank');
    await enter(page, role);
    await expect(button('Обновить')).toBeVisible();
    expect(errors).toEqual([]);
  });
}
