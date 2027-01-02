import { useEffect } from 'react';
import { isDemoRoomCode, readDemoHostView } from './roomRole';

export interface GuestItem {
  sessionId?: string;
  displayName: string;
  teamName: string;
  isKicked: boolean;
}

export interface PhotoItem {
  id: string;
  guestName: string;
  caption: string;
  tableTag: string;
  challengeId: string;
  status: 'pending' | 'approved' | 'hidden';
  hearts: number;
  dataUrl: string;
  createdAt: string;
}

export interface ReactionItem {
  id: string;
  emoji: string;
  guestName: string;
  ts: number;
}

export interface ScheduleItem {
  id: string;
  timeLabel: string;
  title: string;
  note: string;
}

export interface TriviaDeckItem {
  id: string;
  title: string;
  source: string;
  questions: { id: string; prompt: string; options: string[]; correctIndex: number }[];
}

export interface TriviaScoreItem {
  sessionId?: string;
  playerName: string;
  teamName: string;
  score: number;
  streak: number;
}

export interface PollItem {
  id: string;
  question: string;
  options: string[];
  votes: number[];
  isOpen: boolean;
}

export interface IcebreakerItem {
  id: string;
  kind: 'who_said_it' | 'most_likely_to';
  prompt: string;
  options: string[];
  votes: number[];
}

export interface RaffleDrawItem {
  id: string;
  winnerName: string;
  prizeLabel: string;
  createdAt: string;
}

export interface ScavengerItem {
  id: string;
  title: string;
  points: number;
}

export interface GuestbookEntryItem {
  id: string;
  guestName: string;
  message: string;
  selfieDataUrl: string;
  audioDurationSec: number;
  status: 'pending' | 'approved' | 'hidden';
  createdAt: string;
}

export interface TipReceiptItem {
  id: string;
  guestName: string;
  hostPiHandle: string;
  note: string;
  hostConfirmed: boolean;
  createdAt: string;
}

export interface RoomData {
  id: string;
  code: string;
  title: string;
  eventType: string;
  /** Only present for the host / co-host / demo host view; omitted from guest views. */
  hostUid?: string;
  hostUsername: string;
  hostPiHandle: string;
  activeMode: string;
  approvalMode: boolean;
  isFrozen: boolean;
  safeNamesOnly: boolean;
  tier: string;
  guestLimit: number;
  photoLimit: number;
  retentionDays: number;
  cohostToken?: string;
  announcement: string;
  createdAt: string;
  guests: GuestItem[];
  photos: PhotoItem[];
  reactions: ReactionItem[];
  schedule: ScheduleItem[];
  triviaDecks: TriviaDeckItem[];
  triviaScores: TriviaScoreItem[];
  polls: PollItem[];
  icebreakers: IcebreakerItem[];
  raffleDraws: RaffleDrawItem[];
  scavengerChallenges: ScavengerItem[];
  guestbook: GuestbookEntryItem[];
  tipReceipts: TipReceiptItem[];
}

export interface LeagueData {
  id: string;
  venueName: string;
  seasonLabel: string;
  hostUsername: string;
  standings: {
    rank: number;
    playerUsername: string;
    weeksPlayed: number;
    totalPoints: number;
    wins: number;
    verifiedPi: boolean;
  }[];
}

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

const COHOST_STORAGE_PREFIX = 'gatherroom_cohost_';

/** Remember a ?cohost=<token> link for this room so host actions can send x-cohost-token. */
export function rememberCohostTokenFromUrl(code: string): void {
  if (typeof window === 'undefined' || !code) return;
  try {
    const token = new URLSearchParams(window.location.search).get('cohost');
    if (token && token.trim()) {
      window.sessionStorage.setItem(COHOST_STORAGE_PREFIX + code.toUpperCase(), token.trim());
    }
  } catch {
    // sessionStorage may be unavailable (private mode); host session cookie still works
  }
}

export function getStoredCohostToken(code: string): string {
  if (typeof window === 'undefined' || !code) return '';
  try {
    return window.sessionStorage.getItem(COHOST_STORAGE_PREFIX + code.toUpperCase()) || '';
  } catch {
    return '';
  }
}

