/**
 * GatherRoom — Cloudflare Pages Worker (_worker.js)
 *
 * - Serves built SPA from env.ASSETS with strict PiNet framing CSP
 * - Emits X-Robots-Tag: noindex, nofollow ONLY on 404 responses (never valid routes)
 * - Verifies Pi sign-in server-side via GET https://api.minepi.com/v2/me (AbortSignal.timeout(8000))
 * - Signs gatherroom_session cookie with WebCrypto HMAC-SHA256 + constant-time safeEqual
 * - Implements full GatherRoom REST API backed by D1 when bound + seeded in-memory demo store
 */

const DEFAULT_PI_API_BASE = 'https://api.minepi.com';
const SESSION_COOKIE_NAME = 'gatherroom_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PHOTO_RATE_LIMIT_PER_HOUR = 25;

// Live reference rate (USD per 1 Pi) — PegPay live checkout updates at payment time; UI shows Pi-only
const REFERENCE_PI_USD = 0.05711;

const PEGPAY_CATALOG = [
  { sku: 'free', name: 'Free Room', usdCents: 0, guestLimit: 15, photoLimit: 50, retentionDays: 14, billing: 'one_time', badge: 'Free' },
  { sku: 'event_pass', name: 'Event Pass', usdCents: 499, guestLimit: 100, photoLimit: 500, retentionDays: 90, billing: 'one_time', badge: 'Most Popular' },
  { sku: 'plus_event', name: 'Plus Event', usdCents: 799, guestLimit: 250, photoLimit: 1500, retentionDays: 180, billing: 'one_time', badge: 'Big Venues' },
  { sku: 'party_pack', name: 'Creator Trivia Party Pack', usdCents: 99, guestLimit: 100, photoLimit: 500, retentionDays: 90, billing: 'addon', badge: 'Add-On' },
  { sku: 'archive_ext', name: '+1 Year Archive Extension', usdCents: 199, guestLimit: 100, photoLimit: 500, retentionDays: 365, billing: 'addon', badge: 'Day 75 Keepsake' },
  { sku: 'pro_host_5', name: 'Pro Host 5-Pack', usdCents: 1499, guestLimit: 250, photoLimit: 1500, retentionDays: 180, billing: 'bundle', badge: 'Save 40%' },
  { sku: 'host_annual', name: 'Host Annual Pass', usdCents: 2499, guestLimit: 250, photoLimit: 2000, retentionDays: 365, billing: 'annual', badge: 'Venues & Clubs' },
];

const PAGE_CSP = [
  "default-src 'self'",
  "script-src 'self' https://sdk.minepi.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: data:",
  "font-src 'self' data:",
  "connect-src 'self' https://api.minepi.com https://sdk.minepi.com https://*.pinet.com https://*.minepi.com wss:",
  "frame-ancestors 'self' https://*.pinet.com https://*.minepi.com https://sandbox.minepi.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

const SEO_STATIC_TYPES = {
  '/sitemap.xml': 'application/xml; charset=utf-8',
  '/manifest.json': 'application/manifest+json; charset=utf-8',
  '/robots.txt': 'text/plain; charset=utf-8',
};

// Exact SPA route matcher — unknown routes MUST return HTTP 404 + X-Robots-Tag: noindex, nofollow
export function getPegPayCatalog() { return PEGPAY_CATALOG; }
export function getPageCsp() { return PAGE_CSP; }

export function isValidSpaRoute(pathname) {
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  if (clean === '/' || clean === '/host' || clean === '/leagues' || clean === '/pricing') {
    return true;
  }
  if (/^\/room\/[A-Za-z0-9_-]{3,12}$/.test(clean)) return true;
  if (/^\/room\/[A-Za-z0-9_-]{3,12}\/(screen|play|keepsakes)$/.test(clean)) return true;
  return false;
}

export function withPageHeaders(res, extra = {}) {
  const headers = new Headers(res.headers);
  headers.set('content-security-policy', PAGE_CSP);
  headers.set('x-content-type-options', 'nosniff');
  headers.set('referrer-policy', 'strict-origin-when-cross-origin');
  headers.set('permissions-policy', 'camera=(self), microphone=(self), geolocation=(), payment=()');
  headers.delete('x-frame-options');
  for (const [k, v] of Object.entries(extra)) {
    if (v == null) headers.delete(k);
    else headers.set(k, v);
  }
  // X-Robots-Tag strictly on 404 only — NEVER on valid routes
  if (res.status === 404) {
    headers.set('x-robots-tag', 'noindex, nofollow');
  } else {
    headers.delete('x-robots-tag');
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

function json(data, status = 200, extra = {}) {
  const headers = new Headers({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'private, no-store',
    'vary': 'Cookie, x-cohost-token',
    'x-content-type-options': 'nosniff',
    ...extra,
  });
  return new Response(JSON.stringify(data), { status, headers });
}

// ── WebCrypto HMAC-SHA256 Session Signing (Zero hardcoded secret fallback) ───
let isolateFallbackSecret = null;

function getSessionSecret(env) {
  const configured = env && typeof env.JWT_SECRET === 'string' ? env.JWT_SECRET.trim() : '';
  if (configured.length >= 16) return configured;
  if (!isolateFallbackSecret) {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    isolateFallbackSecret = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return isolateFallbackSecret;
}

function base64UrlEncode(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(str) {
  const pad = str.length % 4 === 0 ? '' : '='.repeat(4 - (str.length % 4));
  const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function hmacSign(secret, payloadStr) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payloadStr));
  return base64UrlEncode(new Uint8Array(sig));
}

export async function issueSessionToken(env, identity) {
  const payload = {
    uid: identity.uid,
    username: identity.username,
    exp: Date.now() + SESSION_TTL_MS,
  };
  const body = base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await hmacSign(getSessionSecret(env), body);
  return body + '.' + sig;
}

export async function verifySessionToken(env, token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = await hmacSign(getSessionSecret(env), body);
  if (!safeEqual(sig, expected)) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(base64UrlDecode(body)));
    if (!parsed || typeof parsed.uid !== 'string' || typeof parsed.username !== 'string') return null;
    if (typeof parsed.exp !== 'number' || parsed.exp < Date.now()) return null;
    return { uid: parsed.uid, username: parsed.username };
  } catch {
    return null;
  }
}

function readCookieSession(req) {
  const auth = req.headers.get('authorization') || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  const cookie = req.headers.get('cookie') || '';
  for (const part of cookie.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === SESSION_COOKIE_NAME) return decodeURIComponent(rest.join('='));
  }
  return null;
}

const GUEST_COOKIE_NAME = 'gatherroom_guest';
const GUEST_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function readCookieValue(req, name) {
  const cookie = req.headers.get('cookie') || '';
  for (const part of cookie.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) {
      try {
        return decodeURIComponent(rest.join('='));
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** Server-signed guest session used to attribute trivia scores. Clients cannot choose it. */
export async function issueGuestSessionToken(env, sid) {
  const payload = { typ: 'guest', sid, exp: Date.now() + GUEST_SESSION_TTL_MS };
  const body = base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await hmacSign(getSessionSecret(env), 'guest:' + body);
  return body + '.' + sig;
}

export async function verifyGuestSessionToken(env, token) {
  if (!token || typeof token !== 'string' || token.length > 512) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = await hmacSign(getSessionSecret(env), 'guest:' + body);
  if (!safeEqual(sig, expected)) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(base64UrlDecode(body)));
    if (!parsed || parsed.typ !== 'guest' || typeof parsed.sid !== 'string') return null;
    if (!/^gs_[A-Za-z0-9_-]{16,64}$/.test(parsed.sid)) return null;
    if (typeof parsed.exp !== 'number' || parsed.exp < Date.now()) return null;
    return { sid: parsed.sid };
  } catch {
    return null;
  }
}

function newGuestSid() {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  return 'gs_' + base64UrlEncode(bytes);
}

function guestCookieHeader(token) {
  const maxAge = Math.floor(GUEST_SESSION_TTL_MS / 1000);
  return GUEST_COOKIE_NAME + '=' + encodeURIComponent(token) + '; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=' + maxAge;
}

function sessionCookieHeader(token) {
  const maxAge = Math.floor(SESSION_TTL_MS / 1000);
  return SESSION_COOKIE_NAME + '=' + encodeURIComponent(token) + '; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=' + maxAge;
}

// ── Pi Platform GET /v2/me Server-Side Verification ──────────────────────────
export function piPlatformMeUrl(env) {
  const explicit = env && typeof env.PI_PLATFORM_ME_URL === 'string' ? env.PI_PLATFORM_ME_URL.trim() : '';
  if (explicit) return explicit;
  const base = String((env && (env.PI_API_URL || env.PI_PLATFORM_API_URL)) || DEFAULT_PI_API_BASE)
    .trim()
    .replace(/\/+$/, '');
  if (base.endsWith('/v2/me')) return base;
  return base + '/v2/me';
}

export async function verifyWithPiPlatformMe(env, accessToken, fetchImpl = fetch) {
  if (!accessToken || typeof accessToken !== 'string' || accessToken.trim().length < 6) {
    return { error: 'Missing or malformed Pi accessToken' };
  }
  const url = piPlatformMeUrl(env);
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Authorization: 'Bearer ' + accessToken.trim(),
        Accept: 'application/json',
      },
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined,
    });
    if (!res.ok) {
      return { error: 'Pi Platform rejected token (HTTP ' + res.status + ')' };
    }
    const data = await res.json();
    const uid = typeof data?.uid === 'string' ? data.uid.trim() : '';
    const username = typeof data?.username === 'string' ? data.username.trim() : '';
    if (!uid || !username) {
      return { error: 'Pi Platform response missing uid or username' };
    }
    return { uid, username };
  } catch (err) {
    return { error: 'Pi Platform verification failed: ' + String(err?.message || err) };
  }
}

