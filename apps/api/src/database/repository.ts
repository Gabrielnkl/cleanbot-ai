import { randomUUID } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import type { SimulationState } from "../simulator/types.js";
import { assertValidSimulationState } from "../simulator/index.js";
import type { AutonomousTaskSnapshot } from "@cleanbot/shared";
import { autonomousTaskSnapshotSchema } from "@cleanbot/shared";
import { cleaningEvents, cleaningSessions, houseConfiguration, robotMemory, rooms, taskCheckpoints, tasks, userPreferences } from "./schema.js";
import type { createDatabase } from "./client.js";

export const checkpointSchema = z.object({ version: z.literal(1), simulation: z.unknown() }).strict();
export const memoryInputSchema = z.discriminatedUnion("category", [
  z.object({ category: z.literal("room_description"), roomId: z.string().min(1), value: z.string().trim().min(1).max(500) }).strict(),
  z.object({ category: z.literal("room_priority"), roomId: z.string().min(1), value: z.number().int().min(1).max(5) }).strict(),
  z.object({ category: z.literal("cleaning_restriction"), value: z.string().trim().min(1).max(500) }).strict(),
]);
export const eventTypeSchema = z.enum([
  "task_created", "navigation_started", "room_entered", "cleaning_started", "cleaning_progress",
  "obstacle_encountered", "route_replanned", "battery_reserve_reached", "returned_to_dock",
  "task_paused", "task_resumed", "task_completed", "task_cancelled", "task_failed", "task_interrupted",
]);
export type PersistedEventType = z.infer<typeof eventTypeSchema>;

export interface CleaningSessionRecord {
  readonly id: string;
  readonly taskId: string | null;
  readonly status: string;
  readonly startedAt: string;
  readonly finishedAt: string | null;
  readonly initialBattery: number;
  readonly finalBattery: number | null;
  readonly cellsCleaned: number;
  readonly roomsVisited: readonly string[];
  readonly interruptionReason: string | null;
  readonly summary: string | null;
}

export class PersistenceRepository {
  constructor(private readonly database: ReturnType<typeof createDatabase>) {}

  saveEnvironment(environment: SimulationState["environment"], now = new Date().toISOString()): void {
    this.database.db.transaction((tx) => {
      tx.insert(houseConfiguration).values({ id: "main", version: 1, environment: JSON.stringify(environment), updatedAt: now })
        .onConflictDoUpdate({ target: houseConfiguration.id, set: { version: 1, environment: JSON.stringify(environment), updatedAt: now } }).run();
      for (const room of environment.rooms) tx.insert(rooms).values({ id: room.id, name: room.name, x: room.bounds.x, y: room.bounds.y, width: room.bounds.width, height: room.bounds.height, createdAt: now })
        .onConflictDoUpdate({ target: rooms.id, set: { name: room.name, x: room.bounds.x, y: room.bounds.y, width: room.bounds.width, height: room.bounds.height } }).run();
    });
  }

  loadEnvironment(): SimulationState["environment"] | null {
    const row = this.database.db.select().from(houseConfiguration).where(eq(houseConfiguration.id, "main")).get();
    if (row === undefined) return null;
    const parsed = environmentSchema.safeParse(JSON.parse(row.environment) as unknown);
    if (!parsed.success) throw new Error("Persisted house configuration is invalid");
    assertEnvironmentConsistency(parsed.data);
    return parsed.data as SimulationState["environment"];
  }

