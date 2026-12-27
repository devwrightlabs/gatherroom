import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCueClockLink,
  buildGuestCardLink,
  cueClockFromHash,
  cueClockState,
  decodeCueClock,
  encodeCueClock,
  guestCardFromHash,
  orderCuesForShow,
  type CueItem,
} from '../utils/cueClock';

const overnight: CueItem[] = [
  { id: 'a', timeLabel: '10:00 PM', title: 'Doors', note: '' },
  { id: 'b', timeLabel: '11:30 PM', title: 'Countdown', note: '' },
  { id: 'c', timeLabel: '12:15 AM', title: 'Midnight Toast', note: '' },
  { id: 'd', timeLabel: '1:00 AM', title: 'Last Dance', note: '' },
];

test('overnight schedule keeps post-midnight cues after late-night cues', () => {
  assert.deepEqual(orderCuesForShow(overnight).map((c) => c.title), [
    'Doors',
    'Countdown',
    'Midnight Toast',
    'Last Dance',
  ]);
});

test('cue clock before an overnight event points at the evening start, not 12:15 AM', () => {
  const state = cueClockState(overnight, 21 * 60);
  assert.equal(state.phase, 'before');
  assert.equal(state.next?.title, 'Doors');
  assert.equal(state.minutesUntilNext, 60);
});

test('cue clock late at night looks ahead across midnight', () => {
  const state = cueClockState(overnight, 23 * 60 + 45);
  assert.equal(state.phase, 'during');
  assert.equal(state.now?.title, 'Countdown');
  assert.equal(state.next?.title, 'Midnight Toast');
  assert.equal(state.minutesUntilNext, 30);
  assert.match(state.detail, /after midnight/);
});

test('cue clock just after midnight is still in the same run of show', () => {
  const state = cueClockState(overnight, 5);
  assert.equal(state.phase, 'during');
  assert.equal(state.now?.title, 'Countdown');
  assert.equal(state.next?.title, 'Midnight Toast');
  assert.equal(state.minutesUntilNext, 10);

  const later = cueClockState(overnight, 30);
  assert.equal(later.now?.title, 'Midnight Toast');
  assert.equal(later.next?.title, 'Last Dance');

  const done = cueClockState(overnight, 90);
  assert.equal(done.phase, 'after');
  assert.equal(done.now?.title, 'Last Dance');
});

test('morning after an overnight event reads as finished, afternoon reads as not started', () => {
  const morning = cueClockState(overnight, 6 * 60);
  assert.equal(morning.phase, 'after');
  const afternoon = cueClockState(overnight, 15 * 60);
  assert.equal(afternoon.phase, 'before');
  assert.equal(afternoon.next?.title, 'Doors');
});

test('same-day schedules behave as before', () => {
  const day: CueItem[] = [
    { id: 'a', timeLabel: '7:00 PM', title: 'Welcome', note: '' },
    { id: 'b', timeLabel: '8:30 PM', title: 'Cake', note: '' },
  ];
  const state = cueClockState(day, 19 * 60 + 30);
  assert.equal(state.now?.title, 'Welcome');
  assert.equal(state.next?.title, 'Cake');
  assert.equal(state.minutesUntilNext, 60);
  assert.doesNotMatch(state.detail, /after midnight/);
});

test('shared cue clock round-trips and rejects junk', () => {
  const encoded = encodeCueClock(overnight);
  assert.deepEqual(
    decodeCueClock(encoded)?.map((c) => [c.timeLabel, c.title]),
    overnight.map((c) => [c.timeLabel, c.title]),
  );
  assert.equal(decodeCueClock('%%%'), null);
  assert.equal(decodeCueClock(''), null);
  assert.equal(cueClockFromHash('#guest-card=abc'), null);
});

test('cue clock link keeps an existing guest card in the hash', () => {
  const card = { arrival: 'Doors 6:30 PM', parking: '', dress: '', accessibility: '', hostNote: '' };
  const guestLink = buildGuestCardLink('https://gatherroom-app.pages.dev', 'DEMO26', card);
  const link = buildCueClockLink('https://gatherroom-app.pages.dev/', 'DEMO26', overnight, new URL(guestLink).hash);
  const hash = new URL(link).hash;
  assert.match(link, /^https:\/\/gatherroom-app\.pages\.dev\/room\/DEMO26#/);
  assert.deepEqual(guestCardFromHash(hash), card);
  assert.equal(cueClockFromHash(hash)?.length, 4);
});

test('shared cue text is length-limited and rendered as text only', () => {
  const encoded = encodeCueClock([
    { id: 'x', timeLabel: '9:00 PM', title: '<img src=x onerror=alert(1)>' + 'a'.repeat(200), note: '' },
  ]);
  const decoded = decodeCueClock(encoded);
  assert.equal(decoded?.[0].title.startsWith('<img src=x onerror=alert(1)>'), true);
  assert.equal((decoded?.[0].title.length ?? 0) <= 80, true);
});
