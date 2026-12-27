import test from 'node:test';
import assert from 'node:assert/strict';
import { canManageRoom, isDemoRoomCode, resolveRoomViewRole } from '../utils/roomRole.ts';
import { guestNextStep } from '../utils/guestNextStep.ts';

test('demo rooms show the guest view by default, even if a token were present', () => {
  for (const code of ['DEMO', 'DEMO26', 'demo26']) {
    assert.equal(isDemoRoomCode(code), true);
    const role = resolveRoomViewRole({ code, hasCohostToken: true, demoHostView: false });
    assert.equal(role, 'guest');
    assert.equal(canManageRoom(role), false);
  }
});

test('demo visitors can switch to the demo host view and back', () => {
  const host = resolveRoomViewRole({ code: 'DEMO26', hasCohostToken: false, demoHostView: true });
  assert.equal(host, 'demo-host');
  assert.equal(canManageRoom(host), true);
  const guest = resolveRoomViewRole({ code: 'DEMO26', hasCohostToken: false, demoHostView: false });
  assert.equal(canManageRoom(guest), false);
});

test('real rooms: host controls only when the server returned the cohost token; demo switch does nothing', () => {
  assert.equal(resolveRoomViewRole({ code: 'AB12', hasCohostToken: true, demoHostView: false }), 'host');
  assert.equal(resolveRoomViewRole({ code: 'AB12', hasCohostToken: false, demoHostView: false }), 'guest');
  assert.equal(resolveRoomViewRole({ code: 'AB12', hasCohostToken: false, demoHostView: true }), 'guest');
  assert.equal(isDemoRoomCode('DEMO27'), false);
});

const schedule = [
  { id: 'a', timeLabel: '7:00 PM', title: 'Welcome Drinks & Photo Wall', note: 'Scan table tent QR to share' },
  { id: 'b', timeLabel: '7:45 PM', title: 'Couple Trivia Round (Live)', note: '5 fun facts' },
  { id: 'c', timeLabel: '8:30 PM', title: 'Cake Cutting & Wishes', note: 'Leave a 30s voice note in the guestbook' },
  { id: 'd', timeLabel: '9:15 PM', title: 'Door-Prize Spin Wheel', note: 'Free check-in draw' },
];

test('guest next step points trivia time to the party suite and names what is next', () => {
  const step = guestNextStep('DEMO26', schedule, 19 * 60 + 50);
  assert.equal(step.phase, 'during');
  assert.match(step.headline, /Couple Trivia Round/);
  assert.match(step.detail, /Next: Cake Cutting/);
  assert.equal(step.primary.id, 'play');
  assert.equal(step.primary.href, '/room/DEMO26/play');
  assert.ok(step.secondary.some((a) => a.id === 'photo' && a.href === '#guest-photo-upload'));
});

test('guest next step before the event and with no schedule', () => {
  const before = guestNextStep('DEMO26', schedule, 18 * 60);
  assert.equal(before.phase, 'before');
  assert.match(before.headline, /Coming up: Welcome Drinks/);
  assert.equal(before.primary.id, 'photo');
  const none = guestNextStep('AB12', [], 12 * 60);
  assert.equal(none.phase, 'unscheduled');
  assert.equal(none.secondary.length, 2);
});

test('guest next step on the last cue suggests the guestbook', () => {
  const last = guestNextStep('DEMO26', schedule, 21 * 60 + 30);
  assert.equal(last.phase, 'after');
  assert.equal(last.primary.id, 'keepsakes');
});
