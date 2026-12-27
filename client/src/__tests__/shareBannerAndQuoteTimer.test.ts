import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isPiInviteRewardsEligible,
  readPiInviteRewardsEligible,
  shareBannerCopy,
  shareLink,
  shareUrlFor,
  PI_INVITE_REWARDS_COPY,
  SHARE_COPIED_TOAST,
} from '../utils/piShareBanner';
import {
  QUOTE_LOCK_SECONDS,
  QUOTE_EXPIRED_MESSAGE,
  canPayWithQuote,
  formatCountdown,
  isQuoteExpired,
  quoteCountdownLabel,
  quoteSecondsRemaining,
  resetQuoteLock,
} from '../utils/quoteCountdown';

test('PiShareBanner is fail-closed: only the exact string "true" enables invite rewards', () => {
  assert.equal(isPiInviteRewardsEligible(undefined), false);
  assert.equal(isPiInviteRewardsEligible(null), false);
  assert.equal(isPiInviteRewardsEligible(''), false);
  assert.equal(isPiInviteRewardsEligible('false'), false);
  assert.equal(isPiInviteRewardsEligible('TRUE'), false);
  assert.equal(isPiInviteRewardsEligible('1'), false);
  assert.equal(isPiInviteRewardsEligible(true), false);
  assert.equal(isPiInviteRewardsEligible('true'), true);
  // No VITE_PI_INVITE_REWARDS_ELIGIBLE set in the test env -> default false.
  assert.equal(readPiInviteRewardsEligible(), false);
});

test('default (eligible=false) share banner has no "1 Pi" reward copy', () => {
  const copy = shareBannerCopy(false);
  assert.equal(copy.title, 'Share via Pi Browser');
  assert.equal(copy.buttonLabel, 'Share');
  assert.equal(copy.reward, null);
  const all = [copy.title, copy.body, copy.reward ?? '', copy.buttonLabel].join(' ');
  assert.ok(!all.includes('1 Pi'), 'unexpected reward copy: ' + all);
  assert.ok(!/invite rewards/i.test(all), 'unexpected reward copy: ' + all);
  assert.ok(!all.includes('$'));
  assert.ok(!all.includes('\u03c0'));
});

test('eligible share banner shows the exact verified Dec 23 copy', () => {
  const copy = shareBannerCopy(true);
  assert.equal(
    copy.reward,
    "Look for the 1 Pi Invite Rewards badge in Pi Browser's Share drawer, while rewards last"
  );
  assert.equal(copy.reward, PI_INVITE_REWARDS_COPY);
  assert.equal(copy.title, 'Share via Pi Browser');
});

test('share falls back to clipboard copy with the matching-verb toast', async () => {
  const written: string[] = [];
  const copied = await shareLink('https://example.test/host', 'GatherRoom', {
    writeText: async (t) => {
      written.push(t);
    },
  });
  assert.equal(copied, 'copied');
  assert.deepEqual(written, ['https://example.test/host']);
  assert.equal(SHARE_COPIED_TOAST, 'Room link copied to share in Pi Browser');

  const shared = await shareLink('https://example.test/', 'GatherRoom', {
    share: async () => {},
    writeText: async () => {
      throw new Error('should not copy');
    },
  });
  assert.equal(shared, 'shared');

  const afterShareError = await shareLink('https://example.test/', 'GatherRoom', {
    share: async () => {
      throw Object.assign(new Error('nope'), { name: 'DataError' });
    },
    writeText: async (t) => {
      written.push(t);
    },
  });
  assert.equal(afterShareError, 'copied');

  const cancelled = await shareLink('https://example.test/', 'GatherRoom', {
    share: async () => {
      throw Object.assign(new Error('cancel'), { name: 'AbortError' });
    },
    writeText: async () => {
      written.push('unexpected');
    },
  });
  assert.equal(cancelled, 'cancelled');
  assert.equal(written.length, 2);

  assert.equal(await shareLink('x', 'GatherRoom', {}), 'failed');
});

