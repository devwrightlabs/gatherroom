import test from 'node:test';
import assert from 'node:assert/strict';
import {
  QUOTE_CACHE_KEY,
  fallbackQuoteBook,
  fetchLiveQuoteBook,
  fetchLiveQuoteForSku,
  formatPiAmount,
  loadQuoteCache,
  parseQuoteBatch,
  parseServerQuote,
  quoteFreshnessLabel,
  referenceQuotes,
  saveQuoteCache,
} from '../utils/liveQuote';
import { PEGPAY_TIERS, REFERENCE_PI_USD } from '../utils/pegpay';
// The Pages worker is the server source of truth for quotes.
// @ts-ignore -- plain JS module without type declarations
import worker from '../../../pages/_worker.js';

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => (m.has(k) ? (m.get(k) as string) : null),
    setItem: (k: string, v: string) => {
      m.set(k, v);
    },
  };
}

/** Drive the real worker with a stubbed PegPay rate so client parsing is checked against server output. */
async function serverFetch(piUsdRate: number | null): Promise<(input: string, init?: RequestInit) => Promise<Response>> {
  const pegpayFetch = async () =>
    piUsdRate === null
      ? new Response('down', { status: 503 })
      : new Response(JSON.stringify({ piUsdRate }), { status: 200, headers: { 'content-type': 'application/json' } });
  return (input: string) =>
    worker.fetch(new Request('https://gatherroom.test' + input), { PEGPAY: { fetch: pegpayFetch } }, { waitUntil() {} });
}

test('live quote book displays the server quote 1:1 for every tier (batch == single quote == checkout math)', async () => {
  const rate = 0.05672;
  const f = await serverFetch(rate);
  const store = memoryStorage();
  const book = await fetchLiveQuoteBook(f, store);
  assert.equal(book.origin, 'live');
  for (const tier of PEGPAY_TIERS) {
    const single = await fetchLiveQuoteForSku(tier.sku, f);
    const shown = book.quotes[tier.sku];
    assert.equal(shown.piSubtotal, single.piSubtotal, tier.sku + ' subtotal');
    assert.equal(shown.piNetworkFee, single.piNetworkFee, tier.sku + ' fee');
    assert.equal(shown.piTotal, single.piTotal, tier.sku + ' total');
    if (tier.usdCents > 0) {
      const expectedSub = tier.usdCents / 100 / rate;
      assert.equal(shown.piSubtotal, expectedSub.toFixed(2));
      assert.equal(shown.piTotal, (expectedSub + 0.01).toFixed(2));
    }
  }
  const eventPass = book.quotes['event_pass'];
  assert.equal(eventPass.piTotal, (4.99 / rate + 0.01).toFixed(2));
  assert.notEqual(eventPass.piTotal, (4.99 / REFERENCE_PI_USD + 0.01).toFixed(2), 'live total must not be the fixed reference total');
  assert.equal(quoteFreshnessLabel(book), 'Live PegPay rate');
  // successful live quotes are cached for offline fallback
  assert.ok(store.getItem(QUOTE_CACHE_KEY));
});

test('fallback handling: cached server quote first, then labeled reference estimate', async () => {
  const store = memoryStorage();
  const live = await fetchLiveQuoteBook(await serverFetch(0.05), store);
  const failing = async () => new Response('nope', { status: 502 });
  await assert.rejects(() => fetchLiveQuoteBook(failing, store));

  const cached = fallbackQuoteBook(store);
  assert.equal(cached.origin, 'cached');
  assert.equal(cached.quotes['event_pass'].piTotal, live.quotes['event_pass'].piTotal);
  assert.equal(quoteFreshnessLabel(cached), 'Cached PegPay quote');

  const empty = fallbackQuoteBook(memoryStorage());
  assert.equal(empty.origin, 'reference');
  assert.deepEqual(empty.quotes, referenceQuotes());
  assert.equal(quoteFreshnessLabel(empty), 'Reference estimate');

  // corrupt cache is ignored
  const bad = memoryStorage();
  bad.setItem(QUOTE_CACHE_KEY, '{not json');
  assert.equal(loadQuoteCache(bad), null);
  saveQuoteCache(live.quotes, bad, 123);
  assert.equal(loadQuoteCache(bad)?.savedAt, 123);
});

test('server-side PegPay fallback and last-known rates are labeled, not presented as live', async () => {
  const book = await fetchLiveQuoteBook(await serverFetch(null), memoryStorage());
  assert.equal(book.origin, 'live');
  // Earlier live fetches warm the worker's 15-minute last-known-good cache.
  assert.equal(book.quotes['event_pass'].rateSource, 'last_known');
  assert.equal(quoteFreshnessLabel(book), 'Recent PegPay rate');
  assert.equal(quoteFreshnessLabel({ ...book, quotes: { event_pass: { ...book.quotes['event_pass'], rateSource: 'fallback' } } }), 'PegPay reference rate');
});

test('malformed quote payloads are rejected instead of displayed', () => {
  assert.equal(parseServerQuote(null), null);
  assert.equal(parseServerQuote({ sku: 'event_pass', piSubtotal: '87.9', piNetworkFee: '0.01', piTotal: '87.98' }), null);
  assert.equal(parseServerQuote({ sku: 'event_pass', piSubtotal: 87.97, piNetworkFee: '0.01', piTotal: '87.98' }), null);
  assert.equal(parseQuoteBatch({ quotes: [] }), null);
  assert.equal(parseQuoteBatch({}), null);
  const ok = parseServerQuote({ sku: 'event_pass', piSubtotal: '87.97', piNetworkFee: '0.01', piTotal: '87.98', rateSource: 'pegpay' });
  assert.equal(ok?.piTotal, '87.98');
  assert.equal(ok?.rateSource, 'pegpay');
});

test('Pi-only formatting never renders a dollar sign or currency code', async () => {
  const book = await fetchLiveQuoteBook(await serverFetch(0.05672), memoryStorage());
  const labels: string[] = [];
  for (const q of Object.values(book.quotes)) {
    labels.push(formatPiAmount(q.piSubtotal), formatPiAmount(q.piNetworkFee), formatPiAmount(q.piTotal));
  }
  for (const q of Object.values(referenceQuotes())) labels.push(formatPiAmount(q.piTotal));
  labels.push(
    quoteFreshnessLabel(book),
    quoteFreshnessLabel({ ...book, origin: 'cached' }),
    quoteFreshnessLabel({ ...book, origin: 'reference' })
  );
  for (const l of labels) {
    assert.ok(!l.includes('$'), 'unexpected $ in ' + l);
    assert.ok(!/USD/i.test(l), 'unexpected USD in ' + l);
  }
  for (const q of Object.values(book.quotes)) assert.match(formatPiAmount(q.piTotal), /^\d+\.\d{2} Pi$/);
  assert.equal(formatPiAmount('$87.97'), '87.97 Pi');
  assert.equal(formatPiAmount('87.97'), '87.97 Pi');
});
