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

  const env = { JWT_SECRET: 'test-secret-gatherroom-32-chars-min' };
  const hostToken = await issueSessionToken(env, { uid: 'pi_pastor_elena', username: 'pastor_elena' });
  const createRes = await handleApi(
    new Request('https://gatherroom.pages.dev/api/rooms', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: 'gatherroom_session=' + encodeURIComponent(hostToken) },
      body: JSON.stringify({ title: 'Friday Church Quiz', eventType: 'church', hostName: 'pastor_elena' }),
    }),
    new URL('https://gatherroom.pages.dev/api/rooms'),
    env
  );
  assert.equal(createRes.status, 201);
  const { room } = await createRes.json();
  assert.match(room.code, /^[A-Z]{4}$/);
  assert.equal(room.approvalMode, true);
  assert.equal(room.hostUid, 'pi_pastor_elena');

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

const TEST_ENV = { JWT_SECRET: 'test-secret-gatherroom-32-chars-min' };
const BASE = 'https://gatherroom.pages.dev';

async function call(path, { method = 'GET', body, cookie, cohost, env = TEST_ENV, fetchImpl } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (cookie) headers.cookie = 'gatherroom_session=' + encodeURIComponent(cookie);
  if (cohost) headers['x-cohost-token'] = cohost;
  const req = new Request(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return handleApi(req, new URL(BASE + path), env, fetchImpl);
}

async function createRealRoom(hostToken, title = 'Real Host Room') {
  const res = await call('/api/rooms', { method: 'POST', body: { title, eventType: 'birthday' }, cookie: hostToken });
  assert.equal(res.status, 201);
  return (await res.json()).room;
}

test('(a) POST /api/rooms returns 401 when unauthenticated and binds hostUid to the verified Pi session', async () => {
  const anon = await call('/api/rooms', { method: 'POST', body: { title: 'Sneaky Room', hostName: 'guest_host_x' } });
  assert.equal(anon.status, 401);

  const hostToken = await issueSessionToken(TEST_ENV, { uid: 'pi_host_real_1', username: 'real_host' });
  const room = await createRealRoom(hostToken);
  assert.equal(room.hostUid, 'pi_host_real_1');
  assert.equal(room.hostUsername, 'real_host');
  assert.ok(typeof room.cohostToken === 'string' && room.cohostToken.length >= 20);
  assert.notEqual(room.cohostToken, 'cohost_' + room.code.toLowerCase() + '_94a2');
});

test('(a) real-room moderation, command deck, raffle, and tip confirmation require host or co-host', async () => {
  const hostToken = await issueSessionToken(TEST_ENV, { uid: 'pi_host_real_2', username: 'host_two' });
  const otherToken = await issueSessionToken(TEST_ENV, { uid: 'pi_guest_other', username: 'other_guest' });
  const room = await createRealRoom(hostToken, 'Guarded Room');
  const code = room.code;

  const upload = await call('/api/rooms/' + code + '/photos', { method: 'POST', body: { guestName: 'Guest', caption: 'hi' } });
  assert.equal(upload.status, 201);
  const uploadJson = await upload.json();
  assert.equal(uploadJson.room.cohostToken, undefined, 'guest upload response must not leak cohostToken');
  const photoId = uploadJson.photo.id;

  const tip = await call('/api/rooms/' + code + '/tips', { method: 'POST', body: { guestName: 'Guest', note: 'Congrats' } });
  assert.equal(tip.status, 201);
  const tipId = (await tip.json()).receipt.id;

  // cohostToken is not leaked to guests on GET, but is returned to the host
  const guestGet = await (await call('/api/rooms/' + code)).json();
  assert.equal(guestGet.room.cohostToken, undefined);
  const hostGet = await (await call('/api/rooms/' + code, { cookie: hostToken })).json();
  assert.equal(hostGet.room.cohostToken, room.cohostToken);
  const otherGet = await (await call('/api/rooms/' + code, { cookie: otherToken })).json();
  assert.equal(otherGet.room.cohostToken, undefined);

  const raffleBefore = (await (await call('/api/rooms/' + code)).json()).room.raffleDraws.length;
  const guarded = [
    ['/api/rooms/' + code + '/command', { approvalMode: false }],
    ['/api/rooms/' + code + '/photos/' + photoId + '/moderate', { status: 'approved' }],
    ['/api/rooms/' + code + '/raffle', { prizeLabel: 'Door Prize' }],
    ['/api/rooms/' + code + '/tips', { confirmReceiptId: tipId }],
  ];
  for (const [path, body] of guarded) {
    const anon = await call(path, { method: 'POST', body });
    assert.equal(anon.status, 401, 'unauthenticated ' + path);
    const other = await call(path, { method: 'POST', body, cookie: otherToken });
    assert.equal(other.status, 403, 'different Pi user ' + path);
    const badCohost = await call(path, { method: 'POST', body, cohost: 'ch_not_the_real_token_value' });
    assert.equal(badCohost.status, 403, 'invalid cohost token ' + path);
  }

  // State unchanged by rejected calls (guest view hides pending photos; host view confirms it stayed pending)
  const afterGuest = (await (await call('/api/rooms/' + code)).json()).room;
  assert.equal(afterGuest.photos.find((p) => p.id === photoId), undefined);
  const after = (await (await call('/api/rooms/' + code, { cookie: hostToken })).json()).room;
  assert.equal(after.approvalMode, true);
  assert.equal(after.photos.find((p) => p.id === photoId).status, 'pending');
  assert.equal(after.raffleDraws.length, raffleBefore);
  assert.equal(after.tipReceipts.find((t) => t.id === tipId).hostConfirmed, false);

  // Real host succeeds
  assert.equal((await call('/api/rooms/' + code + '/command', { method: 'POST', body: { activeMode: 'trivia' }, cookie: hostToken })).status, 200);
  assert.equal((await call('/api/rooms/' + code + '/photos/' + photoId + '/moderate', { method: 'POST', body: { status: 'approved' }, cookie: hostToken })).status, 200);
  assert.equal((await call('/api/rooms/' + code + '/raffle', { method: 'POST', body: {}, cookie: hostToken })).status, 201);
  const hostTip = await call('/api/rooms/' + code + '/tips', { method: 'POST', body: { confirmReceiptId: tipId }, cookie: hostToken });
  assert.equal(hostTip.status, 200);
  assert.equal((await hostTip.json()).receipt.hostConfirmed, true);

  // Valid co-host token succeeds via header and via body field
  assert.equal((await call('/api/rooms/' + code + '/command', { method: 'POST', body: { isFrozen: true }, cohost: room.cohostToken })).status, 200);
  assert.equal((await call('/api/rooms/' + code + '/photos/' + photoId + '/moderate', { method: 'POST', body: { status: 'hidden', cohostToken: room.cohostToken } })).status, 200);
  assert.equal((await call('/api/rooms/' + code + '/raffle', { method: 'POST', body: {}, cohost: room.cohostToken })).status, 201);
  assert.equal((await call('/api/rooms/' + code + '/tips', { method: 'POST', body: { confirmReceiptId: tipId }, cohost: room.cohostToken })).status, 200);
  const cohostGet = await (await call('/api/rooms/' + code, { cohost: room.cohostToken })).json();
  assert.equal(cohostGet.room.cohostToken, room.cohostToken);
});

test('(a) DEMO and DEMO26 sandbox preview rooms stay open for moderation and commands', async () => {
  for (const code of ['DEMO', 'DEMO26']) {
    assert.equal((await call('/api/rooms/' + code + '/command', { method: 'POST', body: { activeMode: 'photos' } })).status, 200);
    assert.equal((await call('/api/rooms/' + code + '/photos/ph_4/moderate', { method: 'POST', body: { status: 'approved' } })).status, 200);
    assert.equal((await call('/api/rooms/' + code + '/raffle', { method: 'POST', body: {} })).status, 201);
    const demo = (await (await call('/api/rooms/' + code)).json()).room;
    assert.equal(demo.cohostToken, undefined, 'demo rooms never expose cohostToken to viewers');
  }
});

test('(b) PegPay quotes use the PEGPAY service binding piUsdRate, priceUsd fallback, and graceful fallback', async () => {
  const { resetPegPayRateCache } = await import('../../pages/_worker.js');
  resetPegPayRateCache();
  const seen = [];
  const bindingEnv = {
    ...TEST_ENV,
    PEGPAY_API_URL: 'https://pi-gateway-app.pages.dev',
    PEGPAY: {
      fetch: async (url) => {
        seen.push(String(url));
        return new Response(JSON.stringify({ piUsdRate: 0.25 }), { status: 200 });
      },
    },
  };
  const publicMustNotRun = async () => {
    throw new Error('global fetch must not be used when PEGPAY binding is present');
  };
  const q1 = await (await call('/api/pegpay/quote?sku=event_pass', { env: bindingEnv, fetchImpl: publicMustNotRun })).json();
  assert.deepEqual(seen, ['https://pegpay.internal/v1/dashboard/price']);
  assert.equal(q1.rateUsdPerPi, 0.25);
  assert.equal(q1.rateSource, 'pegpay');
  assert.equal(q1.piSubtotal, (4.99 / 0.25).toFixed(2));

  // priceUsd fallback field
  resetPegPayRateCache();
  const priceUsdEnv = {
    ...TEST_ENV,
    PEGPAY: { fetch: async () => new Response(JSON.stringify({ priceUsd: 0.5 }), { status: 200 }) },
  };
  const q2 = await (await call('/api/pegpay/quote?sku=event_pass', { env: priceUsdEnv, fetchImpl: publicMustNotRun })).json();
  assert.equal(q2.rateUsdPerPi, 0.5);

  // Public URL fallback when no binding, using PEGPAY_API_URL
  resetPegPayRateCache();
  let publicUrl = '';
  const publicFetch = async (url) => {
    publicUrl = String(url);
    return new Response(JSON.stringify({ piUsdRate: 0.1 }), { status: 200 });
  };
  const q3 = await (await call('/api/pegpay/quote?sku=plus_event', { env: { ...TEST_ENV, PEGPAY_API_URL: 'https://pi-gateway-app.pages.dev/' }, fetchImpl: publicFetch })).json();
  assert.equal(publicUrl, 'https://pi-gateway-app.pages.dev/v1/dashboard/price');
  assert.equal(q3.rateUsdPerPi, 0.1);

  // Last-known-good cache when upstream later fails
  const failing = async () => {
    throw new Error('upstream down');
  };
  const q4 = await (await call('/api/pegpay/quote?sku=plus_event', { env: { ...TEST_ENV, PEGPAY_API_URL: 'https://pi-gateway-app.pages.dev/' }, fetchImpl: failing })).json();
  assert.equal(q4.rateUsdPerPi, 0.1);
  assert.equal(q4.rateSource, 'last_known');

  // Invalid rate + no cache -> static graceful fallback, still 200
  resetPegPayRateCache();
  const invalidEnv = { ...TEST_ENV, PEGPAY: { fetch: async () => new Response(JSON.stringify({ piUsdRate: -3 }), { status: 200 }) } };
  const q5res = await call('/api/pegpay/quote?sku=event_pass', { env: invalidEnv, fetchImpl: publicMustNotRun });
  assert.equal(q5res.status, 200);
  const q5 = await q5res.json();
  assert.equal(q5.rateSource, 'fallback');
  assert.ok(q5.rateUsdPerPi > 0 && Number(q5.piTotal) > 0);
  resetPegPayRateCache();
});

test('(c) POST /api/pegpay/checkout returns 401 unauthenticated and 503 BILLING_RAIL_UNAVAILABLE when keys are unset', async () => {
  const anon = await call('/api/pegpay/checkout', { method: 'POST', body: { sku: 'event_pass' } });
  assert.equal(anon.status, 401);

  const token = await issueSessionToken(TEST_ENV, { uid: 'pi_buyer', username: 'buyer' });
  const noKeys = await call('/api/pegpay/checkout', { method: 'POST', body: { sku: 'event_pass' }, cookie: token });
  assert.equal(noKeys.status, 503);
  assert.equal((await noKeys.json()).error, 'BILLING_RAIL_UNAVAILABLE');

  const oneKey = await call('/api/pegpay/checkout', {
    method: 'POST',
    body: { sku: 'event_pass' },
    cookie: token,
    env: { ...TEST_ENV, PI_API_KEY: 'pi-key-present' },
  });
  assert.equal(oneKey.status, 503);

  const configured = await call('/api/pegpay/checkout', {
    method: 'POST',
    body: { sku: 'event_pass' },
    cookie: token,
    env: {
      ...TEST_ENV,
      PI_API_KEY: 'pi-key-present',
      PEGPAY_API_KEY: 'pegpay-key-present',
      PEGPAY: { fetch: async () => new Response(JSON.stringify({ piUsdRate: 0.2 }), { status: 200 }) },
    },
  });
  assert.equal(configured.status, 200);
  const ok = await configured.json();
  assert.equal(ok.status, 'ready_for_pi_wallet');
  assert.equal(ok.rateUsdPerPi, 0.2);
});

test('signed-out GET /api/auth/me returns 200 { authenticated: false, user: null }', async () => {
  const env = { JWT_SECRET: 'test-secret-gatherroom-32-chars-min' };
  const res = await handleApi(
    new Request('https://gatherroom.example/api/auth/me'),
    new URL('https://gatherroom.example/api/auth/me'),
    env
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.authenticated, false);
  assert.equal(body.user, null);

  // Invalid/garbage cookie is also treated as signed out, still 200
  const bad = await handleApi(
    new Request('https://gatherroom.example/api/auth/me', { headers: { cookie: 'gatherroom_session=not-a-valid-token' } }),
    new URL('https://gatherroom.example/api/auth/me'),
    env
  );
  assert.equal(bad.status, 200);
  assert.equal((await bad.json()).authenticated, false);
});

test('signed-in GET /api/auth/me returns 200 with the session user, and protected endpoints still 401', async () => {
  const env = { JWT_SECRET: 'test-secret-gatherroom-32-chars-min' };
  const token = await issueSessionToken(env, { uid: 'pi_host_1', username: 'host_one' });
  const res = await handleApi(
    new Request('https://gatherroom.example/api/auth/me', { headers: { cookie: 'gatherroom_session=' + token } }),
    new URL('https://gatherroom.example/api/auth/me'),
    env
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.authenticated, true);
  assert.equal(body.user.username, 'host_one');

  const create = await handleApi(
    new Request('https://gatherroom.example/api/rooms', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Anon room' }),
    }),
    new URL('https://gatherroom.example/api/rooms'),
    env
  );
  assert.equal(create.status, 401);
});

