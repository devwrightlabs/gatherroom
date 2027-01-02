import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { handleApi, issueSessionToken } from '../../pages/_worker.js';

const BASE = 'http://127.0.0.1';
const STARTERS = [
  { id: 'sc_starter_1', title: 'Starter challenge: Snap a selfie with the hosts', points: 150 },
  { id: 'sc_starter_2', title: 'Starter challenge: Capture the best dance move', points: 200 },
  { id: 'sc_starter_3', title: 'Starter challenge: Group cheers with another table', points: 100 },
];

function memoryD1(t) {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(new URL('../../migrations/0002_room_states.sql', import.meta.url), 'utf8'));
  t.after(() => sqlite.close());
  return {
    prepare(sql) {
      const stmt = sqlite.prepare(sql);
      const bind = (...args) => ({
        first: async () => stmt.get(...args) ?? null,
        all: async () => ({ results: stmt.all(...args) }),
        run: async () => {
          const res = stmt.run(...args);
          return { success: true, meta: { changes: Number(res.changes) } };
        },
        bind,
      });
      return bind();
    },
  };
}

async function setup(env = { JWT_SECRET: 'test-secret-gatherroom-32-chars-min' }) {
  const host = await issueSessionToken(env, { uid: 'pi_dup_' + crypto.randomUUID(), username: 'dup_host' });
  async function call(path, body) {
    return handleApi(
      new Request(BASE + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { 'content-type': 'application/json', cookie: 'gatherroom_session=' + encodeURIComponent(host) },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      new URL(BASE + path),
      env
    );
  }
  const created = await call('/api/rooms', { title: 'Duplicate scavenger test' });
  assert.equal(created.status, 201);
  const { room } = await created.json();
  async function createRoom() {
    const res = await call('/api/rooms', { title: 'Another scavenger test' });
    assert.equal(res.status, 201);
    return (await res.json()).room;
  }
  const custom = (...titles) => call('/api/rooms/' + room.code + '/scavenger', {
    mode: 'custom',
    challenges: titles.map((title) => ({ title })),
  });
  const starter = () => call('/api/rooms/' + room.code + '/scavenger', { mode: 'starter' });
  const saved = async () => (await (await call('/api/rooms/' + room.code)).json()).room.scavengerChallenges;
  return { call, room, createRoom, custom, starter, saved };
}

async function assertDuplicate(res) {
  assert.equal(res.status, 409);
  assert.deepEqual(await res.json(), {
    error: 'SCAVENGER_DUPLICATE',
    message: 'This challenge is already in the scavenger hunt. Enter a different challenge.',
  });
}

test('custom scavenger challenges reject normalized duplicates of existing challenges', async () => {
  const s = await setup();
  assert.equal((await s.custom('Find a blue hat')).status, 201);
  const before = await s.saved();

  for (const title of [
    'Find a blue hat',
    '  find A   BLUE hat  ',
    'FIND\u00a0A\u2003BLUE HAT',
  ]) {
    await assertDuplicate(await s.custom(title));
    await assertDuplicate(await s.custom('Take a group photo', title));
  }
  assert.deepEqual(await s.saved(), before);

  const distinct = await s.custom('Find a red hat');
  assert.equal(distinct.status, 201);
  assert.equal((await s.saved()).length, 2);

  const other = await s.createRoom();
  const elsewhere = await s.call('/api/rooms/' + other.code + '/scavenger', {
    mode: 'custom',
    challenges: [{ title: 'Find a blue hat' }],
  });
  assert.equal(elsewhere.status, 201);
});

test('duplicate scavenger challenges within one request reject the whole request', async () => {
  const s = await setup();
  await assertDuplicate(await s.custom('Find a hat', 'Dance together', '  FIND   a HAT '));
  assert.deepEqual(await s.saved(), []);

  assert.equal((await s.custom('Straße photo', 'Σκέψου')).status, 201);
  await assertDuplicate(await s.custom('STRASSE PHOTO'));
});

test('custom scavenger challenges cannot duplicate starter challenges', async () => {
  const s = await setup();
  assert.equal((await s.starter()).status, 201);
  const before = await s.saved();
  await assertDuplicate(await s.custom('  ' + STARTERS[0].title.toUpperCase().replaceAll(' ', '   ') + ' '));
  assert.deepEqual(await s.saved(), before);
});

test('duplicate scavenger challenge is reported as a duplicate even when the room is full', async () => {
  const s = await setup();
  for (let i = 0; i < 3; i++) {
    assert.equal((await s.custom(...Array.from({ length: 10 }, (_, j) => 'Challenge ' + i + '-' + j))).status, 201);
  }
  await assertDuplicate(await s.custom('challenge 0-0'));
  const full = await s.custom('Brand new challenge');
  assert.equal(full.status, 409);
  assert.equal((await full.json()).error, 'SCAVENGER_LIMIT');
  assert.equal((await s.saved()).length, 30);
});

test('starter mode adds only missing starters after custom challenges and skips repeated requests', async () => {
  const s = await setup();
  assert.equal((await s.custom('  STARTER challenge:   snap a SELFIE with the hosts ', 'My own challenge')).status, 201);
  const before = await s.saved();

  const first = await s.starter();
  assert.equal(first.status, 201);
  const after = (await first.json()).scavengerChallenges;
  assert.deepEqual(after, [...before, STARTERS[1], STARTERS[2]]);

  const repeat = await s.starter();
  assert.equal(repeat.status, 201);
  assert.deepEqual(await s.saved(), after);

  const complete = await setup();
  assert.equal((await complete.custom(...STARTERS.map((ch) => ch.title))).status, 201);
  const allCustom = await complete.saved();
  await complete.starter();
  assert.deepEqual(await complete.saved(), allCustom);
});

test('concurrent custom and starter scavenger writes do not persist duplicates in D1', async (t) => {
  const env = { JWT_SECRET: 'test-secret-gatherroom-32-chars-min', DB: memoryD1(t) };
  const s = await setup(env);
  const results = await Promise.all([
    s.custom('Find a hat'),
    s.custom(' FIND   A HAT '),
    s.custom('find a hat'),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409]);

  const starters = await Promise.all([
    s.custom(STARTERS[0].title),
    s.starter(),
    s.starter(),
  ]);
  assert.ok(starters.slice(1).every((r) => r.status === 201));
  assert.ok([201, 409].includes(starters[0].status));

  const saved = await s.saved();
  assert.equal(saved.length, 4);
  assert.equal(new Set(saved.map((ch) => ch.title.toLowerCase())).size, 4);
});
