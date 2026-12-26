-- GatherRoom — Live Event OS (Cloudflare D1 Schema)
-- Migration 0001: Core rooms, guests, photos, guestbook, party suite, leagues, PegPay & zero-custody tip receipts

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  pi_uid TEXT PRIMARY KEY,
  pi_username TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'host',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  event_type TEXT NOT NULL DEFAULT 'wedding',
  host_uid TEXT NOT NULL,
  host_username TEXT NOT NULL,
  host_pi_handle TEXT NOT NULL DEFAULT '',
  active_mode TEXT NOT NULL DEFAULT 'photos',
  approval_mode INTEGER NOT NULL DEFAULT 1,
  is_frozen INTEGER NOT NULL DEFAULT 0,
  safe_names_only INTEGER NOT NULL DEFAULT 1,
  tier TEXT NOT NULL DEFAULT 'free',
  guest_limit INTEGER NOT NULL DEFAULT 15,
  photo_limit INTEGER NOT NULL DEFAULT 50,
  retention_days INTEGER NOT NULL DEFAULT 14,
  cohost_token TEXT NOT NULL,
  announcement TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_rooms_code ON rooms(code);

CREATE TABLE IF NOT EXISTS guests (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  team_name TEXT NOT NULL DEFAULT '',
  is_kicked INTEGER NOT NULL DEFAULT 0,
  joined_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(room_id, session_id)
);

CREATE TABLE IF NOT EXISTS photos (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  guest_session_id TEXT NOT NULL,
  guest_name TEXT NOT NULL,
  caption TEXT NOT NULL DEFAULT '',
  r2_key TEXT NOT NULL DEFAULT '',
  thumb_key TEXT NOT NULL DEFAULT '',
  data_url TEXT NOT NULL DEFAULT '',
  table_tag TEXT NOT NULL DEFAULT '',
  challenge_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'hidden')),
  hearts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_photos_room_status ON photos(room_id, status);

CREATE TABLE IF NOT EXISTS guestbook_entries (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  guest_name TEXT NOT NULL,
  message TEXT NOT NULL,
  selfie_data_url TEXT NOT NULL DEFAULT '',
  audio_r2_key TEXT NOT NULL DEFAULT '',
  audio_duration_sec INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('pending', 'approved', 'hidden')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS trivia_decks (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'starter',
  questions_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS trivia_scores (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL,
  player_name TEXT NOT NULL,
  team_name TEXT NOT NULL DEFAULT '',
  score INTEGER NOT NULL DEFAULT 0,
  streak INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(room_id, session_id)
);

CREATE TABLE IF NOT EXISTS polls (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  options_json TEXT NOT NULL,
  votes_json TEXT NOT NULL,
  is_open INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS icebreakers (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('who_said_it', 'most_likely_to')),
  prompt TEXT NOT NULL,
  options_json TEXT NOT NULL,
  votes_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS raffle_draws (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  winner_name TEXT NOT NULL,
  prize_label TEXT NOT NULL DEFAULT 'Door Prize (No Entry Fee)',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS scavenger_challenges (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  points INTEGER NOT NULL DEFAULT 100,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS schedule_items (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  time_label TEXT NOT NULL,
  title TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS league_standings (
  id TEXT PRIMARY KEY,
  venue_name TEXT NOT NULL,
  season_label TEXT NOT NULL,
  player_uid TEXT NOT NULL,
  player_username TEXT NOT NULL,
  host_username TEXT NOT NULL,
  weeks_played INTEGER NOT NULL DEFAULT 1,
  total_points INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  verified_pi INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Non-custodial PegPay orders for platform passes/packs only
CREATE TABLE IF NOT EXISTS pegpay_orders (
  id TEXT PRIMARY KEY,
  user_uid TEXT NOT NULL,
  room_id TEXT NOT NULL DEFAULT '',
  sku TEXT NOT NULL,
  usd_cents INTEGER NOT NULL,
  pi_amount TEXT NOT NULL,
  pi_rate_usd TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'quoted' CHECK (status IN ('quoted', 'completed', 'cancelled')),
  txid TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Zero-custody guest-to-host tip/gift receipts (host Pi username + QR only; never touches DevWright wallet)
CREATE TABLE IF NOT EXISTS host_tip_receipts (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  guest_name TEXT NOT NULL,
  host_pi_handle TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  host_confirmed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
