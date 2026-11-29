import { expect, test, type Page } from '@playwright/test';

async function mockRuntimeServices(page: Page) {
  const commentsByThread = new Map([[
    'happiness-is-not-the-end',
    [{
      id: 'existing-comment',
      displayName: 'First Reader',
      body: 'A small signal from the test reader.',
      locale: 'en',
      createdAt: '2026-06-13T08:30:00.000Z',
    }],
  ]]);

  await page.route('https://**/*', async (route) => {
    const url = new URL(route.request().url());

    if (url.hostname === 'challenges.cloudflare.com') {
      await route.fulfill({
        contentType: 'application/javascript',
        body: `
          window.turnstile = {
            options: null,
            render(_container, options) {
              this.options = options;
              return 'mock-turnstile-widget';
            },
            execute() {
              queueMicrotask(() => this.options.callback('test-token'));
            },
            reset() {}
          };
        `,
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: route.request().resourceType() === 'stylesheet' ? 'text/css' : 'text/plain',
      body: '',
    });
  });
  await page.route('**/api/site-stats', async (route) => {
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ views: 128, visitors: 64, online: 3 }),
    });
  });
  await page.route('**/api/comments**', async (route) => {
    if (route.request().method() === 'POST') {
      const payload = route.request().postDataJSON();
      const threadComments = commentsByThread.get(String(payload.threadKey)) ?? [];
      const comment = {
        id: `comment-${threadComments.length + 1}`,
        displayName: String(payload.displayName),
        body: String(payload.body),
        locale: payload.locale,
        createdAt: '2026-06-13T09:00:00.000Z',
      };
      threadComments.push(comment);
      commentsByThread.set(String(payload.threadKey), threadComments);
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, comment }),
      });
      return;
    }

    const threadKey = new URL(route.request().url()).searchParams.get('threadKey') ?? '';
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, comments: commentsByThread.get(threadKey) ?? [] }),
    });
  });
}

test.beforeEach(async ({ page }) => {
  await mockRuntimeServices(page);
});

test('home page loads its core landmarks without uncaught errors', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto('/');

  await expect(page).toHaveTitle('Home | SHAN-VERSE');
  await expect(page.locator('main')).toHaveCount(1);
  await expect(page.locator('main h1')).toHaveCount(1);
  await expect(page.locator('main h1')).toBeVisible();
  const publicationsFeature = page.locator('.featured-grid .featured-card').first();
  await expect(publicationsFeature).toHaveAttribute('href', '/projects/#publications');
  await expect(publicationsFeature.locator('h3')).toHaveText('Publications');
  expect(pageErrors).toEqual([]);
});

test('primary navigation and locale URLs directly address the canonical directory pages', async ({ page }) => {
  for (const prefix of ['', '/zh', '/ja']) {
    await page.goto(`${prefix}/`);
    for (const path of ['about', 'projects', 'blog']) {
      await expect(page.locator(`.nav-links a[href="${prefix}/${path}/"]`)).toHaveCount(1);
    }
    await expect(page.locator('.featured-card').first()).toHaveAttribute('href', `${prefix}/projects/#publications`);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `https://shan-verse.com${prefix}/`);
    for (const locale of ['en', 'zh', 'ja']) {
      const localizedRoot = locale === 'en' ? '/' : `/${locale}/`;
      await expect(page.locator(`link[rel="alternate"][hreflang="${locale}"]`))
        .toHaveAttribute('href', `https://shan-verse.com${localizedRoot}`);
      await expect(page.locator(`.language-link[lang="${locale}"]`)).toHaveAttribute('href', localizedRoot);
    }
  }
});

test('GitHub activity keeps the designed calendar while contribution data loads', async ({ page }) => {
  let releaseGithubResponse: () => void = () => {};
  const githubResponseGate = new Promise<void>((resolve) => {
    releaseGithubResponse = resolve;
  });
  const today = new Date();
  const contributions = Array.from({ length: 365 }, (_, index) => {
    const date = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
    date.setUTCDate(date.getUTCDate() - (364 - index));
    return { date: date.toISOString().slice(0, 10), count: index === 364 ? 4 : 0, level: index === 364 ? 2 : 0 };
  });

  await page.route('**/data/github-contributions.json', async (route) => {
    await githubResponseGate;
    await route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        schemaVersion: 1,
        username: 'huiishan99',
        source: 'https://github.com/users/huiishan99/contributions',
        fetchedAt: today.toISOString(),
        rangeStart: contributions[0].date,
        rangeEnd: contributions.at(-1)!.date,
        contributions,
      }),
    });
  });

  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const githubActivity = page.locator('[data-github-activity]');

  await expect(githubActivity).toHaveClass(/is-loading/);
  await expect(githubActivity.locator('.github-calendar--full')).toBeVisible();
  await expect(githubActivity.locator('img')).toHaveCount(0);
  expect(await githubActivity.locator('.github-calendar--full .github-calendar-day').count()).toBeGreaterThan(300);

  releaseGithubResponse();
  await expect(githubActivity).toHaveClass(/is-enhanced/);
  await expect(githubActivity).toHaveAttribute('aria-busy', 'false');
  await expect(githubActivity.locator('.github-calendar--full .github-calendar-day--2')).toHaveCount(1);
});

