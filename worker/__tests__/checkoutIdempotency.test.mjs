import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import worker, { handleApi, issueSessionToken, resetPegPayRateCache } from '../../pages/_worker.js';

const originalCaches = Object.getOwnPropertyDescriptor(globalThis, 'caches');
afterEach(() => {
  if (originalCaches) Object.defineProperty(globalThis, 'caches', originalCaches);
  else delete globalThis.caches;
  resetPegPayRateCache();
});

async function fixture() {
  resetPegPayRateCache();
  const state = { calls: 0, rate: 0.2, beforeRate: null };
  const env = {
    JWT_SECRET: 'test-secret-gatherroom-32-chars-min',
    PI_API_KEY: 'test-pi',
    PEGPAY_API_KEY: 'test-pegpay',
    PEGPAY: {
      fetch: async () => {
        state.calls++;
        if (state.beforeRate) await state.beforeRate();
        return new Response(JSON.stringify({ piUsdRate: state.rate }));
      },
    },
  };
  const tokens = {
    alice: await issueSessionToken(env, { uid: 'alice-' + randomUUID(), username: 'alice' }),
    bob: await issueSessionToken(env, { uid: 'bob-' + randomUUID(), username: 'bob' }),
  };
  async function checkout({ key = 'checkout-key-1', sku = 'event_pass', user = 'alice', requestEnv = env, worker = handleApi } = {}) {
    const headers = { 'content-type': 'application/json' };
    if (key !== null) headers['Idempotency-Key'] = key;
    if (user) headers.cookie = 'gatherroom_session=' + encodeURIComponent(tokens[user]);
    const url = new URL('https://gatherroom.pages.dev/api/pegpay/checkout');
    const response = await worker(new Request(url, { method: 'POST', headers, body: JSON.stringify({ sku }) }), url, requestEnv);
    return { status: response.status, body: await response.json() };
  }
  return { state, env, checkout };
}

test('checkout retries return the original order without fetching another quote', async () => {
  const { state, checkout } = await fixture();
  const first = await checkout();
  state.rate = 0.5;
  const retry = await checkout();
  assert.equal(first.status, 200);
  assert.deepEqual(retry, first);
  assert.equal(state.calls, 1);
  assert.equal(first.body.custody, 'non-custodial');
  assert.equal(first.body.status, 'ready_for_pi_wallet');

  const fresh = await checkout({ key: 'checkout-key-2' });
  assert.equal(fresh.status, 200);
  assert.notEqual(fresh.body.orderId, first.body.orderId);
  assert.equal(fresh.body.rateUsdPerPi, 0.5);
  assert.equal(state.calls, 2);
});

test('concurrent checkout requests with the same key share one operation', { timeout: 5000 }, async () => {
  const { state, checkout } = await fixture();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let started;
  const fetching = new Promise((resolve) => { started = resolve; });
  state.beforeRate = () => { started(); return gate; };
  const first = checkout();
  try {
    await Promise.race([
      fetching,
      first.then(() => { throw new Error('Checkout finished before fetching a rate'); }),
    ]);
    const others = Array.from({ length: 5 }, () => checkout());
    await new Promise((resolve) => setTimeout(resolve, 20));
    release();
    const results = await Promise.all([first, ...others]);
    for (const result of results) {
      assert.equal(result.status, 200);
      assert.deepEqual(result.body, results[0].body);
    }
    assert.equal(state.calls, 1);
  } finally {
    release();
  }
});

test('idempotency keys are isolated by user and reject reuse for another pass', async () => {
  const { state, checkout } = await fixture();
  const alice = await checkout();
  const bob = await checkout({ user: 'bob' });
  assert.equal(alice.status, 200);
  assert.equal(bob.status, 200);
  assert.notEqual(alice.body.orderId, bob.body.orderId);

  for (const sku of ['plus_event', 'nonexistent_pass']) {
    const conflict = await checkout({ sku });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.error, 'IDEMPOTENCY_KEY_CONFLICT');
  }
  assert.equal(state.calls, 2);
  assert.deepEqual(await checkout(), alice);
});

