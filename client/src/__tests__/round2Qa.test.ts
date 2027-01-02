import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PegPayCheckoutModal } from '../components/PegPayCheckoutModal';
import { PEGPAY_TIERS } from '../utils/pegpay';

const src = (p: string) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('checkout initial render hides Pay and sign-in until the session check completes', () => {
  const tier = PEGPAY_TIERS.find((t) => t.sku === 'event_pass');
  assert.ok(tier);
  const html = renderToStaticMarkup(
    createElement(PegPayCheckoutModal, { tier, onClose: () => {}, onSuccess: () => {} })
  );
  assert.match(html, /checkout-auth-checking/);
  assert.doesNotMatch(html, />Pay /);
  assert.doesNotMatch(html, /Sign in with Pi/);
});

test('checkout checks the session on open and keeps sign-in and retry outside error alerts', () => {
  const modal = src('components/PegPayCheckoutModal.tsx');
  assert.match(modal, /'\/api\/auth\/me'/);
  assert.match(modal, /e\.status === 401 \|\| e\.code === 'UNAUTHORIZED'/);
  const alerts = [...modal.matchAll(/<div role="alert"[\s\S]*?<\/div>/g)].map((m) => m[0]);
  assert.ok(alerts.length >= 2);
  for (const alert of alerts) {
    assert.doesNotMatch(alert, /handleSignIn|retryCheckout|Sign in with Pi/);
  }
  assert.match(modal, /authStatus === 'authenticated' && \(/);
});

test('empty trivia hides and stops the timer and shows host and guest empty states', () => {
  const play = src('pages/PartySuitePage.tsx');
  assert.match(play, /if \(tab !== 'trivia' \|\| answered !== null \|\| !hasActiveQuestion\) return;/);
  assert.match(play, /\{activeQuestion && \(\s*<span[^>]*>\s*<Timer/);
  assert.match(play, /No trivia questions yet/);
  assert.match(play, /The host hasn't added trivia questions yet\./);
  assert.match(play, /getElementById\('bulk-trivia-lines'\)/);
  assert.match(play, /id="bulk-trivia-lines"/);
  assert.match(play, /room\.triviaScores\.length === 0/);
  assert.match(play, /No scores yet/);
});

test('scavenger empty state adds challenges through the host endpoint', () => {
  const play = src('pages/PartySuitePage.tsx');
  assert.match(play, /room\.scavengerChallenges\.length === 0/);
  assert.match(play, /path: '\/api\/rooms\/' \+ room\.code \+ '\/scavenger'/);
  assert.match(play, /addScavengerChallenges\('starter'\)/);
  assert.match(play, /addScavengerChallenges\('custom'\)/);
  assert.match(play, /The host hasn't added challenges yet\./);
});

test('Party Suite heading keeps its full name and the mobile back button has its own row', () => {
  const play = src('pages/PartySuitePage.tsx');
  assert.match(play, /<h1[^>]*>Interactive Party Suite<\/h1>/);
  assert.match(play, /flex w-full min-w-0 flex-col items-start gap-2 md:w-auto md:flex-row/);
});

test('long photo captions and gift notes wrap instead of widening mobile pages', () => {
  const tips = src('components/HostTipJarCard.tsx');
  const receipt = tips.split('\n').findIndex((line) => line.includes('{r.guestName}</span>'));
  assert.ok(tips.split('\n')[receipt - 1].includes('[overflow-wrap:anywhere]'));
  for (const page of ['HostRoomPage', 'KeepsakesPage', 'BigScreenPage']) {
    const captions = src('pages/' + page + '.tsx').split('\n').filter((line) => line.includes('{ph.caption}</p>'));
    assert.ok(captions.length > 0, page);
    for (const line of captions) assert.ok(line.includes('[overflow-wrap:anywhere]'), page + ': ' + line);
  }
  const host = src('pages/HostRoomPage.tsx').split('\n');
  assert.ok(host.some((line, i) => line.includes('<div className="min-w-0 flex-1">') && host[i + 1]?.includes('{ph.caption}')));
});
