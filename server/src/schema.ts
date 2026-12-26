// Drizzle schema for this space.
//
// One table: finance_snapshots. Since 2026-12-20 the Ownly SQLite
// database on this VM is the source of truth and the page reads it live;
// this table only caches the last good snapshot (JSON payload + fetch
// time) as a fallback for when the database backend is down. The cache
// row is replaced in place, so the table stays at one current-state row.

import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const financeSnapshots = sqliteTable("finance_snapshots", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  // JSON string of the normalized snapshot (see SnapshotPayload in actions.ts).
  payload: text("payload").notNull(),
  fetchedAt: integer("fetched_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