test('idempotent requests enforce authentication, billing availability, and key validation', async () => {
  const { state, env, checkout } = await fixture();
  assert.equal((await checkout()).status, 200);
  assert.equal((await checkout({ user: null })).status, 401);
  assert.equal((await checkout({ requestEnv: { ...env, PI_API_KEY: '' } })).status, 503);
  assert.equal((await checkout({ requestEnv: { ...env, PEGPAY_API_KEY: '' } })).status, 503);
  for (const key of ['', 'short', 'invalid key value', 'a'.repeat(129)]) {
    const invalid = await checkout({ key });
    assert.equal(invalid.status, 400);
    assert.equal(invalid.body.error, 'INVALID_IDEMPOTENCY_KEY');
  }
  assert.equal(state.calls, 1);
});

test('legacy checkout requests without an idempotency key still create separate orders', async () => {
  const { state, checkout } = await fixture();
  const a = await checkout({ key: null });
  const b = await checkout({ key: null });
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.notEqual(a.body.orderId, b.body.orderId);
  assert.equal(state.calls, 2);
});

test('checkout cache restores an order across worker instances and preserves conflicts', async () => {
  const entries = new Map();
  Object.defineProperty(globalThis, 'caches', {
    configurable: true,
    value: {
      default: {
        async match(request) { return entries.get(request.url)?.clone(); },
        async put(request, response) { entries.set(request.url, response.clone()); },
      },
    },
  });
  const { state, checkout } = await fixture();
  const first = await checkout();
  assert.equal(entries.size, 1);
  assert.deepEqual([...entries.keys()], ['https://checkout-idempotency.internal/' + first.body.orderId]);
  const workerUrl = new URL('../../pages/_worker.js?restart=' + randomUUID(), import.meta.url);
  const restarted = await import(workerUrl.href);
  state.rate = 0.8;
  const retry = await checkout({ worker: restarted.handleApi });
  assert.deepEqual(retry, first);
  const conflict = await checkout({ worker: restarted.handleApi, sku: 'plus_event' });
  assert.equal(conflict.status, 409);
  assert.equal(state.calls, 1);

  const noCacheWorker = await import(new URL('../../pages/_worker.js?restart=' + randomUUID(), import.meta.url).href);
  entries.clear();
  const regenerated = await checkout({ worker: noCacheWorker.handleApi });
  assert.equal(regenerated.body.orderId, first.body.orderId);
});

test('checkout remains idempotent in memory when the edge cache fails', async (t) => {
  t.mock.method(console, 'error', () => {});
  Object.defineProperty(globalThis, 'caches', {
    configurable: true,
    value: { default: {
      async match() { throw new Error('cache unavailable'); },
      async put() { throw new Error('cache unavailable'); },
    } },
  });
  const { state, checkout } = await fixture();
  const first = await checkout();
  assert.equal(first.status, 200);
  assert.deepEqual(await checkout(), first);
  assert.equal(state.calls, 1);
});

test('memory deduplication entries expire after 24 hours', async (t) => {
  const { state, checkout } = await fixture();
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const first = await checkout();
  now += 24 * 60 * 60 * 1000;
  state.rate = 0.4;
  const later = await checkout();
  assert.equal(later.body.orderId, first.body.orderId);
  assert.equal(later.body.rateUsdPerPi, 0.4);
  assert.equal(state.calls, 2);
});

test('worker returns 404 for internal paths before accessing assets or cache', async () => {
  const inaccessible = new Proxy({}, {
    get() { throw new Error('Internal requests must not access worker resources'); },
  });
  Object.defineProperty(globalThis, 'caches', { configurable: true, value: inaccessible });
  for (const method of ['GET', 'HEAD', 'POST', 'OPTIONS']) {
    for (const path of ['/__internal/checkout-idempotency/x', '/__internal', '/__internal/', '/__internal/file.json?x=1']) {
      const response = await worker.fetch(new Request('https://gatherroom.pages.dev' + path, { method }), inaccessible);
      assert.equal(response.status, 404, method + ' ' + path);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(await response.text(), method === 'HEAD' ? '' : 'Not found');
    }
  }
});