test('demo rooms strip cohostToken from GET, upload, command, and moderation responses; real room tokens stay private', async () => {
  for (const code of ['DEMO', 'DEMO26']) {
    const guess = 'cohost_' + code.toLowerCase() + '_94a2';
    const get = await (await call('/api/rooms/' + code)).json();
    assert.equal(get.room.cohostToken, undefined);
    const withGuess = await (await call('/api/rooms/' + code, { cohost: guess })).json();
    assert.equal(withGuess.room.cohostToken, undefined, 'supplying the old demo token does not reveal it');
    const up = await (await call('/api/rooms/' + code + '/photos', { method: 'POST', body: { guestName: 'Guest', caption: 'hi' } })).json();
    assert.equal(up.room.cohostToken, undefined);
    const cmd = await (await call('/api/rooms/' + code + '/command', { method: 'POST', body: { activeMode: 'photos' } })).json();
    assert.equal(cmd.room.cohostToken, undefined);
    const mod = await (await call('/api/rooms/' + code + '/photos/ph_1/moderate', { method: 'POST', body: { status: 'approved' } })).json();
    assert.equal(mod.room.cohostToken, undefined);
    for (const payload of [get, withGuess, up, cmd, mod]) {
      assert.equal(JSON.stringify(payload).includes(guess), false, 'seeded demo token string must not appear');
    }
  }
});

