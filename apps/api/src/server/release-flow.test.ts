import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import type { ResponseCreateParamsNonStreaming, ResponseFunctionToolCall } from "openai/resources/responses/responses";
import { dashboardEventSchema } from "@cleanbot/shared";
import { createDefaultEnvironment, createRobotState, createSimulationState } from "../simulator/index.js";
import { AgentService } from "../agent/agent-service.js";
import type { AgentModelResponse, ResponsesClient } from "../agent/model-client.js";
import { RobotRuntime } from "../agent/robot-runtime.js";
import { applyMigrations } from "../database/migration-runner.js";
import { createDatabase } from "../database/client.js";
import { PersistenceRepository } from "../database/repository.js";
import { AutonomousTaskService } from "../tasks/index.js";
import { buildApp } from "./app.js";

class ScriptedResponsesClient implements ResponsesClient {
  private index = 0;
  constructor(private readonly responses: readonly AgentModelResponse[]) {}
  async create(_request: ResponseCreateParamsNonStreaming): Promise<AgentModelResponse> {
    const response = this.responses[this.index++];
    if (response === undefined) throw new Error("Unexpected model iteration");
    return response;
  }
}

function functionCall(name: string, args = "{}", callId = "call-1"): ResponseFunctionToolCall {
  return { type: "function_call", name, arguments: args, call_id: callId };
}

describe("M8 release integration journey", () => {
  let app: FastifyInstance | undefined;
  let database: ReturnType<typeof createDatabase> | undefined;
  let socket: WebSocket | undefined;

  afterEach(async () => {
    socket?.close();
    socket = undefined;
    await app?.close();
    app = undefined;
    database?.sqlite.close();
    database = undefined;
  });

  it("connects the dashboard, starts a mocked agent task, streams progress, persists history, and recovers by snapshot", async () => {
    database = createDatabase(":memory:");
    applyMigrations(database);
    const repository = new PersistenceRepository(database);
    const runtime = new RobotRuntime({ yieldBetweenTicks: async () => new Promise((resolve) => setTimeout(resolve, 1)) });
    const tasks = new AutonomousTaskService(runtime, { onCheckpoint: (snapshot, state) => repository.persistTaskCheckpoint(snapshot, state) });
    const agent = new AgentService({
      client: new ScriptedResponsesClient([
        { id: "mock-1", status: "completed", outputText: "", functionCalls: [functionCall("start_house_cleaning")], errorMessage: null },
        { id: "mock-2", status: "completed", outputText: "House cleaning has started.", functionCalls: [], errorMessage: null },
      ]),
      runtime,
      startHouseCleaning: () => tasks.startCleanHouseTask(),
    });
    app = await buildApp({ runtime, taskService: tasks, agentService: agent, persistence: repository });
    const address = await app.listen({ port: 0, host: "127.0.0.1" });
    const events: ReturnType<typeof dashboardEventSchema.parse>[] = [];
    socket = new WebSocket(address.replace(/^http/, "ws") + "/ws");
    socket.addEventListener("message", (message) => events.push(dashboardEventSchema.parse(JSON.parse(String(message.data)) as unknown)));
    await waitFor(() => events.some((event) => event.type === "snapshot"));

    const chat = await fetch(`${address}/api/agent/chat`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ instruction: "Clean the house and return to the dock." }),
    });
    expect(chat.status).toBe(200);
    const chatResult = await chat.json() as { reply: string; toolCalls: Array<{ success: boolean; result: { data?: { id?: string } } }> };
    const taskId = chatResult.toolCalls[0]?.result.data?.id;
    expect(chatResult.reply).toContain("started");
    expect(taskId).toBeTruthy();
    expect(chatResult.toolCalls[0]?.success).toBe(true);

    const finalTask = await tasks.waitForTask(taskId!);
    expect(finalTask.status).toBe("completed");
    await waitFor(() => events.some((event) => event.type === "cleaning_progress") && events.some((event) => event.type === "task_state" && event.snapshot.task?.status === "completed"));
    const historyResponse = await fetch(`${address}/api/history/sessions`);
    expect(historyResponse.status).toBe(200);
    const history = await historyResponse.json() as Array<{ taskId: string; status: string; cellsCleaned: number }>;
    expect(history).toEqual(expect.arrayContaining([expect.objectContaining({ taskId, status: "completed", cellsCleaned: 7 })]));

    socket.close();
    await waitFor(() => socket?.readyState === WebSocket.CLOSED);
    socket = new WebSocket(address.replace(/^http/, "ws") + "/ws");
    const reconnectEvents: ReturnType<typeof dashboardEventSchema.parse>[] = [];
    socket.addEventListener("message", (message) => reconnectEvents.push(dashboardEventSchema.parse(JSON.parse(String(message.data)) as unknown)));
    await waitFor(() => reconnectEvents.some((event) => event.type === "snapshot"));
    const recovered = reconnectEvents.find((event) => event.type === "snapshot");
    expect(recovered).toMatchObject({ type: "snapshot", snapshot: { task: { id: taskId, status: "completed" }, robot: { position: { x: 1, y: 1 } } } });
  });

  it("marks a task interrupted at API restart and never restores its old robot position or route", async () => {
    database = createDatabase(":memory:");
    applyMigrations(database);
    const repository = new PersistenceRepository(database);
    const environment = createDefaultEnvironment();
    const simulation = createSimulationState(environment, createRobotState({ x: 2, y: 1 }, 90));
    repository.saveEnvironment(environment);
    repository.persistTaskCheckpoint({
      id: "1f2ceaa0-72d3-48eb-a1f8-411a74d72f51", kind: "clean_house_and_return", status: "navigating", phase: "navigating",
      currentObjective: null, completedRooms: [], remainingRooms: ["Living room"], cleanedCells: 0,
      message: "Moving", failureReason: null, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:01.000Z",
    }, simulation);

    app = await buildApp({ persistence: repository });
    const taskId = "1f2ceaa0-72d3-48eb-a1f8-411a74d72f51";
    const task = await app.inject({ method: "GET", url: `/api/history/tasks/${taskId}` });
    expect(task.statusCode).toBe(200);
    expect(task.json()).toMatchObject({ task: { status: "failed", failureReason: "api_restart_interrupted_requires_manual_resume" }, checkpointAvailable: true });
    expect(repository.getTask(taskId)?.checkpoint?.robot.position).toEqual({ x: 2, y: 1 });

    const address = await app.listen({ port: 0, host: "127.0.0.1" });
    const events: ReturnType<typeof dashboardEventSchema.parse>[] = [];
    socket = new WebSocket(address.replace(/^http/, "ws") + "/ws");
    socket.addEventListener("message", (message) => events.push(dashboardEventSchema.parse(JSON.parse(String(message.data)) as unknown)));
    await waitFor(() => events.some((event) => event.type === "snapshot"));
    expect(events.find((event) => event.type === "snapshot")).toMatchObject({ type: "snapshot", snapshot: { robot: { position: environment.dock }, task: null } });
  });
});

async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error("Timed out waiting for integration condition");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
