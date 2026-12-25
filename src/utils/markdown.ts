import { unified } from 'unified';
import remarkMdx from 'remark-mdx';
import remarkParse from 'remark-parse';
import type { Locale } from '../i18n/config';

type MarkdownNode = {
  alt?: string;
  children?: MarkdownNode[];
  name?: string | null;
  type: string;
  value?: string;
};

const markdownParser = unified().use(remarkParse).use(remarkMdx);
const blockNodes = new Set([
  'blockquote',
  'definition',
  'heading',
  'list',
  'listItem',
  'paragraph',
  'table',
  'tableCell',
  'tableRow',
  'thematicBreak',
]);
const skippedNodes = new Set([
  'code',
  'image',
  'imageReference',
  'mdxFlowExpression',
  'mdxTextExpression',
  'mdxjsEsm',
  'yaml',
]);

function decodeInlineEntities(value: string): string {
  return value
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function collectNodeText(node: MarkdownNode, chunks: string[], keepMdxBreaks = false): void {
  if (skippedNodes.has(node.type)) return;
  if ((node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement') && node.name === 'SyncNote') {
    return;
  }

  if (node.type === 'text' || node.type === 'inlineCode') {
    if (node.value) chunks.push(node.value);
    return;
  }
  if (node.type === 'html' && node.value) {
    chunks.push(decodeInlineEntities(node.value.replace(/<[^>]+>/g, ' ')));
    return;
  }
  if (node.type === 'break' || (keepMdxBreaks && node.name === 'br')) {
    chunks.push('\n');
    return;
  }

  node.children?.forEach((child) => collectNodeText(child, chunks, keepMdxBreaks));
  if (blockNodes.has(node.type)) chunks.push('\n');
}

export function extractMarkdownPlainText(body: string, preserveLineBreaks = false): string {
  const tree = markdownParser.parse(body) as MarkdownNode;
  const chunks: string[] = [];
  collectNodeText(tree, chunks);

  const text = chunks.join('');
  if (!preserveLineBreaks) return text.replace(/\s+/g, ' ').trim();

  return text
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

// Keep a short note intact. For longer notes, the budget is a guide: never split
// a sentence or add punctuation that wasn't part of the original writing.
export function getJournalNotePreview(body: string, locale: Locale) {
  const tree = markdownParser.parse(body) as MarkdownNode;
  const paragraphs: string[] = [];
  for (const node of tree.children ?? []) {
    if (node.type !== 'paragraph' && node.name !== 'p') continue;
    const chunks: string[] = [];
    collectNodeText(node, chunks, true);
    // An MDX <br /> can also be followed by a newline in the source.
    const text = chunks.join('').replace(/\r\n?/g, '\n').replace(/\n[ \t]*\n/g, '\n').trim();
    if (text) paragraphs.push(text);
  }

  const english = locale === 'en';
  if (paragraphs.join('').length <= (english ? 445 : 193)) {
    return { paragraphs, complete: true };
  }

  const [lead, second] = paragraphs;
  const limit = english ? 330 : 123;
  if (lead.length < (english ? 85 : 36) && second && lead.length + second.length < limit) {
    return { paragraphs: [lead, second], complete: false };
  }
  if (lead.length <= limit) return { paragraphs: [lead], complete: false };

  const sentences = new Intl.Segmenter(locale, { granularity: 'sentence' });
  let excerpt = '';
  for (const { segment } of sentences.segment(lead)) {
    if (excerpt.length > (english ? 65 : 36) && excerpt.length + segment.length > limit) break;
    excerpt += segment;
  }
  excerpt = excerpt.trim();
  return { paragraphs: [excerpt], complete: paragraphs.length === 1 && excerpt === lead };
}
