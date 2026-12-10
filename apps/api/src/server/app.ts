import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import { agentChatRequestSchema, agentChatResponseSchema, autonomousTaskSnapshotSchema, cleaningEventRecordSchema, cleaningSessionRecordSchema, createAutonomousTaskRequestSchema, dashboardEventSchema, dashboardSnapshotSchema, healthResponseSchema, memoryRecordSchema, taskHistoryRecordSchema } from "@cleanbot/shared";
import type { AgentActivity, DashboardEvent, DashboardSnapshot } from "@cleanbot/shared";
import { randomUUID } from "node:crypto";
import { AgentModelError } from "../agent/errors.js";
import { AgentService, createAgentService } from "../agent/agent-service.js";
import { readAgentConfig } from "../agent/config.js";
import { createOpenAIResponsesClient } from "../agent/model-client.js";
import { RobotRuntime } from "../agent/robot-runtime.js";
import { AutonomousTaskService, TaskServiceError } from "../tasks/index.js";
import { db as defaultDb, sqlite as defaultSqlite } from "../database/client.js";
import { applyMigrations } from "../database/migration-runner.js";
import { memoryInputSchema, PersistenceRepository } from "../database/repository.js";
import { createSimulationState } from "../simulator/index.js";

type DashboardEventPayload = DashboardEvent extends infer Event
  ? Event extends DashboardEvent ? Omit<Event, "sequence" | "timestamp" | "streamId"> : never
  : never;

export interface BuildAppOptions {
  readonly agentService?: Pick<AgentService, "run">;
  readonly runtime?: RobotRuntime;
  readonly taskService?: AutonomousTaskService;
  readonly persistence?: PersistenceRepository;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  if (options.persistence === undefined) applyMigrations();
  const persistence = options.persistence ?? new PersistenceRepository({ db: defaultDb, sqlite: defaultSqlite });
  // Use the shared SQLite handle for default storage; tests may inject an isolated repository.
  const loadedEnvironment = persistence.loadEnvironment();
  const runtime = options.runtime ?? new RobotRuntime(loadedEnvironment === null ? {} : { initialState: createSimulationState(loadedEnvironment) });
  if (loadedEnvironment === null) persistence.saveEnvironment(runtime.getSimulationState().environment);
  persistence.interruptUnfinishedTasks();
  const app = Fastify({ logger: true });
  await app.register(cors, { origin: true });
  await app.register(websocket);
  const taskService = options.taskService ?? new AutonomousTaskService(runtime, { onCheckpoint: (snapshot, simulation) => persistence.persistTaskCheckpoint(snapshot, simulation) });
  const clients = new Set<{ send(data: string): void }>();
  const initialDirt = new Set(runtime.getSimulationState().environment.grid.flatMap((row, y) => row.flatMap((cell, x) =>
    cell.kind === "floor" && cell.dirty ? [`${x},${y}`] : [],
  )));
  const streamId = randomUUID();
  let sequence = 0;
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

  const createSnapshot = (): DashboardSnapshot => {
    const simulation = runtime.getSimulationState();
    const environment = simulation.environment;
    const navigation = runtime.getNavigationState();
    const tasks = taskService.listTasks();
    const latestTask = tasks[tasks.length - 1] ?? null;
    const cleanedCells = [...initialDirt]
      .filter((key) => {
        const [x, y] = key.split(",").map(Number);
        const cell = environment.grid[y!]?.[x!];
        return cell?.kind === "floor" && !cell.dirty;
      })
      .map((key) => {
        const [x, y] = key.split(",").map(Number);
        return { x: x!, y: y! };
      });
    return dashboardSnapshotSchema.parse({
      robot: simulation.robot,
      environment: { ...environment, cleanedCells },
      navigation: navigation === null ? null : {
        destination: navigation.destination,
        remainingPath: navigation.remainingPath,
        status: navigation.status,
      },
      task: latestTask,
    });
  };

  const broadcast = (event: DashboardEventPayload): void => {
    const validated = dashboardEventSchema.parse({ ...event, streamId, sequence: ++sequence, timestamp: new Date().toISOString() });
    const serialized = JSON.stringify(validated);
    for (const client of clients) {
      try { client.send(serialized); } catch (error) {
        requestLog(error);
      }
    }
  };

  app.get("/ws", { websocket: true }, (socket) => {
    const client = socket as unknown as { send(data: string): void; on(event: "close", callback: () => void): void };
    clients.add(client);
    client.send(JSON.stringify(dashboardEventSchema.parse({ type: "snapshot", streamId, sequence: ++sequence, timestamp: new Date().toISOString(), snapshot: createSnapshot() })));
    client.on("close", () => clients.delete(client));
  });

