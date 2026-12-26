export const REFERENCE_PI_USD = 0.05711;

export interface PegPayTier {
  sku: string;
  name: string;
  badge: string;
  usdCents: number;
  guestLimit: number;
  photoLimit: number;
  retentionLabel: string;
  category: 'pass' | 'addon' | 'pro';
  highlights: string[];
}

export const PEGPAY_TIERS: PegPayTier[] = [
  {
    sku: 'free',
    name: 'Free Room',
    badge: 'Start Free',
    usdCents: 0,
    guestLimit: 15,
    photoLimit: 50,
    retentionLabel: '14-day keepsake',
    category: 'pass',
    highlights: [
      'Up to 15 guests & 50 approved photos',
      '1-tap Printable QR Table-Tent PDF',
      '6 starter trivia decks + live polls + spin wheel',
      'Approval Mode & Freeze/Hide panic button',
    ],
  },
  {
    sku: 'event_pass',
    name: 'Event Pass',
    badge: 'Most Popular',
    usdCents: 499,
    guestLimit: 100,
    photoLimit: 500,
    retentionLabel: '90-day keepsake',
    category: 'pass',
    highlights: [
      'Up to 100 guests & 500 full-res photos',
      'Big-Screen TV / Projector mode + Ken Burns slideshow',
      '1-tap Streaming HD ZIP download + Guestbook audio notes',
      'Custom "About Us" trivia + bulk deck importer',
    ],
  },
  {
    sku: 'plus_event',
    name: 'Plus Event',
    badge: 'Large Celebrations',
    usdCents: 799,
    guestLimit: 250,
    photoLimit: 1500,
    retentionLabel: '180-day keepsake',
    category: 'pass',
    highlights: [
      'Up to 250 guests & 1,500 full-res photos',
      'Co-host moderation links for MC / wedding planner',
      'Table-number QR tags & Scavenger Hunt leaderboard',
      'Priority highlight reel + Memory Book export',
    ],
  },
  {
    sku: 'party_pack',
    name: 'Creator Trivia Party Pack',
    badge: 'Add-On',
    usdCents: 99,
    guestLimit: 100,
    photoLimit: 500,
    retentionLabel: 'Instant unlock',
    category: 'addon',
    highlights: [
      'Curated themed trivia packs (90s, Movies, Music, Weddings)',
      'Ready-to-run icebreaker & poll bundles',
      'Zero wagering — pure crowd bragging rights',
    ],
  },
  {
    sku: 'archive_ext',
    name: '+1 Year Archive Extension',
    badge: 'Day 75 Keepsake',
    usdCents: 199,
    guestLimit: 100,
    photoLimit: 500,
    retentionLabel: '+365 days',
    category: 'addon',
    highlights: [
      'Extends your room photo & guestbook archive by 1 full year',
      'Re-download full-res ZIP keepsakes anytime',
      'Shareable next-morning highlight reel link stays live',
    ],
  },
  {
    sku: 'pro_host_5',
    name: 'Pro Host 5-Pack',
    badge: 'Save 40%',
    usdCents: 1499,
    guestLimit: 250,
    photoLimit: 1500,
    retentionLabel: '5 Event Passes',
    category: 'pro',
    highlights: [
      '5 full Plus Event room credits for DJs, MCs & planners',
      'Reusable trivia decks & brand welcome banners',
      'Co-host access + Venue/Kid-Safe Auto-Names',
    ],
  },
  {
    sku: 'host_annual',
    name: 'Host Annual Pass',
    badge: 'Venues & Clubs',
    usdCents: 2499,
    guestLimit: 250,
    photoLimit: 2000,
    retentionLabel: 'Unlimited rooms / yr',
    category: 'pro',
    highlights: [
      'Unlimited weekly club/bar/church trivia & photo rooms',
      'Recurring Trivia League Leaderboards (Pi Auth verified)',
      'All Creator Trivia Packs included all year',
    ],
  },
];

export function formatPiPrice(usdCents: number): { subtotal: string; fee: string; total: string } {
  if (usdCents <= 0) return { subtotal: '0.00', fee: '0.00', total: '0.00' };
  const sub = (usdCents / 100) / REFERENCE_PI_USD;
  const fee = 0.01;
  return {
    subtotal: sub.toFixed(2),
    fee: fee.toFixed(2),
    total: (sub + fee).toFixed(2),
  };
}
