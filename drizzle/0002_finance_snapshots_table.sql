DROP TABLE IF EXISTS entries;
--> statement-breakpoint
CREATE TABLE finance_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payload TEXT NOT NULL,
  fetched_at INTEGER NOT NULL
);
