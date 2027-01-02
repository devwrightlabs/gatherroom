-- GatherRoom — Migration 0003: unique scavenger challenge titles per room
--
-- HOLD for Brenden: do not apply to any remote database without Brenden's explicit approval.
--
-- Adds normalized_title to scavenger_challenges (migration 0001), backfills existing rows,
-- keeps the column synchronized on insert and title update, and creates a unique index
-- on (room_id, normalized_title).
--
-- Normalization trims surrounding whitespace, collapses internal whitespace to one space,
-- lowercases the title, and folds ß and final sigma. SQLite lower() folds ASCII letters;
-- the Worker also folds other Unicode letters, so D1 does not fully reproduce Unicode case folding.
--
-- This migration applies to the scavenger_challenges table. The current Worker stores live
-- room documents in room_states (migration 0002), where it already rejects duplicate titles.
--
-- Existing duplicates: this migration does not delete or rewrite any challenges.
-- Run the following read-only pre-check before applying. It must return no rows.
-- If duplicates remain, creating the unique index fails and Wrangler rolls back this migration.
--
-- BEGIN PRECHECK
-- WITH normalized AS (
--   SELECT id, room_id, created_at, (WITH RECURSIVE steps(i, normalized) AS (
--       SELECT 0, ''
--       UNION ALL
--       SELECT i + 1,
--         CASE
--           WHEN instr(char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279), substr(title, i + 1, 1)) > 0
--           THEN CASE
--             WHEN normalized = '' OR substr(normalized, -1, 1) = ' ' THEN normalized
--             ELSE normalized || ' '
--           END
--           ELSE normalized || substr(title, i + 1, 1)
--         END
--       FROM steps
--       WHERE i < length(title)
--     )
--     SELECT replace(replace(lower(trim(normalized)), 'ß', 'ss'), 'ς', 'σ')
--     FROM steps
--     WHERE i = length(title)) AS normalized_title
--   FROM scavenger_challenges
-- )
-- SELECT room_id, normalized_title, COUNT(*) AS duplicate_count, group_concat(id) AS challenge_ids
-- FROM normalized
-- GROUP BY room_id, normalized_title
-- HAVING COUNT(*) > 1;
-- END PRECHECK
--
-- To resolve duplicates, choose one challenge to keep in each group (for example the earliest
-- created_at, then the lowest id). Repoint photos in the same room from each removed challenge
-- id to the kept challenge id, then delete the removed challenges, before applying 0003.

ALTER TABLE scavenger_challenges ADD COLUMN normalized_title TEXT NOT NULL DEFAULT '';

UPDATE scavenger_challenges
SET normalized_title = (WITH RECURSIVE steps(i, normalized) AS (
  SELECT 0, ''
  UNION ALL
  SELECT i + 1,
    CASE
      WHEN instr(char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279), substr(scavenger_challenges.title, i + 1, 1)) > 0
      THEN CASE
        WHEN normalized = '' OR substr(normalized, -1, 1) = ' ' THEN normalized
        ELSE normalized || ' '
      END
      ELSE normalized || substr(scavenger_challenges.title, i + 1, 1)
    END
  FROM steps
  WHERE i < length(scavenger_challenges.title)
)
SELECT replace(replace(lower(trim(normalized)), 'ß', 'ss'), 'ς', 'σ')
FROM steps
WHERE i = length(scavenger_challenges.title));

CREATE UNIQUE INDEX idx_scavenger_challenges_room_normalized_title
  ON scavenger_challenges(room_id, normalized_title);

CREATE TRIGGER scavenger_challenges_normalize_insert
AFTER INSERT ON scavenger_challenges
BEGIN
  UPDATE scavenger_challenges
  SET normalized_title = (WITH RECURSIVE steps(i, normalized) AS (
    SELECT 0, ''
    UNION ALL
    SELECT i + 1,
      CASE
        WHEN instr(char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279), substr(NEW.title, i + 1, 1)) > 0
        THEN CASE
          WHEN normalized = '' OR substr(normalized, -1, 1) = ' ' THEN normalized
          ELSE normalized || ' '
        END
        ELSE normalized || substr(NEW.title, i + 1, 1)
      END
    FROM steps
    WHERE i < length(NEW.title)
  )
  SELECT replace(replace(lower(trim(normalized)), 'ß', 'ss'), 'ς', 'σ')
  FROM steps
  WHERE i = length(NEW.title))
  WHERE id = NEW.id;
END;

CREATE TRIGGER scavenger_challenges_normalize_update
AFTER UPDATE OF title, normalized_title ON scavenger_challenges
BEGIN
  UPDATE scavenger_challenges
  SET normalized_title = (WITH RECURSIVE steps(i, normalized) AS (
    SELECT 0, ''
    UNION ALL
    SELECT i + 1,
      CASE
        WHEN instr(char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279), substr(NEW.title, i + 1, 1)) > 0
        THEN CASE
          WHEN normalized = '' OR substr(normalized, -1, 1) = ' ' THEN normalized
          ELSE normalized || ' '
        END
        ELSE normalized || substr(NEW.title, i + 1, 1)
      END
    FROM steps
    WHERE i < length(NEW.title)
  )
  SELECT replace(replace(lower(trim(normalized)), 'ß', 'ss'), 'ς', 'σ')
  FROM steps
  WHERE i = length(NEW.title))
  WHERE id = NEW.id
    AND normalized_title IS NOT (WITH RECURSIVE steps(i, normalized) AS (
      SELECT 0, ''
      UNION ALL
      SELECT i + 1,
        CASE
          WHEN instr(char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279), substr(NEW.title, i + 1, 1)) > 0
          THEN CASE
            WHEN normalized = '' OR substr(normalized, -1, 1) = ' ' THEN normalized
            ELSE normalized || ' '
          END
          ELSE normalized || substr(NEW.title, i + 1, 1)
        END
      FROM steps
      WHERE i < length(NEW.title)
    )
    SELECT replace(replace(lower(trim(normalized)), 'ß', 'ss'), 'ς', 'σ')
    FROM steps
    WHERE i = length(NEW.title));
END;
