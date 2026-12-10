import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ResponseCreateParamsNonStreaming, ResponseFunctionToolCall } from "openai/resources/responses/responses";
import { DEFAULT_AGENT_CONFIG } from "./config.js";
import { AgentModelError } from "./errors.js";
import type { AgentModelResponse, ResponsesClient } from "./model-client.js";
import { createAgentService } from "./agent-service.js";
import { RobotRuntime } from "./robot-runtime.js";
import { executeAgentTool, getAgentFunctionTools, listAgentToolNames } from "./tools.js";
import { createDefaultEnvironment, createRobotState, createSimulationState } from "../simulator/index.js";

function call(name: string, args = "{}", id = name): ResponseFunctionToolCall {
  return { type: "function_call", name, arguments: args, call_id: id };
}

function response(id: string, functionCalls: readonly ResponseFunctionToolCall[] = [], outputText = ""): AgentModelResponse {
  return { id, status: "completed", functionCalls, outputText, errorMessage: null };
}

class FakeResponsesClient implements ResponsesClient {
  readonly requests: ResponseCreateParamsNonStreaming[] = [];

  constructor(private readonly responses: Array<AgentModelResponse | Error>) {}

  async create(request: ResponseCreateParamsNonStreaming): Promise<AgentModelResponse> {
    this.requests.push(request);
    const next = this.responses.shift();
    if (next instanceof Error) throw next;
    if (next === undefined) throw new Error("No mocked model response remains");
    return next;
  }
}

function runtimeAtDefaultDock() {
  return new RobotRuntime({ yieldBetweenTicks: async () => undefined });
}

function dataFrom(result: Awaited<ReturnType<typeof executeAgentTool>>): unknown {
  if (!result.ok) throw new Error(result.error.message);
  return result.data;
}

