import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { fileURLToPath } from "node:url";
import type { createDatabase } from "./client.js";
import { schemaMigrations } from "./schema.js";
import { db, sqlite } from "./client.js";

export function applyMigrations(database: ReturnType<typeof createDatabase> = { db, sqlite }, migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url))): void {
  migrate(database.db, { migrationsFolder });
  database.db.insert(schemaMigrations).values({ version: 1, appliedAt: new Date().toISOString() }).onConflictDoNothing().run();
}
