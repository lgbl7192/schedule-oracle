import { createRequire } from 'node:module';
import { requireIdentity } from '../cursor/identity.js';

const require = createRequire(import.meta.url);
const excel = require('./excel.js');
const { checkSameOriginCsrf, dispatchApiRequest } = require('./api-router.js');

const MAX_BODY_BYTES = 32 * 1024;
const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'private, no-store',
};

async function readBoundedJsonBody(request) {
  const method = String(request.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD') return {};

  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) {
    const err = new Error('Request payload too large.');
    err.statusCode = 413;
    throw err;
  }
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
  } catch {
    const err = new Error('Invalid JSON payload.');
    err.statusCode = 400;
    throw err;
  }
}

export async function handleWebApiRequest(request) {
  try {
    const viewer = await requireIdentity(request);
    if (viewer instanceof Response) {
      return viewer;
    }

    checkSameOriginCsrf({
      method: request.method,
      originHeader: request.headers.get('origin'),
      hostHeader: [request.headers.get('x-forwarded-host'), request.headers.get('host')],
      secFetchSite: request.headers.get('sec-fetch-site'),
    });

    const url = new URL(request.url);
    const query = Object.fromEntries(url.searchParams.entries());
    const body = await readBoundedJsonBody(request);

    const stage = viewer.stage === 'preview' ? 'preview' : 'production';
    const result = await excel.withRequestScope(stage, () =>
      dispatchApiRequest({
        method: request.method,
        pathname: url.pathname,
        query,
        body,
      })
    );

    return new Response(JSON.stringify(result.body), {
      status: result.status || 200,
      headers: JSON_HEADERS,
    });
  } catch (err) {
    const status = err?.statusCode || 500;
    const message = status >= 500 ? 'Internal server error' : err?.message || 'Request failed';
    return new Response(JSON.stringify({ error: message }), {
      status,
      headers: JSON_HEADERS,
    });
  }
}