// ── Seeded Interactive State ─────────────────────────────────────────────────
function makeSvgPhoto(title, subtitle, c1, c2, emoji) {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600">' +
    '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="' + c1 + '"/><stop offset="100%" stop-color="' + c2 + '"/></linearGradient></defs>' +
    '<rect width="800" height="600" fill="url(#g)"/>' +
    '<circle cx="670" cy="120" r="110" fill="rgba(255,255,255,0.12)"/>' +
    '<circle cx="140" cy="490" r="140" fill="rgba(255,255,255,0.08)"/>' +
    '<text x="400" y="255" text-anchor="middle" font-size="96">' + emoji + '</text>' +
    '<text x="400" y="355" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="700" font-size="34" fill="#FFFFFF">' + title + '</text>' +
    '<text x="400" y="405" text-anchor="middle" font-family="system-ui,sans-serif" font-size="22" fill="rgba(255,255,255,0.88)">' + subtitle + '</text>' +
    '</svg>';
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

function createSeededRoom(code) {
  const now = new Date().toISOString();
  return {
    id: 'room_' + code.toLowerCase(),
    code: code.toUpperCase(),
    title: 'Maya & Jordan — Sunset Reception',
    eventType: 'wedding',
    hostUid: 'pi_host_maya',
    hostUsername: 'maya_celebrates',
    hostPiHandle: '@maya_celebrates',
    activeMode: 'photos',
    approvalMode: true,
    isFrozen: false,
    safeNamesOnly: true,
    tier: 'event_pass',
    guestLimit: 100,
    photoLimit: 500,
    retentionDays: 90,
    cohostToken: 'cohost_' + code.toLowerCase() + '_94a2',
    announcement: 'Cake cutting at 8:30 PM on the terrace — drop your best dance-floor snaps!',
    createdAt: now,
    guests: [
      { sessionId: 'g_1', displayName: 'Cosmic Otter', teamName: 'Team Coral', isKicked: false },
      { sessionId: 'g_2', displayName: 'Sunny Falcon', teamName: 'Team Indigo', isKicked: false },
      { sessionId: 'g_3', displayName: 'Velvet Panda', teamName: 'Team Coral', isKicked: false },
      { sessionId: 'g_4', displayName: 'Golden Dolphin', teamName: 'Team Gold', isKicked: false },
      { sessionId: 'g_5', displayName: 'Breezy Fox', teamName: 'Team Indigo', isKicked: false },
      { sessionId: 'g_6', displayName: 'Sparkle Koala', teamName: 'Team Gold', isKicked: false },
    ],
    photos: [
      {
        id: 'ph_1',
        guestName: 'Cosmic Otter',
        caption: 'First dance under the string lights!',
        tableTag: 'Table 4',
        challengeId: 'sc_2',
        status: 'approved',
        hearts: 24,
        dataUrl: makeSvgPhoto('First Dance Lights', 'Captured by Cosmic Otter • Table 4', '#F05A3B', '#14162B', '✨'),
        createdAt: now,
      },
      {
        id: 'ph_2',
        guestName: 'Sunny Falcon',
        caption: 'Champagne toast with the whole crew',
        tableTag: 'Table 2',
        challengeId: 'sc_1',
        status: 'approved',
        hearts: 19,
        dataUrl: makeSvgPhoto('Golden Hour Toast', 'Captured by Sunny Falcon • Table 2', '#EAB308', '#312E81', '🥂'),
        createdAt: now,
      },
      {
        id: 'ph_3',
        guestName: 'Velvet Panda',
        caption: 'Photo booth chaos — best night ever',
        tableTag: 'Table 7',
        challengeId: 'sc_3',
        status: 'approved',
        hearts: 15,
        dataUrl: makeSvgPhoto('Photo Booth Crew', 'Captured by Velvet Panda • Table 7', '#10B981', '#14162B', '📸'),
        createdAt: now,
      },
      {
        id: 'ph_4',
        guestName: 'Breezy Fox',
        caption: 'Waiting for host approval on projector!',
        tableTag: 'Table 5',
        challengeId: 'sc_2',
        status: 'pending',
        hearts: 2,
        dataUrl: makeSvgPhoto('Backstage Cake Sneak Peek', 'Pending Host Approval • Table 5', '#6366F1', '#1E1B4B', '🎂'),
        createdAt: now,
      },
    ],
    reactions: [
      { id: 'rx_1', emoji: '🎉', guestName: 'Cosmic Otter', ts: Date.now() - 8000 },
      { id: 'rx_2', emoji: '❤️', guestName: 'Sunny Falcon', ts: Date.now() - 4000 },
    ],
    schedule: [
      { id: 'sch_1', timeLabel: '7:00 PM', title: 'Welcome Drinks & Photo Wall', note: 'Scan table tent QR to share' },
      { id: 'sch_2', timeLabel: '7:45 PM', title: 'Couple Trivia Round (Live)', note: '5 fun facts — bragging rights & podium card!' },
      { id: 'sch_3', timeLabel: '8:30 PM', title: 'Cake Cutting & Wishes', note: 'Leave a 30s voice note in the guestbook' },
      { id: 'sch_4', timeLabel: '9:15 PM', title: 'Door-Prize Spin Wheel', note: 'Free check-in draw — no entry fee' },
    ],
    triviaDecks: [
      {
        id: 'deck_couple',
        title: 'How Well Do You Know Maya & Jordan?',
        source: 'about_us',
        questions: [
          {
            id: 'q1',
            prompt: 'Where did Maya & Jordan meet for their very first coffee?',
            options: ['Harbor Roasters', 'Airport Terminal B', 'Sunday Farmers Market', 'Downtown Library'],
            correctIndex: 0,
          },
          {
            id: 'q2',
            prompt: 'Which song did they play on repeat during their road trip?',
            options: ['September', 'Dreams', 'Golden Hour', 'Mr. Brightside'],
            correctIndex: 2,
          },
          {
            id: 'q3',
            prompt: 'What is their golden retriever’s name?',
            options: ['Biscuit', 'Waffles', 'Mochi', 'Pickles'],
            correctIndex: 1,
          },
          {
            id: 'q4',
            prompt: 'Which city are they heading to for their honeymoon?',
            options: ['Lisbon', 'Kyoto', 'Reykjavik', 'Amalfi'],
            correctIndex: 1,
          },
        ],
      },
    ],
    triviaScores: [
      { sessionId: 'g_1', playerName: 'Cosmic Otter', teamName: 'Team Coral', score: 3450, streak: 4 },
      { sessionId: 'g_2', playerName: 'Sunny Falcon', teamName: 'Team Indigo', score: 3120, streak: 3 },
      { sessionId: 'g_3', playerName: 'Velvet Panda', teamName: 'Team Coral', score: 2890, streak: 2 },
      { sessionId: 'g_4', playerName: 'Golden Dolphin', teamName: 'Team Gold', score: 2410, streak: 2 },
      { sessionId: 'g_5', playerName: 'Breezy Fox', teamName: 'Team Indigo', score: 1980, streak: 1 },
    ],
    polls: [
      {
        id: 'poll_1',
        question: 'Which song should the DJ drop right after cake cutting?',
        options: ['September — Earth, Wind & Fire', 'Uptown Funk — Bruno Mars', 'Dancing Queen — ABBA', 'Shut Up and Dance'],
        votes: [18, 14, 22, 9],
        isOpen: true,
      },
    ],
    icebreakers: [
      {
        id: 'ice_1',
        kind: 'most_likely_to',
        prompt: 'Most likely to steal the microphone at 11 PM?',
        options: ['Table 1 (College Crew)', 'Best Man Devon', 'Aunt Clara', 'Jordan Himself'],
        votes: [9, 17, 12, 6],
      },
      {
        id: 'ice_2',
        kind: 'who_said_it',
        prompt: 'Who said: "We are definitely only getting ONE dog"?',
        options: ['Maya', 'Jordan', 'Both at the same time', 'The Dog Breeder'],
        votes: [4, 21, 8, 2],
      },
    ],
    raffleDraws: [
      { id: 'rf_1', winnerName: 'Golden Dolphin', prizeLabel: 'Table Centerpiece Keepsake (No Entry Fee)', createdAt: now },
    ],
    scavengerChallenges: [
      { id: 'sc_1', title: 'Snap a selfie with the hosts', points: 150 },
      { id: 'sc_2', title: 'Capture the best dance-floor move', points: 200 },
      { id: 'sc_3', title: 'Group cheers with another table', points: 100 },
      { id: 'sc_4', title: 'Find the oldest & youngest guest smiling', points: 250 },
    ],
    guestbook: [
      {
        id: 'gb_1',
        guestName: 'Cosmic Otter',
        message: 'Wishing you a lifetime of road trips, Waffles cuddles, and midnight pancakes!',
        selfieDataUrl: makeSvgPhoto('Cosmic Otter', 'Guestbook Selfie', '#F05A3B', '#EAB308', '🦦'),
        audioDurationSec: 18,
        status: 'approved',
        createdAt: now,
      },
      {
        id: 'gb_2',
        guestName: 'Sunny Falcon',
        message: 'Best reception energy ever! So grateful to celebrate with you both.',
        selfieDataUrl: makeSvgPhoto('Sunny Falcon', 'Guestbook Selfie', '#10B981', '#14162B', '🦅'),
        audioDurationSec: 0,
        status: 'approved',
        createdAt: now,
      },
    ],
    tipReceipts: [
      {
        id: 'tip_1',
        guestName: 'Velvet Panda',
        hostPiHandle: '@maya_celebrates',
        note: 'Honeymoon ramen fund in Kyoto!',
        hostConfirmed: true,
        createdAt: now,
      },
    ],
  };
}

/**
 * Real rooms start empty: no guests, photos, reactions, schedule, trivia, scores,
 * polls, icebreakers, raffle draws, guestbook wishes or tip receipts from the demo wedding.
 */
function createEmptyRoom(code) {
  return {
    ...createSeededRoom(code),
    announcement: '',
    guests: [],
    photos: [],
    reactions: [],
    schedule: [],
    triviaDecks: [],
    triviaScores: [],
    polls: [],
    icebreakers: [],
    raffleDraws: [],
    scavengerChallenges: [],
    guestbook: [],
    tipReceipts: [],
  };
}

/** Optional, clearly labeled sample content a host can opt into when creating a room. */
function starterContent() {
  return {
    triviaDecks: [
      {
        id: 'deck_starter',
        title: 'Starter Trivia (sample questions)',
        source: 'starter',
        questions: [
          { id: 'starter_q1', prompt: 'Starter question: Which planet is known as the Red Planet?', options: ['Venus', 'Mars', 'Jupiter', 'Mercury'], correctIndex: 1 },
          { id: 'starter_q2', prompt: 'Starter question: How many sides does a hexagon have?', options: ['5', '6', '7', '8'], correctIndex: 1 },
          { id: 'starter_q3', prompt: 'Starter question: Which ocean is the largest?', options: ['Atlantic', 'Indian', 'Pacific', 'Arctic'], correctIndex: 2 },
        ],
      },
    ],
    polls: [
      {
        id: 'poll_starter',
        question: 'Starter poll: Which song should play next?',
        options: ['A throwback classic', 'A dance hit', 'A slow song', 'Something upbeat'],
        votes: [0, 0, 0, 0],
        isOpen: true,
      },
    ],
    icebreakers: [
      {
        id: 'ice_starter',
        kind: 'most_likely_to',
        prompt: 'Starter icebreaker: Most likely to start the dance floor?',
        options: ['The hosts', 'The best friends', 'The family table', 'The DJ'],
        votes: [0, 0, 0, 0],
      },
    ],
    scavengerChallenges: [
      { id: 'sc_starter_1', title: 'Starter challenge: Snap a selfie with the hosts', points: 150 },
      { id: 'sc_starter_2', title: 'Starter challenge: Capture the best dance move', points: 200 },
      { id: 'sc_starter_3', title: 'Starter challenge: Group cheers with another table', points: 100 },
    ],
  };
}

function normalizeScavengerTitle(title) {
  return String(title ?? '')
    .trim()
    .replace(/\s+/gu, ' ')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/ς/g, 'σ');
}

