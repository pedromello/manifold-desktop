import { randomBytes } from 'node:crypto';
import process from 'node:process';
import { URL } from 'node:url';

const page = '/desktop/google';
const google = '/api/v1/sessions/google';
const exchange = google + '/desktop';
const nonce = () => randomBytes(32).toString('base64url');

export async function checkGoogleLogin(origin, request = globalThis.fetch) {
  const url = URL.parse(origin);
  if (
    !url ||
    (url.protocol !== 'https:' &&
      !(
        url.protocol === 'http:' &&
        ['127.0.0.1', 'localhost'].includes(url.hostname)
      )) ||
    (origin !== url.origin && origin !== url.origin + '/')
  )
    throw new Error('Provide a bare HTTPS origin or an HTTP loopback origin.');

  async function probe(path, body) {
    try {
      return await request(new URL(path, url), {
        ...(body && {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
        credentials: 'omit',
        redirect: 'manual',
        signal: globalThis.AbortSignal.timeout(15000),
      });
    } catch {
      throw new Error('Request failed for ' + path);
    }
  }

  // The web locale proxy can redirect the browser page, never the native POST.
  let landing = await probe(page);
  if ([307, 308].includes(landing.status)) {
    const next = URL.parse(landing.headers.get('location'), url);
    if (
      !next ||
      next.origin !== url.origin ||
      next.username ||
      next.password ||
      next.search ||
      next.hash ||
      !['/pt-BR' + page, '/en' + page].includes(next.pathname)
    )
      throw new Error('Unexpected sign-in page redirect.');
    landing = await probe(next.pathname);
  }
  if (
    landing.status !== 200 ||
    !landing.headers.get('content-type')?.includes('text/html') ||
    !(await landing.text()).includes('"page":"/desktop/google"')
  )
    throw new Error('Desktop sign-in page unavailable.');

  // No provider token is sent. A validly shaped but never-issued code exercises
  // the grant lookup, which would be skipped by a schema validation error.
  for (const [path, body] of [
    [google, {}],
    [exchange, { code: nonce(), state: nonce(), verifier: nonce() }],
  ]) {
    const result = await probe(path, body);
    if (
      result.status !== 401 ||
      !result.headers.get('cache-control')?.includes('no-store') ||
      result.headers.has('set-cookie')
    )
      throw new Error(
        path +
          ' expected a non-cacheable 401 without cookies, got ' +
          result.status,
      );
  }
}

if (import.meta.main) {
  try {
    await checkGoogleLogin(process.argv[2]);
    process.stdout.write(
      'Desktop sign-in page and anonymous Google API checks passed.\n',
    );
  } catch (error) {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  }
}
