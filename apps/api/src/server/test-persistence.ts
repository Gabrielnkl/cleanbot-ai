import { createDatabase } from "../database/client.js";
import { applyMigrations } from "../database/migration-runner.js";
import { PersistenceRepository } from "../database/repository.js";

export function createTestPersistence() {
  const database = createDatabase(":memory:");
  applyMigrations(database);
  return { database, repository: new PersistenceRepository(database) };
}