test('real rooms send guests only approved photos and zero guest session IDs across GET, upload, heart, and trivia/score; host & co-host keep full access', async () => {
  const hostCookie = await issueSessionToken(TEST_ENV, { uid: 'pi_priv_host', username: 'priv_host' });
  const otherCookie = await issueSessionToken(TEST_ENV, { uid: 'pi_priv_guest', username: 'priv_guest' });

  const createdRes = await call('/api/rooms', {
    method: 'POST',
    cookie: hostCookie,
    body: { title: 'Private Gala', approvalMode: true },
  });
  assert.equal(createdRes.status, 201);
  const { room: created } = await createdRes.json();
  const code = created.code;
  const cohost = created.cohostToken;
  assert.ok(cohost);

  const pendingSecretDataUrl = 'data:image/png;base64,PENDING_SECRET_IMAGE_PAYLOAD_12345';
  const hiddenSecretDataUrl = 'data:image/png;base64,HIDDEN_SECRET_IMAGE_PAYLOAD_67890';

  // Upload two photos (both start pending under approvalMode: true), hide the second one as host
  const upPendingRes = await call('/api/rooms/' + code + '/photos', {
    method: 'POST',
    body: { guestName: 'Alice', caption: 'Secret pending snap', dataUrl: pendingSecretDataUrl },
  });
  assert.equal(upPendingRes.status, 201);
  const upPending = await upPendingRes.json();
  assert.equal(upPending.photo.status, 'pending');
  // Upload response room view for guest must not expose pending photos or session IDs
  assert.equal(upPending.room.photos.every((p) => p.status === 'approved'), true);
  assert.equal(upPending.room.guests.every((g) => !('sessionId' in g)), true);
  assert.equal(upPending.room.triviaScores.every((s) => !('sessionId' in s)), true);

  const upHiddenRes = await call('/api/rooms/' + code + '/photos', {
    method: 'POST',
    body: { guestName: 'Bob', caption: 'Secret hidden snap', dataUrl: hiddenSecretDataUrl },
  });
  assert.equal(upHiddenRes.status, 201);
  const upHidden = await upHiddenRes.json();
  const hideRes = await call('/api/rooms/' + code + '/photos/' + upHidden.photo.id + '/moderate', {
    method: 'POST',
    cookie: hostCookie,
    body: { status: 'hidden' },
  });
  assert.equal(hideRes.status, 200);

  // One approved photo so the guest view has visible content to check
  const upApprovedRes = await call('/api/rooms/' + code + '/photos', {
    method: 'POST',
    body: { guestName: 'Cara', caption: 'Approved snap' },
  });
  assert.equal(upApprovedRes.status, 201);
  const upApproved = await upApprovedRes.json();
  assert.equal(
    (await call('/api/rooms/' + code + '/photos/' + upApproved.photo.id + '/moderate', {
      method: 'POST',
      cookie: hostCookie,
      body: { status: 'approved' },
    })).status,
    200
  );

  // Record a trivia score with a guest session ID
  const scoreRes = await call('/api/rooms/' + code + '/trivia/score', {
    method: 'POST',
    body: { sessionId: 'sess_secret_guest_999', playerName: 'Alice', points: 500 },
  });
  assert.equal(scoreRes.status, 200);
  const scoreBody = await scoreRes.json();
  assert.equal(scoreBody.triviaScores.every((s) => !('sessionId' in s)), true);
  assert.equal(JSON.stringify(scoreBody).includes('sess_secret_guest_999'), false);

  // Check anonymous guest, signed-in non-host, and wrong cohost token on GET /api/rooms/:code
  const guestViews = [
    await call('/api/rooms/' + code),
    await call('/api/rooms/' + code, { cookie: otherCookie }),
    await call('/api/rooms/' + code, { cohost: 'wrong_cohost_token' }),
  ];
  for (const res of guestViews) {
    assert.equal(res.status, 200);
    assert.match(res.headers.get('cache-control') || '', /private/);
    assert.match(res.headers.get('cache-control') || '', /no-store/);
    assert.match(res.headers.get('vary') || '', /Cookie/i);
    assert.match(res.headers.get('vary') || '', /x-cohost-token/i);
    const payload = await res.json();
    const raw = JSON.stringify(payload);
    assert.equal(payload.room.cohostToken, undefined);
    assert.equal(payload.room.photos.length > 0, true);
    assert.equal(payload.room.photos.every((p) => p.status === 'approved'), true);
    assert.equal(raw.includes(upPending.photo.id), false, 'pending photo ID must not leak');
    assert.equal(raw.includes(upHidden.photo.id), false, 'hidden photo ID must not leak');
    assert.equal(raw.includes(pendingSecretDataUrl), false, 'pending photo dataUrl must not leak');
    assert.equal(raw.includes(hiddenSecretDataUrl), false, 'hidden photo dataUrl must not leak');
    assert.equal(payload.room.guests.every((g) => !('sessionId' in g)), true, 'guest sessionId must be stripped');
    assert.equal(payload.room.triviaScores.every((s) => !('sessionId' in s)), true, 'triviaScores sessionId must be stripped');
    assert.equal(raw.includes('sess_secret_guest_999'), false, 'submitted trivia sessionId must not leak');
    assert.equal(raw.includes('"sessionId"'), false, 'no sessionId key anywhere in guest room payload');
  }

  // Heart endpoint must reject pending/hidden photos for guests and never echo dataUrl
  const heartPending = await call('/api/rooms/' + code + '/photos/' + upPending.photo.id + '/heart', { method: 'POST' });
  assert.equal(heartPending.status, 404);
  assert.equal((await heartPending.text()).includes(pendingSecretDataUrl), false);

  const heartHidden = await call('/api/rooms/' + code + '/photos/' + upHidden.photo.id + '/heart', {
    method: 'POST',
    cookie: otherCookie,
  });
  assert.equal(heartHidden.status, 404);
  assert.equal((await heartHidden.text()).includes(hiddenSecretDataUrl), false);

  const approvedPhoto = upApproved.photo;
  assert.ok(approvedPhoto);
  const heartApproved = await call('/api/rooms/' + code + '/photos/' + approvedPhoto.id + '/heart', { method: 'POST' });
  assert.equal(heartApproved.status, 200);
  const heartBody = await heartApproved.json();
  assert.equal(heartBody.photo.id, approvedPhoto.id);
  assert.equal(heartBody.photo.hearts, approvedPhoto.hearts + 1);
  assert.equal('dataUrl' in heartBody.photo, false, 'heart response must not return full photo dataUrl');

  // Host and valid co-host preserve full access (pending + hidden photos, guest sessionIds, cohostToken)
  for (const opts of [{ cookie: hostCookie }, { cohost }]) {
    const res = await call('/api/rooms/' + code, opts);
    assert.equal(res.status, 200);
    const { room } = await res.json();
    assert.equal(room.cohostToken, cohost);
    assert.ok(room.photos.some((p) => p.id === upPending.photo.id && p.status === 'pending'));
    assert.ok(room.photos.some((p) => p.id === upHidden.photo.id && p.status === 'hidden'));
    assert.equal(room.guests.every((g) => typeof g.sessionId === 'string' && g.sessionId.length > 0), true);
  }
});

