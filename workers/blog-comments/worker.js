const DEFAULT_ALLOWED_ORIGINS = [
  'https://shan-verse.com',
  'https://www.shan-verse.com',
  'http://127.0.0.1:4321',
  'http://localhost:4321',
];
const DEFAULT_COMMENT_THREADS_URL = 'https://shan-verse.com/comment-threads.json';
const DEFAULT_EXPECTED_HOSTNAMES = [
  'shan-verse.com',
  'www.shan-verse.com',
  '127.0.0.1',
  'localhost',
];
const COMMENT_LIMIT = 100;
const MAX_NAME_LENGTH = 40;
const MAX_BODY_LENGTH = 2_000;
const MAX_LINKS = 3;
const RATE_LIMIT_COUNT = 3;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1_000;

function jsonResponse(data, init = {}) {
  const headers = new Headers(init.headers || {});
  headers.set('Content-Type', 'application/json; charset=utf-8');
  headers.set('Cache-Control', 'no-store');

  return new Response(JSON.stringify(data), {
    ...init,
    headers,
  });
}

function parseList(value, fallback) {
  return (value || fallback.join(','))
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function getAllowedOrigins(env) {
  return parseList(env.ALLOWED_ORIGINS, DEFAULT_ALLOWED_ORIGINS);
}

async function getAllowedThreads(env, fetchImpl) {
  if (typeof env.ALLOWED_COMMENT_THREADS === 'string' && env.ALLOWED_COMMENT_THREADS.trim()) {
    return parseList(env.ALLOWED_COMMENT_THREADS, []);
  }

  const manifestUrl = env.COMMENT_THREADS_URL || DEFAULT_COMMENT_THREADS_URL;
  const response = await fetchImpl(manifestUrl, {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`Comment thread manifest returned ${response.status}`);
  }

  const result = await response.json();
  if (!result || !Array.isArray(result.threads)) {
    throw new Error('Comment thread manifest is invalid');
  }

  return result.threads.filter((threadKey) => (
    typeof threadKey === 'string' && isValidThreadKey(threadKey)
  ));
}

async function isAllowedThread(threadKey, env, fetchImpl) {
  return (await getAllowedThreads(env, fetchImpl)).includes(threadKey);
}

function getExpectedHostnames(env) {
  return parseList(env.TURNSTILE_EXPECTED_HOSTNAMES, DEFAULT_EXPECTED_HOSTNAMES);
}

function corsHeaders(request, env) {
  const requestOrigin = request.headers.get('Origin') || '';
  const headers = new Headers();
  headers.set('Vary', 'Origin');
  if (getAllowedOrigins(env).includes(requestOrigin)) {
    headers.set('Access-Control-Allow-Origin', requestOrigin);
  }
  headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  headers.set('Access-Control-Allow-Headers', 'Content-Type');
  return headers;
}

function isAllowedWriteOrigin(request, env) {
  return getAllowedOrigins(env).includes(request.headers.get('Origin') || '');
}

function getClientIp(request) {
  const value = request.headers.get('CF-Connecting-IP')
    || request.headers.get('X-Forwarded-For')
    || request.headers.get('X-Real-IP')
    || '';
  return value.split(',')[0].trim();
}

function normalizeText(value) {
  return typeof value === 'string'
    ? value.normalize('NFKC').replace(/\r\n?/g, '\n').trim()
    : '';
}

function codePointLength(value) {
  return [...value].length;
}

function isValidThreadKey(value) {
  return /^[a-z0-9][a-z0-9-]{0,119}$/.test(value);
}

async function readJson(request) {
  const contentLength = Number(request.headers.get('Content-Length') || 0);
  if (contentLength > 10_000) return null;

  try {
    return await request.json();
  } catch {
    return null;
  }
}

async function hashClient(ip, env) {
  if (!env.COMMENT_HASH_SALT) {
    throw new Error('COMMENT_HASH_SALT is missing');
  }
  const input = new TextEncoder().encode(`${env.COMMENT_HASH_SALT}:${ip || 'unknown'}`);
  const digest = await crypto.subtle.digest('SHA-256', input);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

async function verifyTurnstile(token, request, env, fetchImpl) {
  if (!env.TURNSTILE_SECRET_KEY) {
    throw new Error('TURNSTILE_SECRET_KEY is missing');
  }

  const body = new URLSearchParams({
    secret: env.TURNSTILE_SECRET_KEY,
    response: token,
  });
  const remoteIp = getClientIp(request);
  if (remoteIp) body.set('remoteip', remoteIp);

  const response = await fetchImpl('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body,
  });
  if (!response.ok) return false;

  const result = await response.json();
  return result.success === true && getExpectedHostnames(env).includes(result.hostname);
}

function publicComment(row) {
  return {
    id: row.id,
    displayName: row.display_name,
    body: row.body,
    locale: row.locale,
    createdAt: row.created_at,
  };
}

function parseCursor(value) {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)\|([a-zA-Z0-9_-]{1,128})$/.exec(value);
  if (!match || !Number.isFinite(Date.parse(match[1])) || new Date(match[1]).toISOString() !== match[1]) {
    return null;
  }
  return [match[1], match[2]];
}

