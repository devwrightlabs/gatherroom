import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Clock, RefreshCw, ShieldCheck, Sparkles, TimerOff } from 'lucide-react';
import { type PegPayTier } from '../utils/pegpay';
import {
  fallbackQuoteBook,
  fetchLiveQuoteForSku,
  formatPiAmount,
  quoteFreshnessLabel,
  type LiveQuote,
  type QuoteBook,
} from '../utils/liveQuote';
import {
  canPayWithQuote,
  formatCountdown,
  isQuoteExpired,
  QUOTE_EXPIRED_MESSAGE,
  quoteSecondsRemaining,
  resetQuoteLock,
} from '../utils/quoteCountdown';
import { ApiError, apiJson } from '../utils/api';
import { CheckoutIdempotency } from '../utils/checkoutIdempotency';
import { checkoutErrorCopy, checkoutSignInErrorCopy } from '../utils/checkoutErrors';
import { requestWrite } from '../utils/writes';
import { signInWithPi } from '../utils/piSdk';

interface Props {
  tier: PegPayTier | null;
  onClose: () => void;
  onSuccess: (message: string) => void;
  /** Quote book already loaded by /pricing, shown instantly while the modal re-checks the live quote. */
  initialBook?: QuoteBook | null;
}

type ModalQuoteStatus = 'loading' | 'ready' | 'error';
type CheckoutAuthStatus = 'checking' | 'authenticated' | 'signed-out' | 'error';

/**
 * High-trust Pi checkout screen:
 * - Itemized summary with upfront fee & exact total in Pi, taken verbatim from the server's
 *   live GET /api/pegpay/quote so the modal is 1:1 with what checkout charges (Pi-only display)
 * - Loading skeleton, error + Retry with labeled cached/reference fallback, success with
 *   "Powered by PegPay" attribution and a rate freshness pill
 * - Plain Pi Wallet reassurance
 * - Quiet text Cancel
 * - ONE thumb-zone CTA naming the exact Pi amount
 */