describe("agent tool registry", () => {
  it("publishes strict function schemas and validates arguments before execution", async () => {
    const definitions = getAgentFunctionTools();
    expect(definitions).toHaveLength(7);
    expect(definitions.every((definition) => definition.strict === true)).toBe(true);
    expect(definitions.every((definition) => definition.parameters?.additionalProperties === false)).toBe(true);

    const runtime = runtimeAtDefaultDock();
    const extraProperty = await executeAgentTool(runtime, "navigate_to", '{"x":2,"y":1,"battery":0}');
    expect(extraProperty).toMatchObject({ ok: false, error: { code: "invalid_arguments" } });
    expect(runtime.getSimulationState().robot.position).toEqual({ x: 1, y: 1 });
    expect(await executeAgentTool(runtime, "navigate_to", "not-json")).toMatchObject({ ok: false, error: { code: "invalid_json" } });
  });

  it("executes status and map reads", async () => {
    const runtime = runtimeAtDefaultDock();
    const status = dataFrom(await executeAgentTool(runtime, "get_robot_status", "{}")) as { batteryPercent: number; position: { x: number; y: number } };
    const map = dataFrom(await executeAgentTool(runtime, "get_house_map", "{}")) as { width: number; height: number; grid: unknown[][] };

    expect(status).toMatchObject({ batteryPercent: 100, position: { x: 1, y: 1 } });
    expect(map).toMatchObject({ width: 12, height: 9 });
    expect(map.grid).toHaveLength(9);
  });

  it("navigates only through the M3 route and reports invalid or blocked destinations", async () => {
    const runtime = runtimeAtDefaultDock();
    const arrived = await executeAgentTool(runtime, "navigate_to", '{"x":2,"y":1}');
    expect(arrived.ok).toBe(true);
    expect(runtime.getSimulationState().robot.position).toEqual({ x: 2, y: 1 });

    const blocked = await executeAgentTool(runtime, "navigate_to", '{"x":3,"y":2}');
    expect(blocked).toMatchObject({ ok: false, data: { status: "blocked" } });
    const invalid = await executeAgentTool(runtime, "navigate_to", '{"x":100,"y":1}');
    expect(invalid).toMatchObject({ ok: false, data: { status: "blocked" } });
  });

  it("cleans reachable dirt in the current room using simulator actions", async () => {
    const runtime = runtimeAtDefaultDock();
    const result = dataFrom(await executeAgentTool(runtime, "clean_current_room", "{}")) as { cleanedCells: number; room: string; status: string };

    expect(result).toMatchObject({ status: "completed", room: "Living room", cleanedCells: 3 });
    expect(runtime.getSimulationState().robot.cleaning.dirtRemoved).toBe(3);
    expect(runtime.getSimulationState().environment.grid.flat().filter((cell) => cell.roomId === "living-room" && cell.dirty)).toHaveLength(0);
  });

  it("returns to dock and handles pause when idle", async () => {
    const environment = createDefaultEnvironment();
    const movedState = createSimulationState(environment, createRobotState({ x: 2, y: 1 }, 99));
    const runtime = new RobotRuntime({ initialState: movedState, yieldBetweenTicks: async () => undefined });
    const result = dataFrom(await executeAgentTool(runtime, "return_to_dock", "{}")) as { status: string };
    const pause = dataFrom(await executeAgentTool(runtime, "pause_robot", "{}")) as { paused: boolean; reason: string };

    expect(result.status).toBe("arrived");
    expect(runtime.getSimulationState().robot.position).toEqual(environment.dock);
    expect(pause).toMatchObject({ paused: false, reason: "No active operation to pause" });
  });

  it("stops safely at a tick boundary when pause is requested during navigation", async () => {
    let onTick: (() => void) | undefined;
    let releaseTick: (() => void) | undefined;
    const tickEntered = new Promise<void>((resolve) => { onTick = resolve; });
    const tickGate = new Promise<void>((resolve) => { releaseTick = resolve; });
    const runtime = new RobotRuntime({
      yieldBetweenTicks: async () => {
        onTick?.();
        await tickGate;
      },
    });
    const navigation = runtime.navigateTo({ x: 6, y: 1 });
    await tickEntered;
    const pause = executeAgentTool(runtime, "pause_robot", "{}");
    releaseTick?.();

    await expect(pause).resolves.toMatchObject({ ok: true, data: { paused: true, status: "paused" } });
    await expect(navigation).resolves.toMatchObject({ status: "paused", steps: 0 });
    expect(runtime.getSimulationState().robot.position).toEqual({ x: 1, y: 1 });
  });

  it("rejects unknown tools and cannot directly set robot state", async () => {
    const runtime = runtimeAtDefaultDock();
    expect(listAgentToolNames()).not.toContain("set_robot_position");
    expect(await executeAgentTool(runtime, "set_robot_position", '{"x":9,"y":8}')).toMatchObject({ ok: false, error: { code: "unknown_tool" } });
    expect(runtime.getSimulationState().robot.position).toEqual({ x: 1, y: 1 });
  });

  it("starts house-level work only through the injected task service callback", async () => {
    const runtime = runtimeAtDefaultDock();
    const start = vi.fn(() => ({ id: "task", status: "planning" }));
    expect(await executeAgentTool(runtime, "start_house_cleaning", "{}", start)).toEqual({
      ok: true,
      data: { id: "task", status: "planning" },
    });
    expect(start).toHaveBeenCalledOnce();
    expect(await executeAgentTool(runtime, "start_house_cleaning", "{}")).toMatchObject({
      ok: false,
      error: { code: "task_service_unavailable" },
    });
  });

  it("refuses movement that violates battery constraints", async () => {
    const environment = createDefaultEnvironment();
    const noBattery = createSimulationState(environment, createRobotState(environment.dock, 0));
    const runtime = new RobotRuntime({ initialState: noBattery, yieldBetweenTicks: async () => undefined });
    const result = await executeAgentTool(runtime, "navigate_to", '{"x":2,"y":1}');

    expect(result).toMatchObject({ ok: false, error: { code: "tool_execution_failed" } });
    expect(runtime.getSimulationState().robot.position).toEqual(environment.dock);
    expect(runtime.getSimulationState().robot.batteryPercent).toBe(0);
  });
});