test('desktop activity signals stay aligned with the chart and scroll inside their custom rail', async ({ page }) => {
  await page.goto('/ja');

  const chart = page.locator('.activity-chart');
  const log = page.locator('.activity-log');
  const signalList = log.locator('ol');
  const initialSizes = await Promise.all([chart.boundingBox(), log.boundingBox()]);

  expect(initialSizes[0]).not.toBeNull();
  expect(initialSizes[1]).not.toBeNull();
  expect(Math.abs(initialSizes[0]!.height - initialSizes[1]!.height)).toBeLessThanOrEqual(1);
  await expect(signalList).toHaveCSS('overflow-y', 'auto');

  await signalList.evaluate((list) => {
    const items = Array.from(list.children);
    for (let copy = 0; copy < 4; copy += 1) {
      items.forEach((item) => list.append(item.cloneNode(true)));
    }
  });

  const overflow = await signalList.evaluate((list) => ({
    clientHeight: list.clientHeight,
    scrollHeight: list.scrollHeight,
  }));
  expect(overflow.scrollHeight).toBeGreaterThan(overflow.clientHeight);

  await signalList.evaluate((list) => {
    list.scrollTop = list.scrollHeight;
  });
  expect(await signalList.evaluate((list) => list.scrollTop)).toBeGreaterThan(0);
  expect(Math.abs((await chart.boundingBox())!.height - (await log.boundingBox())!.height)).toBeLessThanOrEqual(1);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(log).toHaveCSS('position', 'static');
  await expect(signalList).toHaveCSS('overflow-y', 'visible');
});

test('language switcher opens and navigates to the Chinese home page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');

  const toggle = page.locator('[data-language-toggle]');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await page.locator('[data-language-menu] a[lang="zh"]').click();

  await expect(page).toHaveURL(/\/zh\/?$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh');
  await expect(page.locator('[data-language-toggle]')).toHaveText('中');
});

