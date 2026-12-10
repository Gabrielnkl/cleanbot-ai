import { z } from "zod";

export const healthResponseSchema = z.object({ status: z.literal("ok"), service: z.string() });
export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const agentChatRequestSchema = z.object({
  instruction: z.string().trim().min(1).max(2_000),
}).strict();

export const agentToolCallRecordSchema = z.object({
  callId: z.string(),
  name: z.string(),
  arguments: z.string(),
  success: z.boolean(),
  result: z.unknown(),
});

export const agentChatResponseSchema = z.object({
  reply: z.string(),
  status: z.enum(["completed", "limited"]),
  toolCalls: z.array(agentToolCallRecordSchema),
});

export type AgentChatRequest = z.infer<typeof agentChatRequestSchema>;
export type AgentToolCallRecord = z.infer<typeof agentToolCallRecordSchema>;
export type AgentChatResponse = z.infer<typeof agentChatResponseSchema>;

export const autonomousTaskStatusSchema = z.enum([
  "idle", "planning", "navigating", "cleaning", "returning_to_dock", "charging",
  "completed", "paused", "blocked", "failed", "cancelled",
]);

export const autonomousTaskPhaseSchema = z.enum([
  "idle", "observing", "selecting_objective", "navigating", "cleaning", "returning_to_dock",
  "charging", "paused", "completed", "blocked", "failed", "cancelled",
]);

export const taskObjectiveSchema = z.object({
  roomId: z.string(),
  roomName: z.string(),
  position: z.object({ x: z.number().int(), y: z.number().int() }).strict(),
});

export const autonomousTaskSnapshotSchema = z.object({
  id: z.string().uuid(),
  kind: z.literal("clean_house_and_return"),
  status: autonomousTaskStatusSchema,
  phase: autonomousTaskPhaseSchema,
  currentObjective: taskObjectiveSchema.nullable(),
  completedRooms: z.array(z.string()),
  remainingRooms: z.array(z.string()),
  cleanedCells: z.number().int().nonnegative(),
  message: z.string().nullable(),
  failureReason: z.string().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
}).strict();

export const createAutonomousTaskRequestSchema = z.object({
  kind: z.literal("clean_house_and_return"),
}).strict();

export type AutonomousTaskStatus = z.infer<typeof autonomousTaskStatusSchema>;
export type AutonomousTaskPhase = z.infer<typeof autonomousTaskPhaseSchema>;
export type TaskObjective = z.infer<typeof taskObjectiveSchema>;
export type AutonomousTaskSnapshot = z.infer<typeof autonomousTaskSnapshotSchema>;
export type CreateAutonomousTaskRequest = z.infer<typeof createAutonomousTaskRequestSchema>;

const dashboardPositionSchema = z.object({ x: z.number().int(), y: z.number().int() }).strict();
const dashboardRoomSchema = z.object({
  id: z.string(), name: z.string(),
  bounds: z.object({ x: z.number().int(), y: z.number().int(), width: z.number().int(), height: z.number().int() }).strict(),
}).strict();
const dashboardCellSchema = z.object({ kind: z.enum(["floor", "wall", "obstacle"]), roomId: z.string().nullable(), dirty: z.boolean() }).strict();
const dashboardCleaningStatsSchema = z.object({ moves: z.number().int().nonnegative(), cellsCleaned: z.number().int().nonnegative(), dirtRemoved: z.number().int().nonnegative(), ticks: z.number().int().nonnegative() }).strict();

export const dashboardSnapshotSchema = z.object({
  robot: z.object({
    position: dashboardPositionSchema,
    batteryPercent: z.number().min(0).max(100),
    status: z.enum(["idle", "cleaning", "paused", "returning", "charging"]),
    currentTarget: dashboardPositionSchema.nullable(),
    cleaning: dashboardCleaningStatsSchema,
  }).strict(),
  environment: z.object({
    width: z.number().int().positive(), height: z.number().int().positive(),
    dock: dashboardPositionSchema,
    rooms: z.array(dashboardRoomSchema),
    grid: z.array(z.array(dashboardCellSchema)),
    cleanedCells: z.array(dashboardPositionSchema),
  }).strict(),
  navigation: z.object({
    destination: dashboardPositionSchema,
    remainingPath: z.array(dashboardPositionSchema),
    status: z.enum(["navigating", "arrived", "blocked"]),
  }).strict().nullable(),
  task: autonomousTaskSnapshotSchema.nullable(),
}).strict();

