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
