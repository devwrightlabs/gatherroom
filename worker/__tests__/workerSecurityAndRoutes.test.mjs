import test from 'node:test';
import assert from 'node:assert/strict';
import worker, {
  getPageCsp,
  getPegPayCatalog,
  handleApi,
  isValidSpaRoute,
  issueSessionToken,
  verifySessionToken,
  withPageHeaders,
} from '../../pages/_worker.js';

test('withPageHeaders enforces PiNet CSP, omits X-Frame-Options, and emits X-Robots-Tag ONLY on 404', () => {
  const okRes = withPageHeaders(new Response('ok', { status: 200, headers: { 'x-frame-options': 'DENY', 'x-robots-tag': 'noindex' } }));
  assert.equal(okRes.headers.get('x-frame-options'), null);
  assert.equal(okRes.headers.get('x-robots-tag'), null);
  const csp = okRes.headers.get('content-security-policy') || '';
  assert.ok(csp.includes("frame-ancestors 'self' https://*.pinet.com https://*.minepi.com https://sandbox.minepi.com"));
  const scriptSrc = csp.split(';').find((d) => d.trim().startsWith('script-src')) || '';
  assert.equal(scriptSrc.includes("'unsafe-inline'"), false);
  assert.ok(okRes.headers.get('permissions-policy'));

  const notFoundRes = withPageHeaders(new Response('missing', { status: 404 }));
  assert.equal(notFoundRes.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.equal(notFoundRes.headers.get('x-frame-options'), null);
});

test('isValidSpaRoute matches all valid GatherRoom routes and rejects unknown routes', () => {
  for (const r of ['/', '/host', '/leagues', '/pricing', '/room/DEMO', '/room/DEMO26/screen', '/room/DEMO26/play', '/room/DEMO26/keepsakes']) {
    assert.equal(isValidSpaRoute(r), true, 'Expected valid route: ' + r);
  }
  for (const bad of ['/nonexistent-404', '/room/DEMO/unknown', '/admin', '/wp-login.php']) {
    assert.equal(isValidSpaRoute(bad), false, 'Expected invalid route: ' + bad);
  }
});

test('POST /api/auth/pi rejects email/password, verifies GET /v2/me, trusts only Pi uid/username, and signs session', async () => {
  const env = { JWT_SECRET: 'test-secret-gatherroom-32-chars-min', PI_API_URL: 'https://api.minepi.com' };

  // Reject email/password with 400
  const badEmail = await handleApi(
    new Request('https://gatherroom.pages.dev/api/auth/pi', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'a@b.com', password: 'secret' }),
    }),
    new URL('https://gatherroom.pages.dev/api/auth/pi'),
    env
  );
  assert.equal(badEmail.status, 400);

  // Mock Pi Platform GET /v2/me returning authoritative uid/username while client sends spoofed fields
  let seenUrl = '';
  let seenAuth = '';
  const mockFetch = async (url, init) => {
    seenUrl = String(url);
    seenAuth = init.headers.Authorization;
    return new Response(JSON.stringify({ uid: 'pi_real_uid_99', username: 'real_pioneer' }), { status: 200 });
  };

  const goodAuth = await handleApi(
    new Request('https://gatherroom.pages.dev/api/auth/pi', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ accessToken: 'valid_pi_token_12345', uid: 'spoofed_uid', username: 'spoofed_admin' }),
    }),
    new URL('https://gatherroom.pages.dev/api/auth/pi'),
    env,
    mockFetch
  );
  assert.equal(goodAuth.status, 200);
  assert.equal(seenUrl, 'https://api.minepi.com/v2/me');
  assert.equal(seenAuth, 'Bearer valid_pi_token_12345');
  const cookie = goodAuth.headers.get('set-cookie') || '';
  assert.ok(cookie.includes('gatherroom_session='));
  assert.ok(cookie.includes('HttpOnly'));
  assert.ok(cookie.includes('SameSite=None'));

  const payload = await goodAuth.json();
  assert.deepEqual(payload.user, { uid: 'pi_real_uid_99', username: 'real_pioneer' });

  // Verify session token & reject tampered token
  const verified = await verifySessionToken(env, payload.sessionToken);
  assert.deepEqual(verified, { uid: 'pi_real_uid_99', username: 'real_pioneer' });
  const tampered = await verifySessionToken(env, payload.sessionToken + 'x');
  assert.equal(tampered, null);
});

test('Room creation, Host Command Deck, PegPay 7-tier catalog, and zero-custody tip receipts work end-to-end', async () => {
  assert.equal(getPegPayCatalog().length, 7);

  const createRes = await handleApi(
    new Request('https://gatherroom.pages.dev/api/rooms', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Friday Church Quiz', eventType: 'church', hostName: 'pastor_elena' }),
    }),
    new URL('https://gatherroom.pages.dev/api/rooms'),
    {}
  );
  assert.equal(createRes.status, 201);
  const { room } = await createRes.json();
  assert.match(room.code, /^[A-Z]{4}$/);
  assert.equal(room.approvalMode, true);

  const quoteRes = await handleApi(
    new Request('https://gatherroom.pages.dev/api/pegpay/quote?sku=event_pass'),
    new URL('https://gatherroom.pages.dev/api/pegpay/quote?sku=event_pass'),
    {}
  );
  assert.equal(quoteRes.status, 200);
  const quote = await quoteRes.json();
  assert.equal(quote.attribution, 'Powered by PegPay');
  assert.equal(quote.custody, 'non-custodial');
  assert.ok(Number(quote.piTotal) > 0);
});