function cohostHeaderFor(path: string): Record<string, string> {
  const m = path.match(/\/api\/rooms\/([A-Za-z0-9_-]+)/);
  if (!m) return {};
  const token = getStoredCohostToken(m[1]);
  return token ? { 'x-cohost-token': token } : {};
}

function demoHostHeaderFor(path: string): Record<string, string> {
  const m = path.match(/\/api\/rooms\/([A-Za-z0-9_-]+)/);
  if (!m) return {};
  const code = m[1];
  return isDemoRoomCode(code) && readDemoHostView(code) ? { 'x-demo-host': '1' } : {};
}

function apiRequestInit(path: string, init?: RequestInit): RequestInit {
  return {
    credentials: 'include',
    ...init,
    headers: {
      'content-type': 'application/json',
      ...cohostHeaderFor(path),
      ...demoHostHeaderFor(path),
      ...(init?.headers || {}),
    },
  };
}

export const SERVER_ERROR_MESSAGE = 'Something went wrong on our side. Please try again.';

/**
 * 4xx responses the GatherRoom API sends on purpose, keyed by its error code or text.
 * Anything else (proxy pages, unknown codes, internal text) is replaced with our own copy.
 */
const SAFE_CLIENT_ERROR_COPY = new Map<string, string>([
  ['UNAUTHORIZED', 'Please sign in with Pi to do that.'],
  ['FORBIDDEN', 'Only the room host or a co-host can do this.'],
  ['Sign in with Pi as the host, or use a co-host link.', 'Sign in with Pi as the host, or use a co-host link.'],
  ['Sign in with Pi to create an event room.', 'Sign in with Pi to create an event room.'],
  ['Sign in with Pi to check out.', 'Sign in with Pi to check out.'],
  ['Room title is required', 'Enter an event title to create your room.'],
  ['Room not found', 'We could not find that room. Check the room code and try again.'],
  ['Unknown SKU', 'This pass is no longer available. Choose another pass.'],
  ['UNKNOWN_SKU', 'This pass is no longer available. Choose another pass.'],
  ['INVALID_IDEMPOTENCY_KEY', 'Checkout could not be started. Close this window and open the pass again.'],
  ['IDEMPOTENCY_KEY_CONFLICT', 'This checkout belongs to a different pass. Close this window and open the pass again.'],
  ['ROOM_BUSY', 'This room is getting a lot of updates right now. Please try again.'],
  ['PHOTO_TOO_LARGE', 'This photo is too large. Please choose a smaller photo (up to about 750 KB after compression).'],
  ['ROOM_STORAGE_FULL', 'This room is out of storage space.'],
  ['DEMO_PRIVATE_UPLOAD_DISABLED', 'Private uploads are disabled in public demo rooms. Sign in with Pi to create your own private room.'],
  ['Room is currently paused by the host', 'The host has paused this room for now. Please try again later.'],
  ['Upload rate limit reached (25 photos per guest per hour)', 'You have reached the upload limit (25 photos per guest per hour). Please try again later.'],
  ['Deck title and at least one question are required', 'Add a deck title and at least one question.'],
  ['Poll not found', 'That poll is no longer available.'],
  ['Poll requires a question and at least 2 options', 'Add a poll question and at least 2 options.'],
  ['Icebreaker not found', 'That icebreaker is no longer available.'],
  ['Message is required', 'Write a message before posting.'],
  ['INVALID_SCAVENGER_CHALLENGE', 'Enter a challenge of 1 to 120 characters and whole points from 1 to 1000.'],
  ['SCAVENGER_DUPLICATE', 'This challenge is already in the scavenger hunt. Enter a different challenge.'],
  ['SCAVENGER_LIMIT', 'This room already has the maximum of 30 scavenger challenges.'],
  ['Receipt not found', 'That gift note is no longer available.'],
  ['Photo not found', 'That photo is no longer available.'],
  ['Media not found', 'That item is no longer available.'],
  ['API route not found', 'That action is not available.'],
  ['Pi-only authentication. Email/password login is not supported.', 'GatherRoom uses Pi sign-in only. Sign in with Pi to continue.'],
  ['Missing Pi accessToken', 'Pi did not return a sign-in token. Sign in with Pi again.'],
  ['Invalid Pi access token', 'Pi could not verify your sign-in. Sign in with Pi again.'],
]);