const memRooms = new Map();
memRooms.set('DEMO', createSeededRoom('DEMO'));
memRooms.set('DEMO26', createSeededRoom('DEMO26'));

const memLeagues = [
  {
    id: 'lg_1',
    venueName: 'Harbor Pint & Trivia Club',
    seasonLabel: 'Winter 2026 League',
    hostUsername: '@harbor_mc',
    standings: [
      { rank: 1, playerUsername: '@nassau_owls', weeksPlayed: 8, totalPoints: 24850, wins: 4, verifiedPi: true },
      { rank: 2, playerUsername: '@coral_quizzers', weeksPlayed: 8, totalPoints: 23410, wins: 2, verifiedPi: true },
      { rank: 3, playerUsername: '@midnight_spark', weeksPlayed: 7, totalPoints: 21900, wins: 2, verifiedPi: true },
      { rank: 4, playerUsername: '@table_seven', weeksPlayed: 8, totalPoints: 19620, wins: 0, verifiedPi: true },
    ],
  },
  {
    id: 'lg_2',
    venueName: 'St. Jude Community Hall Friday Quiz',
    seasonLabel: 'Season 4 — Family Edition',
    hostUsername: '@pastor_elena',
    standings: [
      { rank: 1, playerUsername: '@youth_choir_a', weeksPlayed: 6, totalPoints: 18400, wins: 3, verifiedPi: true },
      { rank: 2, playerUsername: '@the_bakers', weeksPlayed: 6, totalPoints: 17920, wins: 2, verifiedPi: true },
      { rank: 3, playerUsername: '@sunday_stars', weeksPlayed: 5, totalPoints: 15210, wins: 1, verifiedPi: true },
    ],
  },
];

const photoRateMap = new Map();
function checkPhotoRateLimit(roomCode, guestKey) {
  const key = roomCode + ':' + guestKey;
  const cutoff = Date.now() - 60 * 60 * 1000;
  const timestamps = (photoRateMap.get(key) || []).filter((t) => t > cutoff);
  if (timestamps.length >= PHOTO_RATE_LIMIT_PER_HOUR) return false;
  timestamps.push(Date.now());
  photoRateMap.set(key, timestamps);
  return true;
}

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code = '';
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  for (let i = 0; i < 4; i++) code += chars[bytes[i] % chars.length];
  return code;
}

// ── Persistent room storage (Cloudflare D1) ──────────────────────────────────
// Rooms live in the in-memory memRooms map only when no D1 binding is present.
// When env.DB is bound AND migration 0002 (room_states) has been applied, every
// room is stored as one JSON document with a version column:
//   * reads load the document from D1, so any Worker instance sees the same rooms;
//   * writes use optimistic concurrency: UPDATE ... WHERE version = <loaded version>.
//     If another request wrote first, the whole request is re-run against fresh data
//     (up to ROOM_WRITE_MAX_ATTEMPTS), so concurrent writes are never lost.
//   * creating a room uses INSERT ... ON CONFLICT DO NOTHING, so two instances can
//     never store two different rooms under the same code.
// If D1 is bound but the table is missing, or D1 errors, room requests return
// 503 ROOM_STORAGE_UNAVAILABLE. They never fall back to memRooms: a fallback let a
// new Worker instance serve 404 for existing rooms and lose rooms and photos that
// were written to memory during the failure window. Memory is used only when no
// D1 binding is present (current production).
const ROOM_WRITE_MAX_ATTEMPTS = 25;
const d1SchemaReady = new WeakSet();

class RoomWriteConflict extends Error {}

class RoomStorageUnavailable extends Error {}

function isD1Bound(env) {
  return Boolean(env && env.DB);
}

async function getRoomDb(env) {
  const db = env.DB;
  if (typeof db.prepare !== 'function') throw new RoomStorageUnavailable('D1 binding is not usable');
  if (d1SchemaReady.has(db)) return db;
  try {
    await db.prepare('SELECT code FROM room_states LIMIT 1').first();
  } catch (err) {
    throw new RoomStorageUnavailable('D1 schema check failed: ' + (err && err.message ? err.message : 'unknown error'));
  }
  d1SchemaReady.add(db);
  return db;
}

function roomStorageUnavailable() {
  return json(
    {
      error: 'ROOM_STORAGE_UNAVAILABLE',
      message: 'Room storage is temporarily unavailable. Nothing was changed. Please try again in a moment.',
    },
    503,
    { 'retry-after': '5' }
  );
}

// ── Photo size limits ───────────────────────────────────────────────────────
// Photos and selfies are stored inline in the room document (unless the optional
// R2 bucket MEDIA is bound). D1 allows at most 2,000,000 bytes per row, so a single
// upload is capped well below that and the whole room document is capped under it.
// Oversized uploads and full rooms are rejected with 413 before anything is saved.
const MAX_PHOTO_DATA_URL_BYTES = 1024 * 1024; // 1 MiB of data URL text (~750 KiB image)
const ROOM_STATE_MAX_BYTES = 1800000; // stay under D1's 2,000,000-byte row limit

function utf8Bytes(text) {
  return new TextEncoder().encode(String(text)).length;
}

function photoTooLarge() {
  return json(
    {
      error: 'PHOTO_TOO_LARGE',
      message: 'This photo is too large. Please choose a smaller photo (up to about 750 KB after compression).',
    },
    413
  );
}

function roomStorageFull(message) {
  return json({ error: 'ROOM_STORAGE_FULL', message }, 413);
}

function roomWouldExceedStorage(room) {
  return utf8Bytes(JSON.stringify(room)) > ROOM_STATE_MAX_BYTES;
}

// ── Optional R2 photo storage ───────────────────────────────────────────────
// R2 is not enabled on the Cloudflare account and MEDIA is not bound, so this path
// is inactive in production. If MEDIA is ever bound, uploaded photo and selfie
// images are written to R2 and the room document keeps only a same-origin media
// URL, which keeps room documents small. Reads go through
// GET /api/rooms/:code/media/:kind/:id, which applies the same visibility rules as
// the room view. If an R2 write fails, the request returns 503 and nothing is saved.
function mediaBucket(env) {
  const bucket = env && env.MEDIA;
  return bucket && typeof bucket.put === 'function' && typeof bucket.get === 'function' ? bucket : null;
}

function mediaUrl(code, kind, id) {
  return '/api/rooms/' + encodeURIComponent(code) + '/media/' + kind + '/' + encodeURIComponent(id);
}

