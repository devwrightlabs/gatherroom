/**
 * 90-second quote freshness countdown helpers for the PegPay checkout modal.
 * Pure functions so the countdown, expiry, and reset-on-refresh behavior are unit-testable.
 */

export const QUOTE_LOCK_SECONDS = 90;

export const QUOTE_EXPIRED_MESSAGE = 'Quote expired — tap Refresh for the latest Pi rate';

/** Seconds remaining on a quote locked at lockedAtMs, clamped to [0, lockSeconds]. */
export function quoteSecondsRemaining(
  lockedAtMs: number | null,
  nowMs: number,
  lockSeconds: number = QUOTE_LOCK_SECONDS
): number {
  if (lockedAtMs == null || !Number.isFinite(lockedAtMs)) return lockSeconds;
  const elapsed = Math.floor((nowMs - lockedAtMs) / 1000);
  if (elapsed <= 0) return lockSeconds;
  return Math.max(0, lockSeconds - elapsed);
}

/** Formats seconds as m:ss, e.g. 90 -> "1:30", 5 -> "0:05", 0 -> "0:00". */
export function formatCountdown(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m + ':' + String(r).padStart(2, '0');
}

export function isQuoteExpired(secondsRemaining: number): boolean {
  return secondsRemaining <= 0;
}

/** Label shown next to the Refresh quote button. */
export function quoteCountdownLabel(secondsRemaining: number): string {
  return isQuoteExpired(secondsRemaining)
    ? QUOTE_EXPIRED_MESSAGE
    : 'Quote locked for ' + formatCountdown(secondsRemaining);
}

/** Refresh resets the lock: returns the new lock timestamp (the refresh completion time). */
export function resetQuoteLock(refreshedAtMs: number = Date.now()): number {
  return refreshedAtMs;
}

/** Pay CTA is allowed only when a price is ready and the live quote lock has not expired. */
export function canPayWithQuote(opts: {
  priceReady: boolean;
  isFree: boolean;
  secondsRemaining: number;
  quoteStatus: 'loading' | 'ready' | 'error';
  /** True once a live quote has been locked at least once in this modal session. */
  hasLock?: boolean;
}): boolean {
  if (!opts.priceReady) return false;
  if (opts.isFree) return true;
  if (opts.hasLock !== false && isQuoteExpired(opts.secondsRemaining)) return false;
  return true;
}
