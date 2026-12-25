import { getCollection, type CollectionEntry } from 'astro:content';
import { defaultLocale, localeNames, localizePath, translatedLocales, type Locale } from '../i18n/config';
import {
  getBlogPostAlternateLocales,
  resolveBlogPostSlug,
  slugifyBlogTaxonomy,
  validateBlogContent,
} from './blog-content';
import { extractMarkdownPlainText } from './markdown';

export {
  getBlogCommentThreadKey,
  getBlogPostAlternateLocales,
  isBlogCommentsEnabled,
} from './blog-content';

export type BlogPost = CollectionEntry<'blog'>;
export type BlogTaxonomyKind = 'category' | 'tag' | 'year';
type LegacyBlogPostKind = 'article' | 'note' | 'reflection';
export type BlogPostKind = 'article' | 'note';
export type BlogIndexKind = 'all' | BlogPostKind;

export const blogPostsPerPage = 6;
export const blogIndexKinds = ['article', 'note'] as const satisfies readonly BlogPostKind[];

const genericTaxonomyValues = new Set([
  'blog',
  'blogs',
  'article',
  'articles',
  'note',
  'notes',
  'reflection',
  'reflections',
]);
const blogCardExcerptLengths: Record<Locale, number> = {
  en: 110,
  zh: 60,
  ja: 60,
};
const blogDisplayTitleLengths: Record<Locale, number> = {
  en: 120,
  zh: 58,
  ja: 58,
};
const generatedNoteTitlePatterns = [
  /^\d{4}年\d{1,2}月\d{1,2}日(?:随笔|札记)(?:（[一二三四五六七八九十]+）)?$/,
  /^\d{4}年\d{1,2}月\d{1,2}日の(?:随筆|ノート)(?:（[一二三四五六七八九十]+）)?$/,
  /^[A-Z][a-z]+ \d{1,2}, \d{4} (?:Reflection|Note)(?: [IVX]+)?$/,
];
const blogKindSlugs: Record<BlogPostKind, string> = {
  article: 'articles',
  note: 'notes',
};

export function isPostVisibleInLocale(post: BlogPost, locale: Locale): boolean {
  return !post.data.lang || post.data.lang === locale;
}

export function getPostSlug(post: BlogPost): string {
  return resolveBlogPostSlug(post);
}

export function getBlogPostKind(post: BlogPost): BlogPostKind {
  const kind = (post.data.kind || 'article') as LegacyBlogPostKind;
  return kind === 'reflection' ? 'note' : kind;
}

export function getBlogIndexKindFromSlug(slug: string): BlogPostKind | undefined {
  return blogIndexKinds.find((kind) => blogKindSlugs[kind] === slug);
}

function truncatePlainText(text: string, maxLength: number, ellipsis = '...'): string {
  if (text.length <= maxLength) return text;

  return `${text.slice(0, maxLength).trim()}${ellipsis}`;
}

function stripTerminalPunctuation(text: string): string {
  return text.replace(/[。！？!?.,，、；;：:]+$/u, '').trim();
}

function hasGeneratedNoteTitle(post: BlogPost): boolean {
  return getBlogPostKind(post) === 'note'
    && generatedNoteTitlePatterns.some((pattern) => pattern.test(post.data.title.trim()));
}

function getPlainTextTitle(body: string, maxLength: number): string | undefined {
  const firstBlock = extractMarkdownPlainText(body, true)
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean);

  if (!firstBlock) return undefined;

  const firstSentence = firstBlock.match(/^.+?[。！？!?.](?=\s|$|.)/)?.[0] || firstBlock;
  const title = stripTerminalPunctuation(firstSentence);

  return truncatePlainText(title, maxLength);
}

export function getBlogPostDisplayTitle(post: BlogPost, locale: Locale): string {
  if (!hasGeneratedNoteTitle(post)) {
    return post.data.title;
  }

  return getPlainTextTitle(post.body ?? '', blogDisplayTitleLengths[locale]) || post.data.title;
}

export function getBlogPostSignalPreview(post: BlogPost, locale: Locale): string {
  if (!hasGeneratedNoteTitle(post)) return post.data.title;

  return getPlainTextExcerpt(post.body ?? '', blogDisplayTitleLengths[locale], '…') || post.data.title;
}

export function getPlainTextExcerpt(body: string, maxLength = 150, ellipsis = '...'): string {
  return truncatePlainText(extractMarkdownPlainText(body), maxLength, ellipsis);
}