  persistTaskCheckpoint(snapshotValue: AutonomousTaskSnapshot, simulation: SimulationState, now = new Date().toISOString()): void {
    const snapshot = autonomousTaskSnapshotSchema.parse(snapshotValue);
    assertValidSimulationState(simulation);
    const checkpoint = { version: 1 as const, simulation };
    const previous = this.database.db.select({ status: tasks.status }).from(tasks).where(eq(tasks.id, snapshot.id)).get();
    const previousCheckpointRow = this.database.db.select().from(taskCheckpoints).where(eq(taskCheckpoints.taskId, snapshot.id)).get();
    let previousSimulation: SimulationState | null = null;
    if (previousCheckpointRow !== undefined) {
      try { previousSimulation = parseCheckpoint(previousCheckpointRow.snapshot); } catch { previousSimulation = null; }
    }
    const completedAt = ["completed", "failed", "cancelled"].includes(snapshot.status) ? snapshot.updatedAt : null;
    this.database.db.transaction((tx) => {
      const environmentJson = JSON.stringify(simulation.environment);
      const savedEnvironment = tx.select({ environment: houseConfiguration.environment }).from(houseConfiguration).where(eq(houseConfiguration.id, "main")).get();
      if (savedEnvironment?.environment !== environmentJson) {
        tx.insert(houseConfiguration).values({ id: "main", version: 1, environment: environmentJson, updatedAt: now })
          .onConflictDoUpdate({ target: houseConfiguration.id, set: { version: 1, environment: environmentJson, updatedAt: now } }).run();
        for (const room of simulation.environment.rooms) tx.insert(rooms).values({ id: room.id, name: room.name, x: room.bounds.x, y: room.bounds.y,
          width: room.bounds.width, height: room.bounds.height, createdAt: now })
          .onConflictDoUpdate({ target: rooms.id, set: { name: room.name, x: room.bounds.x, y: room.bounds.y, width: room.bounds.width, height: room.bounds.height } }).run();
      }
      tx.insert(tasks).values({
        id: snapshot.id, taskType: snapshot.kind, objective: JSON.stringify({ kind: snapshot.kind }), status: snapshot.status, phase: snapshot.phase,
        currentObjective: snapshot.currentObjective === null ? null : JSON.stringify(snapshot.currentObjective), failureReason: snapshot.failureReason,
        createdAt: snapshot.createdAt, startedAt: snapshot.createdAt, updatedAt: snapshot.updatedAt, completedAt,
        cancellationReason: snapshot.status === "cancelled" ? snapshot.failureReason ?? snapshot.message : null,
      }).onConflictDoUpdate({ target: tasks.id, set: {
        status: snapshot.status, phase: snapshot.phase, currentObjective: snapshot.currentObjective === null ? null : JSON.stringify(snapshot.currentObjective),
        failureReason: snapshot.failureReason, updatedAt: snapshot.updatedAt, completedAt,
        cancellationReason: snapshot.status === "cancelled" ? snapshot.failureReason ?? snapshot.message : null,
      } }).run();
      tx.insert(taskCheckpoints).values({ taskId: snapshot.id, version: 1, snapshot: JSON.stringify(checkpoint), createdAt: now })
        .onConflictDoUpdate({ target: taskCheckpoints.taskId, set: { version: 1, snapshot: JSON.stringify(checkpoint), createdAt: now } }).run();
      const session = tx.select().from(cleaningSessions).where(eq(cleaningSessions.taskId, snapshot.id)).get();
      const previouslyVisited = session === undefined ? [] : z.array(z.string()).parse(JSON.parse(session.roomsVisited) as unknown);
      const roomsVisited = [...new Set([...previouslyVisited, ...snapshot.completedRooms, ...(snapshot.currentObjective ? [snapshot.currentObjective.roomName] : [])])];
      const sessionStatus = snapshot.status === "failed" ? "failed" : snapshot.status === "cancelled" ? "cancelled" : snapshot.status === "completed" ? "completed" : snapshot.status === "paused" ? "paused" : "in_progress";
      const finalBattery = simulation.robot.batteryPercent;
      if (session === undefined) {
        tx.insert(cleaningSessions).values({ id: snapshot.id, taskId: snapshot.id, status: sessionStatus, startedAt: snapshot.createdAt, finishedAt: completedAt,
          initialBattery: simulation.robot.batteryPercent, finalBattery, cellsCleaned: snapshot.cleanedCells, roomsVisited: JSON.stringify(roomsVisited),
          interruptionReason: snapshot.failureReason, summary: snapshot.message }).run();
      } else {
        tx.update(cleaningSessions).set({ status: sessionStatus, finishedAt: completedAt, finalBattery, cellsCleaned: snapshot.cleanedCells,
          roomsVisited: JSON.stringify(roomsVisited), interruptionReason: snapshot.failureReason, summary: snapshot.message }).where(eq(cleaningSessions.taskId, snapshot.id)).run();
      }
      if (previous === undefined) this.insertEvent(tx, snapshot.id, snapshot.id, "task_created", { kind: snapshot.kind }, now);
      else if (previous.status !== snapshot.status) {
        const type = eventForStatus(snapshot.status);
        if (type !== null) this.insertEvent(tx, snapshot.id, snapshot.id, type, { from: previous.status, to: snapshot.status, message: snapshot.message }, now);
      }
      if (previousSimulation !== null) {
        const oldPosition = previousSimulation.robot.position;
        const newPosition = simulation.robot.position;
        const oldRoom = previousSimulation.environment.grid[oldPosition.y]?.[oldPosition.x]?.roomId ?? null;
        const newRoom = simulation.environment.grid[newPosition.y]?.[newPosition.x]?.roomId ?? null;
        if (oldRoom !== newRoom && newRoom !== null) this.insertEvent(tx, snapshot.id, snapshot.id, "room_entered", { roomId: newRoom }, now);
        if (simulation.robot.batteryPercent <= 20 && previousSimulation.robot.batteryPercent > 20) {
          this.insertEvent(tx, snapshot.id, snapshot.id, "battery_reserve_reached", { batteryPercent: simulation.robot.batteryPercent }, now);
        }
        const dock = simulation.environment.dock;
        if ((oldPosition.x !== dock.x || oldPosition.y !== dock.y) && newPosition.x === dock.x && newPosition.y === dock.y) {
          this.insertEvent(tx, snapshot.id, snapshot.id, "returned_to_dock", {}, now);
        }
      }
    });
  }

