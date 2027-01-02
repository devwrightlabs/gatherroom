import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { CheckoutIdempotency } from '../utils/checkoutIdempotency';
import { checkoutErrorCopy, checkoutSignInErrorCopy } from '../utils/checkoutErrors';
import { ApiError } from '../utils/api';
import { requestWrite } from '../utils/writes';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test('checkout retry reuses the same Idempotency-Key for the same quote lock', async () => {
  const keys = new CheckoutIdempotency();
  const sent: Headers[] = [];
  globalThis.fetch = async (input, init) => {
    assert.equal(String(input), '/api/pegpay/checkout');
    sent.push(new Headers(init?.headers));
    if (sent.length === 1) throw new TypeError('Failed to fetch');
    return new Response(JSON.stringify({ orderId: 'pp_test', piTotal: '1.00' }), {
      headers: { 'content-type': 'application/json' },
    });
  };
  const submit = () => requestWrite<{ orderId: string; piTotal: string }>({
    path: '/api/pegpay/checkout',
    body: { sku: 'event_pass' },
    idempotencyKey: keys.keyFor('event_pass', 1000),
    expect: { orderId: 'string', piTotal: 'string' },
  });
  assert.equal((await submit()).ok, false);
  assert.equal((await submit()).ok, true);
  assert.equal(sent.length, 2);
  const first = sent[0].get('Idempotency-Key');
  assert.match(first || '', /^[a-f0-9-]{36}$/);
  assert.equal(sent[1].get('Idempotency-Key'), first);
  assert.equal(sent[1].get('content-type'), 'application/json');
});

test('a new quote lock, pass, or checkout session gets a new key', () => {
  const keys = new CheckoutIdempotency();
  const seen = new Set<string>();
  let key = keys.keyFor('event_pass', 1000);
  seen.add(key);
  assert.equal(keys.keyFor('event_pass', 1000), key);
  key = keys.keyFor('event_pass', 2000);
  assert.equal(seen.has(key), false);
  seen.add(key);
  key = keys.keyFor('plus_event', 2000);
  assert.equal(seen.has(key), false);
  seen.add(key);
  keys.reset();
  key = keys.keyFor('plus_event', 2000);
  assert.equal(seen.has(key), false);
});

test('other writes do not add an Idempotency-Key header', async () => {
  globalThis.fetch = async (_input, init) => {
    assert.equal(new Headers(init?.headers).has('Idempotency-Key'), false);
    return new Response(JSON.stringify({ ok: true }));
  };
  assert.equal((await requestWrite({ path: '/api/rooms', body: {}, expect: {} })).ok, true);
});

test('checkout errors use mapped copy and never display raw error messages', () => {
  const raw = 'RAW INTERNAL DETAIL <script>alert(1)</script>';
  const cases: [number, string, string][] = [
    [401, 'UNAUTHORIZED', 'Sign in with Pi'],
    [401, 'OTHER', 'Sign in with Pi'],
    [403, 'FORBIDDEN', 'do not have permission'],
    [429, 'RATE_LIMIT', 'Too many checkout attempts'],
    [503, 'BILLING_RAIL_UNAVAILABLE', 'Pi checkout is not available'],
    [503, 'OTHER', 'Pi checkout is not available'],
    [503, 'CHECKOUT_UNAVAILABLE', 'temporarily unavailable'],
    [404, 'UNKNOWN_SKU', 'no longer available'],
    [404, 'Unknown SKU', 'no longer available'],
    [400, 'INVALID_IDEMPOTENCY_KEY', 'Checkout could not be started'],
    [409, 'IDEMPOTENCY_KEY_CONFLICT', 'different pass'],
    [502, 'INVALID_RESPONSE', 'incomplete response'],
    [500, 'INTERNAL', 'Could not confirm checkout'],
    [500, '__proto__', 'Could not confirm checkout'],
  ];
  const errors: unknown[] = cases.map(([status, code]) => new ApiError(raw, status, code));
  for (let i = 0; i < cases.length; i++) {
    const copy = checkoutErrorCopy(errors[i]);
    assert.ok(copy.includes(cases[i][2]), cases[i][1] + ': ' + copy);
  }
  errors.push(new TypeError(raw), new Error(raw), raw, null);
  for (const error of errors) {
    assert.equal(checkoutErrorCopy(error).includes(raw), false);
    assert.equal(checkoutSignInErrorCopy(error).includes(raw), false);
  }
  assert.ok(checkoutErrorCopy(new TypeError(raw)).includes('Check your connection'));
  assert.ok(checkoutSignInErrorCopy(new ApiError(raw, 401, 'UNAUTHORIZED')).includes('could not verify'));
});
