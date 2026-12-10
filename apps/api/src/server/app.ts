import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import { agentChatRequestSchema, agentChatResponseSchema, autonomousTaskSnapshotSchema, createAutonomousTaskRequestSchema, healthResponseSchema } from "@cleanbot/shared";
import { AgentModelError } from "../agent/errors.js";
import { AgentService, createAgentService } from "../agent/agent-service.js";
import { readAgentConfig } from "../agent/config.js";
import { createOpenAIResponsesClient } from "../agent/model-client.js";
import { RobotRuntime } from "../agent/robot-runtime.js";
import { AutonomousTaskService, TaskServiceError } from "../tasks/index.js";

export interface BuildAppOptions {
  readonly agentService?: Pick<AgentService, "run">;
  readonly runtime?: RobotRuntime;
  readonly taskService?: AutonomousTaskService;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: true });
  await app.register(cors, { origin: true });
  await app.register(websocket);
  const runtime = options.runtime ?? new RobotRuntime();
  const taskService = options.taskService ?? new AutonomousTaskService(runtime);
  let agentService = options.agentService;
  const apiKey = process.env.OPENAI_API_KEY;
  if (agentService === undefined && apiKey !== undefined && apiKey.trim().length > 0) {
    const config = readAgentConfig();
    agentService = createAgentService(createOpenAIResponsesClient(apiKey, config.model, config.requestTimeoutMs), runtime, config, () => taskService.startCleanHouseTask());
  }

  app.get("/health", async (_request, reply) => {
    const payload = healthResponseSchema.parse({ status: "ok", service: "cleanbot-api" });
    return reply.send(payload);
  });

  app.get("/ws", { websocket: true }, (socket) => {
    socket.send(JSON.stringify({ type: "connected" }));
  });

  app.post("/api/agent/chat", async (request, reply) => {
    const validation = agentChatRequestSchema.safeParse(request.body);
    if (!validation.success) {
      return reply.code(400).send({
        error: {
          code: "invalid_request",
          message: validation.error.issues.map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`).join("; "),
        },
      });
    }
    if (agentService === undefined) {
      return reply.code(503).send({
        error: { code: "agent_not_configured", message: "Set OPENAI_API_KEY on the API server to enable the agent." },
      });
    }

    try {
      const result = await agentService.run(validation.data.instruction);
      return reply.send(agentChatResponseSchema.parse(result));
    } catch (error) {
      if (error instanceof AgentModelError) {
        request.log.error({ error: error.message }, "Agent model request failed");
        return reply.code(502).send({ error: { code: "model_error", message: "The agent could not complete the model request." } });
      }
      request.log.error({ error: error instanceof Error ? error.message : "unknown" }, "Agent request failed");
      return reply.code(500).send({ error: { code: "agent_error", message: "The agent request failed." } });
    }
  });

  app.post("/api/tasks", async (request, reply) => {
    const validation = createAutonomousTaskRequestSchema.safeParse(request.body);
    if (!validation.success) return reply.code(400).send({ error: { code: "invalid_request", message: "Expected kind=clean_house_and_return." } });
    try {
      return reply.code(202).send(autonomousTaskSnapshotSchema.parse(taskService.startCleanHouseTask()));
    } catch (error) {
      if (error instanceof TaskServiceError) return reply.code(error.code === "task_active" ? 409 : 400).send({ error: { code: error.code, message: error.message } });
      throw error;
    }
  });

  app.get<{ Params: { id: string } }>("/api/tasks/:id", async (request, reply) => {
    try {
      return reply.send(autonomousTaskSnapshotSchema.parse(taskService.getTask(request.params.id)));
    } catch (error) {
      if (error instanceof TaskServiceError) return reply.code(404).send({ error: { code: error.code, message: error.message } });
      throw error;
    }
  });

  for (const action of ["pause", "resume", "cancel"] as const) {
    app.post<{ Params: { id: string } }>(`/api/tasks/:id/${action}`, async (request, reply) => {
      try {
        const snapshot = action === "pause" ? await taskService.pauseTask(request.params.id)
          : action === "resume" ? await taskService.resumeTask(request.params.id)
            : await taskService.cancelTask(request.params.id);
        return reply.send(autonomousTaskSnapshotSchema.parse(snapshot));
      } catch (error) {
        if (error instanceof TaskServiceError) return reply.code(error.code === "task_not_found" ? 404 : 409).send({ error: { code: error.code, message: error.message } });
        throw error;
      }
    });
  }

  return app;
}
