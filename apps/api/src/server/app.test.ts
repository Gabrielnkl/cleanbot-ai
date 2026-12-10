import { afterEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "./app.js";
import { RobotRuntime } from "../agent/robot-runtime.js";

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
});
