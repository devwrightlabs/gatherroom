import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGuestCardLink,
  cueAnnouncement,
  cueClockState,
  decodeGuestCard,
  encodeGuestCard,
  guestCardFromHash,
  parseTimeLabel,
  type CueItem,
} from '../utils/cueClock';

const schedule: CueItem[] = [
  { id: 'a', timeLabel: '7:00 PM', title: 'Welcome Drinks', note: '' },
  { id: 'b', timeLabel: '7:45 PM', title: 'Trivia', note: '' },
  { id: 'c', timeLabel: '8:30 PM', title: 'Cake Cutting', note: '' },
];

test('parseTimeLabel reads 12-hour and 24-hour labels', () => {
  assert.equal(parseTimeLabel('7:00 PM'), 19 * 60);
  assert.equal(parseTimeLabel('12:15 AM'), 15);
  assert.equal(parseTimeLabel('12:00 PM'), 12 * 60);
  assert.equal(parseTimeLabel('19:30'), 19 * 60 + 30);
  assert.equal(parseTimeLabel('soon'), null);
});

test('cue clock: before, during, and after the run of show', () => {
  const before = cueClockState(schedule, 18 * 60);
  assert.equal(before.phase, 'before');
  assert.equal(before.next?.title, 'Welcome Drinks');
  assert.equal(before.minutesUntilNext, 60);

  const during = cueClockState(schedule, 19 * 60 + 50);
  assert.equal(during.phase, 'during');
  assert.equal(during.now?.title, 'Trivia');
  assert.equal(during.next?.title, 'Cake Cutting');
  assert.equal(during.minutesUntilNext, 40);
  assert.match(cueAnnouncement(during), /Now: Trivia/);

  const after = cueClockState(schedule, 22 * 60);
  assert.equal(after.phase, 'after');
  assert.equal(after.now?.title, 'Cake Cutting');
  assert.equal(after.next, null);
});

test('cue clock: untimed cues stay in the empty timing state', () => {
  const state = cueClockState([{ id: 'x', timeLabel: 'later', title: 'Mystery', note: '' }], 100);
  assert.equal(state.phase, 'unscheduled');
});

test('guest card round-trips through the URL hash and rejects junk', () => {
  const card = {
    arrival: 'Doors 6:30 PM',
    parking: 'Lot B, side entrance',
    dress: 'Garden formal',
    accessibility: 'Step-free entrance on Oak St',
    hostNote: 'Kids welcome',
  };
  const encoded = encodeGuestCard(card);
  assert.deepEqual(decodeGuestCard(encoded), card);
  const link = buildGuestCardLink('https://gatherroom-app.pages.dev/', 'DEMO26', card);
  assert.match(link, /^https:\/\/gatherroom-app\.pages\.dev\/room\/DEMO26#guest-card=/);
  assert.deepEqual(guestCardFromHash(new URL(link).hash), card);
  assert.equal(decodeGuestCard('%%%'), null);
  assert.equal(decodeGuestCard(encodeGuestCard({ arrival: '', parking: '', dress: '', accessibility: '', hostNote: '' })), null);
});

test('guest card text is trimmed and cannot carry markup execution', () => {
  const encoded = encodeGuestCard({
    arrival: '  <img src=x onerror=alert(1)>  ',
    parking: '',
    dress: '',
    accessibility: '',
    hostNote: '',
  });
  const decoded = decodeGuestCard(encoded);
  assert.equal(decoded?.arrival, '<img src=x onerror=alert(1)>');
});