function mediaKey(code, kind, id) {
  return 'rooms/' + String(code).toUpperCase() + '/' + kind + '/' + id;
}

function decodeImageDataUrl(dataUrl) {
  const m = /^data:(image\/[a-zA-Z0-9.+-]+)((?:;[a-zA-Z0-9-]+=[^;,]*)*)(;base64)?,([\s\S]*)$/.exec(dataUrl);
  if (!m) return null;
  try {
    if (m[3]) {
      const bin = atob(m[4].replace(/\s/g, ''));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return { contentType: m[1], bytes };
    }
    return { contentType: m[1] + (m[2] || ''), bytes: new TextEncoder().encode(decodeURIComponent(m[4])) };
  } catch {
    return null;
  }
}

/** Returns the value to store in the room document: the data URL itself, or an R2 media URL. */
async function storeRoomImage(env, code, kind, id, dataUrl) {
  const bucket = mediaBucket(env);
  if (!bucket || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return dataUrl;
  const decoded = decodeImageDataUrl(dataUrl);
  if (!decoded) return dataUrl;
  try {
    await bucket.put(mediaKey(code, kind, id), decoded.bytes, { httpMetadata: { contentType: decoded.contentType } });
  } catch (err) {
    throw new RoomStorageUnavailable('R2 write failed: ' + (err && err.message ? err.message : 'unknown error'));
  }
  return mediaUrl(code, kind, id);
}

function memoryRoomStore() {
  return {
    persistent: false,
    async get(code) {
      const room = memRooms.get(code);
      return room ? { room, version: 0, original: null } : null;
    },
    async list() {
      return Array.from(memRooms.values());
    },
    async has(code) {
      return memRooms.has(code);
    },
    async insert(room) {
      if (memRooms.has(room.code)) return false;
      memRooms.set(room.code, room);
      return true;
    },
    async commit(loaded, room) {
      memRooms.set(room.code, room);
      return true;
    },
  };
}

function parseRoomRow(row) {
  if (!row) return null;
  try {
    const room = JSON.parse(row.state_json);
    if (!room || typeof room.code !== 'string') return null;
    return { room, version: Number(row.version) || 1, original: row.state_json };
  } catch {
    return null;
  }
}

function d1RoomStore(db) {
  async function seedDemo(code) {
    const seed = createSeededRoom(code);
    await db
      .prepare('INSERT INTO room_states (code, host_uid, version, state_json) VALUES (?, ?, 1, ?) ON CONFLICT(code) DO NOTHING')
      .bind(code, String(seed.hostUid || ''), JSON.stringify(seed))
      .run();
  }
  return {
    persistent: true,
    async get(code) {
      let row = await db.prepare('SELECT state_json, version FROM room_states WHERE code = ?').bind(code).first();
      if (!row && isDemoRoomCode(code)) {
        await seedDemo(code);
        row = await db.prepare('SELECT state_json, version FROM room_states WHERE code = ?').bind(code).first();
      }
      return parseRoomRow(row);
    },
    async list() {
      for (const code of DEMO_ROOM_CODES) {
        const row = await db.prepare('SELECT code FROM room_states WHERE code = ?').bind(code).first();
        if (!row) await seedDemo(code);
      }
      const res = await db.prepare('SELECT state_json, version FROM room_states').all();
      return (res.results || []).map((r) => parseRoomRow(r)).filter(Boolean).map((x) => x.room);
    },
    async has(code) {
      if (isDemoRoomCode(code)) return true;
      const row = await db.prepare('SELECT code FROM room_states WHERE code = ?').bind(code).first();
      return Boolean(row);
    },
    async insert(room) {
      const res = await db
        .prepare('INSERT INTO room_states (code, host_uid, version, state_json) VALUES (?, ?, 1, ?) ON CONFLICT(code) DO NOTHING')
        .bind(room.code, String(room.hostUid || ''), JSON.stringify(room))
        .run();
      const changes = res && res.meta && typeof res.meta.changes === 'number' ? res.meta.changes : 1;
      return changes > 0;
    },
    async commit(loaded, room) {
      const next = JSON.stringify(room);
      if (next === loaded.original) return true;
      const res = await db
        .prepare("UPDATE room_states SET state_json = ?, host_uid = ?, version = version + 1, updated_at = datetime('now') WHERE code = ? AND version = ?")
        .bind(next, String(room.hostUid || ''), room.code, loaded.version)
        .run();
      const changes = res && res.meta && typeof res.meta.changes === 'number' ? res.meta.changes : 0;
      return changes > 0;
    },
  };
}

async function generateUniqueRoomCode(store) {
  for (let i = 0; i < 20; i++) {
    const code = generateRoomCode();
    if (!(await store.has(code))) return code;
  }
  throw new Error('Could not allocate a room code');
}

// ── Live Public PegPay Rate (Service Binding first, public URL fallback) ─────
// Mirrors PLU-Lumina 46ce7ba / BazaarNet a50889e: when env.PEGPAY is a Cloudflare
// Service Binding (PEGPAY -> pi-gateway), GET /v1/dashboard/price goes to
// https://pegpay.internal through the binding (avoids pages.dev -> pages.dev Error 1042).
const DEFAULT_PEGPAY_API_URL = 'https://pi-gateway-app.pages.dev';
const PEGPAY_SERVICE_ORIGIN = 'https://pegpay.internal';
const PEGPAY_TIMEOUT_MS = 4500;
const PEGPAY_LAST_KNOWN_TTL_MS = 15 * 60 * 1000;
const pegPayLastKnownRates = new Map();

export function resetPegPayRateCache() {
  pegPayLastKnownRates.clear();
}

export function getPegPayTransport(env) {
  const useBinding = Boolean(env && env.PEGPAY && typeof env.PEGPAY.fetch === 'function');
  const rawUrl = env && typeof env.PEGPAY_API_URL === 'string' ? env.PEGPAY_API_URL.trim() : '';
  const publicBase = (rawUrl || DEFAULT_PEGPAY_API_URL).replace(/\/+$/, '');
  return {
    useBinding,
    url: (useBinding ? PEGPAY_SERVICE_ORIGIN : publicBase) + '/v1/dashboard/price',
    cacheKey: useBinding ? 'service:PEGPAY' : publicBase,
  };
}

/**
 * Fetch the live Pi/USD rate from PegPay GET /v1/dashboard/price.
 * 4.5s timeout; on failure uses the 15-minute last-known-good rate, then the static reference rate.
 */
export async function fetchPegPayPiUsdRate(env, fetchImpl = fetch) {
  const t = getPegPayTransport(env);
  try {
    const init = {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(PEGPAY_TIMEOUT_MS) : undefined,
    };
    const res = t.useBinding ? await env.PEGPAY.fetch(t.url, init) : await fetchImpl(t.url, init);
    if (res && res.ok) {
      const data = await res.json().catch(() => null);
      const rawRate = data && typeof data === 'object' ? (data.piUsdRate ?? data.priceUsd) : null;
      const rate = typeof rawRate === 'number' ? rawRate : typeof rawRate === 'string' && rawRate.trim() ? Number(rawRate) : NaN;
      if (Number.isFinite(rate) && rate > 0) {
        pegPayLastKnownRates.set(t.cacheKey, { rate, savedAt: Date.now() });
        return { piUsdRate: rate, rateSource: 'pegpay', transport: t.useBinding ? 'service_binding' : 'public_url' };
      }
    }
  } catch {
    // fall through to cached / reference rate
  }
  const cached = pegPayLastKnownRates.get(t.cacheKey);
  if (cached && Date.now() - cached.savedAt <= PEGPAY_LAST_KNOWN_TTL_MS && cached.rate > 0) {
    return { piUsdRate: cached.rate, rateSource: 'last_known', transport: t.useBinding ? 'service_binding' : 'public_url' };
  }
  return { piUsdRate: REFERENCE_PI_USD, rateSource: 'fallback', transport: t.useBinding ? 'service_binding' : 'public_url' };
}

function computePiQuote(usdCents, rateInfo) {
  const rate = rateInfo && Number.isFinite(rateInfo.piUsdRate) && rateInfo.piUsdRate > 0 ? rateInfo.piUsdRate : REFERENCE_PI_USD;
  const meta = { rateSource: (rateInfo && rateInfo.rateSource) || 'fallback' };
  if (usdCents <= 0) {
    return { piSubtotal: '0.00', piNetworkFee: '0.00', piTotal: '0.00', rateUsdPerPi: rate, ...meta };
  }
  const usd = usdCents / 100;
  const subtotal = usd / rate;
  const networkFee = 0.01;
  const total = subtotal + networkFee;
  return {
    piSubtotal: subtotal.toFixed(2),
    piNetworkFee: networkFee.toFixed(2),
    piTotal: total.toFixed(2),
    rateUsdPerPi: rate,
    ...meta,
  };
}

// ── Host / Co-Host Authorization ─────────────────────────────────────────────
const DEMO_ROOM_CODES = new Set(['DEMO', 'DEMO26']);

export function isDemoRoomCode(code) {
  return DEMO_ROOM_CODES.has(String(code || '').toUpperCase());
}

function generateCohostToken() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return 'ch_' + base64UrlEncode(bytes);
}

function readSuppliedCohostToken(req, body) {
  const header = (req.headers.get('x-cohost-token') || '').trim();
  if (header) return header;
  if (body && typeof body.cohostToken === 'string') return body.cohostToken.trim();
  return '';
}