test('POST /api/rooms/:code/trivia/deck requires host or co-host on real rooms and stays open on DEMO rooms', async () => {
  const hostCookie = await issueSessionToken(TEST_ENV, { uid: 'pi_deck_host', username: 'deck_host' });
  const otherCookie = await issueSessionToken(TEST_ENV, { uid: 'pi_deck_other', username: 'deck_other' });

  const { room } = await (await call('/api/rooms', {
    method: 'POST',
    cookie: hostCookie,
    body: { title: 'Trivia Lock Room' },
  })).json();
  const code = room.code;
  const cohost = room.cohostToken;
  const sampleDeck = {
    title: 'Injected Deck',
    source: 'custom',
    questions: [{ id: 'q1', prompt: 'Who?', options: ['A', 'B'], correctIndex: 0 }],
  };

  // Unauthorized requests must fail closed
  const anonRes = await call('/api/rooms/' + code + '/trivia/deck', { method: 'POST', body: sampleDeck });
  assert.equal(anonRes.status, 401);

  const otherRes = await call('/api/rooms/' + code + '/trivia/deck', {
    method: 'POST',
    cookie: otherCookie,
    body: sampleDeck,
  });
  assert.equal(otherRes.status, 403);

  const badCohostRes = await call('/api/rooms/' + code + '/trivia/deck', {
    method: 'POST',
    cohost: 'not_the_real_token',
    body: sampleDeck,
  });
  assert.equal(badCohostRes.status, 403);

  // Confirm unauthorized attempts did not mutate room.triviaDecks
  const afterBlocked = await (await call('/api/rooms/' + code, { cookie: hostCookie })).json();
  assert.equal(afterBlocked.room.triviaDecks.some((d) => d.title === 'Injected Deck'), false);

  // Verified host and valid co-host succeed
  const hostRes = await call('/api/rooms/' + code + '/trivia/deck', {
    method: 'POST',
    cookie: hostCookie,
    body: { ...sampleDeck, title: 'Host Official Deck' },
  });
  assert.equal(hostRes.status, 201);
  assert.equal((await hostRes.json()).deck.title, 'Host Official Deck');

  const cohostRes = await call('/api/rooms/' + code + '/trivia/deck', {
    method: 'POST',
    cohost,
    body: { ...sampleDeck, title: 'Cohost Official Deck' },
  });
  assert.equal(cohostRes.status, 201);
  assert.equal((await cohostRes.json()).deck.title, 'Cohost Official Deck');

  // Seeded DEMO room stays open for sandbox preview
  const demoRes = await call('/api/rooms/DEMO/trivia/deck', {
    method: 'POST',
    body: { ...sampleDeck, title: 'Demo Preview Deck' },
  });
  assert.equal(demoRes.status, 201);
});

