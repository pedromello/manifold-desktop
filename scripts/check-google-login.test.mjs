import { expect, it, vi } from 'vitest';
import { checkGoogleLogin } from './check-google-login.mjs';

const { Response } = globalThis;
const origin = 'https://staging.example.test';
function page() {
  return new Response(
    '<script id="__NEXT_DATA__">{"page":"/desktop/google"}</script>',
    {
      headers: { 'content-type': 'text/html' },
    },
  );
}
function rejected() {
  return new Response(null, {
    status: 401,
    headers: { 'cache-control': 'no-store' },
  });
}

it('checks the localized page and exercises grant lookup without credentials', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(null, {
        status: 307,
        headers: { location: '/pt-BR/desktop/google' },
      }),
    )
    .mockResolvedValueOnce(page())
    .mockResolvedValueOnce(rejected())
    .mockResolvedValueOnce(rejected());
  await checkGoogleLogin(origin, fetch);
  expect(fetch.mock.calls.map(([url]) => url.pathname)).toEqual([
    '/desktop/google',
    '/pt-BR/desktop/google',
    '/api/v1/sessions/google',
    '/api/v1/sessions/google/desktop',
  ]);
  for (const [url, init] of fetch.mock.calls) {
    expect(url.origin).toBe(origin);
    expect(init).toMatchObject({ credentials: 'omit', redirect: 'manual' });
    expect(init.headers?.authorization).toBeUndefined();
  }
  const body = JSON.parse(fetch.mock.calls.at(-1)[1].body);
  expect(Object.keys(body).sort()).toEqual(['code', 'state', 'verifier']);
  for (const value of Object.values(body))
    expect(value).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(new Set(Object.values(body)).size).toBe(3);
});

it.each([
  'http://remote.example.test',
  'https://test@staging.example.test',
  'https://staging.example.test/path',
  undefined,
])('rejects an unsafe or missing origin', async (input) => {
  const fetch = vi.fn();
  await expect(checkGoogleLogin(input, fetch)).rejects.toThrow('bare HTTPS');
  expect(fetch).not.toHaveBeenCalled();
});

it('does not follow a page redirect to a different origin', async () => {
  const fetch = vi.fn().mockResolvedValue(
    new Response(null, {
      status: 307,
      headers: {
        location: 'https://other.example.test/pt-BR/desktop/google',
      },
    }),
  );
  await expect(checkGoogleLogin(origin, fetch)).rejects.toThrow('redirect');
  expect(fetch).toHaveBeenCalledTimes(1);
});

it.each([200, 307, 400, 404, 500])(
  'rejects an unexpected exchange status %i',
  async (status) => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(page())
      .mockResolvedValueOnce(rejected())
      .mockResolvedValueOnce(
        new Response(null, {
          status,
          headers: { 'cache-control': 'no-store' },
        }),
      );
    await expect(checkGoogleLogin(origin, fetch)).rejects.toThrow(
      'sessions/google/desktop',
    );
  },
);

it.each([
  {},
  { 'cache-control': 'no-store', 'set-cookie': 'session_id=synthetic' },
])('rejects a cacheable or cookie-setting denial', async (headers) => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(page())
    .mockResolvedValueOnce(new Response(null, { status: 401, headers }));
  await expect(checkGoogleLogin(origin, fetch)).rejects.toThrow(
    'sessions/google',
  );
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('rejects an unrelated HTML page even when the server returns 200', async () => {
  const fetch = vi.fn().mockResolvedValue(
    new Response('<h1>Login</h1>', {
      headers: { 'content-type': 'text/html' },
    }),
  );
  await expect(checkGoogleLogin(origin, fetch)).rejects.toThrow(
    'page unavailable',
  );
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('stops before the grant lookup when Google is disabled', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(page())
    .mockResolvedValueOnce(new Response(null, { status: 404 }));
  await expect(checkGoogleLogin(origin, fetch)).rejects.toThrow(
    'sessions/google',
  );
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('keeps network diagnostics free of sensitive request details', async () => {
  const fetch = vi.fn().mockRejectedValue(new Error('private details'));
  await expect(checkGoogleLogin(origin, fetch)).rejects.toThrow(
    /^Request failed for \/desktop\/google$/,
  );
});
