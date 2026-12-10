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