test('share URL prefers the current room, pricing, or host link', () => {
  assert.equal(shareUrlFor({ origin: 'https://g.test', pathname: '/room/DEMO26' }), 'https://g.test/room/DEMO26');
  assert.equal(shareUrlFor({ origin: 'https://g.test', pathname: '/pricing' }), 'https://g.test/pricing');
  assert.equal(shareUrlFor({ origin: 'https://g.test', pathname: '/host' }), 'https://g.test/host');
  assert.equal(shareUrlFor({ origin: 'https://g.test', pathname: '/' }), 'https://g.test/');
});

test('90s countdown formats as m:ss and labels the lock', () => {
  assert.equal(QUOTE_LOCK_SECONDS, 90);
  assert.equal(formatCountdown(90), '1:30');
  assert.equal(formatCountdown(89), '1:29');
  assert.equal(formatCountdown(60), '1:00');
  assert.equal(formatCountdown(5), '0:05');
  assert.equal(formatCountdown(0), '0:00');
  assert.equal(formatCountdown(-3), '0:00');
  assert.equal(quoteCountdownLabel(90), 'Quote locked for 1:30');
  assert.equal(quoteCountdownLabel(42), 'Quote locked for 0:42');
});

test('countdown ticks down each second and expires at 0:00', () => {
  const lockedAt = 1_000_000;
  assert.equal(quoteSecondsRemaining(lockedAt, lockedAt), 90);
  assert.equal(quoteSecondsRemaining(lockedAt, lockedAt + 999), 90);
  assert.equal(quoteSecondsRemaining(lockedAt, lockedAt + 1000), 89);
  assert.equal(quoteSecondsRemaining(lockedAt, lockedAt + 30_000), 60);
  assert.equal(quoteSecondsRemaining(lockedAt, lockedAt + 89_500), 1);
  assert.equal(quoteSecondsRemaining(lockedAt, lockedAt + 90_000), 0);
  assert.equal(quoteSecondsRemaining(lockedAt, lockedAt + 200_000), 0);
  assert.equal(quoteSecondsRemaining(null, lockedAt), 90);

  const expired = quoteSecondsRemaining(lockedAt, lockedAt + 90_000);
  assert.equal(isQuoteExpired(expired), true);
  assert.equal(isQuoteExpired(1), false);
  assert.equal(quoteCountdownLabel(expired), 'Quote expired — tap Refresh for the latest Pi rate');
  assert.equal(QUOTE_EXPIRED_MESSAGE, 'Quote expired — tap Refresh for the latest Pi rate');
});

test('Refresh quote resets the 90s lock and re-enables Pay only after a fresh lock', () => {
  const lockedAt = 5_000_000;
  const expiredAt = lockedAt + 95_000;
  assert.equal(
    canPayWithQuote({ priceReady: true, isFree: false, secondsRemaining: quoteSecondsRemaining(lockedAt, expiredAt), quoteStatus: 'ready', hasLock: true }),
    false
  );
  // Failed refresh keeps the old lock -> still expired, Pay stays disabled.
  assert.equal(
    canPayWithQuote({ priceReady: true, isFree: false, secondsRemaining: quoteSecondsRemaining(lockedAt, expiredAt + 2000), quoteStatus: 'error', hasLock: true }),
    false
  );
  const refreshedAt = resetQuoteLock(expiredAt + 3000);
  const after = quoteSecondsRemaining(refreshedAt, refreshedAt);
  assert.equal(after, 90);
  assert.equal(formatCountdown(after), '1:30');
  assert.equal(
    canPayWithQuote({ priceReady: true, isFree: false, secondsRemaining: after, quoteStatus: 'ready', hasLock: true }),
    true
  );
  // No price yet -> never payable; free tier ignores the lock.
  assert.equal(canPayWithQuote({ priceReady: false, isFree: false, secondsRemaining: 90, quoteStatus: 'loading', hasLock: false }), false);
  assert.equal(canPayWithQuote({ priceReady: true, isFree: true, secondsRemaining: 0, quoteStatus: 'ready', hasLock: true }), true);
  // Error fallback before any live lock keeps existing behavior.
  assert.equal(canPayWithQuote({ priceReady: true, isFree: false, secondsRemaining: 90, quoteStatus: 'error', hasLock: false }), true);
});
