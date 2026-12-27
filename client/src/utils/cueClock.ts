/**
 * GatherRoom run-of-show cue clock + shareable guest info card.
 * Pure helpers. Cue edits and guest-card drafts stay on the host device
 * (localStorage). Guest cards travel in the URL hash, so nothing new is stored
 * on the server and no database migration is needed.
 */

export interface CueItem {
  id: string;
  timeLabel: string;
  title: string;
  note: string;
}

/** Parse "7:00 PM", "7 PM", "19:30" into minutes after midnight. */
export function parseTimeLabel(label: string): number | null {
  const text = label.trim().toUpperCase().replace(/\./g, '');
  const m = text.match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?$/);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = m[2] ? Number(m[2]) : 0;
  const meridiem = m[3];
  if (minute > 59) return null;
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    if (meridiem === 'AM') hour = hour === 12 ? 0 : hour;
    else hour = hour === 12 ? 12 : hour + 12;
  } else if (hour > 23) {
    return null;
  }
  return hour * 60 + minute;
}

export interface CueClockState {
  phase: 'before' | 'during' | 'after' | 'unscheduled';
  now: CueItem | null;
  next: CueItem | null;
  minutesUntilNext: number | null;
  headline: string;
  detail: string;
}

export function cueClockState(items: CueItem[], nowMinutes: number): CueClockState {
  const timed = items
    .map((item, index) => ({ item, index, minutes: parseTimeLabel(item.timeLabel) }))
    .filter((row): row is { item: CueItem; index: number; minutes: number } => row.minutes !== null)
    .sort((a, b) => a.minutes - b.minutes || a.index - b.index);

  if (timed.length === 0) {
    return {
      phase: 'unscheduled',
      now: null,
      next: null,
      minutesUntilNext: null,
      headline: 'No timed cues yet',
      detail: 'Add a time like 7:30 PM to each cue so the clock can tell you what is now and what is next.',
    };
  }

  let currentIndex = -1;
  for (let i = 0; i < timed.length; i++) {
    if (timed[i].minutes <= nowMinutes) currentIndex = i;
  }
  const nextRow = timed[currentIndex + 1] ?? null;
  const minutesUntilNext = nextRow ? nextRow.minutes - nowMinutes : null;

  if (currentIndex === -1) {
    const first = timed[0];
    const wait = first.minutes - nowMinutes;
    return {
      phase: 'before',
      now: null,
      next: first.item,
      minutesUntilNext: wait,
      headline: 'Doors have not opened on the run of show',
      detail: wait + ' min until ' + first.item.title + ' (' + first.item.timeLabel + ').',
    };
  }

  const current = timed[currentIndex].item;
  if (!nextRow) {
    return {
      phase: 'after',
      now: current,
      next: null,
      minutesUntilNext: null,
      headline: 'Now: ' + current.title,
      detail: 'This is the last cue on the run of show.',
    };
  }
  return {
    phase: 'during',
    now: current,
    next: nextRow.item,
    minutesUntilNext,
    headline: 'Now: ' + current.title,
    detail:
      (minutesUntilNext ?? 0) +
      ' min until ' +
      nextRow.item.title +
      ' (' +
      nextRow.item.timeLabel +
      ').',
  };
}

export function cueAnnouncement(state: CueClockState): string {
  if (state.phase === 'before' && state.next) {
    return 'Up next: ' + state.next.title + ' at ' + state.next.timeLabel;
  }
  if (state.now && state.next) {
    return 'Now: ' + state.now.title + ' · Next: ' + state.next.title + ' at ' + state.next.timeLabel;
  }
  if (state.now) return 'Now: ' + state.now.title;
  return '';
}

export function sanitizeCue(raw: Partial<CueItem>, index: number): CueItem | null {
  const title = String(raw.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const timeLabel = String(raw.timeLabel ?? '').replace(/\s+/g, ' ').trim().slice(0, 16);
  const note = String(raw.note ?? '').replace(/\s+/g, ' ').trim().slice(0, 140);
  if (!title) return null;
  return { id: String(raw.id || 'cue_' + index), timeLabel, title, note };
}

export interface GuestInfoCard {
  arrival: string;
  parking: string;
  dress: string;
  accessibility: string;
  hostNote: string;
}

export const EMPTY_GUEST_CARD: GuestInfoCard = {
  arrival: '',
  parking: '',
  dress: '',
  accessibility: '',
  hostNote: '',
};

const CARD_KEYS: (keyof GuestInfoCard)[] = ['arrival', 'parking', 'dress', 'accessibility', 'hostNote'];

export function cleanGuestCard(input: Partial<GuestInfoCard>): GuestInfoCard {
  const out = { ...EMPTY_GUEST_CARD };
  for (const key of CARD_KEYS) {
    out[key] = String(input[key] ?? '').replace(/\s+/g, ' ').trim().slice(0, 160);
  }
  return out;
}

export function guestCardHasContent(card: GuestInfoCard): boolean {
  return CARD_KEYS.some((key) => card[key].length > 0);
}

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(text: string): string {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function encodeGuestCard(card: GuestInfoCard): string {
  return toBase64Url(JSON.stringify(cleanGuestCard(card)));
}

export function decodeGuestCard(payload: string): GuestInfoCard | null {
  if (!payload || payload.length > 1800 || !/^[A-Za-z0-9_-]+$/.test(payload)) return null;
  try {
    const parsed = JSON.parse(fromBase64Url(payload)) as Partial<GuestInfoCard>;
    if (!parsed || typeof parsed !== 'object') return null;
    const card = cleanGuestCard(parsed);
    return guestCardHasContent(card) ? card : null;
  } catch {
    return null;
  }
}

export function guestCardFromHash(hash: string): GuestInfoCard | null {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  const params = new URLSearchParams(raw);
  const payload = params.get('guest-card');
  return payload ? decodeGuestCard(payload) : null;
}

export function buildGuestCardLink(origin: string, roomCode: string, card: GuestInfoCard): string {
  const base = origin.replace(/\/+$/, '');
  return base + '/room/' + encodeURIComponent(roomCode) + '#guest-card=' + encodeGuestCard(card);
}

export const GUEST_CARD_LABELS: { key: keyof GuestInfoCard; label: string }[] = [
  { key: 'arrival', label: 'When to arrive' },
  { key: 'parking', label: 'Parking & entrance' },
  { key: 'dress', label: 'Dress code' },
  { key: 'accessibility', label: 'Accessibility' },
  { key: 'hostNote', label: 'Note from the host' },
];