export function getBlogPostExcerpt(post: BlogPost, maxLength = 150): string | undefined {
  if (getBlogPostKind(post) === 'note') {
    return getPlainTextExcerpt(post.body ?? '', maxLength) || post.data.description;
  }

  return post.data.description;
}

export function getBlogCardExcerpt(post: BlogPost, locale: Locale): string | undefined {
  return getBlogPostExcerpt(post, blogCardExcerptLengths[locale]);
}

export function getBlogPostMetaDescription(post: BlogPost, maxLength = 160): string | undefined {
  return getBlogPostExcerpt(post, maxLength) || post.data.description;
}

export function isGenericBlogTaxonomy(value: string): boolean {
  return genericTaxonomyValues.has(value.trim().toLowerCase());
}

export function getInformativeBlogCategories(post: BlogPost): string[] {
  return (post.data.categories || []).filter((category) => !isGenericBlogTaxonomy(category));
}

export function getInformativeBlogTags(post: BlogPost): string[] {
  return (post.data.tags || []).filter((tag) => !isGenericBlogTaxonomy(tag));
}

export function getBlogPostPath(post: BlogPost, locale: Locale): string {
  const path = `/blog/${getPostSlug(post)}`;
  return localizePath(path, locale);
}

export function getBlogIndexPagePath(
  page: number,
  locale: Locale,
  kind: BlogIndexKind = 'all'
): string {
  const path = kind === 'all'
    ? page <= 1 ? '/blog' : `/blog/page/${page}`
    : page <= 1
      ? `/blog/kind/${blogKindSlugs[kind]}`
      : `/blog/kind/${blogKindSlugs[kind]}/page/${page}`;

  return localizePath(path, locale);
}

export function getBlogPostsForIndexKind(posts: BlogPost[], kind: BlogIndexKind): BlogPost[] {
  return kind === 'all' ? posts : posts.filter((post) => getBlogPostKind(post) === kind);
}

export function sortBlogPosts(posts: BlogPost[]): BlogPost[] {
  return [...posts].sort((a, b) => b.data.date.valueOf() - a.data.date.valueOf());
}

export function getBlogPageCount(posts: BlogPost[], postsPerPage = blogPostsPerPage): number {
  return Math.max(1, Math.ceil(posts.length / postsPerPage));
}

export function getBlogPagePosts(
  posts: BlogPost[],
  page: number,
  postsPerPage = blogPostsPerPage
): BlogPost[] {
  const start = (page - 1) * postsPerPage;
  return posts.slice(start, start + postsPerPage);
}

export async function getBlogPosts(): Promise<BlogPost[]> {
  const posts = await getCollection('blog', ({ data }) => {
    return import.meta.env.PROD ? data.draft !== true : true;
  });

  validateBlogContent(posts, { requireCompleteTranslations: import.meta.env.PROD });
  return posts;
}

export function getBlogPostsForLocale(posts: BlogPost[], locale: Locale): BlogPost[] {
  return posts.filter((post) => isPostVisibleInLocale(post, locale));
}

export async function getBlogPostStaticPaths(locale: Locale) {
  const allPosts = await getBlogPosts();
  const posts = getBlogPostsForLocale(allPosts, locale);

  return posts.map((post) => ({
    params: { slug: getPostSlug(post) },
    props: { post, alternateLocales: getBlogPostAlternateLocales(post, allPosts) },
  }));
}

export async function getLocalizedBlogPostStaticPaths() {
  const posts = await getBlogPosts();

  return translatedLocales.flatMap((lang) =>
    getBlogPostsForLocale(posts, lang).map((post) => ({
      params: { lang, slug: getPostSlug(post) },
      props: { post, lang, alternateLocales: getBlogPostAlternateLocales(post, posts) },
    }))
  );
}

export async function getBlogPaginationStaticPaths(locale: Locale) {
  const posts = getBlogPostsForIndexKind(getBlogPostsForLocale(await getBlogPosts(), locale), 'all');
  const totalPages = getBlogPageCount(posts);

  return Array.from({ length: Math.max(totalPages - 1, 0) }, (_, index) => {
    const currentPage = index + 2;

    return {
      params: { page: String(currentPage) },
      props: { lang: locale, currentPage },
    };
  });
}

export async function getDefaultBlogPaginationStaticPaths() {
  return getBlogPaginationStaticPaths(defaultLocale);
}