test('about resume renders organization logos and keeps them aligned', async ({ page }) => {
  await page.goto('/zh/about');

  const education = page.locator('[data-resume-section="education"]');
  const experience = page.locator('[data-resume-section="experience"]');
  const partTimeExperience = page.locator('[data-resume-section="part-time-experience"]');
  const sectionOrder = [
    'experience', 'education', 'teams', 'part-time-experience',
    'awards', 'skills', 'languages', 'beyond-code',
  ];
  const desktopToc = page.locator('[data-about-navigation] .about-toc-desktop');
  const partTimeHeading = page.getByRole('heading', { name: '兼职经历', exact: true });

  expect(await page.locator('.about-main h2[id]').evaluateAll((headings) => headings.map((heading) => heading.id)))
    .toEqual(sectionOrder);
  expect(await desktopToc.locator('[data-about-jump]').evaluateAll((links) => links.map((link) => link.getAttribute('href'))))
    .toEqual(sectionOrder.map((id) => `#${id}`));
  await expect(partTimeHeading).toHaveAttribute('id', 'part-time-experience');

  await expect(education.locator('.institution-mark')).toHaveCount(3);
  await expect(education.locator('.institution-mark img')).toHaveCount(3);
  await expect(education.locator('.timeline-organization-link')).toHaveCount(3);
  await expect(education.locator('.institution-mark img').first()).toHaveAttribute('src', '/images/logo-uoa.png');
  await expect(education.locator('.institution-mark img').nth(1)).toHaveAttribute('src', '/images/logo-abk.png');

  const universityLink = education.getByRole('link', { name: '会津大学' });
  await expect(universityLink).toHaveAttribute('href', 'https://u-aizu.ac.jp/en/');
  await expect(universityLink).toHaveAttribute('target', '_blank');
  await expect(universityLink).toHaveCSS('color', 'rgb(245, 245, 245)');
  await universityLink.hover();
  await expect(universityLink).toHaveCSS('color', 'rgb(212, 168, 75)');

  const abkMarkBox = await education.locator('.institution-mark').nth(1).boundingBox();
  const abkLogoBox = await education.locator('.institution-mark img').nth(1).boundingBox();
  expect(abkMarkBox).not.toBeNull();
  expect(abkLogoBox).not.toBeNull();
  expect(abkLogoBox!.height).toBeGreaterThan(40);
  expect(abkLogoBox!.x + abkLogoBox!.width / 2).toBe(abkMarkBox!.x + abkMarkBox!.width / 2);
  expect(abkLogoBox!.y + abkLogoBox!.height / 2).toBe(abkMarkBox!.y + abkMarkBox!.height / 2);

  await expect(experience.locator('.institution-mark')).toHaveCount(5);
  await expect(experience.locator('.institution-mark img')).toHaveCount(5);
  await expect(experience.locator('.timeline-organization-link')).toHaveText([
    'Callandor Group', '阿尔卑斯阿尔派', '阿尔卑斯阿尔派', '会津大学', '阿里巴巴 GDT 网络',
  ]);
  const callandorLink = experience.getByRole('link', { name: 'Callandor Group', exact: true });
  const callandorEntry = experience.locator('.timeline-entry').filter({
    has: page.getByRole('link', { name: 'Callandor Group', exact: true }),
  });
  await expect(callandorLink).toHaveAttribute('href', 'https://callandorgroup.com/');
  await expect(callandorEntry.locator('.institution-mark img')).toHaveAttribute('src', '/images/logo-callandor.webp');
  await expect(callandorEntry.locator('.timeline-date')).toHaveText('2026年11月 – 至今');
  await expect(partTimeExperience.locator('.institution-mark')).toHaveCount(2);
  await expect(partTimeExperience.locator('.institution-mark img')).toHaveCount(2);
  await expect(partTimeExperience.locator('.timeline-organization-link')).toHaveText(['滨寿司', 'CoCo壹番屋']);
  await expect(partTimeExperience.locator('.timeline-role')).toHaveText(['厨房员工', '餐厅服务']);
  const hamaEntry = partTimeExperience.locator('.timeline-entry').filter({
    has: page.getByRole('link', { name: '滨寿司', exact: true }),
  });
  const cocoEntry = partTimeExperience.locator('.timeline-entry').filter({
    has: page.getByRole('link', { name: 'CoCo壹番屋', exact: true }),
  });
  await expect(hamaEntry.locator('.institution-mark img')).toHaveAttribute('src', '/images/logo-hamazushi.png');
  await expect(cocoEntry.locator('.institution-mark img')).toHaveAttribute('src', '/images/logo-coco-ichibanya.png');

  const cocoMarkBox = await cocoEntry.locator('.institution-mark').boundingBox();
  const cocoLogoBox = await cocoEntry.locator('.institution-mark img').boundingBox();
  expect(cocoMarkBox).not.toBeNull();
  expect(cocoLogoBox).not.toBeNull();
  expect(
    cocoLogoBox!.x + cocoLogoBox!.width / 2 - (cocoMarkBox!.x + cocoMarkBox!.width / 2)
  ).toBe(1);

  const teachingAssistantEntry = experience.locator('.timeline-entry').filter({
    has: page.getByRole('link', { name: '会津大学', exact: true }),
  });
  await expect(teachingAssistantEntry.locator('.timeline-role')).toHaveText('助教');
  const markBox = await teachingAssistantEntry.locator('.institution-mark').boundingBox();
  const headingBox = await teachingAssistantEntry.locator('.timeline-entry-body').boundingBox();
  const descriptionBox = await teachingAssistantEntry.locator('.timeline-desc').boundingBox();

  expect(markBox).not.toBeNull();
  expect(headingBox).not.toBeNull();
  expect(descriptionBox).not.toBeNull();
  expect(descriptionBox!.x).toBe(markBox!.x);
  expect(
    Math.abs(markBox!.y + markBox!.height / 2 - (headingBox!.y + headingBox!.height / 2))
  ).toBeLessThanOrEqual(1);

  await desktopToc.getByRole('link', { name: '兼职经历', exact: true }).click();
  await expect(page).toHaveURL(/\/zh\/about\/?#part-time-experience$/);
  await expect(partTimeHeading).toBeFocused();

  await page.setViewportSize({ width: 411, height: 863 });

  const mobileEducationEntry = education.locator('.timeline-entry').nth(1);
  const mobileEducationMarkBox = await mobileEducationEntry.locator('.institution-mark').boundingBox();
  const mobileEducationHeaderBox = await mobileEducationEntry.locator('.timeline-header').boundingBox();
  const mobileEducationTitleBox = await mobileEducationEntry.locator('.timeline-header h3').boundingBox();
  const mobileEducationLocationBox = await mobileEducationEntry.locator('.timeline-location').boundingBox();
  const mobileEducationRoleBox = await mobileEducationEntry.locator('.timeline-role').boundingBox();
  expect(mobileEducationMarkBox).not.toBeNull();
  expect(mobileEducationHeaderBox).not.toBeNull();
  expect(mobileEducationTitleBox).not.toBeNull();
  expect(mobileEducationLocationBox).not.toBeNull();
  expect(mobileEducationRoleBox).not.toBeNull();
  expect(
    Math.abs(
      mobileEducationMarkBox!.y + mobileEducationMarkBox!.height / 2 -
        (mobileEducationHeaderBox!.y + mobileEducationHeaderBox!.height / 2)
    )
  ).toBeLessThanOrEqual(1);
  expect(mobileEducationLocationBox!.x).toBe(mobileEducationTitleBox!.x);
  expect(mobileEducationLocationBox!.y).toBeGreaterThan(mobileEducationTitleBox!.y);
  expect(mobileEducationRoleBox!.x).toBeLessThan(mobileEducationHeaderBox!.x);

  for (const entry of [teachingAssistantEntry, cocoEntry]) {
    const mobileExperienceHeaderBox = await entry.locator('.timeline-header').boundingBox();
    const mobileExperienceRoleBox = await entry.locator('.timeline-role').boundingBox();
    expect(mobileExperienceHeaderBox).not.toBeNull();
    expect(mobileExperienceRoleBox).not.toBeNull();
    expect(mobileExperienceRoleBox!.x).toBe(mobileExperienceHeaderBox!.x);
  }

  const mobileToc = page.locator('[data-about-navigation] .about-toc-mobile');
  await mobileToc.locator('summary').click();
  expect(await mobileToc.locator('[data-about-jump]').evaluateAll((links) => links.map((link) => link.getAttribute('href'))))
    .toEqual(sectionOrder.map((id) => `#${id}`));
  await mobileToc.getByRole('link', { name: '兼职经历', exact: true }).click();
  await expect(page).toHaveURL(/\/zh\/about\/?#part-time-experience$/);
  await expect(partTimeHeading).toBeFocused();
  await expect(mobileToc).not.toHaveAttribute('open', '');
});

test('CLI keyboard shortcut can search the generated site index', async ({ page }) => {
  await page.goto('/');

  await page.keyboard.press('Control+K');
  const overlay = page.locator('[data-cli-overlay]');
  const input = page.locator('[data-cli-input]');
  await expect(overlay).toHaveAttribute('aria-hidden', 'false');
  await input.fill('search codex');
  await input.press('Enter');

  await expect(page.locator('[data-cli-output] .cli-result-link').first()).toContainText(/Codex/i);
});

test('music player can play, survive a client-side navigation, and pause', async ({ page }) => {
  await page.goto('/');

  const toggle = page.locator('[data-music-toggle]');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-music-audio]')).toHaveJSProperty('paused', false);

  await page.locator('.nav-links a[href="/about/"]').click();
  await expect(page).toHaveURL(/\/about\/?$/);
  await expect(page.locator('[data-music-audio]')).toHaveJSProperty('paused', false);

  await page.locator('[data-music-toggle]').click();
  await expect(page.locator('[data-music-toggle]')).toHaveAttribute('aria-pressed', 'false');
});

test('translated article exposes complete alternate links and keeps its slug', async ({ page }) => {
  await page.goto('/blog/codex-after-the-update');

  await expect(page.locator('main h1')).toContainText('After the Codex Update');
  await expect(page.locator('link[rel="alternate"][hreflang="en"]')).toHaveCount(1);
  await expect(page.locator('link[rel="alternate"][hreflang="zh"]')).toHaveCount(1);
  await expect(page.locator('link[rel="alternate"][hreflang="ja"]')).toHaveCount(1);
  await expect(page.locator('link[rel="alternate"][hreflang="x-default"]')).toHaveCount(1);

  await page.locator('[data-language-menu] a[lang="ja"]').click();
  await expect(page).toHaveURL(/\/ja\/blog\/codex-after-the-update\/?$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
  await expect(page.locator('main h1')).toContainText('Codex のアップデート後');
});

test('Chinese blog previews use Zhuque while card titles keep their original font', async ({ page }) => {
  await page.goto('/zh/blog');

  const excerptFont = await page.locator('.post-excerpt').first().evaluate((element) => getComputedStyle(element).fontFamily);
  expect(excerptFont).toContain('Zhuque Fangsong Blog');

  await page.locator('[data-kind-filter="article"]').click();
  await expect(page).toHaveURL(/\/zh\/blog\/kind\/articles\/?$/);

  const titleFont = await page.locator('.post-title').first().evaluate((element) => getComputedStyle(element).fontFamily);
  expect(titleFont).not.toContain('Zhuque Fangsong');
});

test('blog comments load and publish across current and future posts by default', async ({ page }) => {
  const manifestResponse = await page.request.get('/comment-threads.json');
  const manifest = await manifestResponse.json();
  expect(manifest.threads).toContain('happiness-is-not-the-end');
  expect(manifest.threads).toContain('writing-for-myself');
  expect(manifest.threads).not.toContain('2024-06-16-dev-quest3-inworld-unity');

  await page.goto('/blog/happiness-is-not-the-end');

  const comments = page.locator('[data-blog-comments]');
  await expect(comments).toBeVisible();
  await expect(comments.locator('[data-comments-list] li')).toHaveCount(1);
  await expect(comments).toContainText('First Reader');

  await comments.getByLabel('Nickname').fill('New Reader');
  await comments.getByRole('textbox', { name: 'Comment', exact: true })
    .fill('This comment should appear immediately.');
  await comments.getByRole('button', { name: 'Send comment' }).click();

  await expect(comments.locator('[data-comments-list] li')).toHaveCount(2);
  await expect(comments).toContainText('New Reader');
  await expect(comments.locator('[data-comments-status]')).toHaveText('Your comment is now visible.');

  await page.goto('/blog/writing-for-myself');
  const secondPostComments = page.locator('[data-blog-comments]');
  await expect(secondPostComments).toBeVisible();
  await expect(secondPostComments).toHaveAttribute('data-thread-key', 'writing-for-myself');
  await expect(secondPostComments.locator('[data-comments-list] li')).toHaveCount(0);

  await page.goto('/zh/blog/happiness-is-not-the-end');
  const chineseComments = page.locator('[data-blog-comments]');
  const chineseCommentFonts = await chineseComments.locator('h2, [data-comments-status], input[name="displayName"], textarea[name="body"]')
    .evaluateAll((elements) => elements.map((element) => getComputedStyle(element).fontFamily));
  expect(chineseCommentFonts[0]).not.toContain('Zhuque Fangsong');
  expect(chineseCommentFonts[1]).toContain('Zhuque Fangsong Blog');
  expect(chineseCommentFonts[2]).toContain('Zhuque Fangsong Blog');
  expect(chineseCommentFonts[3]).toContain('Zhuque Fangsong Blog');
});

test('project category navigation wraps into two readable desktop rows', async ({ page }) => {
  await page.goto('/projects');

  const routeItems = page.locator('.category-route-item');
  await expect(routeItems).toHaveCount(7);

  const routeLayout = await routeItems.evaluateAll((items) => items.map((item) => {
    const bounds = item.getBoundingClientRect();
    const title = item.querySelector('.category-route-title');
    return {
      top: Math.round(bounds.top),
      titleFits: title instanceof HTMLElement && title.scrollWidth <= title.clientWidth,
    };
  }));
  const rowCounts = routeLayout.reduce<Record<number, number>>((counts, item) => {
    counts[item.top] = (counts[item.top] ?? 0) + 1;
    return counts;
  }, {});

  expect(Object.values(rowCounts)).toEqual([5, 2]);
  expect(routeLayout.every((item) => item.titleFits)).toBe(true);
});

test('project cards keep one lazy detail dialog while preserving the existing interaction', async ({ page }) => {
  await page.goto('/projects');

  const dialog = page.locator('[data-project-detail-dialog]');
  await expect(dialog).toHaveCount(1);
  await expect(page.locator('[data-project-detail-fragment]')).toHaveCount(0);
  await expect(page.locator('.project-detail-title')).toHaveCount(0);

  const vrCard = page.locator('.project-card').filter({ hasText: 'Digital Cabin HMI Prototype' });
  const vrTrigger = vrCard.getByRole('link', { name: 'View Details' });
  await expect(vrTrigger).toHaveAttribute('href', '/projects/vr-car-scene-prototype/');

  await vrTrigger.click();
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveClass(/project-detail-dialog--with-image/);
  await expect(dialog.locator('.project-detail-media img')).toHaveAttribute('src', '/images/projects/alps-alpine-digital-cabin-reference.jpg');
  await expect(dialog.locator('figcaption')).toContainText('Reference image');
  await expect(dialog.getByRole('link', { name: 'webCG', exact: true })).toHaveAttribute('href', 'https://www.webcg.net/articles/-/43538');
  await expect(dialog.locator('.project-detail-description')).toContainText('assigned automotive HMI topic');

  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(vrTrigger).toBeFocused();

  await page.locator('.project-card').filter({ hasText: 'AR Image tracking' }).getByRole('link', { name: 'View Details' }).click();
  await expect(dialog).toHaveClass(/project-detail-dialog--text-only/);
  await expect(dialog.locator('.project-detail-media')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();

  const siteCard = page.locator('.project-card').filter({ hasText: 'SHAN-VERSE' });
  await siteCard.getByRole('link', { name: 'View Details' }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveClass(/project-detail-dialog--with-image/);
  await expect(dialog.locator('.project-detail-media img')).toHaveAttribute('src', '/images/header_galaxy.jpg');
  await dialog.getByRole('button', { name: 'Close project details' }).click();

  const spotifyCard = page.locator('.project-card').filter({ hasText: 'Furigana for Spotify' });
  await expect(spotifyCard.locator('.project-image img')).toHaveAttribute(
    'src',
    '/images/projects/spotify-furigana-lyrics.webp'
  );
  await spotifyCard.getByRole('link', { name: 'View Details' }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[data-project-gallery-slide]')).toHaveCount(2);
  await expect(dialog.locator('[data-project-gallery-counter]')).toHaveText('1 / 2');
  await dialog.locator('[data-project-gallery-next]').click();
  await expect(dialog.locator('[data-project-gallery-counter]')).toHaveText('2 / 2');
  await expect(dialog.locator('[data-project-gallery-slide]:not([hidden]) img')).toHaveAttribute(
    'src',
    '/images/projects/spotify-furigana-social-preview.webp'
  );
  await dialog.getByRole('button', { name: 'Close project details' }).click();

  const mathBridgeCard = page.locator('.project-card').filter({ hasText: 'VR Math Bridge' });
  const mathBridgeTrigger = mathBridgeCard.getByRole('link', { name: 'View Details' });
  const mathBridgeAwardLink = mathBridgeCard.getByRole('link', { name: 'View Award' });

  await expect(mathBridgeTrigger).toHaveAttribute('href', '/projects/vr-math-bridge/');
  await expect(mathBridgeCard.getByRole('link', { name: 'View Project Page' })).toHaveAttribute(
    'href',
    'https://web-publications.vercel.app/publications/vr-math-bridge/'
  );

  await mathBridgeTrigger.click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'View Project Page' })).toHaveAttribute(
    'href',
    'https://web-publications.vercel.app/publications/vr-math-bridge/'
  );
  await expect(dialog.locator('[data-project-gallery-slide]')).toHaveCount(6);
  await expect(dialog.locator('[data-project-gallery-slide]:visible')).toHaveCount(1);
  await expect(dialog.locator('[data-project-gallery-slide]:not([hidden]) img')).toHaveAttribute(
    'src',
    '/images/projects/vr-math-bridge-overview.webp'
  );

  await dialog.getByRole('button', { name: 'Close project details' }).click();
  await mathBridgeAwardLink.click();
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[data-project-gallery-counter]')).toHaveText('6 / 6');
  await expect(dialog.locator('[data-project-gallery-slide]:not([hidden]) img')).toHaveAttribute(
    'src',
    '/images/projects/ieee-gem-2025-presentation-award.jpg'
  );
  await dialog.getByRole('button', { name: 'Close project details' }).click();
  await expect(mathBridgeAwardLink).toBeFocused();

  const mandalaCard = page.locator('.project-card').filter({ hasText: 'Enhancing VR Mandala Drawing' });
  await mandalaCard.getByRole('link', { name: 'View Details' }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveClass(/project-detail-dialog--image-contain/);
  await expect(dialog.locator('[data-project-gallery-slide]')).toHaveCount(4);
  await expect(dialog.locator('[data-project-gallery-counter]')).toHaveText('1 / 4');

  await dialog.getByRole('button', { name: 'Next image' }).click();
  await expect(dialog.locator('[data-project-gallery-counter]')).toHaveText('2 / 4');
  await page.keyboard.press('ArrowLeft');
  await expect(dialog.locator('[data-project-gallery-counter]')).toHaveText('1 / 4');
  await dialog.getByRole('button', { name: 'Close project details' }).click();

  const thesisCard = page.locator('#theses .project-card').filter({
    hasText: 'The Role of Embodied Avatars and Generative AI in Self Learning VR Classroom',
  });
  await expect(thesisCard.locator('.project-status')).toHaveText("Master's Thesis");
  await thesisCard.getByRole('link', { name: 'View Details' }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveClass(/project-detail-dialog--image-contain/);
  await expect(dialog.locator('.project-detail-kicker .project-status')).toHaveText("Master's Thesis");
  await expect(dialog.getByRole('link', { name: 'View Paper' })).toHaveAttribute(
    'href',
    'https://web-publications.vercel.app/paper/embodied-avatars-generative-ai-vr-thesis.pdf'
  );
  await dialog.getByRole('button', { name: 'Close project details' }).click();
});

test('project detail routes are indexable standalone pages with localized variants', async ({ page }) => {
  await page.goto('/projects/vr-math-bridge');

  await expect(page.locator('[data-project-detail-fragment]')).toHaveCount(1);
  await expect(page.getByRole('heading', { level: 1, name: /VR Math Bridge/ })).toBeVisible();
  await expect(page.locator('[data-project-gallery-slide]')).toHaveCount(6);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    'https://shan-verse.com/projects/vr-math-bridge/'
  );

  await page.goto('/zh/projects/vr-math-bridge');
  await expect(page.locator('[data-project-detail-fragment]')).toHaveCount(1);
  await expect(page.getByRole('heading', { level: 1, name: /VR Math Bridge/ })).toBeVisible();
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    'https://shan-verse.com/zh/projects/vr-math-bridge/'
  );
});

for (const viewport of [{ width: 393, height: 852 }, { width: 1440, height: 1000 }]) {
  test(`authentic project thumbnails fill their cards at ${viewport.width}px while galleries stay uncropped`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    await page.goto('/zh/projects');

    for (const title of ['Furigana for Spotify', 'Math-Note', 'Tetris Clone']) {
      const card = page.locator('.project-card').filter({ has: page.locator('h3', { hasText: title }) });
      const image = card.locator('.project-image img');
      await image.scrollIntoViewIfNeeded();
      // Scrolling can place a card under the pointer and trigger its 3% hover zoom.
      // Measure the resting layout after that existing transition has settled.
      await page.mouse.move(0, 0);
      await expect(image).toHaveCSS('transform', 'none');
      await expect(image).toHaveCSS('object-fit', 'cover');
      await expect(image).toHaveCSS('padding', '0px');
      await expect(image).toHaveJSProperty('complete', true);
      expect(await image.evaluate((element: HTMLImageElement) => element.naturalWidth)).toBeGreaterThan(0);
      const imageBounds = await image.boundingBox();
      const cardBounds = await card.boundingBox();
      expect(Math.abs(imageBounds!.width - (cardBounds!.width - 2))).toBeLessThanOrEqual(1);
      expect(Math.abs(imageBounds!.x - (cardBounds!.x + 1))).toBeLessThanOrEqual(1);
      await card.screenshot({ path: testInfo.outputPath(`${title.replaceAll(' ', '-')}-${viewport.width}.png`) });
      await card.locator('[data-project-detail-link]').click();
      const dialog = page.locator('[data-project-detail-dialog]');
      await expect(dialog).toBeVisible();
      await expect(dialog.locator('[data-project-gallery-slide]:not([hidden]) img')).toHaveCSS('object-fit', 'contain');
      await page.keyboard.press('Escape');
      await expect(dialog).not.toBeVisible();
    }
  });
}

test('research archive and Yumemi keep full-bleed cards with honest localized details', async ({ page }) => {
  await page.goto('/projects');
  for (const title of ['Research Archive', 'Yumemi Test']) {
    const card = page.locator('.project-card').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
    await expect(card.locator('.project-image img')).toHaveCSS('object-fit', 'cover');
  }

  const entries = [
    { slug: 'hexo-page', image: 'research-archive-index.webp', status: 'live' },
    { slug: 'yumemi-test', image: 'yumemi-test-live.webp', status: 'prototype' },
  ];
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 850 });
    for (const locale of ['', '/zh', '/ja']) {
      for (const entry of entries) {
        await page.goto(`${locale}/projects/${entry.slug}`);
        await expect(page.locator('[data-project-detail-fragment]')).toHaveClass(new RegExp(`project-card--${entry.status}`));
        const image = page.locator('.project-detail-media img');
        await expect(image).toHaveAttribute('src', `/images/projects/${entry.image}`);
        await expect(image).toHaveCSS('object-fit', 'contain');
        await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0)).toBe(true);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      }
    }
  }
});

