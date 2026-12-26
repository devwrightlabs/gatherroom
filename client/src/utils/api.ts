import { useEffect } from 'react';

export interface GuestItem {
  sessionId: string;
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
  sessionId: string;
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
  hostUid: string;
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
  cohostToken: string;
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

export async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: 'include',
    headers: { 'content-type': 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || 'Request failed (HTTP ' + res.status + ')');
  }
  return data as T;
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