export async function getLocalizedBlogPaginationStaticPaths() {
  const posts = await getBlogPosts();

  return translatedLocales.flatMap((lang) => {
    const totalPages = getBlogPageCount(getBlogPostsForLocale(posts, lang));

    return Array.from({ length: Math.max(totalPages - 1, 0) }, (_, index) => {
      const currentPage = index + 2;

      return {
        params: { lang, page: String(currentPage) },
        props: { lang, currentPage },
      };
    });
  });
}

export async function getBlogKindStaticPaths(locale: Locale) {
  return blogIndexKinds.map((kind) => ({
    params: { kind: blogKindSlugs[kind] },
    props: { lang: locale, activeKind: kind },
  }));
}

export async function getDefaultBlogKindStaticPaths() {
  return getBlogKindStaticPaths(defaultLocale);
}

export async function getLocalizedBlogKindStaticPaths() {
  return translatedLocales.flatMap((lang) =>
    blogIndexKinds.map((kind) => ({
      params: { lang, kind: blogKindSlugs[kind] },
      props: { lang, activeKind: kind },
    }))
  );
}

export async function getBlogKindPaginationStaticPaths(locale: Locale) {
  const posts = getBlogPostsForLocale(await getBlogPosts(), locale);

  return blogIndexKinds.flatMap((kind) => {
    const totalPages = getBlogPageCount(getBlogPostsForIndexKind(posts, kind));

    return Array.from({ length: Math.max(totalPages - 1, 0) }, (_, index) => {
      const currentPage = index + 2;

      return {
        params: { kind: blogKindSlugs[kind], page: String(currentPage) },
        props: { lang: locale, activeKind: kind, currentPage },
      };
    });
  });
}

export async function getDefaultBlogKindPaginationStaticPaths() {
  return getBlogKindPaginationStaticPaths(defaultLocale);
}

export async function getLocalizedBlogKindPaginationStaticPaths() {
  const posts = await getBlogPosts();

  return translatedLocales.flatMap((lang) => {
    const visiblePosts = getBlogPostsForLocale(posts, lang);

    return blogIndexKinds.flatMap((kind) => {
      const totalPages = getBlogPageCount(getBlogPostsForIndexKind(visiblePosts, kind));

      return Array.from({ length: Math.max(totalPages - 1, 0) }, (_, index) => {
        const currentPage = index + 2;

        return {
          params: { lang, kind: blogKindSlugs[kind], page: String(currentPage) },
          props: { lang, activeKind: kind, currentPage },
        };
      });
    });
  });
}

export function getTaxonomySlug(value: string): string {
  return slugifyBlogTaxonomy(value);
}

export function getBlogCategoryPath(category: string, locale: Locale): string {
  const path = `/blog/category/${getTaxonomySlug(category)}`;
  return localizePath(path, locale);
}

export function getBlogTagPath(tag: string, locale: Locale): string {
  const path = `/blog/tag/${getTaxonomySlug(tag)}`;
  return localizePath(path, locale);
}

export function getBlogYearPath(year: string, locale: Locale): string {
  return localizePath(`/blog/year/${year}`, locale);
}

export function getPostLanguageLabel(post: BlogPost): string | undefined {
  return post.data.lang ? localeNames[post.data.lang] : undefined;
}

function getPostTaxonomyValues(post: BlogPost, kind: BlogTaxonomyKind): string[] {
  if (kind === 'year') return [String(post.data.date.getUTCFullYear())];
  return kind === 'category' ? post.data.categories || [] : post.data.tags || [];
}

export function getBlogTaxonomyStaticPaths(
  posts: BlogPost[],
  locale: Locale,
  kind: BlogTaxonomyKind
) {
  const visiblePosts = getBlogPostsForLocale(posts, locale);
  const values = [...new Set(visiblePosts.flatMap((post) => getPostTaxonomyValues(post, kind)))];
  return values.map((value) => ({
    params: { [kind]: getTaxonomySlug(value) },
    props: {
      [kind]: value,
      posts: sortBlogPosts(
        visiblePosts.filter((post) => getPostTaxonomyValues(post, kind).includes(value))
      ),
    },
  }));
}

export async function getDefaultBlogTaxonomyStaticPaths(kind: BlogTaxonomyKind) {
  return getBlogTaxonomyStaticPaths(await getBlogPosts(), defaultLocale, kind);
}

export async function getLocalizedBlogTaxonomyStaticPaths(kind: BlogTaxonomyKind) {
  const posts = await getBlogPosts();

  return translatedLocales.flatMap((lang) =>
    getBlogTaxonomyStaticPaths(posts, lang, kind).map((path) => ({
      ...path,
      params: { lang, ...path.params },
      props: { ...path.props, lang },
    }))
  );
}