/**
 * Real rooms: host = verified Pi session with session.uid === room.hostUid,
 * or a valid room cohostToken (x-cohost-token header or cohostToken body field).
 * 401 when no credential supplied; 403 when a credential is supplied but not authorized.
 * Seeded DEMO / DEMO26 rooms stay open for sandbox preview.
 */
async function authorizeHostAction(req, env, room, body) {
  if (isDemoRoomCode(room.code)) return { ok: true, role: 'demo' };
  const session = await verifySessionToken(env, readCookieSession(req));
  if (session && session.uid === room.hostUid) return { ok: true, role: 'host', session };
  const supplied = readSuppliedCohostToken(req, body);
  if (supplied && typeof room.cohostToken === 'string' && room.cohostToken && safeEqual(supplied, room.cohostToken)) {
    return { ok: true, role: 'cohost', session };
  }
  if (supplied || session) {
    return {
      ok: false,
      response: json({ error: 'FORBIDDEN', message: 'Only the room host or a co-host can do this.' }, 403),
    };
  }
  return {
    ok: false,
    response: json({ error: 'UNAUTHORIZED', message: 'Sign in with Pi as the host, or use a co-host link.' }, 401),
  };
}

function wantsDemoHostView(req, body) {
  const header = (req.headers.get('x-demo-host') || '').trim().toLowerCase();
  if (header === '1' || header === 'true') return true;
  return Boolean(body && body.demoHost === true);
}

async function viewerRoomAccess(req, env, room, body, _options = {}) {
  // Demo rooms default to the filtered guest view (approved photos only, no guest
  // sessionIds, never cohostToken, no hostUid). Visitors only receive pending/hidden
  // demo photos when they explicitly opt into demo host view (x-demo-host: 1).
  // Running a demo command or moderation action does NOT opt the caller in.
  if (isDemoRoomCode(room.code)) {
    return {
      includeHostData: wantsDemoHostView(req, body),
      includeCohost: false,
    };
  }
  // Real rooms grant host data and cohostToken only to the verified host or a valid co-host.
  const auth = await authorizeHostAction(req, env, room, body);
  return {
    includeHostData: auth.ok,
    includeCohost: auth.ok,
  };
}

function sanitizeGuestForPublic(guest) {
  const { sessionId: _sessionId, ...publicGuest } = guest;
  return publicGuest;
}

function sanitizeTriviaScoreForPublic(entry) {
  const { sessionId: _sessionId, ...publicScore } = entry;
  return publicScore;
}

function roomView(room, access) {
  const includeHostData = typeof access === 'boolean' ? access : Boolean(access?.includeHostData);
  const includeCohost =
    typeof access === 'boolean'
      ? access && !isDemoRoomCode(room.code)
      : Boolean(access?.includeCohost) && !isDemoRoomCode(room.code);
  if (includeHostData) {
    if (includeCohost) return room;
    const { cohostToken: _cohostToken, ...rest } = room;
    return rest;
  }
  // Guest view: never expose the host's Pi uid.
  const { cohostToken: _cohostToken, hostUid: _hostUid, ...rest } = room;
  return {
    ...rest,
    photos: Array.isArray(room.photos) ? room.photos.filter((ph) => ph.status === 'approved') : [],
    guests: Array.isArray(room.guests) ? room.guests.map(sanitizeGuestForPublic) : [],
    triviaScores: Array.isArray(room.triviaScores) ? room.triviaScores.map(sanitizeTriviaScoreForPublic) : [],
  };
}

async function readJsonBody(req) {
  try {
    return await req.json();
  } catch {
    return {};
  }
}

export async function handleApi(req, url, env, fetchImpl = fetch) {
  const p = url.pathname;
  const isRoomRoute = p === '/api/rooms' || p.startsWith('/api/rooms/');
  if (!isRoomRoute || !isD1Bound(env)) {
    try {
      return await handleApiWithStore(req, url, env, fetchImpl, memoryRoomStore());
    } catch (err) {
      if (err instanceof RoomStorageUnavailable) return roomStorageUnavailable();
      throw err;
    }
  }
  let db;
  try {
    db = await getRoomDb(env);
  } catch (err) {
    if (err instanceof RoomStorageUnavailable) return roomStorageUnavailable();
    throw err;
  }

  const attempts = req.method === 'GET' || req.method === 'HEAD' ? 1 : ROOM_WRITE_MAX_ATTEMPTS;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await handleApiWithStore(req.clone(), url, env, fetchImpl, d1RoomStore(db));
    } catch (err) {
      if (err instanceof RoomWriteConflict) continue;
      if (err instanceof RoomStorageUnavailable) return roomStorageUnavailable();
      // Any other failure while D1 is the room store (read/write error, bad row) is a
      // storage failure: answer 503 instead of falling back to memory or throwing.
      console.error('GatherRoom D1 room request failed:', err && err.message ? err.message : err);
      return roomStorageUnavailable();
    }
  }
  return json(
    { error: 'ROOM_BUSY', message: 'This room is getting a lot of updates right now. Please try again.' },
    409
  );
}

const CHECKOUT_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const CHECKOUT_IDEMPOTENCY_MAX_ENTRIES = 1000;
const checkoutRequests = new Map();

async function checkoutOrderId(uid, key) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(['gatherroom-checkout-v1', uid, key])));
  return 'pp_' + Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

function checkoutEdgeCache() {
  const cache = typeof globalThis.caches !== 'undefined' ? globalThis.caches.default : null;
  return cache && typeof cache.match === 'function' && typeof cache.put === 'function' ? cache : null;
}

function pruneCheckoutRequests(now) {
  for (const [id, entry] of checkoutRequests) {
    if (entry.expiresAt <= now && !entry.pending) checkoutRequests.delete(id);
  }
  while (checkoutRequests.size >= CHECKOUT_IDEMPOTENCY_MAX_ENTRIES) {
    let removed = false;
    for (const [id, entry] of checkoutRequests) {
      if (!entry.pending) {
        checkoutRequests.delete(id);
        removed = true;
        break;
      }
    }
    if (!removed) return false;
  }
  return true;
}

async function idempotentCheckout(env, fetchImpl, session, item, key) {
  const orderId = await checkoutOrderId(session.uid, key);
  const cacheKey = new Request('https://checkout-idempotency.internal/' + orderId, { method: 'GET' });

  let entry = checkoutRequests.get(orderId);
  if (entry && entry.expiresAt <= Date.now() && !entry.pending) {
    checkoutRequests.delete(orderId);
    entry = undefined;
  }
  if (!entry) {
    if (!pruneCheckoutRequests(Date.now())) {
      return json({ error: 'CHECKOUT_UNAVAILABLE' }, 503);
    }
    entry = { sku: item.sku, expiresAt: Date.now() + CHECKOUT_IDEMPOTENCY_TTL_MS, pending: true, promise: null };
    const current = entry;
    current.promise = (async () => {
      const cache = checkoutEdgeCache();
      if (cache) {
        try {
          const cached = await cache.match(cacheKey);
          if (cached) {
            const saved = await cached.json();
            if (saved && saved.order && saved.order.orderId === orderId && typeof saved.order.sku === 'string') {
              current.sku = saved.order.sku;
              return saved.order;
            }
          }
        } catch (err) {
          console.error('Checkout cache read failed:', err && err.name ? err.name : 'Error');
        }
      }

      const quote = computePiQuote(item.usdCents, await fetchPegPayPiUsdRate(env, fetchImpl));
      const order = {
        orderId,
        sku: item.sku,
        name: item.name,
        status: 'ready_for_pi_wallet',
        ...quote,
        attribution: 'Powered by PegPay',
        custody: 'non-custodial',
      };
      if (cache) {
        try {
          await cache.put(
            cacheKey,
            new Response(JSON.stringify({ order }), {
              headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=86400' },
            })
          );
        } catch (err) {
          console.error('Checkout cache write failed:', err && err.name ? err.name : 'Error');
        }
      }
      return order;
    })();
    checkoutRequests.set(orderId, current);
    current.promise.then(
      () => { current.pending = false; },
      () => {
        current.pending = false;
        if (checkoutRequests.get(orderId) === current) checkoutRequests.delete(orderId);
      }
    );
  }

  const order = await entry.promise;
  if (order.sku !== item.sku) {
    return json({ error: 'IDEMPOTENCY_KEY_CONFLICT' }, 409);
  }
  return json(order);
}