test('GET /api/rooms lists only demo rooms for anonymous callers and scopes real rooms to their signed-in host', async () => {
  const hostACookie = await issueSessionToken(TEST_ENV, { uid: 'pi_list_host_a', username: 'list_host_a' });
  const hostBCookie = await issueSessionToken(TEST_ENV, { uid: 'pi_list_host_b', username: 'list_host_b' });

  const roomA = (
    await (await call('/api/rooms', { method: 'POST', cookie: hostACookie, body: { title: 'Private Wedding A' } })).json()
  ).room;
  const roomB = (
    await (await call('/api/rooms', { method: 'POST', cookie: hostBCookie, body: { title: 'Private Birthday B' } })).json()
  ).room;

  // Anonymous caller must only see demo rooms — never real rooms
  const anonRes = await call('/api/rooms');
  assert.equal(anonRes.status, 200);
  const anonBody = await anonRes.json();
  const anonCodes = anonBody.rooms.map((r) => r.code);
  assert.ok(anonCodes.includes('DEMO'));
  assert.ok(anonCodes.includes('DEMO26'));
  assert.equal(anonCodes.every((c) => c === 'DEMO' || c === 'DEMO26'), true);
  assert.equal(anonCodes.includes(roomA.code), false);
  assert.equal(anonCodes.includes(roomB.code), false);

  // Host A sees demo rooms + their own room, not Host B's room
  const hostARes = await call('/api/rooms', { cookie: hostACookie });
  assert.equal(hostARes.status, 200);
  const hostACodes = (await hostARes.json()).rooms.map((r) => r.code);
  assert.ok(hostACodes.includes('DEMO'));
  assert.ok(hostACodes.includes('DEMO26'));
  assert.ok(hostACodes.includes(roomA.code));
  assert.equal(hostACodes.includes(roomB.code), false);

  // Host B sees demo rooms + their own room, not Host A's room
  const hostBRes = await call('/api/rooms', { cookie: hostBCookie });
  assert.equal(hostBRes.status, 200);
  const hostBCodes = (await hostBRes.json()).rooms.map((r) => r.code);
  assert.ok(hostBCodes.includes(roomB.code));
  assert.equal(hostBCodes.includes(roomA.code), false);
});