export function PegPayCheckoutModal({ tier, onClose, onSuccess, initialBook }: Props) {
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<CheckoutAuthStatus>('checking');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authAttempt, setAuthAttempt] = useState(0);
  const [authTier, setAuthTier] = useState(tier);
  const resumeCheckoutAfterSignIn = useRef(false);
  const authGeneration = useRef(0);
  if (authTier !== tier) {
    setAuthTier(tier);
    setAuthStatus('checking');
    setAuthError(null);
  }
  const [signingIn, setSigningIn] = useState(false);
  const [signInFailed, setSignInFailed] = useState(false);
  const checkoutInFlight = useRef(false);
  const [checkoutKeys] = useState(() => new CheckoutIdempotency());

  const [quoteStatus, setQuoteStatus] = useState<ModalQuoteStatus>('loading');
  const [quote, setQuote] = useState<LiveQuote | null>(null);
  const [quoteBook, setQuoteBook] = useState<QuoteBook | null>(null);
  const [quoteAttempt, setQuoteAttempt] = useState(0);
  // 90s quote freshness lock: timestamp of the last successful live quote load.
  const [quoteLockedAt, setQuoteLockedAt] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const sku = tier?.sku ?? null;
  const isFree = Boolean(tier && tier.usdCents <= 0);

  useEffect(() => {
    if (!sku) {
      checkoutKeys.reset();
      return;
    }
    let cancelled = false;
    setErr(null);
    setSignInFailed(false);
    if (!tier) {
      setQuoteLockedAt(null);
      return;
    }
    if (isFree) {
      checkoutKeys.reset();
      const free: LiveQuote = { sku, piSubtotal: '0.00', piNetworkFee: '0.00', piTotal: '0.00', rateSource: 'pegpay' };
      setQuote(free);
      setQuoteBook({ origin: 'live', quotes: { [sku]: free }, fetchedAt: Date.now() });
      setQuoteStatus('ready');
      return;
    }
    setQuoteStatus('loading');
    // Show the pricing page's already-loaded quote while re-checking, but never a stale reference value.
    if (initialBook && initialBook.origin === 'live' && initialBook.quotes[sku]) {
      setQuote(initialBook.quotes[sku]);
      setQuoteBook(initialBook);
    } else {
      setQuote(null);
      setQuoteBook(null);
    }
    fetchLiveQuoteForSku(sku)
      .then((q) => {
        if (cancelled) return;
        setQuote(q);
        setQuoteBook({ origin: 'live', quotes: { [sku]: q }, fetchedAt: Date.now() });
        setQuoteStatus('ready');
        checkoutKeys.reset();
        setQuoteLockedAt(resetQuoteLock(Date.now()));
        setNowMs(Date.now());
      })
      .catch(() => {
        if (cancelled) return;
        const fb = initialBook && initialBook.origin === 'live' ? initialBook : fallbackQuoteBook();
        const fq = fb.quotes[sku] || null;
        setQuote(fq);
        setQuoteBook(fb.origin === 'live' ? { ...fb, origin: 'cached' } : fb);
        setQuoteStatus('error');
      });
    return () => {
      cancelled = true;
    };
    // initialBook is intentionally read only when the modal opens or retries.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sku, isFree, quoteAttempt, tier, checkoutKeys]);

  useEffect(() => {
    resumeCheckoutAfterSignIn.current = false;
    if (!tier) return;
    const generation = ++authGeneration.current;
    apiJson<{ authenticated?: boolean; user?: unknown }>('/api/auth/me')
      .then((res) => {
        if (generation !== authGeneration.current) return;
        if (res.authenticated === true && res.user) {
          setAuthStatus('authenticated');
        } else if (res.authenticated === false || res.authenticated === true) {
          setAuthStatus('signed-out');
        } else {
          setAuthStatus('error');
          setAuthError('The server returned an unexpected response.');
        }
      })
      .catch((e: unknown) => {
        if (generation !== authGeneration.current) return;
        if (e instanceof ApiError && e.status === 401) {
          setAuthStatus('signed-out');
          return;
        }
        setAuthStatus('error');
        setAuthError(e instanceof ApiError ? e.message : 'Check your connection and try again.');
      });
    return () => {
      authGeneration.current += 1;
    };
  }, [tier, authAttempt]);

  const retryQuote = useCallback(() => setQuoteAttempt((n) => n + 1), []);
  // 1-tap Refresh quote: re-fetches GET /api/pegpay/quote?sku=... ; a successful load resets the 90s lock.
  const refreshQuote = retryQuote;

  const hasLock = Boolean(tier) && !isFree && quoteLockedAt != null;
  useEffect(() => {
    if (!hasLock) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [hasLock, quoteLockedAt]);

  // Use wall-clock time so the lock keeps counting while a refresh is in flight.
  const secondsRemaining = quoteSecondsRemaining(quoteLockedAt, Math.max(nowMs, Date.now()));
  // Stays expired through an in-flight or failed refresh; only a successful live load resets the lock.
  const quoteExpired = hasLock && isQuoteExpired(secondsRemaining);

  if (!tier) return null;

  const quoteLoading = quoteStatus === 'loading' && !quote;
  const priceReady = Boolean(quote) && !quoteLoading;

  async function handleConfirm(justSignedIn = false) {
    if (!tier || !priceReady || checkoutInFlight.current) return;
    if (authStatus !== 'authenticated' && !justSignedIn) return;
    if (
      !canPayWithQuote({
        priceReady,
        isFree,
        secondsRemaining: quoteSecondsRemaining(quoteLockedAt, Date.now()),
        quoteStatus,
        hasLock: quoteLockedAt != null,
      })
    )
      return;
    checkoutInFlight.current = true;
    setSubmitting(true);
    setErr(null);
    try {
      const result = await requestWrite<{ orderId: string; piTotal: string }>({
        path: '/api/pegpay/checkout',
        body: { sku: tier.sku },
        idempotencyKey: checkoutKeys.keyFor(tier.sku, quoteLockedAt),
        expect: { orderId: 'string', piTotal: 'string' },
        validate: (data) =>
          typeof data.orderId === 'string' &&
          data.orderId.length > 0 &&
          typeof data.piTotal === 'string' &&
          /^[0-9]+(?:\.[0-9]+)?$/.test(data.piTotal),
      });
      if (!result.ok) throw result.error;
      const res = result.data;
      setAuthStatus('authenticated');
      setSignInFailed(false);
      onSuccess(
        isFree
          ? 'Activated Free Room pass — ready to host!'
          : 'Checkout ready in Pi Wallet for ' + formatPiAmount(res.piTotal) + ' (Order ' + res.orderId + ').'
      );
      onClose();
    } catch (e: unknown) {
      if (e instanceof ApiError && (e.status === 401 || e.code === 'UNAUTHORIZED')) {
        authGeneration.current += 1;
        setAuthStatus('signed-out');
        setAuthError(null);
        resumeCheckoutAfterSignIn.current = true;
      }
      setErr(checkoutErrorCopy(e));
    } finally {
      checkoutInFlight.current = false;
      setSubmitting(false);
    }
  }

  async function handleSignIn() {
    if (signingIn || checkoutInFlight.current) return;
    setSigningIn(true);
    setSignInFailed(false);
    try {
      await signInWithPi();
      authGeneration.current += 1;
      setAuthStatus('authenticated');
      setAuthError(null);
      setErr(null);
      // Only continue automatically when the user already chose Pay before the session expired.
      if (resumeCheckoutAfterSignIn.current) {
        resumeCheckoutAfterSignIn.current = false;
        await handleConfirm(true);
      }
    } catch (e: unknown) {
      setSignInFailed(true);
      setErr(checkoutSignInErrorCopy(e));
    } finally {
      setSigningIn(false);
    }
  }

  function retryCheckout() {
    if (submitting || signingIn) return;
    const payable = canPayWithQuote({
      priceReady,
      isFree,
      secondsRemaining: quoteSecondsRemaining(quoteLockedAt, Date.now()),
      quoteStatus,
      hasLock: quoteLockedAt != null,
    });
    // Never retry a payment request against an expired or unavailable quote.
    if (!payable || quoteStatus !== 'ready') {
      retryQuote();
      return;
    }
    void handleConfirm();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pegpay-checkout-title"
      className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-[#14162B]/65 p-4 backdrop-blur-xs sm:items-center"
    >
      <div className="max-h-[calc(100vh-32px)] w-full max-w-md overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#F05A3B]/10 px-3 py-1 text-xs font-bold text-[#F05A3B]">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              {tier.badge}
            </span>
            <h2 id="pegpay-checkout-title" className="mt-2 text-xl font-extrabold text-[#14162B]">
              {tier.name}
            </h2>
          </div>
          <span className="rounded-full border border-[#14162B]/12 bg-[#FAF8F5] px-2.5 py-1 text-xs font-semibold text-[#525870]">
            Powered by PegPay
          </span>
        </div>

        {/* Rate freshness pill (success) */}
        {!isFree && quoteStatus === 'ready' && quoteBook && (
          <div className="mt-3" data-testid="modal-quote-success">
            <span
              data-testid="modal-rate-freshness-pill"
              className="inline-flex items-center gap-1.5 rounded-full border border-[#10B981]/30 bg-[#10B981]/10 px-3 py-1 text-xs font-bold text-[#065F46]"
            >
              <span className="h-2 w-2 rounded-full bg-[#10B981]" aria-hidden="true" />
              {quoteFreshnessLabel(quoteBook, tier.sku)}
            </span>
          </div>
        )}

        {/* 90s quote freshness countdown + 1-tap Refresh quote */}
        {hasLock && quote && (quoteStatus !== 'error' || quoteExpired) && (
          <div
            data-testid="quote-countdown"
            data-expired={quoteExpired ? 'true' : 'false'}
            className={
              'mt-3 flex flex-col gap-3 rounded-2xl border p-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between ' +
              (quoteExpired ? 'border-[#EAB308]/50 bg-[#EAB308]/10' : 'border-[#14162B]/10 bg-white')
            }
          >
            {quoteExpired ? (
              <p
                role="status"
                data-testid="quote-expired-banner"
                className="flex min-w-0 flex-1 items-start gap-2 text-sm font-semibold text-[#7A5A00]"
              >
                <TimerOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{QUOTE_EXPIRED_MESSAGE}</span>
              </p>
            ) : (
              <p
                data-testid="quote-countdown-label"
                className="flex min-w-0 flex-1 items-center gap-2 text-sm font-semibold text-[#14162B]"
              >
                <Clock className="h-4 w-4 shrink-0 text-[#F05A3B]" aria-hidden="true" />
                <span className="whitespace-nowrap">
                  Quote locked for{' '}
                  <span className="tabular-nums font-extrabold" data-testid="quote-countdown-time">
                    {formatCountdown(secondsRemaining)}
                  </span>
                </span>
              </p>
            )}
            <button
              type="button"
              onClick={refreshQuote}
              disabled={quoteStatus === 'loading'}
              aria-busy={quoteStatus === 'loading'}
              data-testid="refresh-quote"
              className={
                'inline-flex min-h-[44px] min-w-[44px] w-full shrink-0 items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold transition disabled:opacity-60 sm:w-auto ' +
                (quoteExpired
                  ? 'bg-[#14162B] text-white hover:bg-[#23274A]'
                  : 'border border-[#14162B]/15 bg-[#FAF8F5] text-[#14162B] hover:bg-white')
              }
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              {quoteStatus === 'loading' ? 'Refreshing quote' : 'Refresh quote'}
            </button>
          </div>
        )}

        {/* Itemized Summary */}
        <div className="mt-4 rounded-2xl border border-[#14162B]/10 bg-[#FAF8F5] p-4" aria-busy={quoteLoading}>
          {quoteLoading ? (
            <div className="space-y-3" data-testid="modal-quote-loading">
              <div className="flex items-center justify-between gap-3">
                <span className="skeleton-shimmer h-4 w-40 rounded-md" aria-hidden="true" />
                <span className="skeleton-shimmer h-4 w-16 rounded-md" aria-hidden="true" />
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="skeleton-shimmer h-4 w-44 rounded-md" aria-hidden="true" />
                <span className="skeleton-shimmer h-4 w-14 rounded-md" aria-hidden="true" />
              </div>
              <div className="my-3 border-t border-[#14162B]/10" />
              <div className="flex items-center justify-between gap-3">
                <span className="skeleton-shimmer h-5 w-24 rounded-md" aria-hidden="true" />
                <span className="skeleton-shimmer h-6 w-24 rounded-md" aria-hidden="true" />
              </div>
              <span className="sr-only">Loading live PegPay quote</span>
            </div>
          ) : quote ? (
            <>
              <div className="flex items-center justify-between gap-3 text-sm text-[#525870]">
                <span>{tier.name} ({tier.retentionLabel})</span>
                <span className="shrink-0 font-semibold text-[#14162B]" data-testid="modal-subtotal">
                  {formatPiAmount(quote.piSubtotal)}
                </span>
              </div>
              <div className="mt-2 flex items-center justify-between gap-3 text-sm text-[#525870]">
                <span>Pi Network transaction fee</span>
                <span className="shrink-0 font-semibold text-[#14162B]">{formatPiAmount(quote.piNetworkFee)}</span>
              </div>
              <div className="my-3 border-t border-[#14162B]/10" />
              <div className="flex items-center justify-between gap-3 text-base font-extrabold text-[#14162B]">
                <span>Exact Total</span>
                <span className="shrink-0 text-lg text-[#F05A3B]" data-testid="modal-total">
                  {formatPiAmount(quote.piTotal)}
                </span>
              </div>
            </>
          ) : (
            <p className="text-sm text-[#525870]">Live Pi price unavailable.</p>
          )}
        </div>

        {/* Quote error: reassuring, Retry, labeled fallback */}
        {!isFree && quoteStatus === 'error' && (
          <div
            role="alert"
            data-testid="modal-quote-error"
            className="mt-3 rounded-2xl border border-[#F05A3B]/30 bg-white p-3.5 text-sm text-[#14162B]"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#F05A3B]" aria-hidden="true" />
              <p>
                <strong>Live PegPay quote could not load.</strong> Nothing was charged.{' '}
                {quoteBook?.origin === 'cached'
                  ? 'The amount above is your last cached PegPay quote.'
                  : 'The amount above is a reference estimate.'}{' '}
                Retry to confirm the live Pi amount before paying.
              </p>
            </div>
            <button
              type="button"
              onClick={retryQuote}
              className="mt-3 inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-2 rounded-xl border border-[#14162B]/15 bg-[#FAF8F5] px-4 text-sm font-bold text-[#14162B] hover:bg-white"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Retry live quote
            </button>
          </div>
        )}

        {/* Plain Pi Wallet Reassurance */}
        <div className="mt-4 flex items-start gap-2.5 rounded-2xl bg-[#10B981]/10 p-3.5 text-xs text-[#065F46]">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#10B981]" aria-hidden="true" />
          <p>
            <strong>Non-custodial Pi Wallet checkout.</strong> You review and approve the exact Pi
            amount directly inside your Pi Wallet. GatherRoom never holds your keys or funds.
          </p>
        </div>

        {err && (
          <div role="alert" data-testid={authStatus === 'signed-out' ? 'checkout-sign-in-error' : 'checkout-error'} className="mt-4 rounded-2xl border border-[#B91C1C]/20 bg-[#FEF2F2] p-4 text-sm font-medium text-[#991B1B]">
            <p>{err}</p>
          </div>
        )}

        {authStatus === 'error' && (
          <div role="alert" data-testid="checkout-auth-check-error" className="mt-4 rounded-2xl border border-[#B91C1C]/20 bg-[#FEF2F2] p-4 text-sm font-medium text-[#991B1B]">
            <p>Could not check your sign-in. Your event data is safe. {authError}</p>
          </div>
        )}

        {/* Thumb-zone single primary CTA naming exact Pi amount + quiet Cancel */}
        <div className="mt-6 flex flex-col gap-2">
          {authStatus === 'checking' && (
            <div className="skeleton-shimmer h-[52px] w-full rounded-2xl" aria-busy="true" aria-label="Checking your sign-in" data-testid="checkout-auth-checking" />
          )}
          {authStatus === 'error' && (
            <button
              type="button"
              onClick={() => {
                setAuthStatus('checking');
                setAuthError(null);
                setAuthAttempt((n) => n + 1);
              }}
              className="inline-flex min-h-[44px] min-w-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#B91C1C]/20 bg-white px-4 text-sm font-bold text-[#991B1B]"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Retry
            </button>
          )}
          {authStatus === 'signed-out' && (
            <button
              type="button"
              onClick={handleSignIn}
              disabled={signingIn}
              data-testid={signInFailed ? 'checkout-sign-in-retry' : 'checkout-sign-in'}
              className="inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-xl bg-[#14162B] px-4 text-sm font-bold text-white disabled:opacity-60"
            >
              {signInFailed && !signingIn && <RefreshCw className="h-4 w-4" aria-hidden="true" />}
              {signingIn ? 'Opening Pi...' : signInFailed ? 'Retry' : 'Sign in with Pi'}
            </button>
          )}
          {authStatus === 'authenticated' && err && (
            <button
              type="button"
              onClick={retryCheckout}
              disabled={submitting || signingIn}
              className="inline-flex min-h-[44px] min-w-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#B91C1C]/20 bg-white px-4 text-sm font-bold text-[#991B1B] disabled:opacity-60"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Retry
            </button>
          )}
          {authStatus === 'authenticated' && (
          <button
            type="button"
            disabled={submitting || !priceReady || quoteExpired}
            aria-busy={quoteLoading || submitting}
            onClick={() => void handleConfirm()}
            className="inline-flex min-h-[52px] w-full items-center justify-center rounded-2xl bg-[#F05A3B] px-5 py-3.5 text-base font-extrabold text-white shadow-md transition hover:bg-[#D94527] disabled:opacity-60"
          >
            {submitting
              ? 'Preparing Pi Wallet...'
              : isFree
                ? 'Activate Free Room (0.00 Pi)'
                : !priceReady || !quote
                  ? quoteLoading
                    ? 'Loading live Pi price'
                    : 'Live Pi price unavailable'
                  : quoteExpired
                    ? 'Quote expired — refresh to pay'
                  : 'Pay ' + formatPiAmount(quote.piTotal) + ' with Pi Wallet'}
          </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl text-sm font-semibold text-[#525870] hover:text-[#14162B]"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
