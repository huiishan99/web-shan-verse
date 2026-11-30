import { expect, test, type Page } from '@playwright/test';

const phoneSize = { width: 390, height: 844 };
test.use({ viewport: phoneSize, screen: phoneSize, isMobile: true, hasTouch: true });

test.beforeEach(async ({ page }) => {
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/api/site-stats*', (route) => route.fulfill({
    json: { views: 128, visitors: 64, online: 3 },
  }));
  await page.goto('/');
  await expect(page.locator('[data-hero-ascii]')).toHaveAttribute('data-ascii-ready', '');
  await page.evaluate(() => document.fonts.ready);
});

// Sample the planet itself, independent of the site's animated star background.
function planetPixels(page: Page) {
  return page.locator('[data-ascii-artwork]').evaluate(async (art) => {
    const canvas = art.parentElement!.querySelector('canvas')!;
    const artBox = art.getBoundingClientRect();
    const canvasBox = canvas.getBoundingClientRect();
    const x = (artBox.left + artBox.width / 2 - canvasBox.left) * canvas.width / canvasBox.width;
    const y = (artBox.top + artBox.height / 2 - canvasBox.top) * canvas.height / canvasBox.height;
    const context = canvas.getContext('2d')!;
    const pixels = context.getImageData(x - 32, y - 32, 64, 64);
    const digest = await crypto.subtle.digest('SHA-256', pixels.data.buffer);
    return Array.from(new Uint8Array(digest)).join(',');
  });
}

function wordmarkShine(page: Page) {
  return page.locator('.wordmark-word').first().evaluate((word) => {
    const overlay = getComputedStyle(word, '::after');
    return overlay.content === 'none' ? 0 : Number(overlay.opacity);
  });
}

test('a quick tap reveals the planet and the wordmark, then both return to rest', async ({ page }) => {
  const resting = await planetPixels(page);
  await page.locator('[data-ascii-artwork]').tap();
  await expect.poll(() => planetPixels(page), { intervals: [16, 32, 50] }).not.toBe(resting);
  await expect.poll(() => planetPixels(page)).toBe(resting);

  await page.locator('.wordmark-word').first().tap();
  await expect.poll(() => wordmarkShine(page), { intervals: [16, 32, 50] }).toBeGreaterThan(0);
  await expect.poll(() => wordmarkShine(page)).toBe(0);
});

test('a native swipe over the planet scrolls the page', async ({ page }) => {
  const art = await page.locator('[data-ascii-artwork]').boundingBox();
  const x = art!.x + art!.width / 2;
  const y = art!.y + art!.height / 2;
  const startScroll = await page.evaluate(() => scrollY);
  const session = await page.context().newCDPSession(page);
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (const rise of [20, 55, 100, 150]) {
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - rise }] });
  }
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await session.detach();
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(startScroll + 30);
});

test('a hero link opens in one tap', async ({ page }) => {
  await page.locator('.hero-actions').getByRole('link', { name: 'About Me' }).tap();
  await expect(page).toHaveURL(/\/about\/?$/);
});

test('reduced motion keeps the ASCII cover still on touch', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('[data-ascii-tilt]')).toBeHidden();
  const resting = await planetPixels(page);
  await page.locator('[data-ascii-artwork]').tap();
  await page.locator('.wordmark-word').first().tap();
  for (let frame = 0; frame < 5; frame++) {
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    expect(await planetPixels(page)).toBe(resting);
    expect(await wordmarkShine(page)).toBe(0);
  }
});

test('phone tilt calibrates at the current angle and recenters when switched off', async ({ page, context }) => {
  await context.grantPermissions(['accelerometer', 'gyroscope', 'magnetometer']);
  const sensor = await context.newCDPSession(page);
  const orient = (beta: number, gamma: number) => sensor.send('DeviceOrientation.setDeviceOrientationOverride', {
    alpha: 0, beta, gamma,
  });
  const toggle = page.locator('[data-ascii-tilt]');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  const resting = await planetPixels(page);
  const expectAtRest = async () => {
    // Allow sensor delivery and easing to start before testing the neutral pose.
    for (let sample = 0; sample < 4; sample++) {
      await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
      expect(await planetPixels(page)).toBe(resting);
    }
  };
  try {
    await orient(35, -12);
    await expectAtRest();
    await toggle.tap();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expectAtRest();
    await orient(50, 8);
    await expect.poll(() => planetPixels(page)).not.toBe(resting);

    await toggle.tap();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(() => planetPixels(page)).toBe(resting);
    await toggle.tap();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expectAtRest();
    await orient(25, -10);
    await expect.poll(() => planetPixels(page)).not.toBe(resting);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(toggle).toBeHidden();
    await expect.poll(() => planetPixels(page)).toBe(resting);
    await orient(60, 20);
    await expectAtRest();
  } finally {
    await sensor.detach();
  }
});

