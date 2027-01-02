import test from 'node:test';
import assert from 'node:assert/strict';
import { handleApi, issueSessionToken } from '../../pages/_worker.js';

const BASE = 'https://gatherroom.pages.dev';
const ENV = { JWT_SECRET: 'test-secret-gatherroom-32-chars-min' };

async function call(path, { method = 'GET', body, cookie } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (cookie) headers.cookie = 'gatherroom_session=' + encodeURIComponent(cookie);
  const req = new Request(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return handleApi(req, new URL(BASE + path), ENV);
}

const CONTENT_KEYS = [
  'guests',
  'photos',
  'reactions',
  'schedule',
  'triviaDecks',
  'triviaScores',
  'polls',
  'icebreakers',
  'raffleDraws',
  'scavengerChallenges',
  'guestbook',
  'tipReceipts',
];

const DEMO_MARKERS = ['Maya', 'Jordan', 'Velvet Panda', 'Cosmic Otter', 'Honeymoon ramen', 'Waffles'];

test('QA 1: a newly created room is empty and does not copy the demo wedding', async () => {
  const host = await issueSessionToken(ENV, { uid: 'pi_qa_empty_host', username: 'qa_empty_host' });
  for (const eventType of ['wedding', 'birthday']) {
    const res = await call('/api/rooms', { method: 'POST', cookie: host, body: { title: 'QA Empty ' + eventType, eventType } });
    assert.equal(res.status, 201);
    const { room } = await res.json();
    for (const key of CONTENT_KEYS) {
      assert.ok(Array.isArray(room[key]), key + ' is an array');
      assert.equal(room[key].length, 0, key + ' starts empty');
    }
    assert.equal(room.starterContent, false);
    const guestView = JSON.stringify((await (await call('/api/rooms/' + room.code)).json()).room);
    for (const marker of DEMO_MARKERS) assert.equal(guestView.includes(marker), false, 'no demo marker ' + marker);
    assert.equal(room.hostPiHandle, '@qa_empty_host');
  }
});

test('QA 1: starter content is a separate opt-in and is clearly labeled', async () => {
  const host = await issueSessionToken(ENV, { uid: 'pi_qa_starter_host', username: 'qa_starter_host' });
  const res = await call('/api/rooms', {
    method: 'POST',
    cookie: host,
    body: { title: 'QA Starter Room', starterContent: true },
  });
  assert.equal(res.status, 201);
  const { room } = await res.json();
  assert.equal(room.starterContent, true);
  assert.ok(room.triviaDecks.length > 0 && room.polls.length > 0 && room.icebreakers.length > 0);
  for (const deck of room.triviaDecks) assert.match(deck.title, /^Starter/);
  for (const poll of room.polls) assert.match(poll.question, /^Starter/);
  for (const ice of room.icebreakers) assert.match(ice.prompt, /^Starter/);
  for (const ch of room.scavengerChallenges) assert.match(ch.title, /^Starter/);
  // Starter content never brings demo guests, photos, wishes, tips, scores or schedule.
  for (const key of ['guests', 'photos', 'reactions', 'schedule', 'triviaScores', 'raffleDraws', 'guestbook', 'tipReceipts']) {
    assert.equal(room[key].length, 0, key + ' stays empty with starter content');
  }
  const raw = JSON.stringify(room);
  for (const marker of DEMO_MARKERS) assert.equal(raw.includes(marker), false, 'no demo marker ' + marker);

  // Truthy-but-not-true values do not opt in.
  const sneaky = await call('/api/rooms', { method: 'POST', cookie: host, body: { title: 'QA Not Opted', starterContent: 'yes' } });
  const sneakyRoom = (await sneaky.json()).room;
  assert.equal(sneakyRoom.triviaDecks.length, 0);
  assert.equal(sneakyRoom.starterContent, false);
});

test('QA 1: DEMO and DEMO26 stay seeded', async () => {
  for (const code of ['DEMO', 'DEMO26']) {
    const { room } = await (await call('/api/rooms/' + code)).json();
    assert.equal(room.title, 'Maya & Jordan — Sunset Reception');
    assert.ok(room.photos.length > 0);
    assert.ok(room.guestbook.length > 0);
    assert.ok(room.schedule.length > 0);
  }
});
