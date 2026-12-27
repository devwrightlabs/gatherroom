/**
 * Guest "What should I do right now?" helper.
 * Guests at an event often do not know what is happening or how to join in.
 * This turns the run-of-show cue clock into one plain next step plus one-tap
 * actions. Pure function, no storage, no network.
 */
import { cueClockState, type CueItem } from './cueClock';

export interface GuestAction {
  id: 'photo' | 'play' | 'keepsakes' | 'screen';
  label: string;
  href: string;
}

export interface GuestNextStep {
  phase: 'before' | 'during' | 'after' | 'unscheduled';
  headline: string;
  detail: string;
  primary: GuestAction;
  secondary: GuestAction[];
}

function actionsFor(roomCode: string): Record<GuestAction['id'], GuestAction> {
  const base = '/room/' + encodeURIComponent(roomCode);
  return {
    photo: { id: 'photo', label: 'Add a photo to the wall', href: '#guest-photo-upload' },
    play: { id: 'play', label: 'Join trivia and polls', href: base + '/play' },
    keepsakes: { id: 'keepsakes', label: 'Leave a guestbook wish', href: base + '/keepsakes' },
    screen: { id: 'screen', label: 'See the big screen', href: base + '/screen' },
  };
}

export function formatWaitMinutes(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return m + ' min';
  const h = Math.floor(m / 60);
  const rest = m % 60;
  if (h < 24) return rest ? h + ' hr ' + rest + ' min' : h + ' hr';
  const d = Math.floor(h / 24);
  return d + (d === 1 ? ' day' : ' days');
}

function pickPrimary(text: string): GuestAction['id'] {
  const t = text.toLowerCase();
  if (/trivia|poll|quiz|game|raffle|prize|spin/.test(t)) return 'play';
  if (/guestbook|wish|toast|voice|keepsake|thank/.test(t)) return 'keepsakes';
  return 'photo';
}

export function guestNextStep(roomCode: string, schedule: CueItem[], nowMinutes: number): GuestNextStep {
  const state = cueClockState(schedule || [], nowMinutes);
  const actions = actionsFor(roomCode);
  let headline: string;
  let detail: string;
  let focus = '';

  if (state.phase === 'unscheduled') {
    headline = 'Jump in whenever you like';
    detail = 'This event has no timed schedule yet. Add a photo, join a game, or leave a wish.';
  } else if (state.phase === 'before') {
    focus = state.next?.title || '';
    headline = state.next ? 'Coming up: ' + state.next.title : 'The event is about to start';
    detail = state.next
      ? (state.minutesUntilNext !== null ? 'Starts in ' + formatWaitMinutes(state.minutesUntilNext) + ' (' + state.next.timeLabel + '). ' : '') +
        'Get ready and add a photo while you wait.'
      : 'Add a photo while you wait.';
  } else if (state.phase === 'after') {
    headline = 'That is a wrap. Thank the hosts';
    detail = 'The scheduled moments are done. Leave a guestbook wish or add one last photo before you go.';
    focus = 'guestbook wish';
  } else {
    focus = state.now?.title || '';
    headline = state.now ? 'Happening now: ' + state.now.title : 'The event is underway';
    const nextBit = state.next
      ? ' Next: ' + state.next.title + (state.minutesUntilNext !== null ? ' in ' + formatWaitMinutes(state.minutesUntilNext) : '') + '.'
      : '';
    detail = ((state.now?.note || '').trim() ? state.now!.note.trim() + '.' : 'Join in from your phone.') + nextBit;
  }

  const primaryId = pickPrimary(focus);
  const order: GuestAction['id'][] = [primaryId, 'photo', 'play', 'keepsakes'];
  const seen = new Set<GuestAction['id']>();
  const list: GuestAction[] = [];
  for (const id of order) {
    if (!seen.has(id)) {
      seen.add(id);
      list.push(actions[id]);
    }
  }
  return { phase: state.phase, headline, detail, primary: list[0], secondary: list.slice(1) };
}
