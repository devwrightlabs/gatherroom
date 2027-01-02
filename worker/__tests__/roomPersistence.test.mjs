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
  const heartPhotoId = (await uploads[0].json()).photo.id;

  const hearts = await Promise.all(
    Array.from({ length: 6 }, (_, i) => call(i % 2 ? a : b, '/api/rooms/' + room.code + '/photos/' + heartPhotoId + '/heart', { method: 'POST', env }))
  );
  for (const res of hearts) assert.equal(res.status, 200);

  const stored = JSON.parse(sqlite.prepare('SELECT state_json FROM room_states WHERE code = ?').get(room.code).state_json);
  const concurrent = stored.photos.filter((p) => String(p.caption).startsWith('concurrent '));
  assert.equal(concurrent.length, 8, 'no concurrent photo upload is lost');
  const hearted = stored.photos.find((p) => p.id === heartPhotoId);
  assert.equal(hearted.hearts, 6, 'no concurrent heart is lost (a new photo starts at 0)');
});

test('D1 bound without the migration returns 503 instead of falling back to memory', async () => {
  const sqlite = new DatabaseSync(':memory:');
  const env = { JWT_SECRET: SECRET, DB: makeD1(sqlite) };
  const w = await freshWorkerInstance();
  const host = await issueSessionToken(env, { uid: 'pi_fallback_host', username: 'fallback_host' });
  const created = await call(w, '/api/rooms', { method: 'POST', cookie: host, body: { title: 'Fallback Room' }, env });
  assert.equal(created.status, 503);
  assert.equal((await created.json()).error, 'ROOM_STORAGE_UNAVAILABLE');
  const demo = await call(w, '/api/rooms/DEMO26', { env });
  assert.equal(demo.status, 503);
  assert.equal(demo.headers.get('retry-after'), '5');
  // Nothing was written to the in-memory store: once the binding is gone the room does not exist.
  assert.equal((await call(w, '/api/rooms', { env: { JWT_SECRET: SECRET } })).status, 200);
  const anon = (await (await call(w, '/api/rooms', { cookie: host, env: { JWT_SECRET: SECRET } })).json()).rooms;
  assert.equal(anon.some((r) => r.title === 'Fallback Room'), false);
});

test('a failed first D1 check on a new Worker instance returns 503 and never serves or writes memory rooms', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(MIGRATION);
  const goodDb = makeD1(sqlite);
  const setup = await freshWorkerInstance();
  const host = await issueSessionToken({ JWT_SECRET: SECRET }, { uid: 'pi_window_host', username: 'window_host' });
  const room = (await (await call(setup, '/api/rooms', { method: 'POST', cookie: host, body: { title: 'Window Room', approvalMode: false }, env: { JWT_SECRET: SECRET, DB: goodDb } })).json()).room;

  // New instance whose D1 calls fail for a while (e.g. transient D1 error on the first check).
  let failing = true;
  const flakyDb = {
    prepare(sql) {
      const stmt = goodDb.prepare(sql);
      const wrapped = {
        bind(...args) { stmt.bind(...args); return wrapped; },
        async first() { if (failing) throw new Error('D1_ERROR: transient'); return stmt.first(); },
        async all() { if (failing) throw new Error('D1_ERROR: transient'); return stmt.all(); },
        async run() { if (failing) throw new Error('D1_ERROR: transient'); return stmt.run(); },
      };
      return wrapped;
    },
  };
  const env = { JWT_SECRET: SECRET, DB: flakyDb };
  const fresh = await freshWorkerInstance();

  const existing = await call(fresh, '/api/rooms/' + room.code, { env });
  assert.equal(existing.status, 503, 'existing room must not 404 while D1 is failing');
  assert.equal((await existing.json()).error, 'ROOM_STORAGE_UNAVAILABLE');

  const createdDuring = await call(fresh, '/api/rooms', { method: 'POST', cookie: host, body: { title: 'Created During Outage' }, env });
  assert.equal(createdDuring.status, 503);
  const photoDuring = await call(fresh, '/api/rooms/' + room.code + '/photos', { method: 'POST', body: { guestName: 'G', caption: 'during outage' }, env });
  assert.equal(photoDuring.status, 503);

  // Immediately retry within the old 60-second fallback window: still 503, still no memory fallback.
  assert.equal((await call(fresh, '/api/rooms/' + room.code, { env })).status, 503);
  assert.equal((await call(fresh, '/api/rooms', { env })).status, 503);

  // D1 recovers: the existing room is served from D1 and nothing from the outage leaked in or was lost.
  failing = false;
  const recovered = await call(fresh, '/api/rooms/' + room.code, { cookie: host, env });
  assert.equal(recovered.status, 200);
  const recoveredRoom = (await recovered.json()).room;
  assert.equal(recoveredRoom.title, 'Window Room');
  assert.equal(recoveredRoom.photos.some((p) => p.caption === 'during outage'), false);
  const titles = sqlite.prepare('SELECT state_json FROM room_states').all().map((r) => JSON.parse(r.state_json).title);
  assert.equal(titles.includes('Created During Outage'), false);
  const hostRooms = (await (await call(fresh, '/api/rooms', { cookie: host, env })).json()).rooms.map((r) => r.title);
  assert.equal(hostRooms.includes('Created During Outage'), false);
  assert.ok(hostRooms.includes('Window Room'));
});

