import { afterEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "./app.js";
import { AgentModelError } from "../agent/errors.js";
import { createTestPersistence } from "./test-persistence.js";

describe("POST /api/agent/chat", () => {
  let app: FastifyInstance | undefined;
  let testDatabase: ReturnType<typeof createTestPersistence> | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    testDatabase?.database.sqlite.close();
    testDatabase = undefined;
    vi.unstubAllEnvs();
  });

  it("validates the instruction and returns the agent's structured result", async () => {
    const agentService = {
      run: vi.fn(async () => ({
        reply: "The robot is ready.",
        status: "completed" as const,
        toolCalls: [],
      })),
    };
    testDatabase = createTestPersistence();
    app = await buildApp({ agentService, persistence: testDatabase.repository });

    const response = await app.inject({
      method: "POST",
      url: "/api/agent/chat",
      payload: { instruction: "How much battery remains?" },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ reply: "The robot is ready.", status: "completed", toolCalls: [] });
    expect(agentService.run).toHaveBeenCalledWith("How much battery remains?");
  });

  it("rejects malformed instructions before calling the agent", async () => {
    const agentService = { run: vi.fn(async () => ({ reply: "unused", status: "completed" as const, toolCalls: [] })) };
    testDatabase = createTestPersistence();
    app = await buildApp({ agentService, persistence: testDatabase.repository });
    const response = await app.inject({ method: "POST", url: "/api/agent/chat", payload: { instruction: " ", extra: true } });

    expect(response.statusCode).toBe(400);
    expect(agentService.run).not.toHaveBeenCalled();
  });

  it("returns a configuration error without requiring a key at server startup", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    testDatabase = createTestPersistence();
    app = await buildApp({ persistence: testDatabase.repository });
    const response = await app.inject({ method: "POST", url: "/api/agent/chat", payload: { instruction: "Hello" } });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({ error: { code: "agent_not_configured" } });
  });

  it("maps model failures to a safe API error response", async () => {
    const agentService = { run: vi.fn(async () => { throw new AgentModelError("private provider detail"); }) };
    testDatabase = createTestPersistence();
    app = await buildApp({ agentService, persistence: testDatabase.repository });
    const response = await app.inject({ method: "POST", url: "/api/agent/chat", payload: { instruction: "Hello" } });

    expect(response.statusCode).toBe(502);
    expect(response.json()).toEqual({ error: { code: "model_error", message: "The agent could not complete the model request." } });
    expect(response.body).not.toContain("private provider detail");
  });
});
