import test from 'node:test';
import assert from 'node:assert/strict';
import { handleApi, issueSessionToken } from '../../pages/_worker.js';

const BASE = 'https://gatherroom.pages.dev';
const ENV = { JWT_SECRET: 'test-secret-gatherroom-32-chars-min' };

async function call(path, { method = 'GET', body, cookie, cohost } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (cookie) headers.cookie = 'gatherroom_session=' + encodeURIComponent(cookie);
  if (cohost) headers['x-cohost-token'] = cohost;
  return handleApi(
    new Request(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }),
    new URL(BASE + path),
    ENV
  );
}

async function setup() {
  const host = await issueSessionToken(ENV, { uid: 'pi_r2_host_' + crypto.randomUUID(), username: 'r2_host' });
  const other = await issueSessionToken(ENV, { uid: 'pi_r2_other_' + crypto.randomUUID(), username: 'r2_other' });
  const res = await call('/api/rooms', { method: 'POST', cookie: host, body: { title: 'Scavenger test room' } });
  assert.equal(res.status, 201);
  const { room } = await res.json();
  return { host, other, room, path: '/api/rooms/' + room.code + '/scavenger' };
}

test('scavenger endpoint rejects anonymous callers with 401 and other users with 403', async () => {
  const { host, other, room, path } = await setup();
  for (const body of [{ mode: 'starter' }, { mode: 'custom', challenges: [{ title: 'Find a hat', points: 50 }] }]) {
    assert.equal((await call(path, { method: 'POST', body })).status, 401);
    assert.equal((await call(path, { method: 'POST', body, cookie: other })).status, 403);
    assert.equal((await call(path, { method: 'POST', body, cohost: 'not-a-valid-cohost' })).status, 403);
  }
  const saved = (await (await call('/api/rooms/' + room.code, { cookie: host })).json()).room;
  assert.deepEqual(saved.scavengerChallenges, []);
});

test('host and co-host can add starter and custom scavenger challenges to an existing room', async () => {
  const { host, room, path } = await setup();
  assert.deepEqual(room.scavengerChallenges, []);

  const starter = await call(path, { method: 'POST', cookie: host, body: { mode: 'starter' } });
  assert.equal(starter.status, 201);
  const first = (await starter.json()).scavengerChallenges;
  assert.equal(first.length, 3);
  for (const ch of first) assert.match(ch.title, /^Starter challenge:/);

  const repeat = await call(path, { method: 'POST', cookie: host, body: { mode: 'starter' } });
  assert.equal((await repeat.json()).scavengerChallenges.length, 3);

  const custom = await call(path, {
    method: 'POST',
    cohost: room.cohostToken,
    body: { mode: 'custom', challenges: [{ title: '  ' + 'A'.repeat(120) + '  ', points: 1000 }, { title: 'Default points' }] },
  });
  assert.equal(custom.status, 201);
  const list = (await custom.json()).scavengerChallenges;
  assert.equal(list.length, 5);
  assert.equal(list[3].title, 'A'.repeat(120));
  assert.equal(list[3].points, 1000);
  assert.equal(list[4].points, 100);

  const guest = (await (await call('/api/rooms/' + room.code)).json()).room;
  assert.deepEqual(guest.scavengerChallenges, list);
  assert.equal(guest.cohostToken, undefined);
});

test('scavenger endpoint validates input and caps the number of challenges', async () => {
  const { host, room, path } = await setup();
  const bad = [
    [],
    null,
    {},
    { mode: 'unknown' },
    { mode: 'starter', challenges: [{ title: 'Mixed' }] },
    { mode: 'custom', challenges: [] },
    { mode: 'custom', challenges: 'text' },
    { mode: 'custom', challenges: [null] },
    { mode: 'custom', challenges: [{ title: 42 }] },
    { mode: 'custom', challenges: [{ title: '   ' }] },
    { mode: 'custom', challenges: [{ title: 'A'.repeat(121) }] },
    { mode: 'custom', challenges: [{ title: 'Line\nbreak' }] },
    { mode: 'custom', challenges: [{ title: 'Zero', points: 0 }] },
    { mode: 'custom', challenges: [{ title: 'Too many', points: 1001 }] },
    { mode: 'custom', challenges: [{ title: 'Fraction', points: 1.5 }] },
    { mode: 'custom', challenges: [{ title: 'String points', points: '100' }] },
    { mode: 'custom', challenges: [{ title: 'Valid first' }, { title: '' }] },
    { mode: 'custom', challenges: Array.from({ length: 11 }, () => ({ title: 'Too many at once' })) },
  ];
  for (const body of bad) {
    const res = await call(path, { method: 'POST', cookie: host, body });
    assert.equal(res.status, 400, JSON.stringify(body));
  }
  assert.deepEqual((await (await call('/api/rooms/' + room.code, { cookie: host })).json()).room.scavengerChallenges, []);

  for (let i = 0; i < 3; i++) {
    const res = await call(path, {
      method: 'POST',
      cookie: host,
      body: { mode: 'custom', challenges: Array.from({ length: 10 }, (_, j) => ({ title: 'Challenge ' + i + '-' + j })) },
    });
    assert.equal(res.status, 201);
  }
  const over = await call(path, { method: 'POST', cookie: host, body: { mode: 'starter' } });
  assert.equal(over.status, 409);
  assert.equal((await (await call('/api/rooms/' + room.code, { cookie: host })).json()).room.scavengerChallenges.length, 30);
});
