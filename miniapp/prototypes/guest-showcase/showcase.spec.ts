import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';
import process from 'node:process';

const base = '/prototypes/guest-showcase/';
const primary = 'Выбрать стол';

async function noOverflow(page: Page, width: number) {
  expect(await page.locator('.gc-shell').evaluate((shell) => shell.scrollWidth)).toBeLessThanOrEqual(width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
}

async function capture(page: Page, name: string) {
  const output = process.env.CLB_SHOWCASE_SCREENSHOTS;
  if (!output) return;
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(Array.from(document.images, async (img) => {
      img.loading = 'eager';
      await img.decode();
    }));
    window.scrollTo(0, document.documentElement.scrollHeight);
  });
  await page.screenshot({ path: join(output, name), fullPage: true, animations: 'disabled' });
  await page.evaluate(() => window.scrollTo(0, 0));
}

for (const width of [320, 390]) {
  for (const theme of ['dark', 'light']) {
    test(`${width} px · ${theme} · media, both nights, HOLD and booking`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.clock.setFixedTime(new Date('2026-12-03T12:00:00Z'));
      const unexpected: string[] = [];
      page.on('pageerror', (error) => unexpected.push(error.message));
      await page.route('**/*', (route) => {
        const url = new URL(route.request().url());
        if (url.origin === 'http://127.0.0.1:5171' && !url.pathname.startsWith('/api/')) return route.continue();
        unexpected.push(url.origin + url.pathname);
        return route.abort();
      });
      const snap = async (state: string) => {
        await noOverflow(page, width);
        await capture(page, `${state}-${width}-${theme}.png`);
      };
      const open = async (extra = '') => {
        await page.goto(`${base}?theme=${theme}${extra}`);
        await expect(page.getByText('Демо-витрина · вымышленные данные')).toBeVisible();
        await expect(page.locator('.gc-shell')).toHaveAttribute('data-theme', theme);
        await expect(page.locator('.gc-shell')).toHaveCSS('background-color',
          theme === 'dark' ? 'rgb(16, 25, 27)' : 'rgb(244, 246, 242)');
      };

      await open();
      await expect(page.getByRole('heading', { name: 'Контур' })).toBeVisible();
      await expect(page.getByRole('region', { name: 'Фотографии клуба' }).locator('img')).toHaveCount(2);
      await expect(page.locator('.gs-logo, .gs-cover, .gs-preview, .gs-thumb')).toHaveCount(4);
      await snap('01-home');

      await page.getByRole('button', { name: primary }).click();
      const poster = page.getByRole('img', { name: /Афиша «Частота»/ });
      await expect(poster).toHaveCSS('object-fit', 'fill');
      expect(await poster.evaluate(async (img: HTMLImageElement) => {
        await img.decode();
        return Math.abs(img.width / img.height - img.naturalWidth / img.naturalHeight);
      })).toBeLessThan(0.015);
      await snap('02-frequency');
      await page.getByRole('button', { name: 'К выбору стола' }).click();
      await expect(page.locator('.gs-tables')).toBeFocused();
      await expect(page.getByRole('button', { name: /У бара.*Сейчас недоступен/ })).toBeDisabled();
      await page.getByRole('button', { name: /У сцены/ }).click();
      await expect(page.getByText(/На оформление осталось/)).toBeVisible();
      await page.getByLabel('Гостей', { exact: true }).fill('3');
      await page.getByLabel('Время приезда').fill('00:30');
      await page.getByRole('button', { name: 'Главная', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Активное оформление' })).toBeVisible();
      await expect(page.getByRole('button', { name: primary })).toHaveClass('gc-secondary');
      await snap('06-hold-home');
      await page.getByRole('button', { name: 'Продолжить оформление' }).click();
      await expect(page.getByLabel('Гостей', { exact: true })).toHaveValue('3');
      await expect(page.getByLabel('Время приезда')).toHaveValue('00:30');
      await snap('07-hold-checkout');
      await page.getByRole('button', { name: 'Подтвердить бронь' }).click();
      await expect(page.getByRole('heading', { name: 'Бронь подтверждена' })).toBeVisible();
      await page.getByRole('button', { name: 'Главная', exact: true }).click();
      await expect(page.getByRole('heading', { name: 'Ближайшая бронь' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Активное оформление' })).toHaveCount(0);
      await snap('08-booking-home');
      await page.getByRole('button', { name: /Стол № 2/ }).click();
      await expect(page.getByText('На входе назовите имя в брони или номер стола.')).toBeVisible();
      await snap('09-booking-detail');
      await page.getByRole('button', { name: 'Отменить бронь' }).click();
      await page.getByRole('button', { name: 'Подтвердить отмену' }).click();
      await expect(page.getByText('Отменена', { exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Главная', exact: true }).click();
      await page.getByRole('button', { name: /После полуночи/ }).click();
      await expect(page.getByRole('img', { name: /Афиша «После полуночи»/ })).toBeVisible();
      await snap('03-after-hours');

      await open('&media=none');
      await expect(page.locator('img')).toHaveCount(0);
      await snap('04-no-media-home');
      await page.getByRole('button', { name: primary }).click();
      await expect(page.getByRole('button', { name: /У сцены/ })).toBeEnabled();
      await expect(page.locator('img')).toHaveCount(0);
      await expect(page.getByText('Хаус и UK garage в основном зале.')).toBeVisible();
      await snap('05-no-media-detail');

      await open('&state=hold');
      await expect(page.getByRole('button', { name: 'Продолжить оформление' })).toBeVisible();
      await open('&state=booking');
      await expect(page.getByRole('heading', { name: 'Ближайшая бронь' })).toBeVisible();
      await page.getByRole('button', { name: 'Профиль', exact: true }).click();
      await page.getByLabel('Тема оформления').selectOption(theme === 'dark' ? 'light' : 'dark');
      await expect(page.locator('.gc-shell')).toHaveAttribute('data-theme', theme === 'dark' ? 'light' : 'dark');
      await page.getByRole('button', { name: 'Мои ночи', exact: true }).click();
      await expect(page.getByText('Здесь появятся подтверждённые посещения клуба.')).toBeVisible();
      await page.getByRole('button', { name: 'Музыка', exact: true }).click();
      await expect(page.getByText(/нет опубликованных треков/)).toBeVisible();
      expect(unexpected).toEqual([]);
    });
  }
}

test('failed images leave both night entries usable at 320 px with large type and bottom inset', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.route('**/media/*.webp', (route) => route.abort());
  await page.goto(base + '?theme=light');
  await page.locator('.gc-shell').evaluate((shell: HTMLElement) => {
    document.documentElement.style.fontSize = '125%';
    shell.style.setProperty('--tg-safe-area-inset-bottom', '24px');
    shell.style.setProperty('--tg-content-safe-area-inset-bottom', '10px');
  });
  await expect(page.locator('.gs-next .gc-calendar-date')).toBeVisible();
  await expect(page.getByRole('navigation')).toHaveCSS('padding-bottom', '34px');
  await noOverflow(page, 320);
  await page.getByRole('button', { name: primary }).click();
  await expect(page.getByRole('button', { name: /У сцены/ })).toBeEnabled();
  await expect(page.locator('.gs-poster')).toHaveCount(0);
  await noOverflow(page, 320);
});