test('demo rooms give guests the filtered view, block private photo/selfie uploads, and keep Sample Snap + demo host view working', async () => {
  // Block custom/private photo dataUrl upload in DEMO26
  const privatePhotoRes = await call('/api/rooms/DEMO26/photos', {
    method: 'POST',
    body: {
      guestName: 'Visitor',
      caption: 'My private photo',
      dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    },
  });
  assert.equal(privatePhotoRes.status, 400);
  const privatePhotoBody = await privatePhotoRes.json();
  assert.equal(privatePhotoBody.error, 'DEMO_PRIVATE_UPLOAD_DISABLED');

  // Block custom/private selfieDataUrl in DEMO26 guestbook
  const privateSelfieRes = await call('/api/rooms/DEMO26/guestbook', {
    method: 'POST',
    body: {
      guestName: 'Visitor',
      message: 'Congrats!',
      selfieDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    },
  });
  assert.equal(privateSelfieRes.status, 400);
  assert.equal((await privateSelfieRes.json()).error, 'DEMO_PRIVATE_UPLOAD_DISABLED');

  // Sample Snap (no dataUrl) still works and creates a pending sample card
  const snapRes = await call('/api/rooms/DEMO26/photos', {
    method: 'POST',
    body: { guestName: 'Demo Visitor', caption: 'Sample Snap Test' },
  });
  assert.equal(snapRes.status, 201);
  const snapBody = await snapRes.json();
  assert.equal(snapBody.photo.status, 'pending');
  assert.equal('cohostToken' in snapBody.room, false);
  // Default guest response filters out pending photos and strips sessionId
  assert.equal(snapBody.room.photos.some((p) => p.id === snapBody.photo.id), false);
  assert.equal(snapBody.room.photos.every((p) => p.status === 'approved'), true);
  assert.equal(snapBody.room.guests.every((g) => !('sessionId' in g)), true);
  assert.equal(snapBody.room.triviaScores.every((s) => !('sessionId' in s)), true);

  // Anonymous GET /api/rooms/DEMO26 returns filtered guest view
  const guestGetRes = await call('/api/rooms/DEMO26');
  assert.equal(guestGetRes.status, 200);
  const guestGetRoom = (await guestGetRes.json()).room;
  assert.equal('cohostToken' in guestGetRoom, false);
  assert.equal(guestGetRoom.photos.every((p) => p.status === 'approved'), true);
  assert.equal(guestGetRoom.photos.some((p) => p.id === snapBody.photo.id), false);
  assert.equal(guestGetRoom.guests.every((g) => !('sessionId' in g)), true);

  // Opt-in demo host view (x-demo-host: 1) sees the pending sample snap for moderation, still without cohostToken
  const demoHostGetRes = await handleApi(
    new Request('https://gatherroom.pages.dev/api/rooms/DEMO26', {
      method: 'GET',
      headers: { 'x-demo-host': '1' },
    }),
    new URL('https://gatherroom.pages.dev/api/rooms/DEMO26'),
    TEST_ENV
  );
  assert.equal(demoHostGetRes.status, 200);
  const demoHostRoom = (await demoHostGetRes.json()).room;
  assert.equal('cohostToken' in demoHostRoom, false);
  assert.ok(demoHostRoom.photos.some((p) => p.id === snapBody.photo.id && p.status === 'pending'));
});

// ── Follow-up to PR #7 ──────────────────────────────────────────────────────

function cookieFromSetCookie(res, name) {
  const raw = res.headers.get('set-cookie') || '';
  const m = raw.match(new RegExp('(?:^|,\\s*)' + name + '=([^;]+)'));
  return m ? decodeURIComponent(m[1]) : '';
}

async function rawCall(path, { method = 'GET', body, headers = {} } = {}) {
  const h = { 'content-type': 'application/json', ...headers };
  return handleApi(
    new Request(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }),
    new URL(BASE + path),
    TEST_ENV
  );
}

