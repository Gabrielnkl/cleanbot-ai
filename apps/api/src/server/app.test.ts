import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "./app.js";
import { RobotRuntime } from "../agent/robot-runtime.js";
import { dashboardEventSchema } from "@cleanbot/shared";
import { createTestPersistence } from "./test-persistence.js";
import { AutonomousTaskService } from "../tasks/index.js";

describe("API foundation", () => {
  let app: FastifyInstance | undefined;
  let testDatabase: ReturnType<typeof createTestPersistence> | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    testDatabase?.database.sqlite.close();
    testDatabase = undefined;
  });

  it("returns a validated health response", async () => {
    testDatabase = createTestPersistence();
    app = await buildApp({ persistence: testDatabase.repository });
    const response = await app.inject({ method: "GET", url: "/health" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok", service: "cleanbot-api" });
  });

  it("creates and inspects autonomous task snapshots", async () => {
    testDatabase = createTestPersistence();
    const runtime = new RobotRuntime({ yieldBetweenTicks: async () => undefined });
    const taskService = new AutonomousTaskService(runtime, { onCheckpoint: (snapshot, state) => testDatabase?.repository.persistTaskCheckpoint(snapshot, state) });
    app = await buildApp({ runtime, persistence: testDatabase.repository, taskService });
    const invalid = await app.inject({ method: "POST", url: "/api/tasks", payload: { kind: "something_else" } });
    expect(invalid.statusCode).toBe(400);

    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { kind: "clean_house_and_return" } });
    expect(created.statusCode).toBe(202);
    const taskId = created.json<{ id: string }>().id;
    const inspected = await app.inject({ method: "GET", url: `/api/tasks/${taskId}` });
    expect(inspected.statusCode).toBe(200);
    expect(inspected.json()).toMatchObject({ id: taskId, kind: "clean_house_and_return" });
    const history = await app.inject({ method: "GET", url: "/api/history/tasks" });
    expect(history.statusCode).toBe(200);
    expect(history.json()).toEqual(expect.arrayContaining([expect.objectContaining({ id: taskId })]));
    const sessions = await app.inject({ method: "GET", url: "/api/history/sessions" });
    expect(sessions.statusCode).toBe(200);
    expect(sessions.json()).toEqual(expect.arrayContaining([expect.objectContaining({ taskId })]));
    await taskService.waitForTask(taskId);
  });

  it("sends a versioned authoritative snapshot when a WebSocket client connects", async () => {
    testDatabase = createTestPersistence();
    app = await buildApp({ persistence: testDatabase.repository });
    const address = await app.listen({ port: 0, host: "127.0.0.1" });
    const client = new WebSocket(address.replace(/^http/, "ws") + "/ws");
    const firstEvent = await new Promise<unknown>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Timed out waiting for dashboard snapshot")), 2_000);
      client.addEventListener("message", (event) => { clearTimeout(timeout); resolve(JSON.parse(String(event.data)) as unknown); }, { once: true });
      client.addEventListener("error", () => { clearTimeout(timeout); reject(new Error("WebSocket connection failed")); }, { once: true });
    });
    const event = dashboardEventSchema.parse(firstEvent);
    expect(event.type).toBe("snapshot");
    if (event.type === "snapshot") {
      expect(event.snapshot.environment.width).toBeGreaterThan(0);
      expect(event.snapshot.robot.position).toEqual({ x: 1, y: 1 });
    }
    client.close();
    await new Promise<void>((resolve) => client.addEventListener("close", () => resolve(), { once: true }));
  });
});
