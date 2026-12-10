import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "./app.js";
import { RobotRuntime } from "../agent/robot-runtime.js";
import { dashboardEventSchema } from "@cleanbot/shared";

describe("API foundation", () => {
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it("returns a validated health response", async () => {
    app = await buildApp();
    const response = await app.inject({ method: "GET", url: "/health" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok", service: "cleanbot-api" });
  });

  it("creates and inspects autonomous task snapshots", async () => {
    app = await buildApp({ runtime: new RobotRuntime({ yieldBetweenTicks: async () => undefined }) });
    const invalid = await app.inject({ method: "POST", url: "/api/tasks", payload: { kind: "something_else" } });
    expect(invalid.statusCode).toBe(400);

    const created = await app.inject({ method: "POST", url: "/api/tasks", payload: { kind: "clean_house_and_return" } });
    expect(created.statusCode).toBe(202);
    const taskId = created.json<{ id: string }>().id;
    const inspected = await app.inject({ method: "GET", url: `/api/tasks/${taskId}` });
    expect(inspected.statusCode).toBe(200);
    expect(inspected.json()).toMatchObject({ id: taskId, kind: "clean_house_and_return" });
  });

  it("sends a versioned authoritative snapshot when a WebSocket client connects", async () => {
    app = await buildApp();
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