  let previousSnapshot = createSnapshot();
  const updateTimer = setInterval(() => {
    try {
      const current = createSnapshot();
      if (JSON.stringify(current.robot) !== JSON.stringify(previousSnapshot.robot)) broadcast({ type: "robot_state", snapshot: current });
      if (JSON.stringify(current.environment) !== JSON.stringify(previousSnapshot.environment)) broadcast({ type: "environment_update", snapshot: current });
      if (JSON.stringify(current.navigation) !== JSON.stringify(previousSnapshot.navigation)) broadcast({ type: "navigation_update", snapshot: current });
      if (JSON.stringify(current.task) !== JSON.stringify(previousSnapshot.task)) broadcast({ type: "task_state", snapshot: current });
      if (current.robot.cleaning.dirtRemoved !== previousSnapshot.robot.cleaning.dirtRemoved) broadcast({ type: "cleaning_progress", snapshot: current });
      previousSnapshot = current;
    } catch (error) {
      broadcast({ type: "error", message: error instanceof Error ? error.message : "Dashboard state update failed." });
    }
  }, 75);
  updateTimer.unref();
  app.addHook("onClose", async () => clearInterval(updateTimer));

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

    const activityId = randomUUID();
    broadcast({ type: "agent_activity", activity: { id: activityId, status: "started", instruction: validation.data.instruction, message: null } });
    try {
      const result = await agentService.run(validation.data.instruction);
      const activity: AgentActivity = { id: activityId, status: "completed", instruction: validation.data.instruction, message: result.reply, toolCalls: result.toolCalls };
      broadcast({ type: "agent_activity", activity });
      return reply.send(agentChatResponseSchema.parse(result));
    } catch (error) {
      const message = error instanceof AgentModelError ? error.message : "Agent request failed.";
      broadcast({ type: "agent_activity", activity: { id: activityId, status: "failed", instruction: validation.data.instruction, message } });
      broadcast({ type: "error", message: "The agent request failed." });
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

  app.get("/api/history/sessions", async (_request, reply) => reply.send(persistence.recentSessions().map((session) => cleaningSessionRecordSchema.parse(session))));
  app.get<{ Params: { id: string } }>("/api/history/sessions/:id", async (request, reply) => {
    const session = persistence.getSession(request.params.id);
    return session === null ? reply.code(404).send({ error: { code: "session_not_found", message: "Cleaning session not found." } }) : reply.send(cleaningSessionRecordSchema.parse(session));
  });
  app.get("/api/history/tasks", async (_request, reply) => reply.send(persistence.listTasks().map((task) => taskHistoryRecordSchema.parse(task))));
  app.get<{ Querystring: { taskId?: string } }>("/api/history/events", async (request, reply) => reply.send(persistence.recentEvents(100, request.query.taskId).map((event) => cleaningEventRecordSchema.parse(event))));
  app.get<{ Params: { id: string } }>("/api/history/tasks/:id", async (request, reply) => {
    const task = persistence.getTask(request.params.id);
    return task === null ? reply.code(404).send({ error: { code: "task_not_found", message: "Task not found." } }) : reply.send({ task: taskHistoryRecordSchema.parse(task.task), checkpointAvailable: task.checkpoint !== null });
  });
  app.get("/api/memory", async (_request, reply) => reply.send(persistence.recentMemory().map((memory) => memoryRecordSchema.parse(memory))));
  app.post("/api/memory", async (request, reply) => {
    const validation = memoryInputSchema.safeParse(request.body);
    if (!validation.success) return reply.code(400).send({ error: { code: "invalid_memory", message: "Memory must be a validated room description, room priority, or cleaning restriction." } });
    const id = randomUUID();
    persistence.saveMemory(validation.data, id);
    const memory = persistence.recentMemory().find((record) => record.id === id);
    return reply.code(201).send(memory === undefined ? null : memoryRecordSchema.parse(memory));
  });
  app.get("/api/preferences", async (_request, reply) => reply.send(persistence.getPreferences()));
  app.put<{ Params: { key: string } }>("/api/preferences/:key", async (request, reply) => {
    try { persistence.setPreference(request.params.key, request.body); return reply.send({ key: request.params.key, value: request.body }); }
    catch { return reply.code(400).send({ error: { code: "invalid_preference", message: "Preference key or value is invalid." } }); }
  });

  return app;
}

function requestLog(error: unknown): void {
  // The polling broadcaster may encounter a client that closed between updates.
  if (error instanceof Error) console.warn("Dashboard WebSocket send failed:", error.message);
}