async function listComments(threadKey, before, env) {
  // Seek on the (thread_key, created_at, id) index. The cursor still works if
  // the boundary comment is deleted or a newer comment arrives between reads.
  const boundary = before.length ? 'AND (created_at, id) < (?3, ?4)' : '';
  const result = await env.COMMENTS_DB.prepare(`
    SELECT id, display_name, body, locale, created_at
    FROM comments
    WHERE thread_key = ?1
    ${boundary}
    ORDER BY created_at DESC, id DESC
    LIMIT ?2
  `).bind(threadKey, COMMENT_LIMIT + 1, ...before).all();

  const rows = result.results;
  const comments = rows.slice(0, COMMENT_LIMIT).reverse().map(publicComment);
  const nextCursor = rows.length > COMMENT_LIMIT
    ? `${comments[0].createdAt}|${comments[0].id}`
    : null;
  return { comments, nextCursor };
}

function validateComment(payload) {
  if (!payload || typeof payload !== 'object') {
    return { error: 'invalid_request' };
  }

  const threadKey = normalizeText(payload.threadKey);
  const displayName = normalizeText(payload.displayName);
  const body = normalizeText(payload.body);
  const locale = normalizeText(payload.locale);
  const turnstileToken = normalizeText(payload.turnstileToken);
  const website = normalizeText(payload.website);

  if (website) return { honeypot: true };
  if (!isValidThreadKey(threadKey)) {
    return { error: 'thread_not_allowed' };
  }
  if (!displayName || codePointLength(displayName) > MAX_NAME_LENGTH) {
    return { error: 'invalid_name' };
  }
  if (!body || codePointLength(body) > MAX_BODY_LENGTH) {
    return { error: 'invalid_body' };
  }
  if ((body.match(/https?:\/\//gi) || []).length > MAX_LINKS) {
    return { error: 'too_many_links' };
  }
  if (!['en', 'zh', 'ja'].includes(locale)) {
    return { error: 'invalid_locale' };
  }
  if (!turnstileToken) {
    return { error: 'turnstile_required' };
  }

  return { threadKey, displayName, body, locale, turnstileToken };
}

async function createComment(request, env, fetchImpl) {
  const payload = await readJson(request);
  const validated = validateComment(payload);
  if (validated.honeypot) {
    return jsonResponse({ ok: true, comment: null }, { status: 201 });
  }
  if (validated.error) {
    return jsonResponse({ ok: false, error: validated.error }, { status: 400 });
  }
  if (!(await isAllowedThread(validated.threadKey, env, fetchImpl))) {
    return jsonResponse({ ok: false, error: 'thread_not_allowed' }, { status: 400 });
  }

  const turnstileValid = await verifyTurnstile(
    validated.turnstileToken,
    request,
    env,
    fetchImpl
  );
  if (!turnstileValid) {
    return jsonResponse({ ok: false, error: 'turnstile_failed' }, { status: 400 });
  }

  const authorHash = await hashClient(getClientIp(request), env);
  const now = new Date();
  const rateLimitSince = new Date(now.getTime() - RATE_LIMIT_WINDOW_MS).toISOString();
  const rateLimit = await env.COMMENTS_DB.prepare(`
    SELECT COUNT(*) AS count
    FROM comments
    WHERE author_hash = ?1 AND created_at >= ?2
  `).bind(authorHash, rateLimitSince).first();

  if (Number(rateLimit?.count || 0) >= RATE_LIMIT_COUNT) {
    return jsonResponse({ ok: false, error: 'rate_limited' }, { status: 429 });
  }

  const comment = {
    id: crypto.randomUUID(),
    displayName: validated.displayName,
    body: validated.body,
    locale: validated.locale,
    createdAt: now.toISOString(),
  };

  await env.COMMENTS_DB.prepare(`
    INSERT INTO comments (
      id, thread_key, display_name, body, locale, author_hash, created_at
    ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
  `).bind(
    comment.id,
    validated.threadKey,
    comment.displayName,
    comment.body,
    comment.locale,
    authorHash,
    comment.createdAt
  ).run();

  return jsonResponse({ ok: true, comment }, { status: 201 });
}

export function createBlogCommentsWorker({ fetchImpl = fetch } = {}) {
  return {
    async fetch(request, env) {
      const headers = corsHeaders(request, env);

      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers });
      }

      const url = new URL(request.url);
      if (url.pathname !== '/api/comments') {
        return jsonResponse({ ok: false, error: 'not_found' }, { status: 404, headers });
      }
      if (request.method !== 'GET' && request.method !== 'POST') {
        return jsonResponse({ ok: false, error: 'method_not_allowed' }, { status: 405, headers });
      }
      if (request.method === 'POST' && !isAllowedWriteOrigin(request, env)) {
        return jsonResponse({ ok: false, error: 'origin_not_allowed' }, { status: 403, headers });
      }

      let response;
      try {
        if (request.method === 'GET') {
          const threadKey = normalizeText(url.searchParams.get('threadKey'));
          const cursors = url.searchParams.getAll('before');
          const before = cursors.length ? parseCursor(cursors[0]) : [];
          if (!before || cursors.length > 1) {
            response = jsonResponse({ ok: false, error: 'invalid_cursor' }, { status: 400 });
          } else if (!isValidThreadKey(threadKey) || !(await isAllowedThread(threadKey, env, fetchImpl))) {
            response = jsonResponse({ ok: false, error: 'thread_not_allowed' }, { status: 400 });
          } else {
            response = jsonResponse({ ok: true, ...await listComments(threadKey, before, env) });
          }
        } else {
          response = await createComment(request, env, fetchImpl);
        }
      } catch (error) {
        console.error('Blog comments request failed:', error);
        response = jsonResponse({ ok: false, error: 'service_unavailable' }, { status: 500 });
      }

      headers.forEach((value, key) => response.headers.set(key, value));
      return response;
    },
  };
}

export default createBlogCommentsWorker();