test('a D1 error after the schema check succeeded returns 503', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(MIGRATION);
  const goodDb = makeD1(sqlite);
  let broken = false;
  const db = {
    prepare(sql) {
      const stmt = goodDb.prepare(sql);
      const wrapped = {
        bind(...args) { stmt.bind(...args); return wrapped; },
        async first() { if (broken && !/LIMIT 1/.test(sql)) throw new Error('D1_ERROR: read failed'); return stmt.first(); },
        async all() { if (broken) throw new Error('D1_ERROR: read failed'); return stmt.all(); },
        async run() { if (broken) throw new Error('D1_ERROR: write failed'); return stmt.run(); },
      };
      return wrapped;
    },
  };
  const env = { JWT_SECRET: SECRET, DB: db };
  const w = await freshWorkerInstance();
  assert.equal((await call(w, '/api/rooms/DEMO26', { env })).status, 200);
  broken = true;
  const read = await call(w, '/api/rooms/DEMO26', { env });
  assert.equal(read.status, 503);
  assert.equal((await read.json()).error, 'ROOM_STORAGE_UNAVAILABLE');
  const write = await call(w, '/api/rooms/DEMO26/photos', { method: 'POST', body: { guestName: 'G', caption: 'x' }, env });
  assert.equal(write.status, 503);
});

const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
function bigDataUrl(bytes) {
  const prefix = 'data:image/jpeg;base64,';
  return prefix + 'A'.repeat(bytes - prefix.length);
}

async function newRealRoom(w, env, uid, title, approvalMode = false) {
  const host = await issueSessionToken({ JWT_SECRET: SECRET }, { uid, username: uid });
  const res = await call(w, '/api/rooms', { method: 'POST', cookie: host, body: { title, approvalMode }, env });
  assert.equal(res.status, 201);
  return { host, room: (await res.json()).room };
}

for (const mode of ['memory', 'd1']) {
  test('server rejects oversized photos and selfies with 413 and enforces photoLimit (' + mode + ')', async () => {
    let env = { JWT_SECRET: SECRET };
    let sqlite = null;
    if (mode === 'd1') {
      sqlite = new DatabaseSync(':memory:');
      sqlite.exec(MIGRATION);
      env = { JWT_SECRET: SECRET, DB: makeD1(sqlite) };
    }
    const w = await freshWorkerInstance();
    const { host, room } = await newRealRoom(w, env, 'pi_limits_' + mode, 'Limits Room');
    const hostRoom = async () => (await (await call(w, '/api/rooms/' + room.code, { cookie: host, env })).json()).room;
    const before = (await hostRoom()).photos.length;

    // A 3 MB photo was previously accepted.
    const big = await call(w, '/api/rooms/' + room.code + '/photos', { method: 'POST', body: { guestName: 'Big', caption: '3 MB', dataUrl: bigDataUrl(3 * 1024 * 1024) }, env });
    assert.equal(big.status, 413);
    assert.equal((await big.json()).error, 'PHOTO_TOO_LARGE');
    assert.equal((await hostRoom()).photos.length, before, 'oversized photo is not stored');

    const bigSelfie = await call(w, '/api/rooms/' + room.code + '/guestbook', { method: 'POST', body: { guestName: 'Big', message: 'hi', selfieDataUrl: bigDataUrl(3 * 1024 * 1024) }, env });
    assert.equal(bigSelfie.status, 413);

    // Just under the 1 MiB cap is accepted.
    const ok = await call(w, '/api/rooms/' + room.code + '/photos', { method: 'POST', body: { guestName: 'Ok', caption: 'under cap', dataUrl: bigDataUrl(1024 * 1024) }, env });
    assert.equal(ok.status, 201);

    // Fill up to photoLimit (free rooms allow 50 photos), then the next upload is 413.
    let count = (await hostRoom()).photos.length;
    const limit = room.photoLimit;
    assert.equal(limit, 50);
    while (count < limit) {
      const res = await call(w, '/api/rooms/' + room.code + '/photos', { method: 'POST', body: { guestName: 'Filler ' + count, caption: 'fill ' + count }, env });
      assert.equal(res.status, 201, 'upload ' + count + ' under the limit');
      count++;
    }
    const over = await call(w, '/api/rooms/' + room.code + '/photos', { method: 'POST', body: { guestName: 'Over', caption: 'over limit', dataUrl: PNG_1PX }, env });
    assert.equal(over.status, 413);
    assert.equal((await over.json()).error, 'ROOM_STORAGE_FULL');
    assert.equal((await hostRoom()).photos.length, limit);
    if (sqlite) {
      const stored = JSON.parse(sqlite.prepare('SELECT state_json FROM room_states WHERE code = ?').get(room.code).state_json);
      assert.equal(stored.photos.length, limit);
      assert.equal(stored.photos.some((p) => p.caption === '3 MB'), false);
    }
  });
}