export const agentActivitySchema = z.object({
  id: z.string(),
  status: z.enum(["started", "completed", "failed"]),
  instruction: z.string(),
  message: z.string().nullable(),
  toolCalls: z.array(agentToolCallRecordSchema).optional(),
}).strict();

const dashboardEventBase = { streamId: z.string().uuid(), sequence: z.number().int().positive(), timestamp: z.string().datetime() };
export const dashboardEventSchema = z.discriminatedUnion("type", [
  z.object({ ...dashboardEventBase, type: z.literal("snapshot"), snapshot: dashboardSnapshotSchema }).strict(),
  z.object({ ...dashboardEventBase, type: z.literal("robot_state"), snapshot: dashboardSnapshotSchema }).strict(),
  z.object({ ...dashboardEventBase, type: z.literal("environment_update"), snapshot: dashboardSnapshotSchema }).strict(),
  z.object({ ...dashboardEventBase, type: z.literal("navigation_update"), snapshot: dashboardSnapshotSchema }).strict(),
  z.object({ ...dashboardEventBase, type: z.literal("task_state"), snapshot: dashboardSnapshotSchema }).strict(),
  z.object({ ...dashboardEventBase, type: z.literal("cleaning_progress"), snapshot: dashboardSnapshotSchema }).strict(),
  z.object({ ...dashboardEventBase, type: z.literal("agent_activity"), activity: agentActivitySchema }).strict(),
  z.object({ ...dashboardEventBase, type: z.literal("error"), message: z.string() }).strict(),
]);

export type DashboardSnapshot = z.infer<typeof dashboardSnapshotSchema>;
export type DashboardEvent = z.infer<typeof dashboardEventSchema>;
export type AgentActivity = z.infer<typeof agentActivitySchema>;

export const cleaningSessionRecordSchema = z.object({
  id: z.string().uuid(), taskId: z.string().uuid().nullable(), status: z.enum(["in_progress", "paused", "interrupted", "completed", "failed", "cancelled"]), startedAt: z.string().datetime(), finishedAt: z.string().datetime().nullable(),
  initialBattery: z.number().min(0).max(100), finalBattery: z.number().min(0).max(100).nullable(), cellsCleaned: z.number().int().nonnegative(),
  roomsVisited: z.array(z.string()), interruptionReason: z.string().nullable(), summary: z.string().nullable(),
}).strict();
export const taskHistoryRecordSchema = z.object({
  id: z.string().uuid(), taskType: z.string(), objective: z.string(), status: autonomousTaskStatusSchema, phase: autonomousTaskPhaseSchema, currentObjective: z.string().nullable(),
  failureReason: z.string().nullable(), createdAt: z.string().datetime(), startedAt: z.string().datetime().nullable(), updatedAt: z.string().datetime(),
  completedAt: z.string().datetime().nullable(), cancellationReason: z.string().nullable(),
}).strict();
export const memoryRecordSchema = z.object({ id: z.string().uuid(), category: z.enum(["room_description", "room_priority", "cleaning_restriction"]), content: z.string(), createdAt: z.string().datetime(), updatedAt: z.string().datetime() }).strict();
export const cleaningEventRecordSchema = z.object({ id: z.string().uuid(), sessionId: z.string().uuid().nullable(), taskId: z.string().uuid().nullable(), roomId: z.string().nullable(), eventType: z.enum(["task_created", "navigation_started", "room_entered", "cleaning_started", "cleaning_progress", "obstacle_encountered", "route_replanned", "battery_reserve_reached", "returned_to_dock", "task_paused", "task_resumed", "task_completed", "task_cancelled", "task_failed", "task_interrupted"]), details: z.record(z.unknown()), occurredAt: z.string().datetime() }).strict();
export type CleaningSessionRecord = z.infer<typeof cleaningSessionRecordSchema>;
export type TaskHistoryRecord = z.infer<typeof taskHistoryRecordSchema>;
export type MemoryRecord = z.infer<typeof memoryRecordSchema>;
export type CleaningEventRecord = z.infer<typeof cleaningEventRecordSchema>;
