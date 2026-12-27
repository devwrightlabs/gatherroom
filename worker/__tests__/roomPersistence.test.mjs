import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { issueSessionToken } from '../../pages/_worker.js';

const BASE = 'https://gatherroom.pages.dev';
const MIGRATION = readFileSync(new URL('../../migrations/0002_room_states.sql', import.meta.url), 'utf8');

/** Minimal D1-compatible wrapper over node:sqlite, shared across "Worker instances". */
function makeD1(sqlite, { beforeUpdate } = {}) {
  return {
    prepare(sql) {
      const stmt = {
        _args: [],
        bind(...args) {
          stmt._args = args;
          return stmt;
        },
        async first() {
          const row = sqlite.prepare(sql).get(...stmt._args);
          return row === undefined ? null : row;
        },
        async all() {
          return { results: sqlite.prepare(sql).all(...stmt._args) };
        },
        async run() {
          if (beforeUpdate && /^UPDATE room_states/.test(sql)) await beforeUpdate();
          const res = sqlite.prepare(sql).run(...stmt._args);
          return { success: true, meta: { changes: Number(res.changes) } };
        },
      };
      return stmt;
    },
  };
}

let instanceCounter = 0;
/** Import a fresh copy of the Worker module = a new Worker instance with empty memRooms. */
async function freshWorkerInstance() {
  instanceCounter += 1;
  return import('../../pages/_worker.js?instance=' + instanceCounter);
}

async function call(worker, path, { method = 'GET', body, cookie, env } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (cookie) headers.cookie = 'gatherroom_session=' + encodeURIComponent(cookie);
  const req = new Request(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return worker.handleApi(req, new URL(BASE + path), env);
}

const SECRET = 'test-secret-gatherroom-32-chars-min';

test('a room and its photos survive a Worker restart when D1 is bound and migrated', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(MIGRATION);
  const DB = makeD1(sqlite);
  const env = { JWT_SECRET: SECRET, DB };

  const instanceA = await freshWorkerInstance();
  const host = await issueSessionToken(env, { uid: 'pi_persist_host', username: 'persist_host' });
  const created = await call(instanceA, '/api/rooms', { method: 'POST', cookie: host, body: { title: 'Persistent Wedding', approvalMode: false }, env });
  assert.equal(created.status, 201);
  const room = (await created.json()).room;

  const upload = await call(instanceA, '/api/rooms/' + room.code + '/photos', {
    method: 'POST',
    body: { guestName: 'Guest A', caption: 'Saved snap', dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' },
    env,
  });
  assert.equal(upload.status, 201);
  const photoId = (await upload.json()).photo.id;

  // "Restart": a brand-new Worker instance with a fresh in-memory map, same D1 database.
  const instanceB = await freshWorkerInstance();
  assert.notEqual(instanceA, instanceB);
  const health = await (await call(instanceB, '/api/health', { env })).json();
  assert.equal(health.d1Bound, true);

  const guestView = await call(instanceB, '/api/rooms/' + room.code, { env });
  assert.equal(guestView.status, 200, 'room created on instance A is found on instance B after restart');
  const guestRoom = (await guestView.json()).room;
  assert.equal(guestRoom.title, 'Persistent Wedding');
  assert.ok(guestRoom.photos.some((p) => p.id === photoId && p.dataUrl.startsWith('data:image/png')), 'photo survives restart');

  // Host still owns it after restart, and privacy scoping of GET /api/rooms still holds.
  const hostView = (await (await call(instanceB, '/api/rooms/' + room.code, { cookie: host, env })).json()).room;
  assert.equal(hostView.hostUid, 'pi_persist_host');
  assert.ok(typeof hostView.cohostToken === 'string');
  assert.equal('cohostToken' in guestRoom, false);
  const anonList = (await (await call(instanceB, '/api/rooms', { env })).json()).rooms.map((r) => r.code);
  assert.equal(anonList.includes(room.code), false, 'anonymous list must not expose the persisted real room');
  const hostList = (await (await call(instanceB, '/api/rooms', { cookie: host, env })).json()).rooms.map((r) => r.code);
  assert.ok(hostList.includes(room.code));

  // Control: without D1 the same restart loses the room (documents the old behavior).
  const memA = await freshWorkerInstance();
  const memEnv = { JWT_SECRET: SECRET };
  const memRoom = (await (await call(memA, '/api/rooms', { method: 'POST', cookie: host, body: { title: 'Memory Only' }, env: memEnv })).json()).room;
  const memB = await freshWorkerInstance();
  assert.equal((await call(memB, '/api/rooms/' + memRoom.code, { env: memEnv })).status, 404);
});

test('concurrent writes from two Worker instances are both kept (optimistic version retry)', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(MIGRATION);
  const env = { JWT_SECRET: SECRET, DB: makeD1(sqlite) };
  const setup = await freshWorkerInstance();
  const host = await issueSessionToken(env, { uid: 'pi_concurrent_host', username: 'concurrent_host' });
  const room = (await (await call(setup, '/api/rooms', { method: 'POST', cookie: host, body: { title: 'Concurrent Room', approvalMode: false }, env })).json()).room;

  const a = await freshWorkerInstance();
  const b = await freshWorkerInstance();
  const uploads = await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      call(i % 2 ? a : b, '/api/rooms/' + room.code + '/photos', { method: 'POST', body: { guestName: 'Guest ' + i, caption: 'concurrent ' + i }, env })
    )
  );
  for (const res of uploads) assert.equal(res.status, 201);

  const hearts = await Promise.all(
    Array.from({ length: 6 }, (_, i) => call(i % 2 ? a : b, '/api/rooms/' + room.code + '/photos/ph_1/heart', { method: 'POST', env }))
  );
  for (const res of hearts) assert.equal(res.status, 200);

  const stored = JSON.parse(sqlite.prepare('SELECT state_json FROM room_states WHERE code = ?').get(room.code).state_json);
  const concurrent = stored.photos.filter((p) => String(p.caption).startsWith('concurrent '));
  assert.equal(concurrent.length, 8, 'no concurrent photo upload is lost');
  const seeded = stored.photos.find((p) => p.id === 'ph_1');
  assert.equal(seeded.hearts, 24 + 6, 'no concurrent heart is lost (seeded ph_1 starts at 24)');
});

test('D1 bound without the migration falls back to in-memory rooms instead of failing', async () => {
  const sqlite = new DatabaseSync(':memory:');
  const env = { JWT_SECRET: SECRET, DB: makeD1(sqlite) };
  const w = await freshWorkerInstance();
  const host = await issueSessionToken(env, { uid: 'pi_fallback_host', username: 'fallback_host' });
  const created = await call(w, '/api/rooms', { method: 'POST', cookie: host, body: { title: 'Fallback Room' }, env });
  assert.equal(created.status, 201);
  const room = (await created.json()).room;
  assert.equal((await call(w, '/api/rooms/' + room.code, { env })).status, 200);
  assert.equal((await call(w, '/api/rooms/DEMO26', { env })).status, 200);
});
