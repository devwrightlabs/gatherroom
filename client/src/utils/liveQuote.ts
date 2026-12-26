import { useCallback, useEffect, useState } from 'react';
import { formatPiPrice, PEGPAY_TIERS } from './pegpay';

/**
 * Live PegPay quote client.
 *
 * The server (GET /api/pegpay/quote, GET /api/pegpay/quotes) is the single source of truth for
 * Pi amounts. The client displays the server's piSubtotal / piNetworkFee / piTotal strings
 * verbatim so /pricing and the checkout modal are 1:1 with what checkout charges.
 *
 * All display strings here are Pi-only: no currency symbols.
 */

export type RateSource = 'pegpay' | 'last_known' | 'fallback';
export type QuoteOrigin = 'live' | 'cached' | 'reference';

export interface LiveQuote {
  sku: string;
  piSubtotal: string;
  piNetworkFee: string;
  piTotal: string;
  rateSource: RateSource;
}

export interface QuoteBook {
  /** Where the displayed numbers came from. */
  origin: QuoteOrigin;
  quotes: Record<string, LiveQuote>;
  /** Epoch ms when the server produced these quotes (live) or when they were cached. */
  fetchedAt: number;
}

export const QUOTE_CACHE_KEY = 'gatherroom_pegpay_quotes_v1';
const PI_AMOUNT_RE = /^\d+\.\d{2}$/;

function normalizeRateSource(value: unknown): RateSource {
  return value === 'pegpay' || value === 'last_known' ? value : 'fallback';
}

/** Validate one server quote. Returns null when the payload is malformed. */
export function parseServerQuote(raw: unknown): LiveQuote | null {
  if (!raw || typeof raw !== 'object') return null;
  const q = raw as Record<string, unknown>;
  if (typeof q.sku !== 'string' || !q.sku) return null;
  const sub = q.piSubtotal;
  const fee = q.piNetworkFee;
  const total = q.piTotal;
  if (typeof sub !== 'string' || typeof fee !== 'string' || typeof total !== 'string') return null;
  if (!PI_AMOUNT_RE.test(sub) || !PI_AMOUNT_RE.test(fee) || !PI_AMOUNT_RE.test(total)) return null;
  return { sku: q.sku, piSubtotal: sub, piNetworkFee: fee, piTotal: total, rateSource: normalizeRateSource(q.rateSource) };
}

/** Parse GET /api/pegpay/quotes (batch). Requires every known tier to be present. */
export function parseQuoteBatch(raw: unknown): Record<string, LiveQuote> | null {
  if (!raw || typeof raw !== 'object') return null;
  const list = (raw as Record<string, unknown>).quotes;
  if (!Array.isArray(list)) return null;
  const out: Record<string, LiveQuote> = {};
  for (const item of list) {
    const q = parseServerQuote(item);
    if (q) out[q.sku] = q;
  }
  for (const tier of PEGPAY_TIERS) {
    if (!out[tier.sku]) return null;
  }
  return out;
}

