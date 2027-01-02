import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { WriteController, requestWrite, type WriteScope, type WriteSpec } from '../utils/writes';
import type { RoomData } from '../utils/api';

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

type Call = { path: string; init: RequestInit | undefined };

function mockFetch(handler: (call: Call, index: number) => Response | Promise<Response>) {
  const calls: Call[] = [];
  globalThis.fetch = async (input, init) => {
    const call = { path: String(input), init };
    calls.push(call);
    return handler(call, calls.length - 1);
  };
  return calls;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
}

function setup() {
  const toasts: { kind: string; text: string }[] = [];
  const applied: string[] = [];
  const controller = new WriteController((kind, text) => toasts.push({ kind, text }));
  const scope: WriteScope = { active: true };
  const spec: WriteSpec<{ room: Pick<RoomData, 'code' | 'isFrozen'> }> = {
    key: 'DEMO26:freeze',
    path: '/api/rooms/DEMO26/command',
    body: { isFrozen: true },
    expect: { room: 'object' },
    failure: 'Could not freeze the screen',
    success: (res) => (res.room.isFrozen ? 'Screen frozen!' : 'Screen resumed!'),
    onSuccess: (res) => {
      applied.push(String(res.room.isFrozen));
    },
  };
  return { toasts, applied, controller, scope, spec };
}

test('network failure resolves with a retryable error and does not apply state or show success', async () => {
  const calls = mockFetch(() => {
    throw new TypeError('Failed to fetch');
  });
  const { controller, scope, spec, toasts, applied } = setup();
  const result = await controller.write(scope, spec);
  assert.equal(result.ok, false);
  assert.deepEqual(applied, []);
  assert.deepEqual(toasts, []);
  assert.equal(calls.length, 1);
  const [failure] = controller.getSnapshot();
  assert.equal(failure.title, 'Could not freeze the screen');
  assert.equal(failure.message, 'Check your connection and try again.');
});

test('manual retry repeats the same write once and applies success only after confirmation', async () => {
  let release: (response: Response) => void = () => {};
  const calls = mockFetch((_call, index) => {
    if (index === 0) throw new TypeError('Failed to fetch');
    return new Promise<Response>((resolve) => {
      release = resolve;
    });
  });
  const { controller, scope, spec, toasts, applied } = setup();
  await controller.write(scope, spec);
  const failure = controller.getSnapshot()[0];
  const retry = failure.retry();
  await failure.retry();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 2);
  assert.equal(controller.getSnapshot()[0].retrying, true);
  assert.deepEqual(applied, []);
  release(json({ room: { code: 'DEMO26', isFrozen: true } }));
  await retry;
  assert.deepEqual(applied, ['true']);
  assert.deepEqual(toasts, [{ kind: 'success', text: 'Screen frozen!' }]);
  assert.equal(controller.getSnapshot().length, 0);
  assert.equal(calls[1].init?.method, 'POST');
  assert.equal(calls[1].init?.credentials, 'include');
  assert.equal(calls[1].init?.body, JSON.stringify({ isFrozen: true }));
});

test('HTTP errors, invalid JSON, and incomplete responses are treated as failed writes', async () => {
  const responses: Response[] = [
    json({ error: 'Room is currently paused by the host' }, 423),
    new Response('<html>bad gateway</html>', { status: 502 }),
    new Response('not json', { status: 200 }),
    new Response(null, { status: 204 }),
    json(null),
    json({}),
    json({ room: null }),
    json({ room: [] }),
  ];
  for (const response of responses) {
    mockFetch(() => response);
    const { controller, scope, spec, toasts, applied } = setup();
    const result = await controller.write(scope, spec);
    assert.equal(result.ok, false);
    assert.deepEqual(applied, []);
    assert.deepEqual(toasts, []);
    assert.equal(controller.getSnapshot().length, 1);
  }
});

test('repeated retry failure replaces the error and retry remains available', async () => {
  const calls = mockFetch((_c, i) => (i < 2 ? json({ message: 'Unavailable' }, 503) : json({ room: { code: 'DEMO26', isFrozen: true } })));
  const { controller, scope, spec, applied } = setup();
  await controller.write(scope, spec);
  await controller.getSnapshot()[0].retry();
  assert.equal(controller.getSnapshot().length, 1);
  assert.equal(controller.getSnapshot()[0].retrying, false);
  assert.equal(controller.getSnapshot()[0].message, 'Something went wrong on our side. Please try again.');
  await controller.getSnapshot()[0].retry();
  assert.equal(calls.length, 3);
  assert.deepEqual(applied, ['true']);
  assert.equal(controller.getSnapshot().length, 0);
});

test('identical concurrent writes share one request and different changes are ordered', async () => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const calls = mockFetch(async (call, index) => {
    if (index === 0) await gate;
    return json({ room: { code: 'DEMO26', isFrozen: JSON.parse(String(call.init?.body)).isFrozen } });
  });
  const { controller, scope, spec, applied } = setup();
  const first = controller.write(scope, spec);
  const duplicate = controller.write(scope, spec);
  const second = controller.write(scope, { ...spec, body: { isFrozen: false } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 1);
  release();
  await Promise.all([first, duplicate, second]);
  assert.equal(calls.length, 2);
  assert.deepEqual(applied, ['true', 'false']);
});

