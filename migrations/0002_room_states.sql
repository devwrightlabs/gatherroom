-- GatherRoom — Migration 0002: persistent room documents
--
-- Stores each room (including photo and selfie data URLs, guests, trivia, polls,
-- guestbook, raffle draws, and tip receipts) as one JSON document so rooms survive
-- Worker restarts and deploys and are visible from every Worker instance.
--
-- `version` enables optimistic concurrency: the Worker updates a room only when the
-- version it loaded is still current, and retries the request otherwise.
--
-- NOT APPLIED to any live database. Applying this migration and binding D1 as DB on
-- the gatherroom-app Pages project both require Brenden's explicit approval.
-- Until a D1 database is bound, the Worker keeps using in-memory rooms (safe to deploy
-- before binding). Once DB is bound, room requests return 503 until this migration is applied.

CREATE TABLE IF NOT EXISTS room_states (
  code TEXT PRIMARY KEY,
  host_uid TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  state_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_room_states_host_uid ON room_states(host_uid);
