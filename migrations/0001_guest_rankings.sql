CREATE TABLE tt_guests (
  id INTEGER PRIMARY KEY,
  scope TEXT NOT NULL,
  cookie_hash TEXT NOT NULL,
  public_name TEXT NOT NULL UNIQUE,
  total INTEGER NOT NULL DEFAULT 0,
  reached INTEGER NOT NULL DEFAULT 0,
  UNIQUE(scope, cookie_hash)
);
CREATE INDEX tt_board ON tt_guests(scope, total DESC, reached) WHERE total > 0;

CREATE TABLE tt_challenges (
  id TEXT PRIMARY KEY,
  guest_hash TEXT NOT NULL,
  scope TEXT NOT NULL,
  host TEXT NOT NULL,
  mode INTEGER NOT NULL CHECK (mode BETWEEN 1 AND 4),
  expires INTEGER NOT NULL
);
CREATE INDEX tt_challenge_expiry ON tt_challenges(expires);

CREATE TABLE tt_matches (
  id TEXT PRIMARY KEY,
  guest INTEGER NOT NULL REFERENCES tt_guests(id),
  host TEXT NOT NULL,
  mode INTEGER NOT NULL CHECK (mode BETWEEN 1 AND 4),
  challenge TEXT NOT NULL UNIQUE,
  proof TEXT NOT NULL UNIQUE,
  expires INTEGER NOT NULL,
  ended INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX tt_match_expiry ON tt_matches(expires);

CREATE TABLE tt_rounds (
  id TEXT PRIMARY KEY,
  match TEXT NOT NULL REFERENCES tt_matches(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL,
  spawn TEXT NOT NULL,
  started INTEGER NOT NULL,
  green_hit INTEGER,
  red_hit INTEGER,
  settled INTEGER NOT NULL DEFAULT 0,
  UNIQUE(match, ordinal)
);

-- D1 serializes writes. Even two visitors reaching the same total within one
-- millisecond have a definite order. A retry cannot advance this counter.
CREATE TABLE tt_award_clock (id INTEGER PRIMARY KEY CHECK (id = 1), seq INTEGER NOT NULL);
INSERT INTO tt_award_clock VALUES (1, 0);
CREATE TRIGGER tt_credit AFTER UPDATE OF settled ON tt_rounds
WHEN OLD.settled = 0 AND NEW.settled = 1 AND NEW.green_hit IS NULL AND NEW.red_hit IS NOT NULL
BEGIN
  UPDATE tt_award_clock SET seq = seq + 1 WHERE id = 1;
  UPDATE tt_guests
    SET total = total + 1, reached = (SELECT seq FROM tt_award_clock WHERE id = 1)
    WHERE id = (SELECT guest FROM tt_matches WHERE id = NEW.match AND mode = 1);
END;