for (const locale of ['', '/zh', '/ja']) {
  for (const viewport of [{ width: 1440, height: 1000 }, { width: 390, height: 844 }]) {
    test(`unified project categories and course details ${locale || '/en'} at ${viewport.width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);
      await page.goto(`${locale}/projects`);
      await expect(page.locator('.category-route-item')).toHaveCount(7);
      await expect(page.locator('.category-route-item[href="#vr"], #vr')).toHaveCount(0);
      await expect(page.locator('#unity .project-card')).toHaveCount(7);
      await expect(page.locator('#school .project-card')).toHaveCount(9);
      expect(await page.locator('.project-section').evaluateAll(sections => sections.map(section => section.id))).toEqual(['publications', 'theses', 'research', 'unity', 'web', 'other', 'school']);
      expect(await page.locator('.category-route-item').evaluateAll(items => items.map(item => item.getAttribute('href')))).toEqual(['#publications', '#theses', '#research', '#unity', '#web', '#other', '#school']);
      await page.locator('.category-routes').screenshot({ path: testInfo.outputPath(`categories-${viewport.width}.png`) });
      await page.locator('.category-route-item[href="#unity"]').click();
      const cabinCard = page.locator('#unity .project-card').filter({ has: page.locator(`a.project-detail-trigger[href="${locale}/projects/vr-car-scene-prototype/"]`) });
      await expect(cabinCard.locator('.project-image img')).toHaveCSS('object-fit', 'cover');
      await cabinCard.screenshot({ path: testInfo.outputPath(`cabin-card-${viewport.width}.png`) });
      await expect(page).toHaveURL(/#unity$/);
      await expect(page.locator('#unity')).toBeInViewport();
      await page.locator('.category-route-item[href="#school"]').click();
      await expect(page).toHaveURL(/#school$/);
      const detailLink = page.locator(`a.project-detail-trigger[href="${locale}/projects/numerical-modeling-and-simulations/"]`);
      await detailLink.click();
      const dialog = page.locator('[data-project-detail-dialog]');
      await expect(dialog).toBeVisible();
      await expect(dialog.locator('.project-detail-description')).toContainText('CSC08A');
      await expect(dialog.locator('a[href*="github.com"]')).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(dialog).not.toBeVisible();
      await expect(detailLink).toBeFocused();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.goto(`${locale}/projects/vr-car-scene-prototype`);
      await expect(page.locator('h1')).toContainText('HMI');
      await expect(page.locator('.project-detail-description')).not.toContainText('Quest');
      const image = page.locator('.project-detail-media img');
      await expect(image).toHaveCSS('object-fit', 'contain');
      await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0)).toBe(true);
      await expect(page.getByRole('link', { name: 'webCG', exact: true })).toHaveAttribute('href', 'https://www.webcg.net/articles/-/43538');
      await page.screenshot({ path: testInfo.outputPath(`cabin-detail-${viewport.width}.png`), fullPage: true });
    });
  }
}

for (const locale of ['', '/zh', '/ja']) {
  for (const width of [1440, 393]) {
    test(`Selected Work markers sit below previews ${locale || '/en'} at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 1000 });
      await page.goto(`${locale}/projects`);
      const spacingMeasurements: Array<{ kind: string; before: number; after: number }> = [];
      const measureMarkerGap = async (card: ReturnType<typeof page.locator>, kind: string, beforePadding: number, expectedPadding: number) => {
        const result = await card.evaluate((element, { beforePadding }) => {
          const content = element.querySelector<HTMLElement>('.project-content')!;
          const marker = element.querySelector('.featured-banner')!;
          const title = element.querySelector('h3')!;
          const gap = () => title.getBoundingClientRect().top - marker.getBoundingClientRect().bottom;
          const after = gap();
          const padding = parseFloat(getComputedStyle(content).paddingTop);
          content.style.paddingTop = `${beforePadding}px`;
          const before = gap();
          content.style.removeProperty('padding-top');
          return { before, after, padding };
        }, { beforePadding });
        expect(result.padding).toBeCloseTo(expectedPadding, 1);
        expect(result.after).toBeGreaterThanOrEqual(7);
        expect(result.after).toBeLessThan(result.before);
        expect(result.before - result.after).toBeCloseTo(beforePadding - expectedPadding, 1);
        spacingMeasurements.push({ kind, before: result.before, after: result.after });
      };
      const selectedCards = page.locator('.project-card--selected');
      await expect(selectedCards).toHaveCount(1);
      for (const card of await selectedCards.all()) {
        const marker = card.locator('.featured-banner');
        await expect(marker).toHaveCSS('position', 'static');
        await expect(marker).toHaveCSS('border-top-width', '0px');
        await expect(card).toHaveCSS('border-top-width', '1px');
        await measureMarkerGap(card, 'selected', width > 768 ? 32 : 13.6, width > 768 ? 12 : 8);
        await card.scrollIntoViewIfNeeded();
        await page.mouse.move(0, 0);
        const layout = await card.evaluate((element) => {
          const marker = element.querySelector('.featured-banner')!.getBoundingClientRect();
          const image = element.querySelector('.project-image')?.getBoundingClientRect();
          const content = element.querySelector('.project-content')!.getBoundingClientRect();
          return { markerTop: marker.top, markerBottom: marker.bottom, imageBottom: image?.bottom, contentTop: content.top };
        });
        if (layout.imageBottom !== undefined) expect(layout.markerTop).toBeGreaterThanOrEqual(layout.imageBottom - 1);
        expect(layout.contentTop).toBeGreaterThanOrEqual(layout.markerBottom - 1);
      }
      const cabinCard = selectedCards.filter({ has: page.locator(`a[href="${locale}/projects/vr-car-scene-prototype/"]`) });
      const image = cabinCard.locator('.project-image img');
      await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth === 1460 && element.naturalHeight === 973)).toBe(true);
      await expect(image).toHaveCSS('object-fit', 'cover');
      await expect(cabinCard.locator('a[href*="webcg.net"], figcaption')).toHaveCount(0);
      await cabinCard.scrollIntoViewIfNeeded();
      await page.mouse.move(0, 0);
      await expect(image).toHaveCSS('transform', 'none');
      await cabinCard.screenshot({ path: testInfo.outputPath(`selected-cabin-${width}.png`) });
      const trigger = cabinCard.locator('[data-project-detail-link]');
      await trigger.click();
      const dialog = page.locator('[data-project-detail-dialog]');
      await expect(dialog).toBeVisible();
      await expect(dialog.locator('.project-detail-media img')).toHaveCSS('object-fit', 'contain');
      await expect(dialog.getByRole('link', { name: 'webCG', exact: true })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).not.toBeVisible();
      await expect(trigger).toBeFocused();
      await trigger.click();
      await expect(dialog).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).not.toBeVisible();
      const awardCard = page.locator('.project-card').filter({ has: page.locator('.featured-banner', { hasText: 'Presentation Award' }) });
      await expect(awardCard).not.toHaveClass(/project-card--selected/);
      await expect(awardCard.locator('.featured-banner')).toHaveCSS('border-top-width', '0px');
      await expect(awardCard).toHaveCSS('border-top-width', '1px');
      await measureMarkerGap(awardCard, 'award', width > 768 ? 17.92 : 13.6, width > 768 ? 14.4 : 11.2);
      for (const card of await page.locator('.project-section:is(#research, #publications, #theses) .project-card').all()) {
        await expect(card).toHaveCSS('border-top-width', '1px');
        await expect(card.locator('.project-content')).toHaveCSS('border-top-width', '0px');
        if (await card.locator('.project-image').count()) await expect(card.locator('.project-image')).toHaveCSS('border-bottom-width', '0px');
      }
      await awardCard.screenshot({ path: testInfo.outputPath(`presentation-award-${width}.png`) });
      await testInfo.attach('marker-title-spacing', { body: JSON.stringify(spacingMeasurements, null, 2), contentType: 'application/json' });
      const solarCard = page.locator('#unity .project-card').filter({ has: page.getByRole('heading', { name: 'Solar System', exact: true }) });
      const solarImage = solarCard.locator('.project-image img');
      await solarImage.scrollIntoViewIfNeeded();
      await page.mouse.move(0, 0);
      await expect(solarImage).toHaveCSS('transform', 'none');
      await expect(solarImage).toHaveCSS('object-fit', 'cover');
      await expect.poll(() => solarImage.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
      const solarBounds = await solarImage.boundingBox();
      const solarCardBounds = await solarCard.boundingBox();
      expect(Math.abs(solarBounds!.width - (solarCardBounds!.width - 2))).toBeLessThanOrEqual(1);
      await solarCard.screenshot({ path: testInfo.outputPath(`solar-system-${width}.png`) });
      await solarCard.locator('[data-project-detail-link]').click();
      await expect(dialog).toBeVisible();
      await expect(dialog.locator('.project-detail-media img')).toHaveAttribute('src', '/images/projects/solar-system-preview.webp');
      await expect(dialog.locator('.project-detail-media img')).toHaveCSS('object-fit', 'contain');
      await page.keyboard.press('Escape');
      await expect(dialog).not.toBeVisible();
      await expect(solarCard.locator('[data-project-detail-link]')).toBeFocused();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }
}

