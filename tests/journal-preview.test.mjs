import assert from 'node:assert/strict';
import test from 'node:test';
import { getJournalNotePreview } from '../src/utils/markdown.ts';

test('short journal notes retain paragraphs, line breaks and the author’s punctuation', () => {
  const source = [
    "import SyncNote from '../../components/blog/SyncNote.astro';",
    '其实就是近视和懒得戴眼镜XD',
    '<p>第一行<br />第二行</p>',
    '<p>\n再一行<br />\n最后一行。\n</p>',
    '<SyncNote label="同步" items={["原文"]} />',
  ].join('\n\n');
  assert.deepEqual(getJournalNotePreview(source, 'zh'), {
    paragraphs: ['其实就是近视和懒得戴眼镜XD', '第一行\n第二行', '再一行\n最后一行。'],
    complete: true,
  });
});

test('a short lead stays with the next paragraph when both fit', () => {
  const lead = 'Happiness is not the end.';
  const next = 'What is my mission?  \nI am still exploring.';
  const body = [lead, next, 'Longer thoughts. '.repeat(32)].join('\n\n');
  assert.deepEqual(getJournalNotePreview(body, 'en'), {
    paragraphs: [lead, 'What is my mission?\nI am still exploring.'],
    complete: false,
  });
});

test('long leads stop at sentence boundaries in each language', () => {
  for (const [locale, first, next] of [
    ['en', 'The first sentence is already long enough to stand alone in the journal.', 'More '.repeat(80) + 'text.'],
    ['zh', '这是一段独立的文字，'.repeat(5) + '写到这里就好。', '后来'.repeat(95) + '。'],
    ['ja', '読んだ本のことを考えながら、'.repeat(4) + '帰りました。', '次の文'.repeat(65) + '。'],
  ]) {
    assert.deepEqual(getJournalNotePreview(first + (locale === 'en' ? ' ' : '') + next, locale), {
      paragraphs: [first],
      complete: false,
    });
  }
});

test('a single long sentence is never cut or marked as incomplete', () => {
  const sentence = '我还记得'.repeat(60) + '。';
  assert.deepEqual(getJournalNotePreview(sentence, 'zh'), { paragraphs: [sentence], complete: true });
});

test('an empty note does not turn embedded components into an excerpt', () => {
  assert.deepEqual(getJournalNotePreview('<SyncNote label="Sync" />', 'en'), {
    paragraphs: [],
    complete: true,
  });
});