test('room document is capped under the D1 row limit and returns 413 when full', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(MIGRATION);
  const env = { JWT_SECRET: SECRET, DB: makeD1(sqlite) };
  const w = await freshWorkerInstance();
  const { host, room } = await newRealRoom(w, env, 'pi_room_cap', 'Room Cap');
  const chunk = bigDataUrl(900 * 1024);
  let rejected = null;
  for (let i = 0; i < 5 && !rejected; i++) {
    const res = await call(w, '/api/rooms/' + room.code + '/photos', { method: 'POST', body: { guestName: 'Chunk ' + i, caption: 'chunk ' + i, dataUrl: chunk }, env });
    if (res.status !== 201) rejected = { status: res.status, body: await res.json() };
  }
  assert.ok(rejected, 'room should fill before 5 x 900 KiB photos');
  assert.equal(rejected.status, 413);
  assert.equal(rejected.body.error, 'ROOM_STORAGE_FULL');
  const row = sqlite.prepare('SELECT state_json FROM room_states WHERE code = ?').get(room.code);
  assert.ok(Buffer.byteLength(row.state_json) <= 1800000, 'stored room stays under the cap');
  const stored = JSON.parse(row.state_json);
  assert.equal(stored.photos.filter((p) => String(p.caption).startsWith('chunk ')).length, 1, 'only the photo that fit was stored');
  assert.equal((await call(w, '/api/rooms/' + room.code, { cookie: host, env })).status, 200);
});

function makeR2({ failPut = false } = {}) {
  const objects = new Map();
  return {
    objects,
    async put(key, bytes, opts) {
      if (failPut) throw new Error('R2 put failed');
      objects.set(key, { bytes: new Uint8Array(bytes), httpMetadata: opts && opts.httpMetadata });
    },
    async get(key) {
      const o = objects.get(key);
      if (!o) return null;
      return { body: o.bytes, httpMetadata: o.httpMetadata };
    },
  };
}

test('optional R2: when MEDIA is bound, photos are stored in R2 and served through the media route with room visibility rules', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(MIGRATION);
  const MEDIA = makeR2();
  const env = { JWT_SECRET: SECRET, DB: makeD1(sqlite), MEDIA };
  const w = await freshWorkerInstance();
  const { host, room } = await newRealRoom(w, env, 'pi_r2_host', 'R2 Room', true);

  const up = await call(w, '/api/rooms/' + room.code + '/photos', { method: 'POST', body: { guestName: 'Guest', caption: 'r2 photo', dataUrl: PNG_1PX }, env });
  assert.equal(up.status, 201);
  const photo = (await up.json()).photo;
  assert.equal(photo.dataUrl, '/api/rooms/' + room.code + '/media/photos/' + photo.id);
  assert.equal(MEDIA.objects.size, 1);
  const row = sqlite.prepare('SELECT state_json FROM room_states WHERE code = ?').get(room.code);
  assert.equal(row.state_json.includes(PNG_1PX), false, 'image bytes are not stored in the D1 room document');

  // Pending photo: guests cannot fetch it, the host can.
  assert.equal((await call(w, photo.dataUrl, { env })).status, 404);
  const hostMedia = await call(w, photo.dataUrl, { cookie: host, env });
  assert.equal(hostMedia.status, 200);
  assert.equal(hostMedia.headers.get('content-type'), 'image/png');
  assert.equal(Buffer.from(await hostMedia.arrayBuffer()).toString('base64'), PNG_1PX.split(',')[1]);

  // After approval, guests can fetch it.
  assert.equal((await call(w, '/api/rooms/' + room.code + '/photos/' + photo.id + '/moderate', { method: 'POST', cookie: host, body: { status: 'approved' }, env })).status, 200);
  assert.equal((await call(w, photo.dataUrl, { env })).status, 200);

  // Without MEDIA the media route is 404 and photos stay inline.
  const noR2 = { JWT_SECRET: SECRET, DB: makeD1(sqlite) };
  assert.equal((await call(w, photo.dataUrl, { env: noR2 })).status, 404);
});

test('optional R2: a failed R2 write returns 503 and stores nothing', async () => {
  const env = { JWT_SECRET: SECRET, MEDIA: makeR2({ failPut: true }) };
  const w = await freshWorkerInstance();
  const { host, room } = await newRealRoom(w, env, 'pi_r2_fail', 'R2 Fail');
  const before = (await (await call(w, '/api/rooms/' + room.code, { cookie: host, env })).json()).room.photos.length;
  const up = await call(w, '/api/rooms/' + room.code + '/photos', { method: 'POST', body: { guestName: 'Guest', caption: 'r2 fail', dataUrl: PNG_1PX }, env });
  assert.equal(up.status, 503);
  const after = (await (await call(w, '/api/rooms/' + room.code, { cookie: host, env })).json()).room.photos.length;
  assert.equal(after, before);
});