test('a gentle tilt visibly shifts the planet and a wrist roll turns the rings', async ({ page, context }) => {
  expect(await page.evaluate(() => screen.orientation.angle)).toBe(0);
  await context.grantPermissions(['accelerometer', 'gyroscope', 'magnetometer']);
  const sensor = await context.newCDPSession(page);
  const orient = (alpha: number, beta: number, gamma: number) =>
    sensor.send('DeviceOrientation.setDeviceOrientationOverride', { alpha, beta, gamma });
  const toggle = page.locator('[data-ascii-tilt]');
  const silhouette = () => page.locator('[data-ascii-artwork]').evaluate((art) => {
    const canvas = art.parentElement!.querySelector('canvas')!;
    const bounds = canvas.getBoundingClientRect();
    const box = art.getBoundingClientRect();
    const scale = canvas.width / bounds.width;
    const image = canvas.getContext('2d')!.getImageData(
      (box.x - bounds.x) * scale, (box.y - bounds.y) * scale, box.width * scale, box.height * scale,
    );
    // Bright ASCII ink gives the planet's center of mass and its long axis, excluding the faint backdrop.
    let mass = 0;
    let sumX = 0, sumY = 0;
    let sumXX = 0, sumXY = 0, sumYY = 0;
    for (let y = 0; y < image.height; y++) {
      for (let x = 0; x < image.width; x++) {
        const alpha = image.data[(y * image.width + x) * 4 + 3];
        if (alpha < 64) continue;
        mass += alpha;
        sumX += alpha * x;
        sumY += alpha * y;
        sumXX += alpha * x * x;
        sumXY += alpha * x * y;
        sumYY += alpha * y * y;
      }
    }
    const centerX = sumX / mass;
    const centerY = sumY / mass;
    const varianceX = sumXX / mass - centerX ** 2;
    const varianceY = sumYY / mass - centerY ** 2;
    const covariance = sumXY / mass - centerX * centerY;
    return { x: centerX / scale, degrees: Math.atan2(2 * covariance, varianceX - varianceY) * 90 / Math.PI };
  });
  try {
    // With the phone held flat at calibration, gamma and alpha isolate tilt and in-plane roll.
    await orient(0, 0, 0);
    await toggle.tap();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    const rest = await silhouette();
    await orient(0, 0, 8);
    let previousX = rest.x;
    await expect.poll(async () => {
      const { x } = await silhouette();
      const settledTravel = x === previousX ? x - rest.x : 0;
      previousX = x;
      return settledTravel;
    }).toBeGreaterThan(10);
    expect(previousX - rest.x).toBeLessThan(30);
    await orient(0, 0, 0);
    await expect.poll(() => silhouette()).toEqual(rest);
    await orient(8, 0, 0);
    await expect.poll(async () => Math.abs((await silhouette()).degrees - rest.degrees)).toBeGreaterThan(3);
  } finally {
    await sensor.detach();
  }
});

test('a tilted planet stops painting offscreen and recalibrates on return', async ({ page, context }) => {
  await context.grantPermissions(['accelerometer', 'gyroscope', 'magnetometer']);
  const sensor = await context.newCDPSession(page);
  const orient = (gamma: number) => sensor.send('DeviceOrientation.setDeviceOrientationOverride', {
    alpha: 0, beta: 40, gamma,
  });
  const toggle = page.locator('[data-ascii-tilt]');
  const resting = await planetPixels(page);
  try {
    await orient(0);
    await toggle.tap();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => planetPixels(page)).toBe(resting);
    await orient(28);
    await expect.poll(() => planetPixels(page)).not.toBe(resting);

    const paints = await page.locator('[data-ascii-artwork]').evaluate(async (art) => {
      await new Promise<void>((resolve) => {
        const observer = new IntersectionObserver(([entry]) => {
          if (entry.isIntersecting) return;
          observer.disconnect();
          resolve();
        });
        observer.observe(art);
        window.scrollBy({ top: art.getBoundingClientRect().bottom + innerHeight, behavior: 'instant' });
      });
      const ctx = art.parentElement!.querySelector('canvas')!.getContext('2d')!;
      const clear = ctx.clearRect;
      let count = 0;
      ctx.clearRect = (...args) => { count++; clear.apply(ctx, args); };
      try {
        for (let i = 0; i < 16; i++) {
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        }
        return count;
      } finally {
        ctx.clearRect = clear;
      }
    });
    expect(paints).toBeLessThanOrEqual(1); // Allow a single neutral paint on suspension.
    await orient(-25);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await expect(toggle).toBeInViewport();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => planetPixels(page)).toBe(resting);
    await orient(-5);
    await expect.poll(() => planetPixels(page)).not.toBe(resting);
  } finally {
    await sensor.detach();
  }
});

for (const permission of ['denied', 'granted'] as const) {
  const scenario = permission === 'denied' ? 'denied permission' : 'a silent sensor';
  test(`${scenario} leaves touch exploration available`, async ({ page }) => {
    await page.addInitScript((result) => {
      window.addEventListener('deviceorientation', (event) => event.stopImmediatePropagation(), true);
      Object.defineProperty(DeviceOrientationEvent, 'requestPermission', {
        value: async () => {
          document.documentElement.dataset.testPermissionGesture = String(navigator.userActivation.isActive);
          return result;
        },
      });
    }, permission);
    await page.reload();
    const toggle = page.locator('[data-ascii-tilt]');
    await expect(toggle).toBeVisible();
    const gesture = () => page.locator('html').getAttribute('data-test-permission-gesture');
    expect(await gesture()).toBeNull();
    await toggle.tap();
    expect(await gesture()).toBe('true');
    if (permission === 'granted') {
      await expect(toggle).toHaveAttribute('aria-busy', 'true');
      await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    }
    await expect(page.locator('[data-tilt-status]')).toHaveText(/\S/, { timeout: 10_000 });
    await expect(toggle).not.toHaveAttribute('aria-busy', 'true');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    const resting = await planetPixels(page);
    await page.locator('[data-ascii-artwork]').tap();
    await expect.poll(() => planetPixels(page), { intervals: [16, 32, 50] }).not.toBe(resting);
    await expect.poll(() => planetPixels(page)).toBe(resting);
  });
}