const CLIENT_ERROR_STATUS_COPY = new Map<number, string>([
  [401, 'Please sign in with Pi to do that.'],
  [403, 'You do not have permission to do that.'],
  [404, 'We could not find what you asked for.'],
  [409, 'That changed while you were working. Refresh and try again.'],
  [413, 'That file is too large. Please choose a smaller one.'],
  [423, 'The host has paused this room for now. Please try again later.'],
  [429, 'Too many requests. Wait a moment and try again.'],
]);

function responseError(res: Response, data: unknown): ApiError {
  const record = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
  const code = typeof record.error === 'string' ? record.error : '';
  if (res.status >= 500) {
    return new ApiError(SERVER_ERROR_MESSAGE, res.status, code);
  }
  const message = typeof record.message === 'string' ? record.message : '';
  const safe =
    (message && SAFE_CLIENT_ERROR_COPY.get(message)) ||
    (code && SAFE_CLIENT_ERROR_COPY.get(code)) ||
    CLIENT_ERROR_STATUS_COPY.get(res.status) ||
    'That request could not be completed. Please check your details and try again.';
  return new ApiError(safe, res.status, code);
}

type ReadInit = Omit<RequestInit, 'method'> & { method?: 'GET' | 'HEAD' };

/** Read-only API access. Writes must go through the shared write controller. */
export async function apiJson<T>(path: string, init?: ReadInit): Promise<T> {
  const res = await fetch(path, apiRequestInit(path, init));
  const data: unknown = await res.json().catch(() => ({}));
  if (!res.ok) throw responseError(res, data);
  return data as T;
}

/** Low-level write transport. Use requestWrite or WriteController from ./writes. */
export async function apiWriteJson(path: string, body?: unknown, idempotencyKey?: string): Promise<unknown> {
  const res = await fetch(
    path,
    apiRequestInit(path, {
      method: 'POST',
      ...(idempotencyKey === undefined ? {} : { headers: { 'Idempotency-Key': idempotencyKey } }),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  );
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    if (!res.ok) throw responseError(res, null);
    throw new ApiError('The server returned an unexpected response.', res.status, 'INVALID_RESPONSE');
  }
  if (!res.ok) throw responseError(res, data);
  return data;
}

export function buildScheduleIcs(roomTitle: string, items: ScheduleItem[]): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//GatherRoom//Live Event OS//EN',
  ];
  items.forEach((item, idx) => {
    lines.push('BEGIN:VEVENT');
    lines.push('UID:gatherroom-' + idx + '-' + Date.now() + '@gatherroom.app');
    lines.push('SUMMARY:' + roomTitle + ' - ' + item.title);
    lines.push('DESCRIPTION:' + item.timeLabel + ' - ' + item.note);
    lines.push('DTSTART:20261225T190000Z');
    lines.push('DTEND:20261225T200000Z');
    lines.push('END:VEVENT');
  });
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

export function triggerFileDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2500);
}

export function usePageMeta(title: string, options?: { is404?: boolean; description?: string }) {
  useEffect(() => {
    document.title = title;
    const is404 = Boolean(options?.is404);

    let robots = document.querySelector('meta[name="robots"]') as HTMLMetaElement | null;
    if (!robots) {
      robots = document.createElement('meta');
      robots.name = 'robots';
      document.head.appendChild(robots);
    }
    robots.content = is404 ? 'noindex, nofollow' : 'index, follow';

    if (options?.description) {
      let desc = document.querySelector('meta[name="description"]') as HTMLMetaElement | null;
      if (!desc) {
        desc = document.createElement('meta');
        desc.name = 'description';
        document.head.appendChild(desc);
      }
      desc.content = options.description;
    }

    const existingCanonical = document.querySelector('link[rel="canonical"]');
    if (is404) {
      if (existingCanonical) existingCanonical.remove();
    } else {
      const canonical = (existingCanonical as HTMLLinkElement | null) || document.createElement('link');
      canonical.rel = 'canonical';
      canonical.href = window.location.origin + window.location.pathname;
      if (!existingCanonical) document.head.appendChild(canonical);
    }
  }, [title, options?.is404, options?.description]);
}
