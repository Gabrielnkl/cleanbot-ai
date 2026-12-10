import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { config as loadDotenv } from "dotenv";
import { fileURLToPath } from "node:url";
import * as schema from "./schema.js";

loadDotenv({ path: fileURLToPath(new URL("../../../../.env", import.meta.url)) });

export function createDatabase(databasePath: string) {
  if (databasePath !== ":memory:") mkdirSync(dirname(resolve(databasePath)), { recursive: true });
  const sqlite = new Database(databasePath);
  sqlite.pragma("foreign_keys = ON");
  return { sqlite, db: drizzle(sqlite, { schema }) };
}

const databaseUrl = process.env.DATABASE_URL ?? "file:./data/cleanbot.sqlite";
const databasePath = databaseUrl.startsWith("file:") ? databaseUrl.slice("file:".length) : databaseUrl;
const { sqlite, db } = createDatabase(databasePath);

export { db };
export { sqlite };