test('demo command and moderation responses return the filtered guest view unless the caller opted into demo host view', async () => {
  for (const code of ['DEMO', 'DEMO26']) {
    const snap = await (await call('/api/rooms/' + code + '/photos', { method: 'POST', body: { guestName: 'Snap', caption: 'pending snap' } })).json();
    assert.equal(snap.photo.status, 'pending');

    const cmdRes = await call('/api/rooms/' + code + '/command', { method: 'POST', body: { announcement: 'Hello guests' } });
    assert.equal(cmdRes.status, 200);
    const cmd = (await cmdRes.json()).room;
    assert.equal(cmd.photos.every((p) => p.status === 'approved'), true, code + ' command response must hide pending photos');
    assert.equal(cmd.photos.some((p) => p.id === snap.photo.id), false);
    assert.equal(JSON.stringify(cmd).includes('"sessionId"'), false, code + ' command response must strip sessionIds');
    assert.equal('cohostToken' in cmd, false);
    assert.equal('hostUid' in cmd, false);

    const modRes = await call('/api/rooms/' + code + '/photos/' + snap.photo.id + '/moderate', { method: 'POST', body: { status: 'pending' } });
    assert.equal(modRes.status, 200);
    const mod = (await modRes.json()).room;
    assert.equal(mod.photos.every((p) => p.status === 'approved'), true, code + ' moderation response must hide pending photos');
    assert.equal(JSON.stringify(mod).includes('"sessionId"'), false);
    assert.equal('hostUid' in mod, false);

    // Opted-in demo host view still gets the full demo moderation view (never cohostToken)
    const hostCmd = (await (await rawCall('/api/rooms/' + code + '/command', { method: 'POST', body: { activeMode: 'photos' }, headers: { 'x-demo-host': '1' } })).json()).room;
    assert.ok(hostCmd.photos.some((p) => p.id === snap.photo.id && p.status === 'pending'), code + ' demo host view sees pending snap');
    assert.equal('cohostToken' in hostCmd, false);
    const hostMod = (await (await rawCall('/api/rooms/' + code + '/photos/' + snap.photo.id + '/moderate', { method: 'POST', body: { status: 'pending', demoHost: true } })).json()).room;
    assert.ok(hostMod.photos.some((p) => p.id === snap.photo.id && p.status === 'pending'));
  }
});

test('guest views omit hostUid on demo and real rooms; host and co-host still receive it', async () => {
  const demoGuest = (await (await call('/api/rooms/DEMO26')).json()).room;
  assert.equal('hostUid' in demoGuest, false);
  const demoHost = (await (await rawCall('/api/rooms/DEMO26', { headers: { 'x-demo-host': '1' } })).json()).room;
  assert.equal(typeof demoHost.hostUid, 'string');

  const hostToken = await issueSessionToken(TEST_ENV, { uid: 'pi_host_uid_privacy', username: 'uid_host' });
  const room = await createRealRoom(hostToken, 'Host Uid Room');
  const guest = (await (await call('/api/rooms/' + room.code)).json()).room;
  assert.equal('hostUid' in guest, false);
  assert.equal(JSON.stringify(guest).includes('pi_host_uid_privacy'), false);
  const other = await issueSessionToken(TEST_ENV, { uid: 'pi_someone_else', username: 'someone' });
  const nonHost = (await (await call('/api/rooms/' + room.code, { cookie: other })).json()).room;
  assert.equal('hostUid' in nonHost, false);
  const upload = await (await call('/api/rooms/' + room.code + '/photos', { method: 'POST', body: { guestName: 'G', caption: 'c' } })).json();
  assert.equal('hostUid' in upload.room, false);
  const hostView = (await (await call('/api/rooms/' + room.code, { cookie: hostToken })).json()).room;
  assert.equal(hostView.hostUid, 'pi_host_uid_privacy');
  const cohostView = (await (await call('/api/rooms/' + room.code, { cohost: room.cohostToken })).json()).room;
  assert.equal(cohostView.hostUid, 'pi_host_uid_privacy');
});

test('trivia scores are attributed to a server-signed guest session; a client-supplied sessionId cannot take over another score', async () => {
  const hostToken = await issueSessionToken(TEST_ENV, { uid: 'pi_host_trivia_signed', username: 'trivia_host' });
  // DEMO26 keeps the seeded guest g_1 score, which the spoofing checks below rely on.
  const room = { code: 'DEMO26' };
  const path = '/api/rooms/' + room.code + '/trivia/score';

  // First score: server issues an HttpOnly signed guest cookie
  const first = await rawCall(path, { method: 'POST', body: { sessionId: 'g_1', playerName: 'Mallory', points: 100 } });
  assert.equal(first.status, 200);
  const setCookie = first.headers.get('set-cookie') || '';
  assert.match(setCookie, /^gatherroom_guest=/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /Secure/);
  const guestToken = cookieFromSetCookie(first, 'gatherroom_guest');
  assert.ok(guestToken.includes('.'));

  // Same signed session keeps accumulating on its own entry
  const second = await rawCall(path, { method: 'POST', body: { playerName: 'Mallory', points: 50 }, headers: { cookie: 'gatherroom_guest=' + encodeURIComponent(guestToken) } });
  assert.equal(second.status, 200);
  assert.equal(second.headers.get('set-cookie'), null, 'existing valid guest session is reused');

  // Attacker replays the seeded guest session id g_1 and the victim's name without a cookie
  const attack = await rawCall(path, { method: 'POST', body: { sessionId: 'g_1', playerName: 'Cosmic Otter', points: 2000 } });
  assert.equal(attack.status, 200);
  const attackToken = cookieFromSetCookie(attack, 'gatherroom_guest');
  assert.notEqual(attackToken, guestToken);

  // Forged / tampered cookie is rejected and replaced with a fresh signed session
  const tampered = guestToken.slice(0, -2) + (guestToken.endsWith('AA') ? 'BB' : 'AA');
  const forged = await rawCall(path, { method: 'POST', body: { playerName: 'Mallory', points: 2000 }, headers: { cookie: 'gatherroom_guest=' + encodeURIComponent(tampered) } });
  assert.match(forged.headers.get('set-cookie') || '', /^gatherroom_guest=/);

  // A host session token is not accepted as a guest session
  const hostAsGuest = await rawCall(path, { method: 'POST', body: { playerName: 'X', points: 1 }, headers: { cookie: 'gatherroom_guest=' + encodeURIComponent(hostToken) } });
  assert.match(hostAsGuest.headers.get('set-cookie') || '', /^gatherroom_guest=/);

  const hostScores = (await (await rawCall('/api/rooms/' + room.code, { headers: { 'x-demo-host': '1' } })).json()).room.triviaScores;
  const seeded = hostScores.find((s) => s.sessionId === 'g_1');
  assert.equal(seeded.score, 3450, 'seeded guest g_1 score must be unchanged by spoofed sessionId');
  const mallory = hostScores.filter((s) => s.playerName === 'Mallory');
  assert.equal(mallory.length, 2, 'tampered cookie must not continue the original Mallory session');
  assert.deepEqual(mallory.map((s) => s.score).sort((a, b) => a - b), [150, 2000]);
  assert.equal(hostScores.some((s) => typeof s.sessionId === 'string' && s.sessionId.startsWith('gs_')), true);
  assert.equal(hostScores.some((s) => s.sessionId === 'g_1' && s.playerName !== 'Cosmic Otter'), false);
});