test('leaving a page or signing out invalidates pending writes and retries', async () => {
  let release: (response: Response) => void = () => {};
  const calls = mockFetch(() => new Promise<Response>((resolve) => {
    release = resolve;
  }));
  const { controller, scope, spec, applied, toasts } = setup();
  const pending = controller.write(scope, spec);
  await new Promise((resolve) => setImmediate(resolve));
  scope.active = false;
  controller.clearScope(scope);
  release(json({ room: { code: 'DEMO26', isFrozen: true } }));
  assert.equal((await pending).ok, false);
  assert.deepEqual(applied, []);

  mockFetch(() => {
    throw new TypeError('Failed to fetch');
  });
  const next = setup();
  await next.controller.write(next.scope, next.spec);
  const oldRetry = next.controller.getSnapshot()[0].retry;
  next.controller.reset();
  const afterReset = mockFetch(() => json({ room: { code: 'DEMO26', isFrozen: true } }));
  await oldRetry();
  assert.equal(afterReset.length, 0);
  assert.equal(next.controller.getSnapshot().length, 0);
  assert.deepEqual(toasts, []);
  assert.equal(calls.length, 1);
});

test('preparation failures are retryable without sending a request', async () => {
  const calls = mockFetch(() => json({ room: { code: 'ABC', isFrozen: false } }));
  const { controller, scope, spec, toasts } = setup();
  let attempts = 0;
  await controller.write(scope, {
    ...spec,
    body: undefined,
    prepareBody: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('Could not read this image.');
      return { caption: 'hello' };
    },
  });
  assert.equal(calls.length, 0);
  assert.equal(controller.getSnapshot()[0].message, 'Could not read this image.');
  await controller.getSnapshot()[0].retry();
  assert.equal(calls.length, 1);
  assert.equal(toasts.length, 1);
});

test('checkout transport fails closed for network, authorization, billing, and invalid responses', async () => {
  const handlers: (() => Response)[] = [
    () => {
      throw new TypeError('Failed to fetch');
    },
    () => json({ error: 'UNAUTHORIZED' }, 401),
    () => json({ error: 'BILLING_RAIL_UNAVAILABLE' }, 503),
    () => json({}),
    () => json({ orderId: 'pp_1' }),
  ];
  for (const handler of handlers) {
    const calls = mockFetch(handler);
    const result = await requestWrite<{ orderId: string; piTotal: string }>({
      path: '/api/pegpay/checkout',
      body: { sku: 'event_pass' },
      expect: { orderId: 'string', piTotal: 'string' },
    });
    assert.equal(result.ok, false);
    assert.equal(calls.length, 1);
  }
  mockFetch(() => json({ orderId: 'pp_1', piTotal: '4.00' }));
  const ok = await requestWrite<{ orderId: string; piTotal: string }>({
    path: '/api/pegpay/checkout',
    body: { sku: 'event_pass' },
    expect: { orderId: 'string', piTotal: 'string' },
  });
  assert.deepEqual(ok, { ok: true, data: { orderId: 'pp_1', piTotal: '4.00' } });
});

test('visible write errors are bounded', async () => {
  mockFetch(() => json({ error: 'Unavailable' }, 503));
  const { controller, scope, spec } = setup();
  for (let i = 0; i < 12; i++) {
    await controller.write(scope, { ...spec, key: 'write-' + i });
  }
  assert.equal(controller.getSnapshot().length, 5);
  controller.dismiss(controller.getSnapshot()[0].id);
  assert.equal(controller.getSnapshot().length, 4);
});

const sourceRoot = new URL('..', import.meta.url).pathname;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(path);
    return entry.name.endsWith('.ts') || entry.name.endsWith('.tsx') ? [path] : [];
  });
}

test('every client network call stays within the shared transport boundary', () => {
  const violations: string[] = [];
  for (const file of sourceFiles(sourceRoot)) {
    const name = relative(sourceRoot, file);
    const text = readFileSync(file, 'utf8');
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node)) {
        const callee = node.expression.getText(sf);
        if (['fetch', 'fetchImpl', 'window.fetch', 'globalThis.fetch'].includes(callee)) {
          if (name !== 'utils/api.ts' && name !== 'utils/liveQuote.ts') {
            violations.push(name + ': raw ' + callee);
          }
        }
        if (callee === 'apiJson' || callee === 'apiWriteJson') {
          const options = node.arguments[1];
          if (callee === 'apiJson' && options) {
            const raw = options.getText(sf);
            if (/method\s*:\s*['"](POST|PUT|PATCH|DELETE)['"]/i.test(raw)) {
              violations.push(name + ': write through apiJson');
            }
          }
          if (callee === 'apiWriteJson' && name !== 'utils/writes.ts') {
            violations.push(name + ': direct apiWriteJson');
          }
        }
        if (callee === 'fetchImpl' || (callee === 'fetch' && name === 'utils/liveQuote.ts')) {
          const options = node.arguments[1]?.getText(sf) || '';
          if (!/method:\s*'GET'/.test(options)) violations.push(name + ': quote request is not GET');
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  assert.deepEqual(violations, []);
});

test('public crawler metadata and join-link fallbacks use the live host', () => {
  const expected = 'https://gatherroom-app.pages.dev';
  const read = (path: string) => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
  const robots = read('public/robots.txt');
  const sitemap = read('public/sitemap.xml');
  assert.ok(robots.includes('Sitemap: ' + expected + '/sitemap.xml'));
  const locations = sitemap.split('<loc>').slice(1).map((part) => part.split('</loc>')[0]);
  assert.deepEqual(
    locations,
    ['/', '/host', '/leagues', '/pricing'].map((path) => expected + path)
  );
  for (const path of ['public/robots.txt', 'public/sitemap.xml', 'public/manifest.json', 'index.html', 'src/pages/BigScreenPage.tsx', 'src/pages/HostRoomPage.tsx', 'src/utils/site.ts']) {
    assert.equal(read(path).includes('gatherroom.pages.dev'), false, path);
  }
  assert.ok(read('src/utils/site.ts').includes(expected));
});