for (const locale of ['', '/zh', '/ja']) {
  for (const width of [1440, 390]) {
    test(`updated Snake card and screenshot gallery ${locale || '/en'} at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${locale}/projects`);
      const card = page.locator('.project-card').filter({ has: page.getByRole('heading', { name: 'C# Snake Game', exact: true }) });
      const image = card.locator('.project-image img');
      await image.scrollIntoViewIfNeeded();
      await expect(image).toHaveCSS('object-fit', 'cover');
      await expect(image).toHaveCSS('object-position', '50% 0%');
      await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0)).toBe(true);
      await card.screenshot({ path: testInfo.outputPath(`snake-card-${width}.png`) });
      await card.locator('[data-project-detail-link]').click();
      const dialog = page.locator('[data-project-detail-dialog]');
      await expect(dialog).toBeVisible();
      const activeImage = dialog.locator('[data-project-gallery-slide]:not([hidden]) img');
      await expect(activeImage).toHaveAttribute('src', '/images/projects/snake-gameplay.webp');
      await expect(activeImage).toHaveCSS('object-fit', 'contain');
      await dialog.locator('[data-project-gallery-next]').click();
      await expect(activeImage).toHaveAttribute('src', '/images/projects/snake-menu.webp');
      await dialog.locator('[data-project-gallery-prev]').click();
      await expect(activeImage).toHaveAttribute('src', '/images/projects/snake-gameplay.webp');
      await page.keyboard.press('Escape');
      await expect(dialog).not.toBeVisible();
      await expect(page).toHaveURL(new RegExp(`${locale}/projects/?$`));
      await card.locator('[data-project-detail-link]').click();
      await expect(dialog).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).not.toBeVisible();
      await page.goto(`${locale}/projects/c-snake-game`);
      await expect(page.locator('.project-detail-description')).toContainText('.NET Framework 4.7.2');
      await expect(page.locator('[data-project-gallery-slide]')).toHaveCount(2);
      const galleryImage = page.locator('[data-project-gallery-slide]:not([hidden]) img');
      await expect(galleryImage).toHaveCSS('object-fit', 'contain');
      await expect.poll(() => galleryImage.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0)).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`snake-detail-${width}.png`), fullPage: true });
    });
  }
}

