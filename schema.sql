-- Suggestions waiting for approval. The map never reads this: markers live in R2.
CREATE TABLE IF NOT EXISTS submissions (
	id INTEGER PRIMARY KEY,
	season INTEGER NOT NULL,
	change TEXT NOT NULL, -- JSON: { action: "add" | "edit" | "delete", id?, marker?, by? }
	user_id TEXT NOT NULL, -- "discord:123" or "github:456"
	user_name TEXT NOT NULL,
	status TEXT NOT NULL DEFAULT 'pending', -- pending, approved, rejected, blocked
	created INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS submissions_status ON submissions (status, user_id);
CREATE INDEX IF NOT EXISTS submissions_user ON submissions (user_id, status);
