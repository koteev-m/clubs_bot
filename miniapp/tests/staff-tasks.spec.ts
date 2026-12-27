import { wheelTests, reachByWheel } from './workspace-scroll';
import { expect, test, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { telegramTheme } from './telegram-theme';

const base = '/api/client/clubs/42/staff-tasks';
const title = 'Подготовить вход перед открытием';
async function signImages(page: Page) {
  const evidence = process.env.CLB_STAFF_TASK_PHOTO_EVIDENCE;
  if (evidence) return {
    png: readFileSync(join(evidence, 'postgresql-input.png')),
    jpeg: readFileSync(join(evidence, 'postgresql-saved.jpg')),
  };
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = 240;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#112536';
    ctx.fillRect(0, 0, 480, 240);
    ctx.fillStyle = '#42be77';
    ctx.fillRect(24, 24, 432, 42);
    ctx.fillRect(38, 90, 100, 128);
    ctx.fillStyle = '#fbd766';
    ctx.fillRect(60, 108, 67, 110);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 35px sans-serif';
    ctx.fillText('CLUB TEST', 167, 143);
    ctx.font = '20px sans-serif';
    ctx.fillText('ENTRANCE 04', 170, 183);
    return [canvas.toDataURL('image/png'), canvas.toDataURL('image/jpeg')].map(value => value.split(',')[1]);
  });
  return { png: Buffer.from(data[0], 'base64'), jpeg: Buffer.from(data[1], 'base64') };
}

