import { expect, test, type Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/api/site-stats*', (route) => route.fulfill({
    json: { views: 128, visitors: 64, online: 3 },
  }));
});

async function openHome(page: Page, path = '/') {
  await page.goto(path);
  await expect(page.locator('[data-hero-ascii]')).toHaveAttribute('data-ascii-ready', '');
  await page.evaluate(() => document.fonts.ready);
}

// The cover's sparse glyphs live on their own canvas above the animated site background.
function backdropInk(page: Page) {
  return page.locator('[data-hero-ascii] canvas').evaluate((canvas: HTMLCanvasElement) => {
    const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    let alpha = 0;
    for (let i = 3; i < pixels.length; i += 4) alpha += pixels[i];
    return alpha;
  });
}

function wordmarkShine(page: Page) {
  return page.locator('.wordmark-word').first().evaluate((word) => {
    const overlay = getComputedStyle(word, '::after');
    return overlay.content === 'none' ? 0 : Number(overlay.opacity);
  });
}

test.describe('touch cover', () => {
  const phoneSize = { width: 390, height: 844 };
  test.use({ viewport: phoneSize, screen: phoneSize, isMobile: true, hasTouch: true });

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(DeviceOrientationEvent, 'requestPermission', {
        value: async () => {
          document.documentElement.dataset.sensorRequested = 'true';
          return 'denied';
        },
      });
    });
    await openHome(page);
  });

  test('a quick tap brightens the backdrop and the wordmark, then both return to rest without sensors', async ({ page }) => {
    const resting = await backdropInk(page);
    expect(resting).toBeGreaterThan(0);
    await expect(page.locator('[data-ascii-tilt]')).toHaveCount(0);
    await page.locator('[data-hero-ascii]').tap();
    await expect.poll(() => backdropInk(page), { intervals: [16, 32, 50] }).toBeGreaterThan(resting);
    await expect.poll(() => backdropInk(page)).toBe(resting);

    await page.locator('.wordmark-word').first().tap();
    await expect.poll(() => wordmarkShine(page), { intervals: [16, 32, 50] }).toBeGreaterThan(0);
    await expect.poll(() => wordmarkShine(page)).toBe(0);
    await expect(page.locator('html')).not.toHaveAttribute('data-sensor-requested', 'true');
  });

  test('a native swipe scrolls the page and cancels touch illumination', async ({ page }) => {
    const cover = await page.locator('[data-hero-ascii]').boundingBox();
    const x = cover!.x + cover!.width / 2;
    const y = cover!.y + cover!.height / 2;
    const resting = await backdropInk(page);
    const startScroll = await page.evaluate(() => scrollY);
    const session = await page.context().newCDPSession(page);
    try {
      await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      await expect.poll(() => backdropInk(page)).toBeGreaterThan(resting);
      for (const rise of [20, 55, 100, 150]) {
        await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - rise }] });
      }
      await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(startScroll + 30);
      await expect.poll(() => backdropInk(page)).toBe(resting);
    } finally {
      await session.detach();
    }
  });

  for (const [name, route] of [['About Me', '/about/'], ['Enter Atlas', '/journey/']]) {
    test(`${name} opens in one tap without the desktop map`, async ({ page }) => {
      await expect(page.locator('.mini-atlas')).toBeHidden();
      const link = page.locator('.hero-actions').getByRole('link', { name });
      await expect(link).toBeInViewport();
      await link.tap();
      await expect(page).toHaveURL(route);
    });
  }

  test('reduced motion keeps the ASCII cover still on touch', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const resting = await backdropInk(page);
    await page.locator('[data-hero-ascii]').tap();
    await page.locator('.wordmark-word').first().tap();
    for (let frame = 0; frame < 5; frame++) {
      await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
      expect(await backdropInk(page)).toBe(resting);
      expect(await wordmarkShine(page)).toBe(0);
    }
  });
});

for (const [path, label, cities] of [
  ['/', 'Enter Atlas', ['Kota Kinabalu', "Xi'an", 'Iwaki']],
  ['/zh/', '进入星图', ['亚庇', '西安', '磐城']],
  ['/ja/', '星図へ', ['コタキナバル', '西安', 'いわき']],
] as const) {
  test(`${path} shows a localized map linking to the same Atlas as the text action`, async ({ page }) => {
    const terrain = page.waitForResponse('**/images/home-atlas.svg');
    await openHome(page, path);
    const response = await terrain;
    expect(response.ok()).toBe(true);
    expect(response.headers()['content-type']).toContain('image/svg+xml');
    expect(await response.text()).toContain('stroke-linecap="round"');
    const map = page.locator('.mini-atlas');
    await expect(map).toBeVisible();
    await expect(map).toHaveAccessibleName(label);
    await expect(map.locator('.atlas-point text')).toHaveText([...cities]);
    await expect(page.locator('.hero-actions').getByRole('link', { name: label })).toHaveAttribute('href', path + 'journey/');
    await map.click();
    await expect(page).toHaveURL(path + 'journey/');
  });
}

test('the intro and links stay below the wordmark beside the map and when it collapses', async ({ page }) => {
  await openHome(page);
  const map = page.locator('.mini-atlas');
  for (const width of [1280, 1095, 761, 760, 390, 980]) {
    await page.setViewportSize({ width, height: 844 });
    if (width > 760) await expect(map).toBeVisible();
    else await expect(map).toBeHidden();
    const [title, intro, actions] = await Promise.all(['.hero-wordmark', '.hero-intro', '.hero-actions']
      .map((selector) => page.locator(selector).evaluate((el) => el.getBoundingClientRect().toJSON())));
    expect(intro.top).toBeGreaterThanOrEqual(title.bottom);
    expect(actions.top).toBeGreaterThanOrEqual(intro.bottom);
    expect(intro.left).toBeCloseTo(title.left);
    expect(actions.left).toBeCloseTo(title.left);
    for (const selector of ['.hero-greeting', '.status-title', '.activity-header h2']) {
      const left = await page.locator(selector).evaluate((el) => el.getBoundingClientRect().left);
      expect(left, `${selector} at ${width}px`).toBeCloseTo(title.left);
    }
    if (width > 760) {
      const left = await map.evaluate((el) => el.getBoundingClientRect().left);
      expect(Math.max(title.right, intro.right, actions.right)).toBeLessThanOrEqual(left);
    }
  }
});

test('the route draws on hover and keyboard focus and stays still with reduced motion', async ({ page }) => {
  await openHome(page);
  const map = page.locator('.mini-atlas');
  const trace = map.locator('.atlas-trace');
  const offset = () => trace.evaluate((el) => parseFloat(getComputedStyle(el).strokeDashoffset));
  expect(await offset()).toBe(1);
  await map.hover();
  await expect.poll(offset).toBe(0);
  await page.mouse.move(0, 0);
  await expect.poll(offset).toBe(1);
  await page.locator('.hero-actions').getByRole('link', { name: 'About Me' }).press('Tab');
  await expect(page.locator('.hero-actions').getByRole('link', { name: 'Enter Atlas' })).toBeFocused();
  await expect.poll(offset).toBe(0);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await map.hover();
  await expect(trace).toHaveCSS('animation-name', 'none');
  expect(await offset()).toBe(1);
});