async function handleApiWithStore(req, url, env, fetchImpl, rooms) {
  const p = url.pathname;
  const m = req.method;
  const seg = p.split('/').filter(Boolean);

  if (p === '/api/health' || p === '/health' || p === '/healthz') {
    return json({ ok: true, service: 'gatherroom', d1Bound: Boolean(env && env.DB), r2Bound: Boolean(env && env.MEDIA) });
  }

  // ── Auth: Pi-only ──
  if (p === '/api/auth/pi' && m === 'POST') {
    const body = await readJsonBody(req);
    if (body && (body.email || body.password || body.gmail)) {
      return json({ error: 'Pi-only authentication. Email/password login is not supported.' }, 400);
    }
    const accessToken = typeof body?.accessToken === 'string' ? body.accessToken.trim() : '';
    if (!accessToken) {
      return json({ error: 'Missing Pi accessToken' }, 400);
    }
    const identity = await verifyWithPiPlatformMe(env, accessToken, fetchImpl);
    if (!identity || identity.error) {
      return json({ error: 'Invalid Pi access token', detail: identity?.error }, 401);
    }
    const sessionToken = await issueSessionToken(env, identity);
    return json(
      { user: { uid: identity.uid, username: identity.username }, sessionToken },
      200,
      { 'set-cookie': sessionCookieHeader(sessionToken) }
    );
  }

  if (p === '/api/auth/me' && m === 'GET') {
    const session = await verifySessionToken(env, readCookieSession(req));
    // Signed-out visitors get 200 { authenticated: false } so the initial page load
    // never logs a 401 console error. Protected endpoints still return 401.
    if (!session) return json({ authenticated: false, user: null });
    return json({ authenticated: true, user: session });
  }

  if (p === '/api/auth/logout' && m === 'POST') {
    return json({ ok: true }, 200, {
      'set-cookie': SESSION_COOKIE_NAME + '=; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=0',
    });
  }

  // ── Rooms ──
  if (p === '/api/rooms' && m === 'GET') {
    const session = await verifySessionToken(env, readCookieSession(req));
    const visibleRooms = (await rooms.list()).filter(
      (r) => isDemoRoomCode(r.code) || (session && r.hostUid === session.uid)
    );
    const list = visibleRooms.map((r) => ({
      id: r.id,
      code: r.code,
      title: r.title,
      eventType: r.eventType,
      activeMode: r.activeMode,
      guestCount: r.guests.filter((g) => !g.isKicked).length,
      approvedPhotoCount: r.photos.filter((ph) => ph.status === 'approved').length,
      tier: r.tier,
    }));
    return json({ rooms: list });
  }

  if (p === '/api/rooms' && m === 'POST') {
    const session = await verifySessionToken(env, readCookieSession(req));
    if (!session) {
      return json({ error: 'UNAUTHORIZED', message: 'Sign in with Pi to create an event room.' }, 401);
    }
    const body = await readJsonBody(req);
    const title = String(body?.title || '').trim().slice(0, 80);
    if (!title) return json({ error: 'Room title is required' }, 400);
    let code = await generateUniqueRoomCode(rooms);
    const hostUsername = session.username;
    const hostPiHandle = ('@' + hostUsername.replace(/^@/, '')).slice(0, 40);
    const base = createEmptyRoom(code);
    const starter = body?.starterContent === true ? starterContent() : {};
    const room = {
      ...base,
      ...starter,
      id: 'room_' + code.toLowerCase(),
      code,
      title,
      eventType: String(body?.eventType || 'wedding').slice(0, 24),
      hostUid: session.uid,
      cohostToken: generateCohostToken(),
      hostUsername,
      hostPiHandle,
      approvalMode: body?.approvalMode !== false,
      safeNamesOnly: body?.safeNamesOnly !== false,
      tier: 'free',
      guestLimit: 15,
      photoLimit: 50,
      retentionDays: 14,
      announcement: 'Welcome to ' + title + '! Scan the QR code to share photos and join live trivia.',
      starterContent: body?.starterContent === true,
    };
    for (let i = 0; !(await rooms.insert(room)); i++) {
      if (i >= 10) return json({ error: 'Could not allocate a room code' }, 503);
      code = await generateUniqueRoomCode(rooms);
      room.code = code;
      room.id = 'room_' + code.toLowerCase();
    }
    return json({ room }, 201); // creator is the verified host, so cohostToken is included
  }

  if (seg[1] === 'rooms' && seg[2]) {
    const code = seg[2].toUpperCase();
    const loaded = await rooms.get(code);
    if (!loaded) return json({ error: 'Room not found' }, 404);
    const room = loaded.room;
    const response = await handleRoomRequest(req, env, seg, m, code, room);
    if (m !== 'GET' && m !== 'HEAD') {
      const saved = await rooms.commit(loaded, room);
      if (!saved) throw new RoomWriteConflict('room ' + code + ' changed during this request');
    }
    return response;
  }

  // ── Leagues ──
  if (p === '/api/leagues' && m === 'GET') {
    return json({ leagues: memLeagues });
  }

  // Batch live quotes for /pricing: one PegPay rate fetch shared by every tier so all cards
  // (and the checkout modal) show the exact same Pi totals the server computes at checkout.
  if (p === '/api/pegpay/quotes' && m === 'GET') {
    const rateInfo = await fetchPegPayPiUsdRate(env, fetchImpl);
    const quotedAt = new Date().toISOString();
    return json({
      quotes: PEGPAY_CATALOG.map((item) => ({ sku: item.sku, name: item.name, ...computePiQuote(item.usdCents, rateInfo) })),
      rateSource: rateInfo.rateSource,
      quotedAt,
      attribution: 'Powered by PegPay',
      custody: 'non-custodial',
    });
  }

  if (p === '/api/pegpay/quote' && (m === 'GET' || m === 'POST')) {
    const sku = m === 'GET' ? url.searchParams.get('sku') || 'event_pass' : (await readJsonBody(req))?.sku || 'event_pass';
    const item = PEGPAY_CATALOG.find((x) => x.sku === sku);
    if (!item) return json({ error: 'Unknown SKU' }, 404);
    const quote = computePiQuote(item.usdCents, await fetchPegPayPiUsdRate(env, fetchImpl));
    return json({
      sku: item.sku,
      name: item.name,
      ...quote,
      attribution: 'Powered by PegPay',
      custody: 'non-custodial',
    });
  }

  if (p === '/api/pegpay/checkout' && m === 'POST') {
    const session = await verifySessionToken(env, readCookieSession(req));
    if (!session) {
      return json({ error: 'UNAUTHORIZED', message: 'Sign in with Pi to check out.' }, 401);
    }
    const piKey = env && typeof env.PI_API_KEY === 'string' ? env.PI_API_KEY.trim() : '';
    const pegpayKey = env && typeof env.PEGPAY_API_KEY === 'string' ? env.PEGPAY_API_KEY.trim() : '';
    if (!piKey || !pegpayKey) {
      return json(
        {
          error: 'BILLING_RAIL_UNAVAILABLE',
          message: 'Pi checkout is not available right now. Nothing was charged and your selection is safe.',
        },
        503
      );
    }
    const body = await readJsonBody(req);
    const idempotencyKey = req.headers.get('idempotency-key');
    if (idempotencyKey !== null && !/^[A-Za-z0-9_-]{8,128}$/.test(idempotencyKey)) {
      return json({ error: 'INVALID_IDEMPOTENCY_KEY' }, 400);
    }
    // Authenticated retries return the original order even if the catalog has since changed.
    const item = PEGPAY_CATALOG.find((x) => x.sku === body?.sku);
    if (idempotencyKey !== null) {
      if (!item) {
        const previousId = await checkoutOrderId(session.uid, idempotencyKey);
        const previous = checkoutRequests.get(previousId);
        if (previous && previous.expiresAt > Date.now()) {
          return json({ error: 'IDEMPOTENCY_KEY_CONFLICT' }, 409);
        }
        return json({ error: 'UNKNOWN_SKU' }, 404);
      }
      return idempotentCheckout(env, fetchImpl, session, item, idempotencyKey);
    }
    if (!item) return json({ error: 'Unknown SKU' }, 404);
    const quote = computePiQuote(item.usdCents, await fetchPegPayPiUsdRate(env, fetchImpl));
    return json({
      orderId: 'pp_' + crypto.randomUUID().slice(0, 10),
      sku: item.sku,
      name: item.name,
      status: 'ready_for_pi_wallet',
      ...quote,
      attribution: 'Powered by PegPay',
      custody: 'non-custodial',
    });
  }

  return json({ error: 'API route not found' }, 404);
}