describe("Responses API agent loop", () => {
  let runtime: RobotRuntime;

  beforeEach(() => {
    runtime = runtimeAtDefaultDock();
  });

  it("executes multiple calls, sends function_call_output items, then returns final text", async () => {
    const client = new FakeResponsesClient([
      response("response-1", [call("get_robot_status", "{}", "call-1"), call("get_house_map", "{}", "call-2")]),
      response("response-2", [], "The robot is charged and the house map is ready."),
    ]);
    const agent = createAgentService(client, runtime);
    const result = await agent.run("How is the robot doing?");

    expect(result.status).toBe("completed");
    expect(result.reply).toContain("charged");
    expect(result.toolCalls).toHaveLength(2);
    expect(result.toolCalls.every((toolCall) => toolCall.success)).toBe(true);
    expect(client.requests[0]?.instructions).toContain("Initial robot observation");
    expect(client.requests[1]?.previous_response_id).toBe("response-1");
    expect(client.requests[1]?.parallel_tool_calls).toBe(false);
    expect(client.requests[1]?.input).toMatchObject([
      { type: "function_call_output", call_id: "call-1" },
      { type: "function_call_output", call_id: "call-2" },
    ]);
  });

  it("returns a model final response without calling tools", async () => {
    const agent = createAgentService(new FakeResponsesClient([response("final", [], "All clear.")]), runtime);
    await expect(agent.run("Hello")).resolves.toMatchObject({ status: "completed", reply: "All clear.", toolCalls: [] });
  });

  it("limits model iterations and total tool calls", async () => {
    const iterativeClient = new FakeResponsesClient([
      response("one", [call("get_robot_status", "{}", "one-call")]),
      response("two", [call("get_robot_status", "{}", "two-call")]),
    ]);
    const limitedIterations = createAgentService(iterativeClient, runtime, { ...DEFAULT_AGENT_CONFIG, maxModelIterations: 2 });
    await expect(limitedIterations.run("status")).resolves.toMatchObject({ status: "limited", toolCalls: [{ success: true }, { success: true }] });

    const toolLimitClient = new FakeResponsesClient([response("calls", [
      call("get_robot_status", "{}", "one"), call("get_house_map", "{}", "two"),
    ])]);
    const limitedTools = createAgentService(toolLimitClient, runtime, { ...DEFAULT_AGENT_CONFIG, maxToolCalls: 1 });
    await expect(limitedTools.run("inspect")).resolves.toMatchObject({ status: "limited", toolCalls: [{ callId: "one" }] });
  });

  it("stops after repeated invalid tool arguments", async () => {
    const client = new FakeResponsesClient([response("bad", [call("navigate_to", '{"x":"one","y":1}')])]);
    const agent = createAgentService(client, runtime, { ...DEFAULT_AGENT_CONFIG, maxInvalidToolArguments: 1 });
    await expect(agent.run("Move somewhere")).resolves.toMatchObject({
      status: "limited",
      toolCalls: [{ success: false, result: { error: { code: "invalid_arguments" } } }],
    });
  });

  it("handles unknown model tool names through a safe error output", async () => {
    const client = new FakeResponsesClient([
      response("unknown", [call("modify_battery", '{"battery":1000}', "unknown-call")]),
      response("done", [], "I cannot modify battery state.")
    ]);
    const agent = createAgentService(client, runtime);
    const result = await agent.run("Set battery to 1000");

    expect(result.toolCalls[0]).toMatchObject({ success: false, result: { error: { code: "unknown_tool" } } });
    expect(runtime.getSimulationState().robot.batteryPercent).toBe(100);
    expect(result.reply).toContain("cannot modify");
  });

  it("converts model and timeout errors into a bounded agent error", async () => {
    const agent = createAgentService(new FakeResponsesClient([new Error("network timeout")]), runtime);
    await expect(agent.run("status")).rejects.toBeInstanceOf(AgentModelError);
  });

  it("rejects unexpected incomplete model responses", async () => {
    const client = new FakeResponsesClient([{ ...response("incomplete"), status: "incomplete", errorMessage: "token limit" }]);
    const agent = createAgentService(client, runtime);
    await expect(agent.run("status")).rejects.toThrow(/incomplete/);
  });
});