test('Notion Chinese Blog has a genuine full-bleed card and uncropped localized details', async ({ page }, testInfo) => {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const locale of ['', '/zh', '/ja']) {
      await page.goto(`${locale}/projects`);
      const card = page.locator('.project-card').filter({ has: page.getByRole('heading', { name: 'Notion Next Chinese Blog', exact: true }) });
      const image = card.locator('.project-image img');
      await image.scrollIntoViewIfNeeded();
      await expect(image).toHaveCSS('object-fit', 'cover');
      await expect(image).toHaveCSS('object-position', '50% 0%');
      await expect.poll(() => image.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0)).toBe(true);
      await card.screenshot({ path: testInfo.outputPath(`notion-card-${locale.slice(1) || 'en'}-${width}.png`) });
      await card.locator('[data-project-detail-link]').click();
      const dialog = page.locator('[data-project-detail-dialog]');
      await expect(dialog).toBeVisible();
      await expect(dialog.locator('.project-detail-media img')).toHaveCSS('object-fit', 'contain');
      await page.keyboard.press('Escape');
      await expect(dialog).not.toBeVisible();
      await page.goto(`${locale}/projects/notion-next-chinese-blog`);
      const detailImage = page.locator('.project-detail-media img');
      await expect(detailImage).toHaveAttribute('src', '/images/projects/notion-chinese-blog-homepage.webp');
      await expect(detailImage).toHaveCSS('object-fit', 'contain');
      await expect.poll(() => detailImage.evaluate((element: HTMLImageElement) => element.complete && element.naturalWidth > 0)).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`notion-detail-${locale.slice(1) || 'en'}-${width}.png`), fullPage: true });
    }
  }
});
