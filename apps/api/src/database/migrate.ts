import { db, sqlite } from "./client.js";
import { applyMigrations } from "./migration-runner.js";

try {
  applyMigrations();
  console.log("Database migrations applied.");
} finally {
  sqlite.close();
}