/** Client-side reference quotes, used only when the live quote and any cached quote are unavailable. */
export function referenceQuotes(): Record<string, LiveQuote> {
  const out: Record<string, LiveQuote> = {};
  for (const tier of PEGPAY_TIERS) {
    const p = formatPiPrice(tier.usdCents);
    out[tier.sku] = {
      sku: tier.sku,
      piSubtotal: p.subtotal,
      piNetworkFee: p.fee,
      piTotal: p.total,
      rateSource: 'fallback',
    };
  }
  return out;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function saveQuoteCache(quotes: Record<string, LiveQuote>, storage: StorageLike | null = defaultStorage(), now = Date.now()): void {
  if (!storage) return;
  try {
    storage.setItem(QUOTE_CACHE_KEY, JSON.stringify({ savedAt: now, quotes }));
  } catch {
    // storage may be unavailable (private mode); caching is best-effort
  }
}

export function loadQuoteCache(storage: StorageLike | null = defaultStorage()): { quotes: Record<string, LiveQuote>; savedAt: number } | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(QUOTE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const quotes = parseQuoteBatch({ quotes: Object.values(parsed?.quotes || {}) });
    if (!quotes) return null;
    const savedAt = typeof parsed?.savedAt === 'number' ? parsed.savedAt : 0;
    return { quotes, savedAt };
  } catch {
    return null;
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Fetch every tier's live quote in one request so all cards share one PegPay rate. */
export async function fetchLiveQuoteBook(fetchImpl: FetchLike = fetch, storage?: StorageLike | null): Promise<QuoteBook> {
  const res = await fetchImpl('/api/pegpay/quotes', {
    method: 'GET',
    credentials: 'include',
    headers: { accept: 'application/json' },
    cache: 'no-store',
  });
  if (!res.ok) throw new Error('Quote request failed (HTTP ' + res.status + ')');
  const data = await res.json().catch(() => null);
  const quotes = parseQuoteBatch(data);
  if (!quotes) throw new Error('Quote response was incomplete');
  const now = Date.now();
  saveQuoteCache(quotes, storage === undefined ? defaultStorage() : storage, now);
  return { origin: 'live', quotes, fetchedAt: now };
}

/** Fetch one SKU's live quote (used by the checkout modal when opened). */
export async function fetchLiveQuoteForSku(sku: string, fetchImpl: FetchLike = fetch): Promise<LiveQuote> {
  const res = await fetchImpl('/api/pegpay/quote?sku=' + encodeURIComponent(sku), {
    method: 'GET',
    credentials: 'include',
    headers: { accept: 'application/json' },
    cache: 'no-store',
  });
  if (!res.ok) throw new Error('Quote request failed (HTTP ' + res.status + ')');
  const q = parseServerQuote(await res.json().catch(() => null));
  if (!q || q.sku !== sku) throw new Error('Quote response was incomplete');
  return q;
}

/** When the live request fails: cached server quotes if present, otherwise the reference rate. */
export function fallbackQuoteBook(storage?: StorageLike | null): QuoteBook {
  const cached = loadQuoteCache(storage === undefined ? defaultStorage() : storage);
  if (cached) return { origin: 'cached', quotes: cached.quotes, fetchedAt: cached.savedAt };
  return { origin: 'reference', quotes: referenceQuotes(), fetchedAt: 0 };
}

/** Pi-only amount label, e.g. "87.97 Pi". Strips anything that is not a digit or dot. */
export function formatPiAmount(amount: string): string {
  const clean = String(amount ?? '').replace(/[^0-9.]/g, '');
  return (clean || '0.00') + ' Pi';
}

/** Freshness pill label for the displayed quotes. */
export function quoteFreshnessLabel(book: QuoteBook, sku = 'event_pass'): string {
  if (book.origin === 'cached') return 'Cached PegPay quote';
  if (book.origin === 'reference') return 'Reference estimate';
  const src = book.quotes[sku]?.rateSource;
  if (src === 'pegpay') return 'Live PegPay rate';
  if (src === 'last_known') return 'Recent PegPay rate';
  return 'PegPay reference rate';
}

export function isLiveQuote(book: QuoteBook | null, sku = 'event_pass'): boolean {
  return Boolean(book && book.origin === 'live' && book.quotes[sku]?.rateSource === 'pegpay');
}

export type QuoteStatus = 'loading' | 'ready' | 'error';

export interface LiveQuotesState {
  status: QuoteStatus;
  book: QuoteBook | null;
  retry: () => void;
}

/** React hook: loads the live quote book, exposing loading / ready / error states and Retry. */
export function useLivePegPayQuotes(): LiveQuotesState {
  const [status, setStatus] = useState<QuoteStatus>('loading');
  const [book, setBook] = useState<QuoteBook | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    fetchLiveQuoteBook()
      .then((b) => {
        if (cancelled) return;
        setBook(b);
        setStatus('ready');
      })
      .catch(() => {
        if (cancelled) return;
        setBook(fallbackQuoteBook());
        setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { status, book, retry };
}