  appendEvent(input: { readonly taskId?: string; readonly sessionId?: string; readonly roomId?: string; readonly type: PersistedEventType; readonly details?: unknown }, now = new Date().toISOString()): void {
    const details = eventDetailsSchema.parse(input.details ?? {});
    this.database.db.insert(cleaningEvents).values({ id: randomUUID(), sessionId: input.sessionId ?? null, taskId: input.taskId ?? null,
      roomId: input.roomId ?? null, eventType: eventTypeSchema.parse(input.type), details: JSON.stringify(details), occurredAt: now }).run();
  }

  recentSessions(limit = 20): readonly CleaningSessionRecord[] {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new RangeError("Session limit must be between 1 and 100");
    return this.database.db.select().from(cleaningSessions).orderBy(desc(cleaningSessions.startedAt)).limit(limit).all().map(sessionFromRow);
  }

  recentEvents(limit = 100, taskId?: string): readonly { id: string; sessionId: string | null; taskId: string | null; roomId: string | null; eventType: PersistedEventType; details: Record<string, unknown>; occurredAt: string }[] {
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new RangeError("Event limit must be between 1 and 500");
    const rows = this.database.db.select().from(cleaningEvents).orderBy(desc(cleaningEvents.occurredAt)).all()
      .filter((row) => taskId === undefined || row.taskId === taskId).slice(0, limit);
    return rows.map((row) => ({ id: row.id, sessionId: row.sessionId, taskId: row.taskId, roomId: row.roomId,
      eventType: eventTypeSchema.parse(row.eventType), details: eventDetailsSchema.parse(JSON.parse(row.details) as unknown), occurredAt: row.occurredAt }));
  }

  getSession(id: string): CleaningSessionRecord | null {
    const row = this.database.db.select().from(cleaningSessions).where(eq(cleaningSessions.id, id)).get();
    return row === undefined ? null : sessionFromRow(row);
  }

  listTasks(limit = 50): readonly unknown[] {
    return this.database.db.select().from(tasks).orderBy(desc(tasks.createdAt)).limit(limit).all();
  }

  getTask(id: string): { readonly task: unknown; readonly checkpoint: SimulationState | null } | null {
    const task = this.database.db.select().from(tasks).where(eq(tasks.id, id)).get();
    if (task === undefined) return null;
    const row = this.database.db.select().from(taskCheckpoints).where(eq(taskCheckpoints.taskId, id)).get();
    if (row === undefined) return { task, checkpoint: null };
    try { return { task, checkpoint: parseCheckpoint(row.snapshot) }; }
    catch { return { task, checkpoint: null }; }
  }

  recentMemory(): readonly { id: string; category: string; content: string; createdAt: string; updatedAt: string }[] {
    return this.database.db.select().from(robotMemory).orderBy(desc(robotMemory.updatedAt)).all();
  }

  getPreferences(): Readonly<Record<string, unknown>> {
    return Object.fromEntries(this.database.db.select().from(userPreferences).all().map((row) => [row.key, preferenceValueSchema.parse(JSON.parse(row.value) as unknown)]));
  }

  setPreference(key: string, value: unknown, now = new Date().toISOString()): void {
    const validKey = z.string().trim().min(1).max(80).parse(key);
    const validValue = preferenceValueSchema.parse(value);
    this.database.db.insert(userPreferences).values({ key: validKey, value: JSON.stringify(validValue), updatedAt: now })
      .onConflictDoUpdate({ target: userPreferences.key, set: { value: JSON.stringify(validValue), updatedAt: now } }).run();
  }

  interruptUnfinishedTasks(now = new Date().toISOString()): number {
    const unfinished = this.database.db.select().from(tasks).all().filter((task) =>
      ["idle", "planning", "navigating", "cleaning", "returning_to_dock", "charging", "paused"].includes(task.status),
    );
    this.database.db.transaction((tx) => {
      for (const task of unfinished) {
        let checkpointValid = false;
        try {
          const checkpoint = tx.select().from(taskCheckpoints).where(eq(taskCheckpoints.taskId, task.id)).get();
          if (checkpoint !== undefined) { parseCheckpoint(checkpoint.snapshot); checkpointValid = true; }
        } catch { checkpointValid = false; }
        const reason = checkpointValid ? "api_restart_interrupted_requires_manual_resume" : "api_restart_checkpoint_missing_or_invalid";
        tx.update(tasks).set({ status: "failed", phase: "failed", failureReason: reason, updatedAt: now, completedAt: now }).where(eq(tasks.id, task.id)).run();
        tx.update(cleaningSessions).set({ status: "interrupted", finishedAt: now, interruptionReason: reason }).where(eq(cleaningSessions.taskId, task.id)).run();
        this.insertEvent(tx, task.id, task.id, "task_interrupted", { previousStatus: task.status, reason }, now);
      }
    });
    return unfinished.length;
  }