for (const { width, scheme } of [{ width: 320, scheme: 'dark' }, { width: 390, scheme: 'light' }] as const) {
  test(`staff task explicit acceptance and photo recovery at ${width}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 820 });
    const time = '2026-12-10T18:30:00Z';
    const submittedAt = '2026-12-10T18:37:00Z';
    const completedAt = '2026-12-10T18:42:00Z';
    const { png, jpeg } = await signImages(page);
    await page.addInitScript(() => {
      const context = window as Window & { staffTaskUploadDigests: Promise<string>[] };
      context.staffTaskUploadDigests = [];
      const fetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        if (typeof input === 'string' && /\/staff-tasks\/1\/photos$/.test(input) && init?.body instanceof FormData) {
          const file = init.body.get('file');
          if (file instanceof File) {
            context.staffTaskUploadDigests.push(file.arrayBuffer()
              .then(bytes => crypto.subtle.digest('SHA-256', bytes))
              .then(bytes => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')));
          }
        }
        return fetch(input, init);
      };
    });
    const permissions = ['client.club.read', 'client.club.operations.read'];
    const task = {
      id: '1', title, version: '1', status: 'PENDING', assignee: 'Исполнитель', author: 'Управляющий',
      authorAvailable: true, assigneeAvailable: true, returned: false, overdue: false,
      dueAt: time, acceptedAt: undefined as string | undefined,
    };
    const history: { kind: string; at: string; actorName: string; version: string; photos: string[] }[] = [];
    const recipients = [{ id: '17', role: 'FLOOR_MANAGER', name: 'Исполнитель' }];
    const photo = 'bbf172b1-bdbd-4c1d-9ee9-c49510bcff12';
    let created = false;
    let uploadKey: string | undefined;
    let acceptanceKey: string | undefined;
    let accepts = 0;
    await page.route('**/api/**', route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      const credential = new URLSearchParams(req.headers()['x-telegram-init-data'] ?? '');
      const issuer = JSON.parse(credential.get('user') ?? '{}').id === 8811;
      if (path.endsWith('/profile')) return route.fulfill({ json: {
        id: '42', clientId: '7', name: 'Тестовый клуб', timezone: 'Europe/Moscow', permissions, availableActions: [],
        businessRole: issuer ? 'CLUB_MANAGER' : 'FLOOR_MANAGER',
        staffTaskPendingCount: created && !issuer && task.status === 'PENDING' ? 1 : 0,
      } });
      if (path.endsWith('/operations')) return route.fulfill({ json: {
        clubId: '42', clientId: '7', actorId: '17', permissions, blocked: 'no_current_night', night:null,
        categories:{version:'1',primary:{id:'1',name:'Бар'},extras:[]},
        halls: [], recentNights: [], upcomingNights: [], bookings: [],
      } });
      if (path.endsWith('/context')) return route.fulfill({ json: { clients: [] } });
      if (path === base && req.method() === 'GET') return route.fulfill({ json: {
        mine: created && !issuer ? [task] : [], issued: created && issuer ? [task] : [],
        timezone: 'Europe/Moscow', recipients: issuer ? recipients : [],
      } });
      if (path === base) {
        expect(req.postDataJSON()).toMatchObject({ action: 'create', title, dueAt: new Date(time).toISOString(), assignee: '17', role: 'FLOOR_MANAGER' });
        created = true;
        return route.fulfill({ json: { id: '1', version: '1' } });
      }
      if (path === base + '/1' && req.method() === 'GET') return route.fulfill({ json: {
        task, isAuthor: issuer, isAssignee: !issuer, children: [], recipients: [], events: history,
        timezone: 'Europe/Moscow', description: 'Проверить оборудование и таблички', blockedByChildren: false,
      } });
      if (path === base + '/1/photos') {
        const key = req.headers()['idempotency-key'];
        expect(issuer).toBe(false);
        if (!uploadKey) {
          uploadKey = key;
          return route.fulfill({ status: 503, json: { code: 'showcase_busy' } });
        }
        expect(key).toBe(uploadKey);
        return route.fulfill({ json: { id: '1', version: '2', photo } });
      }
      if (path === base + '/1/photos/' + photo) {
        expect(req.headers()['x-telegram-init-data']).toBeTruthy();
        expect(issuer).toBe(true);
        expect(history.some(event => event.kind === 'SUBMITTED' && event.photos.includes(photo))).toBe(true);
        return route.fulfill({ body: jpeg, contentType: 'image/jpeg' });
      }
      if (path === base + '/1') {
        const body = req.postDataJSON();
        if (body.action === 'accept') {
          accepts++;
          if (!acceptanceKey) {
            acceptanceKey = req.headers()['idempotency-key'];
            task.status = 'IN_PROGRESS'; task.version = '2'; task.acceptedAt = time;
            history.push({ kind: 'ACCEPTED', at: time, actorName: 'Исполнитель', version: '2', photos: [] });
            return route.abort();
          }
          expect(req.headers()['idempotency-key']).toBe(acceptanceKey);
          expect(body.expectedVersion).toEqual('1');
        } else if (body.action === 'submit') {
          expect(body).toEqual({ action: 'submit', expectedVersion: '2', note: '', photos: [photo] });
          task.status = 'REVIEW'; task.version = '3';
          history.push({ kind: 'SUBMITTED', at: submittedAt, actorName: 'Исполнитель', version: '3', photos: [photo] });
        } else if (body.action === 'complete') {
          expect(issuer).toBe(true);
          task.status = 'COMPLETED'; task.version = '4';
          history.push({ kind: 'COMPLETED', at: completedAt, actorName: 'Управляющий', version: '4', photos: [] });
        }
        return route.fulfill({ json: { id: '1', version: task.version } });
      }
      return route.fulfill({ json: {} });
    });

    async function enter(id: number) {
      const credential = new URLSearchParams({
        user: JSON.stringify({ id, first_name: 'Fixture' }), auth_date: '1', hash: 'fixture',
      }).toString();
      await page.goto('about:blank');
      await page.goto('/app?mode=client&screen=club&resource=42#' + new URLSearchParams({
        tgWebAppData: credential, tgWebAppVersion: '7.10', tgWebAppPlatform: 'ios',
      }));
      await page.getByRole('button', { name: 'Поручения', exact: !created }).first().click();
      await telegramTheme(page, scheme);
    }

    await enter(8811);
    await page.getByRole('button', { name: 'Поставить поручение' }).click();
    await page.getByLabel('Название').fill(title);
    await page.getByLabel('Ожидаемый результат').fill('Проверить оборудование и таблички');
    await page.getByLabel('Исполнитель').selectOption('17:FLOOR_MANAGER');
    await page.getByLabel('Срок').fill('2026-12-10T21:30');
    await page.getByRole('button', { name: 'Поставить поручение' }).click();
    await expect(page.getByText('Ожидает принятия')).toBeVisible();

    await enter(8812);
    await expect(page.getByLabel('Ожидают принятия: 1')).toBeVisible();
    await page.getByRole('button', { name: new RegExp(title) }).click();
    await expect(page.getByText('Ожидает принятия')).toBeVisible();
    expect(accepts).toBe(0);
    await page.getByRole('button', { name: 'Принять задачу' }).click();
    await expect(page.getByText('Результат операции пока неизвестен')).toBeVisible();
    await page.getByRole('button', { name: 'Повторить ту же операцию' }).click();
    await expect(page.getByText('В работе', { exact: true })).toBeVisible();
    await page.locator('input[type=file]').setInputFiles({ name: 'attachment.png', mimeType: 'image/png', buffer: png });
    const submit = page.getByRole('button', { name: /Выполнено/ });
    await expect(page.getByRole('button', { name: 'Повторить', exact: true })).toBeVisible();
    await expect(submit).toBeDisabled();
    await page.getByRole('button', { name: 'Повторить', exact: true }).click();
    await expect(page.getByText('Загружено', { exact: true })).toBeVisible();
    await expect.poll(() => page.getByAltText('Фото 1', { exact: true })
      .evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(480);
    const expectedUpload = createHash('sha256').update(png).digest('hex');
    expect(await page.evaluate(() => Promise.all(
      (window as Window & { staffTaskUploadDigests: Promise<string>[] }).staffTaskUploadDigests,
    ))).toEqual([expectedUpload, expectedUpload]);
    await page.screenshot({ path: info.outputPath(`staff-task-result-${width}.png`) });
    await submit.click();
    await expect(page.getByText('На проверке', { exact: true })).toBeVisible();

    await enter(8811);
    await page.getByRole('button', { name: 'Поставленные поручения' }).click();
    await expect(page.getByText(/Принято .*21:30/)).toBeVisible();
    await page.getByRole('button', { name: new RegExp(title) }).click();
    await expect(page.getByText('На проверке', { exact: true })).toBeVisible();
    await expect(page.getByText('Результат принят', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Принять результат' }).click();
    await expect(page.getByText('Завершено', { exact: true })).toBeVisible();
    const accepted = page.getByRole('listitem').filter({ hasText: 'Задача принята' });
    await expect(accepted).toContainText('Исполнитель');
    await expect(accepted.locator('time')).toHaveAttribute('datetime', time);
    const completed = page.getByRole('listitem').filter({ hasText: 'Результат принят' });
    await expect(completed).toContainText('Управляющий');
    await expect(completed.locator('time')).toHaveAttribute('datetime', completedAt);
    await expect(completed.locator('time')).toContainText('21:42');
    await page.getByRole('button', { name: 'Открыть фото 1' }).click();
    await expect.poll(() => page.getByAltText('Фото отчёта 1')
      .evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(480);
    await completed.scrollIntoViewIfNeeded();
    expect(await page.locator('.task-workspace').evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath(`staff-task-review-${width}.png`) });
    await page.evaluate(() => {
      const bridge = (window as unknown as { Telegram: { WebView: { receiveEvent: (name: string, value: object) => void } } }).Telegram.WebView;
      bridge.receiveEvent('back_button_pressed', {});
    });
    await expect(page.getByRole('button', { name: 'Поставленные поручения' })).toBeVisible();
  });
}

wheelTests(() => {
  test('reaches the last assignment in a long inbox', async ({ page }) => {
    await page.setViewportSize({ width: 430, height: 650 });
    const mine = Array.from({ length: 12 }, (_, i) => ({
      id: String(i + 1), title: 'Проверить стол ' + (i + 1), status: 'PENDING', version: '1',
      author: 'Управляющий', assignee: 'Менеджер', authorAvailable: true, assigneeAvailable: true,
      overdue: false, returned: false,
    }));
    await page.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/profile')) return route.fulfill({ json: {
        id: '42', clientId: '7', name: 'Тестовый клуб', timezone: 'Europe/Moscow', businessRole: 'FLOOR_MANAGER',
        managerProfile: true, permissions: ['client.club.read', 'client.club.tasks.receive'],
        availableActions: [], staffTaskPendingCount: mine.length,
      } });
      if (path === base) return route.fulfill({ json: { mine, issued: [], timezone: 'Europe/Moscow', recipients: [] } });
      return route.fulfill({ status: 404, json: { code: 'not_found' } });
    });
    const data = new URLSearchParams({ user: JSON.stringify({ id: 8812 }), auth_date: '1', hash: 'fixture' });
    await page.goto('/app?mode=client&screen=club&resource=42#' + new URLSearchParams({
      tgWebAppData: data.toString(), tgWebAppVersion: '7.10', tgWebAppPlatform: 'ios',
    }));
    await page.getByRole('button', { name: /Поручения/ }).first().click();
    await reachByWheel(page.getByRole('button', { name: /Проверить стол 12/ }));
  });
});
