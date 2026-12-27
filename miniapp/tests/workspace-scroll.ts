import { test, expect, type Locator } from '@playwright/test';

// Mobile WebKit has no wheel input in Playwright. Keep the same phone-sized
// viewport in its wheel-enabled context. Other suites retain mobile emulation.
export function wheelTests(define: () => void) {
  test.describe('workspace scroll', () => {
    test.use({ isMobile: async ({ browserName }, use) => use(browserName !== 'webkit') });
    define();
  });
}

// A locator click would scroll even an overflow:hidden parent. Exercise real wheel
// input and hit-test the action before doing anything that might scroll it.
export async function reachByWheel(action: Locator) {
  const page = action.page();
  const main = page.locator('main.po-main');
  await expect(action).toBeAttached();
  await expect(action).not.toBeInViewport({ ratio: 1 });
  const before = await main.evaluate(m => m.scrollTop);
  const box = await main.boundingBox();
  if (!box) throw new Error('Workspace missing');
  await page.mouse.move(box.x + 12, box.y + box.height * 0.7);
  await page.mouse.wheel(0, 2400);
  await expect.poll(() => main.evaluate(m => m.scrollTop)).toBeGreaterThan(before);
  await expect(action).toBeInViewport({ ratio: 1 });
  await expect.poll(() => action.evaluate(el => {
    const rect = el.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    return [rect.top + 3, rect.bottom - 3].every(y => el.contains(document.elementFromPoint(x, y)));
  })).toBe(true);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
}