async function handleRoomRequest(req, env, seg, m, code, room) {
    if (seg[3] === 'media' && seg[4] && seg[5] && seg.length === 6 && (m === 'GET' || m === 'HEAD')) {
      const bucket = mediaBucket(env);
      if (!bucket) return json({ error: 'Media not found' }, 404);
      const kind = seg[4];
      const id = decodeURIComponent(seg[5]);
      const access = await viewerRoomAccess(req, env, room, null);
      let stored = '';
      if (kind === 'photos') {
        const ph = (room.photos || []).find((x) => x.id === id);
        if (!ph || (ph.status !== 'approved' && !access.includeHostData)) return json({ error: 'Media not found' }, 404);
        stored = ph.dataUrl;
      } else if (kind === 'selfies') {
        const entry = (room.guestbook || []).find((x) => x.id === id);
        if (!entry) return json({ error: 'Media not found' }, 404);
        stored = entry.selfieDataUrl;
      }
      if (stored !== mediaUrl(room.code, kind, id)) return json({ error: 'Media not found' }, 404);
      let obj;
      try {
        obj = await bucket.get(mediaKey(room.code, kind, id));
      } catch (err) {
        throw new RoomStorageUnavailable('R2 read failed');
      }
      if (!obj) return json({ error: 'Media not found' }, 404);
      const headers = new Headers({
        'content-type': (obj.httpMetadata && obj.httpMetadata.contentType) || 'application/octet-stream',
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
        vary: 'Cookie, x-cohost-token',
      });
      return new Response(m === 'HEAD' ? null : obj.body, { status: 200, headers });
    }

    if (seg.length === 3 && m === 'GET') {
      const access = await viewerRoomAccess(req, env, room, null);
      return json({ room: roomView(room, access) });
    }

    if (seg[3] === 'command' && m === 'POST') {
      const body = await readJsonBody(req);
      const auth = await authorizeHostAction(req, env, room, body);
      if (!auth.ok) return auth.response;
      if (typeof body.activeMode === 'string') room.activeMode = body.activeMode;
      if (typeof body.approvalMode === 'boolean') room.approvalMode = body.approvalMode;
      if (typeof body.isFrozen === 'boolean') room.isFrozen = body.isFrozen;
      if (typeof body.safeNamesOnly === 'boolean') room.safeNamesOnly = body.safeNamesOnly;
      if (typeof body.announcement === 'string') room.announcement = body.announcement.slice(0, 180);
      if (typeof body.kickSessionId === 'string') {
        const g = room.guests.find((x) => x.sessionId === body.kickSessionId);
        if (g) g.isKicked = true;
      }
      return json({ room: roomView(room, await viewerRoomAccess(req, env, room, body)) });
    }

    if (seg[3] === 'photos' && seg.length === 4 && m === 'POST') {
      if (room.isFrozen) return json({ error: 'Room is currently paused by the host' }, 423);
      const body = await readJsonBody(req);
      if (isDemoRoomCode(room.code) && typeof body?.dataUrl === 'string' && body.dataUrl.trim().length > 0) {
        return json(
          {
            error: 'DEMO_PRIVATE_UPLOAD_DISABLED',
            message:
              'Private photo uploads are disabled in public demo rooms. Use Sample Snap to test the wall, or sign in with Pi to create your own private room.',
          },
          400
        );
      }
      const guestName = String(body?.guestName || 'Guest').trim().slice(0, 40);
      if (typeof body?.dataUrl === 'string' && utf8Bytes(body.dataUrl) > MAX_PHOTO_DATA_URL_BYTES) {
        return photoTooLarge();
      }
      const photoLimit = Number(room.photoLimit) > 0 ? Number(room.photoLimit) : 0;
      if (photoLimit && Array.isArray(room.photos) && room.photos.length >= photoLimit) {
        return roomStorageFull('This room has reached its photo limit (' + photoLimit + ' photos).');
      }
      if (!checkPhotoRateLimit(code, guestName)) {
        return json({ error: 'Upload rate limit reached (25 photos per guest per hour)' }, 429);
      }
      const photoId = 'ph_' + crypto.randomUUID().slice(0, 8);
      const photo = {
        id: photoId,
        guestName,
        caption: String(body?.caption || '').trim().slice(0, 140),
        tableTag: String(body?.tableTag || '').trim().slice(0, 24),
        challengeId: String(body?.challengeId || '').trim().slice(0, 24),
        status: room.approvalMode ? 'pending' : 'approved',
        hearts: 0,
        dataUrl:
          typeof body?.dataUrl === 'string' && body.dataUrl.startsWith('data:image/')
            ? body.dataUrl
            : makeSvgPhoto(String(body?.caption || 'Live Moment').slice(0, 28), 'By ' + guestName, '#F05A3B', '#14162B', '📷'),
        createdAt: new Date().toISOString(),
      };
      photo.dataUrl = await storeRoomImage(env, room.code, 'photos', photoId, photo.dataUrl);
      room.photos.unshift(photo);
      if (roomWouldExceedStorage(room)) {
        room.photos.shift();
        return roomStorageFull('This room is out of photo storage space.');
      }
      return json({ photo, room: roomView(room, await viewerRoomAccess(req, env, room, body)) }, 201);
    }

    if (seg[3] === 'photos' && seg[4] && seg[5] === 'moderate' && m === 'POST') {
      const body = await readJsonBody(req);
      const auth = await authorizeHostAction(req, env, room, body);
      if (!auth.ok) return auth.response;
      const ph = room.photos.find((x) => x.id === seg[4]);
      if (!ph) return json({ error: 'Photo not found' }, 404);
      if (body.status === 'approved' || body.status === 'hidden' || body.status === 'pending') {
        ph.status = body.status;
      }
      // The top-level photo carries the full image (dataUrl). Only callers with host
      // access get it; anyone else (e.g. a demo visitor moderating a sample photo)
      // gets just the photo id and its new status.
      const moderationAccess = await viewerRoomAccess(req, env, room, body);
      const moderatedPhoto = moderationAccess.includeHostData ? ph : { id: ph.id, status: ph.status };
      return json({ photo: moderatedPhoto, room: roomView(room, moderationAccess) });
    }

    if (seg[3] === 'photos' && seg[4] && seg[5] === 'heart' && m === 'POST') {
      const ph = room.photos.find((x) => x.id === seg[4]);
      if (!ph) return json({ error: 'Photo not found' }, 404);
      const access = await viewerRoomAccess(req, env, room, null);
      if (!access.includeHostData && ph.status !== 'approved') {
        return json({ error: 'Photo not found' }, 404);
      }
      ph.hearts += 1;
      return json({ photo: { id: ph.id, hearts: ph.hearts, status: ph.status } });
    }

    if (seg[3] === 'reactions' && m === 'POST') {
      const body = await readJsonBody(req);
      const allowed = new Set(['🎉', '❤️', '🔥', '👏', '😂']);
      const emoji = allowed.has(body?.emoji) ? body.emoji : '🎉';
      const rx = {
        id: 'rx_' + crypto.randomUUID().slice(0, 8),
        emoji,
        guestName: String(body?.guestName || 'Guest').slice(0, 32),
        ts: Date.now(),
      };
      room.reactions = [rx, ...room.reactions].slice(0, 30);
      return json({ reaction: rx, reactions: room.reactions }, 201);
    }

    if (seg[3] === 'trivia' && seg[4] === 'deck' && m === 'POST') {
      const body = await readJsonBody(req);
      const auth = await authorizeHostAction(req, env, room, body);
      if (!auth.ok) return auth.response;
      if (!body?.title || !Array.isArray(body?.questions) || body.questions.length === 0) {
        return json({ error: 'Deck title and at least one question are required' }, 400);
      }
      const deck = {
        id: 'deck_' + crypto.randomUUID().slice(0, 8),
        title: String(body.title).slice(0, 80),
        source: String(body.source || 'custom'),
        questions: body.questions.slice(0, 30),
      };
      room.triviaDecks.unshift(deck);
      return json({ deck, triviaDecks: room.triviaDecks }, 201);
    }

    if (seg[3] === 'trivia' && seg[4] === 'score' && m === 'POST') {
      const body = await readJsonBody(req);
      // The score belongs to the server-signed guest session cookie. Any client-supplied
      // sessionId is ignored so nobody can add points to another player's score.
      const existingGuest = await verifyGuestSessionToken(env, readCookieValue(req, GUEST_COOKIE_NAME));
      let guestSid = existingGuest ? existingGuest.sid : null;
      let issuedGuestCookie = null;
      if (!guestSid) {
        guestSid = newGuestSid();
        issuedGuestCookie = guestCookieHeader(await issueGuestSessionToken(env, guestSid));
      }
      const sessionId = guestSid;
      const playerName = String(body?.playerName || 'Guest').slice(0, 40);
      const delta = Math.max(0, Math.min(2000, Number(body?.points || 0)));
      let entry = room.triviaScores.find((s) => s.sessionId === sessionId);
      if (!entry) {
        entry = { sessionId, playerName, teamName: String(body?.teamName || 'Team Coral'), score: 0, streak: 0 };
        room.triviaScores.push(entry);
      }
      entry.playerName = playerName;
      entry.score += delta;
      entry.streak = delta > 0 ? entry.streak + 1 : 0;
      room.triviaScores.sort((a, b) => b.score - a.score);
      const access = await viewerRoomAccess(req, env, room, body);
      const triviaScores = access.includeHostData
        ? room.triviaScores
        : room.triviaScores.map(sanitizeTriviaScoreForPublic);
      return json({ triviaScores }, 200, issuedGuestCookie ? { 'set-cookie': issuedGuestCookie } : {});
    }

    if (seg[3] === 'polls' && m === 'POST') {
      const body = await readJsonBody(req);
      if (body?.pollId && typeof body?.optionIndex === 'number') {
        const poll = room.polls.find((x) => x.id === body.pollId);
        if (!poll) return json({ error: 'Poll not found' }, 404);
        if (body.optionIndex >= 0 && body.optionIndex < poll.votes.length) {
          poll.votes[body.optionIndex] += 1;
        }
        return json({ poll, polls: room.polls });
      }
      const question = String(body?.question || '').trim().slice(0, 140);
      const options = Array.isArray(body?.options) ? body.options.map((o) => String(o).trim()).filter(Boolean).slice(0, 6) : [];
      if (!question || options.length < 2) return json({ error: 'Poll requires a question and at least 2 options' }, 400);
      const poll = { id: 'poll_' + crypto.randomUUID().slice(0, 8), question, options, votes: options.map(() => 0), isOpen: true };
      room.polls.unshift(poll);
      return json({ poll, polls: room.polls }, 201);
    }

    if (seg[3] === 'icebreakers' && m === 'POST') {
      const body = await readJsonBody(req);
      const item = room.icebreakers.find((x) => x.id === body?.icebreakerId);
      if (!item) return json({ error: 'Icebreaker not found' }, 404);
      if (typeof body?.optionIndex === 'number' && body.optionIndex >= 0 && body.optionIndex < item.votes.length) {
        item.votes[body.optionIndex] += 1;
      }
      return json({ icebreaker: item, icebreakers: room.icebreakers });
    }

    if (seg[3] === 'scavenger' && seg.length === 4 && m === 'POST') {
      const body = await readJsonBody(req);
      const auth = await authorizeHostAction(req, env, room, body);
      if (!auth.ok) return auth.response;
      const invalid = () =>
        json(
          {
            error: 'INVALID_SCAVENGER_CHALLENGE',
            message: 'Enter a challenge of 1 to 120 characters and whole points from 1 to 1000.',
          },
          400
        );
      if (!body || typeof body !== 'object' || Array.isArray(body)) return invalid();

      const existing = Array.isArray(room.scavengerChallenges) ? room.scavengerChallenges : [];
      let additions;
      if (body.mode === 'starter') {
        if (body.challenges !== undefined) return invalid();
        // Repeated taps or retries must not duplicate the starter set.
        const seenIds = new Set(existing.map((e) => e.id));
        const seenTitles = new Set(existing.map((e) => normalizeScavengerTitle(e.title)));
        additions = [];
        for (const ch of starterContent().scavengerChallenges) {
          const normalized = normalizeScavengerTitle(ch.title);
          if (seenIds.has(ch.id) || seenTitles.has(normalized)) continue;
          additions.push(ch);
          seenIds.add(ch.id);
          seenTitles.add(normalized);
        }
      } else if (body.mode === 'custom') {
        if (!Array.isArray(body.challenges) || body.challenges.length < 1 || body.challenges.length > 10) {
          return invalid();
        }
        additions = [];
        for (const ch of body.challenges) {
          if (!ch || typeof ch !== 'object' || Array.isArray(ch) || typeof ch.title !== 'string') return invalid();
          const title = ch.title.trim();
          const points = ch.points === undefined ? 100 : ch.points;
          if (!title || title.length > 120 || /[\u0000-\u001f\u007f]/.test(title)) return invalid();
          if (!Number.isInteger(points) || points < 1 || points > 1000) return invalid();
          additions.push({ id: 'sc_' + crypto.randomUUID(), title, points });
        }
      } else {
        return invalid();
      }

      if (body.mode === 'custom') {
        const seen = new Set(existing.map((e) => normalizeScavengerTitle(e.title)));
        for (const ch of additions) {
          const normalized = normalizeScavengerTitle(ch.title);
          if (seen.has(normalized)) {
            return json(
              {
                error: 'SCAVENGER_DUPLICATE',
                message: 'This challenge is already in the scavenger hunt. Enter a different challenge.',
              },
              409
            );
          }
          seen.add(normalized);
        }
      }

      if (existing.length + additions.length > 30) {
        return json(
          { error: 'SCAVENGER_LIMIT', message: 'This room already has the maximum of 30 scavenger challenges.' },
          409
        );
      }
      const next = [...existing, ...additions];
      if (roomWouldExceedStorage({ ...room, scavengerChallenges: next })) {
        return roomStorageFull('This room is out of storage space.');
      }
      room.scavengerChallenges = next;
      return json({ scavengerChallenges: room.scavengerChallenges }, 201);
    }

    if (seg[3] === 'raffle' && m === 'POST') {
      const body = await readJsonBody(req);
      const auth = await authorizeHostAction(req, env, room, body);
      if (!auth.ok) return auth.response;
      const eligible = room.guests.filter((g) => !g.isKicked);
      const winnerName =
        String(body?.winnerName || '').trim() ||
        (eligible.length ? eligible[Math.floor(Math.random() * eligible.length)].displayName : 'Cosmic Otter');
      const draw = {
        id: 'rf_' + crypto.randomUUID().slice(0, 8),
        winnerName,
        prizeLabel: String(body?.prizeLabel || 'Door Prize (No Entry Fee)').slice(0, 80),
        createdAt: new Date().toISOString(),
      };
      room.raffleDraws.unshift(draw);
      return json({ draw, raffleDraws: room.raffleDraws }, 201);
    }

    if (seg[3] === 'guestbook' && m === 'POST') {
      const body = await readJsonBody(req);
      if (isDemoRoomCode(room.code) && typeof body?.selfieDataUrl === 'string' && body.selfieDataUrl.trim().length > 0) {
        return json(
          {
            error: 'DEMO_PRIVATE_UPLOAD_DISABLED',
            message:
              'Private selfie uploads are disabled in public demo rooms. Sign in with Pi to create your own private room.',
          },
          400
        );
      }
      const message = String(body?.message || '').trim().slice(0, 400);
      if (!message) return json({ error: 'Message is required' }, 400);
      if (typeof body?.selfieDataUrl === 'string' && utf8Bytes(body.selfieDataUrl) > MAX_PHOTO_DATA_URL_BYTES) {
        return photoTooLarge();
      }
      const entryId = 'gb_' + crypto.randomUUID().slice(0, 8);
      const entry = {
        id: entryId,
        guestName: String(body?.guestName || 'Guest').trim().slice(0, 40),
        message,
        selfieDataUrl: typeof body?.selfieDataUrl === 'string' && body.selfieDataUrl.startsWith('data:image/') ? body.selfieDataUrl : '',
        audioDurationSec: Math.min(30, Math.max(0, Number(body?.audioDurationSec || 0))),
        status: 'approved',
        createdAt: new Date().toISOString(),
      };
      if (entry.selfieDataUrl) entry.selfieDataUrl = await storeRoomImage(env, room.code, 'selfies', entryId, entry.selfieDataUrl);
      room.guestbook.unshift(entry);
      if (roomWouldExceedStorage(room)) {
        room.guestbook.shift();
        return roomStorageFull('This room is out of storage space.');
      }
      return json({ entry, guestbook: room.guestbook }, 201);
    }

    if (seg[3] === 'tips' && m === 'POST') {
      const body = await readJsonBody(req);
      if (body?.confirmReceiptId) {
        const auth = await authorizeHostAction(req, env, room, body);
        if (!auth.ok) return auth.response;
        const rec = room.tipReceipts.find((t) => t.id === body.confirmReceiptId);
        if (!rec) return json({ error: 'Receipt not found' }, 404);
        rec.hostConfirmed = true;
        return json({ receipt: rec, tipReceipts: room.tipReceipts });
      }
      const receipt = {
        id: 'tip_' + crypto.randomUUID().slice(0, 8),
        guestName: String(body?.guestName || 'Guest').trim().slice(0, 40),
        hostPiHandle: room.hostPiHandle,
        note: String(body?.note || '').trim().slice(0, 140),
        hostConfirmed: false,
        createdAt: new Date().toISOString(),
      };
      room.tipReceipts.unshift(receipt);
      return json({ receipt, tipReceipts: room.tipReceipts }, 201);
    }

  return json({ error: 'API route not found' }, 404);
}


