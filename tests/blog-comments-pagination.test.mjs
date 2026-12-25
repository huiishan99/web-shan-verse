import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createBlogCommentsWorker } from '../workers/blog-comments/worker.js';

const migration = new URL('../workers/blog-comments/migrations/0001_create_comments.sql', import.meta.url);
const endpoint = 'https://shan-verse.com/api/comments';
// IDs increase within one millisecond but decrease across milliseconds.
// Sorting or filtering on ID alone must fail.
const id = (n) => {
  const suffix = 1000 - Math.floor(n / 10) * 10 + (n % 10);
  return `00000000-0000-4000-8000-${String(suffix).padStart(12, '0')}`;
};

// Execute the Worker's actual SQL, including its sort, cursor predicate and LIMIT.
function fixture(t, count) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(readFileSync(migration, 'utf8'));
  const insert = db.prepare(`
    INSERT INTO comments (id, thread_key, display_name, body, locale, author_hash, created_at)
    VALUES (?, ?, 'Reader', 'A reply', 'en', 'private', ?)
  `);
  // Reverse insertion order and force timestamp ties across page boundaries.
  const add = (n, thread = 'post') =>
    insert.run(id(n), thread, new Date(1700000000000 + Math.floor(n / 10)).toISOString());
  for (let i = count; i > 0; i--) add(i);
  add(count + 1, 'other');

  const env = {
    ALLOWED_COMMENT_THREADS: 'post,other',
    COMMENT_HASH_SALT: 'test-only',
    TURNSTILE_SECRET_KEY: 'test-only',
    COMMENTS_DB: {
      prepare(sql) {
        const statement = db.prepare(sql);
        return {
          bind(...values) {
            // node:sqlite treats SQLite's ?1, ?2 placeholders as named parameters.
            const args = Object.fromEntries(values.map((value, i) => [i + 1, value]));
            return {
              all: () => ({ results: statement.all(args) }),
              first: () => statement.get(args),
              run: () => statement.run(args),
            };
          },
        };
      },
    },
  };
  const worker = createBlogCommentsWorker({
    fetchImpl: async () => Response.json({ success: true, hostname: 'shan-verse.com' }),
  });
  const request = (url, options) => worker.fetch(new Request(url, options), env);
  const page = async (before, status = 200) => {
    const url = new URL(endpoint);
    url.searchParams.set('threadKey', 'post');
    if (before !== undefined) url.searchParams.set('before', before);
    const response = await request(url);
    assert.equal(response.status, status);
    const result = await response.json();
    assert.equal(result.ok, status === 200);
    return result;
  };
  return { db, add, request, page };
}

test('comment 101 is immediately visible and the first comment remains reachable', async (t) => {
  const { page, request } = fixture(t, 100);
  const initial = await page();
  assert.equal(initial.comments.length, 100);
  const response = await request(endpoint, {
    method: 'POST',
    headers: { Origin: 'https://shan-verse.com', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      threadKey: 'post', displayName: 'Reader', body: 'Newest', locale: 'zh', turnstileToken: 'token',
    }),
  });
  assert.equal(response.status, 201);
  const { comment } = await response.json();
  const latest = await page();
  assert.equal(latest.comments.at(-1).id, comment.id);
  assert.equal(initial.nextCursor, null);
  assert.deepEqual(latest.comments, [...initial.comments.slice(1), comment]);
  assert.ok(latest.nextCursor);
  const older = await page(latest.nextCursor);
  assert.deepEqual(older.comments, [initial.comments[0]]);
  assert.equal(older.nextCursor, null);
});

test('tied timestamps across three pages preserve order and never mix threads', async (t) => {
  const { page } = fixture(t, 203);
  const latest = await page();
  assert.equal(latest.comments[0].id, id(104));
  assert.ok(latest.nextCursor);
  const middle = await page(latest.nextCursor);
  assert.ok(middle.nextCursor);
  const first = await page(middle.nextCursor);
  assert.equal(first.nextCursor, null);
  assert.deepEqual([first, middle, latest].map(p => p.comments.length), [3, 100, 100]);
  const ids = [first, middle, latest].flatMap(p => p.comments.map(c => c.id));
  assert.deepEqual(ids, Array.from({ length: 203 }, (_, i) => id(i + 1)));
});

test('a cursor survives new arrivals and deletion of its boundary comment', async (t) => {
  const { db, add, page } = fixture(t, 102);
  const latest = await page();
  assert.ok(latest.nextCursor);
  db.prepare('DELETE FROM comments WHERE id = ?').run(latest.comments[0].id);
  add(104);
  add(105);
  const older = await page(latest.nextCursor);
  assert.deepEqual(older.comments.map(c => c.id), [id(1), id(2)]);
  assert.equal(older.nextCursor, null);
});

test('empty or malformed before values cannot silently reload the newest page', async (t) => {
  const { page } = fixture(t, 0);
  for (const before of ['', 'not-a-cursor', ' ', 'x'.repeat(2048)]) await page(before, 400);
});
