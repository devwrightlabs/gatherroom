/**
 * GatherRoom run-of-show cue clock + shareable guest info card.
 * Pure helpers. Cue edits and guest-card drafts stay on the host device
 * (localStorage). Guest cards and shared cue clocks travel in the URL hash,
 * so nothing new is stored on the server and no database migration is needed.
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

const DAY_MINUTES = 24 * 60;

interface TimedCue {
  item: CueItem;
  index: number;
  minutes: number;
}

export interface CueTimeline {
  /** Timed cues in run-of-show order, with post-midnight cues unwrapped past 1440. */
  rows: (TimedCue & { absolute: number })[];
  /** True when the run of show continues past midnight. */
  crossesMidnight: boolean;
  startMinute: number;
  endAbsolute: number;
}

/**
 * Order timed cues as one continuous run of show.
 * Clock minutes alone sort 12:30 AM before 10:00 PM, which breaks a party that
 * runs past midnight. Instead, find the longest idle gap around the 24-hour
 * circle and start the run of show right after it, so early-morning cues follow
 * the late-night cues they belong to.
 */
export function buildCueTimeline(items: CueItem[]): CueTimeline {
  const timed: TimedCue[] = items
    .map((item, index) => ({ item, index, minutes: parseTimeLabel(item.timeLabel) }))
    .filter((row): row is TimedCue => row.minutes !== null);
  if (timed.length === 0) {
    return { rows: [], crossesMidnight: false, startMinute: 0, endAbsolute: 0 };
  }
  const unique = Array.from(new Set(timed.map((row) => row.minutes))).sort((a, b) => a - b);
  let startMinute = unique[0];
  let largestGap = -1;
  for (let i = 0; i < unique.length; i++) {
    const current = unique[i];
    const next = unique[(i + 1) % unique.length];
    const gap = i === unique.length - 1 ? next + DAY_MINUTES - current : next - current;
    // Ties keep the earliest start, which matches plain clock order.
    if (gap > largestGap) {
      largestGap = gap;
      startMinute = next;
    }
  }
  const rows = timed
    .map((row) => ({ ...row, absolute: row.minutes < startMinute ? row.minutes + DAY_MINUTES : row.minutes }))
    .sort((a, b) => a.absolute - b.absolute || a.index - b.index);
  const endAbsolute = rows[rows.length - 1].absolute;
  return { rows, crossesMidnight: endAbsolute >= DAY_MINUTES, startMinute, endAbsolute };
}

/** Place the current clock time on the unwrapped run-of-show timeline. */
export function timelineNow(timeline: CueTimeline, nowMinutes: number): number {
  if (!timeline.crossesMidnight) return nowMinutes;
  const morningEnd = timeline.endAbsolute - DAY_MINUTES;
  if (nowMinutes >= timeline.startMinute) return nowMinutes;
  if (nowMinutes <= morningEnd) return nowMinutes + DAY_MINUTES;
  // Between the end and the next start the clock alone is ambiguous.
  // Closer to the end means the event just finished; closer to the start means it has not begun.
  const sinceEnd = nowMinutes - morningEnd;
  const untilStart = timeline.startMinute - nowMinutes;
  return sinceEnd <= untilStart ? nowMinutes + DAY_MINUTES : nowMinutes;
}

/** Timed cues in run-of-show order, including schedules that cross midnight. */
export function orderCuesForShow(items: CueItem[]): CueItem[] {
  const timeline = buildCueTimeline(items);
  const timedIds = new Set(timeline.rows.map((row) => row.item));
  const untimed = items.filter((item) => !timedIds.has(item));
  return [...timeline.rows.map((row) => row.item), ...untimed];
}

function formatWait(minutes: number): string {
  if (minutes < 60) return minutes + ' min';
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours + ' hr' + (rest ? ' ' + rest + ' min' : '');
}

export function cueClockState(items: CueItem[], nowMinutes: number): CueClockState {
  const timeline = buildCueTimeline(items);
  const timed = timeline.rows;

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

  const nowAbsolute = timelineNow(timeline, nowMinutes);
  let currentIndex = -1;
  for (let i = 0; i < timed.length; i++) {
    if (timed[i].absolute <= nowAbsolute) currentIndex = i;
  }
  const nextRow = timed[currentIndex + 1] ?? null;
  const minutesUntilNext = nextRow ? nextRow.absolute - nowAbsolute : null;

  if (currentIndex === -1) {
    const first = timed[0];
    const wait = first.absolute - nowAbsolute;
    return {
      phase: 'before',
      now: null,
      next: first.item,
      minutesUntilNext: wait,
      headline: 'Doors have not opened on the run of show',
      detail: formatWait(wait) + ' until ' + first.item.title + ' (' + first.item.timeLabel + ').',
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
      formatWait(minutesUntilNext ?? 0) +
      ' until ' +
      nextRow.item.title +
      ' (' +
      nextRow.item.timeLabel +
      ')' +
      (nextRow.absolute >= DAY_MINUTES && currentIndex >= 0 && timed[currentIndex].absolute < DAY_MINUTES
        ? ', after midnight'
        : '') +
      '.',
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

// ── Shared cue clock links ───────────────────────────────────────────────────
// A host or co-host publishes the run of show inside the link hash. Guests, the
// projector, and the host's other devices read it from the link, so cue edits are
// not stuck on one device. Anyone can craft a link, so shared cues are labeled
// as coming from a shared link and are never treated as a server record.

export const MAX_SHARED_CUES = 24;

export function encodeCueClock(cues: CueItem[]): string {
  const clean = cues
    .map((cue, index) => sanitizeCue(cue, index))
    .filter((cue): cue is CueItem => !!cue)
    .slice(0, MAX_SHARED_CUES)
    .map((cue) => [cue.timeLabel, cue.title, cue.note]);
  return toBase64Url(JSON.stringify({ v: 1, c: clean }));
}

export function decodeCueClock(payload: string): CueItem[] | null {
  if (!payload || payload.length > 6000 || !/^[A-Za-z0-9_-]+$/.test(payload)) return null;
  try {
    const parsed = JSON.parse(fromBase64Url(payload)) as { c?: unknown };
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.c)) return null;
    const cues = parsed.c
      .slice(0, MAX_SHARED_CUES)
      .map((row, index) => {
        if (!Array.isArray(row)) return null;
        return sanitizeCue({ timeLabel: row[0], title: row[1], note: row[2], id: 'shared_' + index }, index);
      })
      .filter((cue): cue is CueItem => !!cue);
    return cues.length ? cues : null;
  } catch {
    return null;
  }
}

function hashParams(hash: string): URLSearchParams {
  return new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
}

export function cueClockFromHash(hash: string): CueItem[] | null {
  const payload = hashParams(hash).get('cue-clock');
  return payload ? decodeCueClock(payload) : null;
}

/** Keep a guest-card payload already in the hash when adding the cue clock. */
export function buildCueClockLink(origin: string, roomCode: string, cues: CueItem[], currentHash = ''): string {
  const base = origin.replace(/\/+$/, '');
  const params = hashParams(currentHash);
  params.set('cue-clock', encodeCueClock(cues));
  return base + '/room/' + encodeURIComponent(roomCode) + '#' + params.toString();
}