async function serveStaticFile(req, env, pathname, contentType) {
  const url = new URL(req.url);
  if (!env || !env.ASSETS) {
    return withPageHeaders(new Response('Not found', { status: 404 }), { 'content-type': 'text/plain; charset=utf-8' });
  }
  const res = await env.ASSETS.fetch(new Request(new URL(pathname, url.origin).toString(), { method: 'GET' }));
  const type = res.headers.get('content-type') || '';
  if (!res.ok || type.includes('text/html')) {
    return withPageHeaders(new Response(req.method === 'HEAD' ? null : 'Not found', { status: 404 }), {
      'content-type': 'text/plain; charset=utf-8',
    });
  }
  const body = req.method === 'HEAD' ? null : await res.arrayBuffer();
  return withPageHeaders(new Response(body, { status: 200 }), {
    'content-type': contentType,
    'cache-control': 'public, max-age=0, must-revalidate',
  });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const pathname = url.pathname;

    if (pathname === '/__internal' || pathname.startsWith('/__internal/')) {
      return new Response(req.method === 'HEAD' ? null : 'Not found', {
        status: 404,
        headers: {
          'content-type': 'text/plain; charset=utf-8',
          'cache-control': 'no-store',
          'x-robots-tag': 'noindex, nofollow',
        },
      });
    }


    if (pathname.startsWith('/api/') || pathname === '/api' || pathname === '/health' || pathname === '/healthz') {
      if (req.method === 'OPTIONS') return new Response(null, { status: 204 });
      return handleApi(req, url, env);
    }

    if (pathname === '/validation-key.txt' && (req.method === 'GET' || req.method === 'HEAD')) {
      const envKey = env && typeof env.VALIDATION_KEY_TXT === 'string' ? env.VALIDATION_KEY_TXT.trim() : '';
      if (envKey) {
        return withPageHeaders(new Response(req.method === 'HEAD' ? null : envKey + '\n', { status: 200 }), {
          'content-type': 'text/plain; charset=utf-8',
          'cache-control': 'public, max-age=0, must-revalidate',
        });
      }
      return serveStaticFile(req, env, '/validation-key.txt', 'text/plain; charset=utf-8');
    }

    if (Object.prototype.hasOwnProperty.call(SEO_STATIC_TYPES, pathname) && (req.method === 'GET' || req.method === 'HEAD')) {
      return serveStaticFile(req, env, pathname, SEO_STATIC_TYPES[pathname]);
    }

    if (/\.[a-zA-Z0-9]{1,8}$/.test(pathname)) {
      const assetRes = await env.ASSETS.fetch(req);
      if (assetRes.status === 404) {
        return withPageHeaders(new Response(req.method === 'HEAD' ? null : 'Not found', { status: 404 }), {
          'content-type': 'text/plain; charset=utf-8',
        });
      }
      return withPageHeaders(assetRes);
    }

    const indexRes = await env.ASSETS.fetch(new Request(new URL('/index.html', url.origin).toString(), { method: 'GET' }));
    const html = req.method === 'HEAD' ? null : await indexRes.text();
    const valid = isValidSpaRoute(pathname);
    return withPageHeaders(new Response(html, { status: valid ? 200 : 404 }), {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': valid ? 'public, max-age=0, must-revalidate' : 'no-store',
    });
  },
};
