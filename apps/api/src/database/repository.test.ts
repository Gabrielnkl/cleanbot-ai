import { afterEach, describe, expect, it } from "vitest";
import { createDefaultEnvironment, createSimulationState } from "../simulator/index.js";
import { applyMigrations } from "./migration-runner.js";
import { createDatabase } from "./client.js";
import { PersistenceRepository, parseCheckpoint } from "./repository.js";
import type { AutonomousTaskSnapshot } from "@cleanbot/shared";

describe("SQLite persistence repository", () => {
  let database: ReturnType<typeof createDatabase> | undefined;
  let repository: PersistenceRepository | undefined;

  function setup(): PersistenceRepository {
    database = createDatabase(":memory:");
    applyMigrations(database);
    repository = new PersistenceRepository(database);
    return repository;
  }

  afterEach(() => {
    database?.sqlite.close();
    database = undefined;
    repository = undefined;
  });

  const snapshot = (overrides: Partial<AutonomousTaskSnapshot> = {}): AutonomousTaskSnapshot => ({
    id: "9d586d4c-0760-4f78-b186-1717b89d50c8", kind: "clean_house_and_return", status: "planning", phase: "observing",
    currentObjective: null, completedRooms: [], remainingRooms: ["Living room"], cleanedCells: 0, message: "Created", failureReason: null,
    createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", ...overrides,
  });

  it("persists validated task checkpoints, session summaries, and lifecycle events", () => {
    const repo = setup();
    const simulation = createSimulationState(createDefaultEnvironment());
    repo.persistTaskCheckpoint(snapshot(), simulation);
    repo.persistTaskCheckpoint(snapshot({ status: "completed", phase: "completed", completedRooms: ["Living room"], remainingRooms: [], cleanedCells: 1 }), simulation);
    const session = repo.getSession(snapshot().id);
    expect(session).toMatchObject({ status: "completed", cellsCleaned: 1, initialBattery: 100, finalBattery: 100 });
    expect(repo.getTask(snapshot().id)?.checkpoint?.robot.position).toEqual({ x: 1, y: 1 });
    expect(repo.recentSessions()).toHaveLength(1);
  });

  it("enforces foreign keys and validates structured memory", () => {
    const repo = setup();
    expect(() => repo.appendEvent({ sessionId: "missing", type: "task_created" })).toThrow();
    expect(() => repo.saveMemory({ category: "room_priority", roomId: "kitchen", value: 9 })).toThrow();
    repo.saveMemory({ category: "room_priority", roomId: "kitchen", value: 1 });
    expect(repo.recentMemory()).toHaveLength(1);
  });

  it("rolls back the task, checkpoint, session, and event together on a database failure", () => {
    const repo = setup();
    database!.sqlite.exec("CREATE TRIGGER reject_session BEFORE INSERT ON cleaning_sessions BEGIN SELECT RAISE(ABORT, 'test rollback'); END;");
    expect(() => repo.persistTaskCheckpoint(snapshot(), createSimulationState(createDefaultEnvironment()))).toThrow(/test rollback/);
    expect(repo.getTask(snapshot().id)).toBeNull();
    expect(repo.recentSessions()).toHaveLength(0);
  });

  it("validates recovery snapshots and marks unfinished tasks interrupted instead of replaying paths", () => {
    const repo = setup();
    const simulation = createSimulationState(createDefaultEnvironment());
    repo.saveEnvironment(simulation.environment);
    repo.persistTaskCheckpoint(snapshot(), simulation);
    const recovered = repo.getTask(snapshot().id)?.checkpoint;
    expect(recovered).not.toHaveProperty("navigation");
    expect(parseCheckpoint(JSON.stringify({ version: 1, simulation })).robot.batteryPercent).toBe(100);
    expect(repo.interruptUnfinishedTasks()).toBe(1);
    expect(repo.getTask(snapshot().id)?.task).toMatchObject({ status: "failed", failureReason: "api_restart_interrupted_requires_manual_resume" });
  });

  it("flags a corrupted checkpoint for manual recovery", () => {
    const repo = setup();
    repo.persistTaskCheckpoint(snapshot(), createSimulationState(createDefaultEnvironment()));
    database!.sqlite.prepare("UPDATE task_checkpoints SET snapshot = ? WHERE task_id = ?").run("{broken", snapshot().id);
    repo.interruptUnfinishedTasks();
    expect(repo.getTask(snapshot().id)?.task).toMatchObject({ failureReason: "api_restart_checkpoint_missing_or_invalid" });
  });
});