  saveMemory(input: unknown, id = randomUUID(), now = new Date().toISOString()): void {
    const memory = memoryInputSchema.parse(input);
    const content = JSON.stringify(memory);
    this.database.db.insert(robotMemory).values({ id, category: memory.category, content, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({ target: robotMemory.id, set: { category: memory.category, content, updatedAt: now } }).run();
  }

  private insertEvent(tx: Parameters<Parameters<typeof this.database.db.transaction>[0]>[0], taskId: string, sessionId: string, type: PersistedEventType, details: unknown, now: string): void {
    tx.insert(cleaningEvents).values({ id: randomUUID(), taskId, sessionId, roomId: null, eventType: type, details: JSON.stringify(details), occurredAt: now }).run();
  }
}

const environmentSchema = z.object({
  width: z.number().int().positive(), height: z.number().int().positive(),
  grid: z.array(z.array(z.object({ kind: z.enum(["floor", "wall", "obstacle"]), roomId: z.string().nullable(), dirty: z.boolean() }))),
  rooms: z.array(z.object({ id: z.string(), name: z.string(), bounds: z.object({ x: z.number().int(), y: z.number().int(), width: z.number().int(), height: z.number().int() }) })),
  dock: z.object({ x: z.number().int(), y: z.number().int() }),
});
const eventDetailsSchema = z.record(z.unknown());
const preferenceValueSchema = z.union([
  z.string().trim().min(1).max(500),
  z.number().finite(),
  z.boolean(),
  z.array(z.string()).max(50),
]);

export function parseCheckpoint(serialized: string): SimulationState {
  const parsed = checkpointSchema.parse(JSON.parse(serialized) as unknown);
  const simulation = simulationStateSchema.parse(parsed.simulation) as SimulationState;
  assertEnvironmentConsistency(simulation.environment);
  assertValidSimulationState(simulation);
  return simulation;
}

function assertEnvironmentConsistency(environment: SimulationState["environment"]): void {
  if (!Number.isInteger(environment.width) || !Number.isInteger(environment.height) || environment.width < 3 || environment.height < 3 ||
      environment.grid.length !== environment.height || environment.grid.some((row) => row.length !== environment.width)) {
    throw new Error("Persisted environment grid dimensions are inconsistent");
  }
  const roomIds = new Set<string>();
  for (const room of environment.rooms) {
    const { x, y, width, height } = room.bounds;
    if (roomIds.has(room.id) || !room.id.trim() || ![x, y, width, height].every(Number.isInteger) || width < 1 || height < 1 ||
        x < 0 || y < 0 || x + width > environment.width || y + height > environment.height) {
      throw new Error("Persisted room bounds are inconsistent");
    }
    roomIds.add(room.id);
  }
  for (const row of environment.grid) for (const cell of row) {
    if (cell.roomId !== null && !roomIds.has(cell.roomId)) throw new Error("Persisted cell refers to an unknown room");
  }
}

const simulationStateSchema = z.object({ environment: environmentSchema, robot: z.object({
  position: z.object({ x: z.number().int(), y: z.number().int() }), batteryPercent: z.number().min(0).max(100),
  status: z.enum(["idle", "cleaning", "paused", "returning", "charging"]), currentTarget: z.object({ x: z.number().int(), y: z.number().int() }).nullable(),
  cleaning: z.object({ moves: z.number().int().nonnegative(), cellsCleaned: z.number().int().nonnegative(), dirtRemoved: z.number().int().nonnegative(), ticks: z.number().int().nonnegative() }),
}) });

function sessionFromRow(row: typeof cleaningSessions.$inferSelect): CleaningSessionRecord {
  const rooms = z.array(z.string()).parse(JSON.parse(row.roomsVisited) as unknown);
  return { id: row.id, taskId: row.taskId, status: row.status, startedAt: row.startedAt, finishedAt: row.finishedAt,
    initialBattery: row.initialBattery, finalBattery: row.finalBattery, cellsCleaned: row.cellsCleaned, roomsVisited: rooms,
    interruptionReason: row.interruptionReason, summary: row.summary };
}

function eventForStatus(status: string): PersistedEventType | null {
  if (status === "navigating") return "navigation_started";
  if (status === "cleaning") return "cleaning_started";
  if (status === "returning_to_dock") return "returned_to_dock";
  if (status === "completed") return "task_completed";
  if (status === "cancelled") return "task_cancelled";
  if (status === "failed") return "task_failed";
  if (status === "paused") return "task_paused";
  if (status === "planning") return "task_resumed";
  return null;
}
