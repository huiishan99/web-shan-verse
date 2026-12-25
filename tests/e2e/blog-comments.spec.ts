import { expect, test, type Page } from '@playwright/test';

const thread = 'happiness-is-not-the-end';
const cursor = '2026-06-13T08:00:01.000Z|comment-2';
const records = Array.from({ length: 101 }, (_, index) => ({
  id: `comment-${index + 1}`,
  displayName: 'Reader',
  body: `Message ${index + 1}`,
  locale: 'en',
  createdAt: new Date(Date.UTC(2026, 5, 13, 8, 0, index)).toISOString(),
}));

test.use({ serviceWorkers: 'block' });

test.beforeEach(async ({ page, baseURL }) => {
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname === 'challenges.cloudflare.com') {
      return route.fulfill({
        contentType: 'application/javascript',
        body: `window.turnstile = {
          render(_, options) { this.options = options; return 'test-widget'; },
          execute() { queueMicrotask(() => this.options.callback('test-token')); },
          reset() {}
        };`,
      });
    }
    if (url.origin !== baseURL || url.pathname.startsWith('/api/')) return route.abort();
    return route.continue();
  });
});

async function openThread(page: Page, failOnce?: 'initial' | 'older') {
  const reads: (string | null)[] = [];
  let published = false;
  await page.route('**/api/comments**', route => {
    const request = route.request();
    if (request.method() === 'POST') {
      const { threadKey, displayName, body, turnstileToken } = request.postDataJSON();
      expect(threadKey).toBe(thread);
      expect(turnstileToken).toBe('test-token');
      published = true;
      const comment = { id: 'new', displayName, body, locale: 'en', createdAt: '2026-06-13T09:00:00Z' };
      return route.fulfill({ status: 201, json: { ok: true, comment } });
    }
    if (request.method() !== 'GET' || published) return route.abort();
    const params = new URL(request.url()).searchParams;
    expect(params.get('threadKey')).toBe(thread);
    const before = params.get('before');
    reads.push(before);
    if (failOnce === (before ? 'older' : 'initial')) {
      failOnce = undefined;
      return route.fulfill({ status: 503, json: { ok: false } });
    }
    const comments = before ? records.slice(0, 1) : records.slice(1);
    return route.fulfill({ json: { ok: true, comments, nextCursor: before ? null : cursor } });
  });
  await page.goto(`/blog/${thread}/`);
  return {
    reads,
    messages: page.locator('[data-comments-list] li p'),
    older: page.locator('[data-comments-older]'),
    status: page.locator('[data-comments-status]'),
  };
}

test('older comments retry the same cursor without losing or duplicating entries', async ({ page }) => {
  const { reads, messages, older, status } = await openThread(page, 'older');
  await expect(messages).toHaveText(records.slice(1).map(entry => entry.body));
  await older.click();
  await expect(status).toHaveAttribute('data-state', 'error');
  await expect(messages).toHaveCount(100);
  await older.click();
  await expect(messages).toHaveText(records.map(entry => entry.body));
  await expect(older).toBeHidden();
  expect(reads).toEqual([null, cursor, cursor]);
});

test('a failed initial load can be retried in place', async ({ page }) => {
  const { reads, messages, older } = await openThread(page, 'initial');
  const retry = page.locator('[data-comments-retry]');
  await expect(older).toBeHidden();
  await retry.click();
  await expect(messages).toHaveCount(100);
  await expect(retry).toBeHidden();
  await expect(older).toBeVisible();
  expect(reads).toEqual([null, null]);
});

test('a confirmed comment appears alongside loaded history even when further reads fail', async ({ page }) => {
  const { messages, older, status } = await openThread(page);
  await older.click();
  await expect(messages).toHaveCount(101);
  const body = 'A new <em>message</em>';
  await page.getByLabel('Nickname').fill('New Reader');
  await page.getByRole('textbox', { name: 'Comment', exact: true }).fill(body);
  await page.locator('[data-comments-submit]').click();
  await expect(status).toHaveAttribute('data-state', 'success');
  await expect(messages).toHaveText([...records.map(entry => entry.body), body]);
  await expect(older).toBeHidden();
});

test('a lost response keeps the draft and never repeats a write automatically', async ({ page }) => {
  const { messages, older, status } = await openThread(page);
  await expect(older).toBeVisible();
  let writes = 0;
  await page.route('**/api/comments**', route => {
    if (route.request().method() !== 'POST') return route.fallback();
    writes++;
    return route.abort('failed');
  });
  const draft = page.locator('[data-comments-form] textarea');
  await page.getByLabel('Nickname').fill('Reader');
  await draft.fill('Check before retrying');
  await page.locator('[data-comments-submit]').click();
  await expect(status).toContainText('Check the thread');
  await expect(draft).toHaveValue('Check before retrying');
  await expect(messages).toHaveCount(100);
  await expect(older).toBeEnabled();
  await expect(page.locator('[data-comments-submit]')).toBeEnabled();
  expect(writes).toBe(1);
});

test('a long nickname and unbroken comment fit a narrow phone screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const { messages, older } = await openThread(page);
  await expect(older).toBeVisible();
  await page.getByLabel('Nickname').fill('x'.repeat(40));
  await page.locator('[data-comments-form] textarea').fill('w'.repeat(400));
  await page.locator('[data-comments-submit]').click();
  await expect(messages.last()).toHaveText('w'.repeat(400));
  const item = page.locator('[data-comment-id="new"]');
  await expect(item.locator('header')).toHaveCSS('flex-direction', 'column');
  expect(await item.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth)).toBe(true);
});
