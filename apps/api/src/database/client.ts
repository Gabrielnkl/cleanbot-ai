import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import * as schema from "./schema.js";

const databaseUrl = process.env.DATABASE_URL ?? "file:./data/cleanbot.sqlite";
const databasePath = databaseUrl.startsWith("file:") ? databaseUrl.slice("file:".length) : databaseUrl;
if (databasePath !== ":memory:") {
  mkdirSync(dirname(resolve(databasePath)), { recursive: true });
}
const sqlite = new Database(databasePath);
sqlite.pragma("foreign_keys = ON");

export const db = drizzle(sqlite, { schema });
export { sqlite };