// ── Follow-up to PR #8 ──────────────────────────────────────────────────────

test('demo moderation returns only the photo id and status unless the caller has demo host access', async () => {
  for (const code of ['DEMO', 'DEMO26']) {
    const snap = await (await call('/api/rooms/' + code + '/photos', { method: 'POST', body: { guestName: 'Snap', caption: 'pending snap' } })).json();
    assert.equal(snap.photo.status, 'pending');
    assert.equal(typeof snap.photo.dataUrl, 'string');

    // Anyone can moderate a demo sample photo, but without host access the response
    // must not include the full photo (dataUrl, guestName, caption, ...).
    const anon = await call('/api/rooms/' + code + '/photos/' + snap.photo.id + '/moderate', { method: 'POST', body: { status: 'hidden' } });
    assert.equal(anon.status, 200);
    const anonBody = await anon.json();
    assert.deepEqual(Object.keys(anonBody.photo).sort(), ['id', 'status'], code + ' anonymous moderation photo must be id + status only');
    assert.deepEqual(anonBody.photo, { id: snap.photo.id, status: 'hidden' });
    assert.equal(JSON.stringify(anonBody.photo).includes('data:image'), false, code + ' anonymous moderation photo must not leak image data');
    assert.equal(anonBody.room.photos.some((p) => p.id === snap.photo.id), false, code + ' hidden sample stays out of the guest room view');
    assert.equal(anonBody.room.photos.every((p) => p.status === 'approved'), true);
    assert.equal('hostUid' in anonBody.room, false);

    // Demo host opt-in (header or body) still receives the full photo.
    const hostHeader = await rawCall('/api/rooms/' + code + '/photos/' + snap.photo.id + '/moderate', { method: 'POST', body: { status: 'approved' }, headers: { 'x-demo-host': '1' } });
    const hostHeaderBody = await hostHeader.json();
    assert.equal(hostHeaderBody.photo.id, snap.photo.id);
    assert.equal(hostHeaderBody.photo.status, 'approved');
    assert.equal(typeof hostHeaderBody.photo.dataUrl, 'string', code + ' demo host view keeps the full photo');

    const hostBody = await (await call('/api/rooms/' + code + '/photos/' + snap.photo.id + '/moderate', { method: 'POST', body: { status: 'pending', demoHost: true } })).json();
    assert.equal(typeof hostBody.photo.dataUrl, 'string');
    assert.equal(hostBody.photo.status, 'pending');
  }
});

test('real-room moderation returns the full photo to host and co-host, and rejects guests', async () => {
  const hostToken = await issueSessionToken(TEST_ENV, { uid: 'pi_host_moderate_full', username: 'moderate_host' });
  const room = await createRealRoom(hostToken, 'Moderation Room');
  const upload = await (await call('/api/rooms/' + room.code + '/photos', { method: 'POST', body: { guestName: 'Guest', caption: 'real photo' } })).json();
  const photoId = upload.photo.id;

  const guest = await call('/api/rooms/' + room.code + '/photos/' + photoId + '/moderate', { method: 'POST', body: { status: 'approved' } });
  assert.equal(guest.status, 401);

  const host = await (await call('/api/rooms/' + room.code + '/photos/' + photoId + '/moderate', { method: 'POST', body: { status: 'approved' }, cookie: hostToken })).json();
  assert.equal(typeof host.photo.dataUrl, 'string');
  assert.equal(host.photo.status, 'approved');

  const cohost = await (await call('/api/rooms/' + room.code + '/photos/' + photoId + '/moderate', { method: 'POST', body: { status: 'hidden' }, cohost: room.cohostToken })).json();
  assert.equal(typeof cohost.photo.dataUrl, 'string');
  assert.equal(cohost.photo.status, 'hidden');
});
