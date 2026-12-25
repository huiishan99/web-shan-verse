import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/api/site-stats*', (route) => route.fulfill({
    json: { views: 128, visitors: 64, online: 3 },
  }));
  await page.route('**/api/comments**', (route) => route.request().method() === 'GET'
    ? route.fulfill({ json: { ok: true, comments: [] } })
    : route.abort());
});

for (const root of ['/blog/', '/zh/blog/', '/ja/blog/']) {
  test(`${root} groups all entries by month and keeps localized article and note links`, async ({ page }) => {
    await page.goto(root);
    const filter = (kind: string) => page.locator(`[data-kind-filter="${kind}"]`);
    const links = page.locator('.j-entry > a.j-entry-link');
    const totals = await Promise.all(['all', 'article', 'note'].map(async (kind) =>
      Number((await filter(kind).textContent())?.match(/\d+/)?.[0])));
    expect(totals[0]).toBe(totals[1] + totals[2]);
    await expect(links).toHaveCount(totals[0]);
    const hrefs = await links.evaluateAll((items) => items.map((a) => a.getAttribute('href')));
    expect(new Set(hrefs).size).toBe(totals[0]);
    expect(hrefs.every((href) => href?.startsWith(root))).toBe(true);

    const months = await page.locator('.j-group').evaluateAll((groups) => groups.map((group) =>
      [...new Set([...group.querySelectorAll('time')].map((time) => time.dateTime.slice(0, 7)))]));
    expect(months.every((dates) => dates.length === 1)).toBe(true);
    expect(months.flat()).toEqual([...new Set(months.flat())].sort().reverse());

    await filter('article').click();
    await expect(page).toHaveURL(root + 'kind/articles/');
    await expect(links).toHaveCount(totals[1]);
    await expect(links.locator('.post-title')).toHaveCount(totals[1]);
    await filter('note').click();
    await expect(page).toHaveURL(root + 'kind/notes/');
    await expect(links).toHaveCount(totals[2]);
    await expect(links.locator('.post-title')).toHaveCount(0);
  });
}

test('mobile dates sit above complete Chinese paragraphs and the original XD ending survives', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/zh/blog/');
  const note = page.locator('.j-entry-link[href="/zh/blog/four-years-of-chatgpt/"]');
  await expect(note.locator('.j-writing p')).toHaveText([
    /^22年的12月，.*是我一直以来想象中的科技的存在。$/,
    '现在ChatGPT已经四周年了，它的重要性不言而喻。',
  ]);
  await expect(page.locator('.j-entry-link[href="/zh/blog/without-my-glasses/"] .j-writing'))
    .toContainText('懒得戴眼镜XD');
  await expect(note.locator('.j-day')).toBeVisible();
  await expect(note.locator('.j-full-date')).toBeHidden();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(note.locator('.j-day')).toBeHidden();
    await expect(note.locator('.j-full-date')).toBeVisible();
    const date = await note.locator('time').boundingBox();
    const copy = await note.locator('.j-writing').boundingBox();
    expect(date!.y + date!.height).toBeLessThanOrEqual(copy!.y);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await expect(note.locator('.j-star svg')).toHaveCSS('transition-duration', '0s');
  }
});

test('keyboard access to the index and returning from a post preserve the selected list', async ({ page }) => {
  await page.goto('/zh/blog/');
  const summary = page.locator('.j-index summary');
  const year = page.locator('.j-index a[href="/zh/blog/year/2026/"]');
  await summary.press('Enter');
  await expect(year).toBeVisible();
  await year.press('Escape');
  await expect(year).toBeHidden();
  await expect(summary).toBeFocused();
  await summary.press('Enter');
  await year.press('Enter');
  await expect(page).toHaveURL('/zh/blog/year/2026/');
  await expect(page.locator('.j-head a[aria-current="page"]')).toHaveAttribute('href', '/zh/blog/year/2026/');
  await expect(page.locator('.j-entry time:not([datetime^="2026-"])')).toHaveCount(0);
  await summary.click();
  await page.locator('.j-index a[href="/zh/blog/category/diary/"]').click();
  await expect(page).toHaveURL('/zh/blog/category/diary/');
  const entry = page.locator('.j-entry-link[href="/zh/blog/without-my-glasses/"]');
  await entry.press('Enter');
  await expect(page).toHaveURL('/zh/blog/without-my-glasses/');
  await page.locator('.post-footer .back-link').click();
  await expect(page).toHaveURL('/zh/blog/category/diary/');
  await expect(entry).toBeInViewport();
  await summary.click();
  await page.locator('.j-index a[href="/zh/blog/tag/codex/"]').click();
  await expect(page).toHaveURL('/zh/blog/tag/codex/');
  await expect(page.locator('.j-entry-link[href="/zh/blog/codex-after-the-update/"]')).toBeVisible();
});

test('bookmarked pagination addresses still lead to readable entries', async ({ page }) => {
  for (const path of ['/blog/page/2/', '/zh/blog/kind/notes/page/2/']) {
    const response = await page.goto(path);
    expect(response?.ok()).toBe(true);
    await expect(page.locator('.j-entry-link').first()).toBeVisible();
  }
});
