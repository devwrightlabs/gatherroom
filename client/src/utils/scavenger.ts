import type { ScavengerItem } from './api';

export const STARTER_SCAVENGER_CHALLENGES = [
  { id: 'sc_starter_1', title: 'Starter challenge: Snap a selfie with the hosts' },
  { id: 'sc_starter_2', title: 'Starter challenge: Capture the best dance move' },
  { id: 'sc_starter_3', title: 'Starter challenge: Group cheers with another table' },
] as const;

function normalizeTitle(title: string): string {
  return title
    .trim()
    .replace(/\s+/gu, ' ')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/ς/g, 'σ');
}

export function hasMissingStarterChallenges(challenges: readonly Pick<ScavengerItem, 'id' | 'title'>[]): boolean {
  const ids = new Set(challenges.map((ch) => ch.id));
  const titles = new Set(challenges.map((ch) => normalizeTitle(ch.title)));
  return STARTER_SCAVENGER_CHALLENGES.some((starter) => !ids.has(starter.id) && !titles.has(normalizeTitle(starter.title)));
}
