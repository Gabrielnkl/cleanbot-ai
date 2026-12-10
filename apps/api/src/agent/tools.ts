import type { FunctionTool } from "openai/resources/responses/responses";
import { z } from "zod";
import { RobotRuntime } from "./robot-runtime.js";

const emptyArgumentsSchema = z.object({}).strict();
const navigateArgumentsSchema = z.object({
  x: z.number().int().nonnegative(),
  y: z.number().int().nonnegative(),
}).strict();

export type AgentToolName = "get_robot_status" | "get_house_map" | "navigate_to" | "clean_current_room" | "pause_robot" | "return_to_dock" | "start_house_cleaning";

export type ToolExecutionResult =
  | { readonly ok: true; readonly data: unknown }
  | { readonly ok: false; readonly error: { readonly code: string; readonly message: string }; readonly data?: unknown };

interface AgentToolDefinition {
  readonly name: AgentToolName;
  readonly description: string;
  readonly parameters: NonNullable<FunctionTool["parameters"]>;
  readonly argumentsSchema: z.ZodType<unknown>;
  readonly execute: (runtime: RobotRuntime, argumentsValue: unknown) => Promise<ToolExecutionResult>;
}

const emptyParameters = {
  type: "object",
  properties: {},
  required: [],
  additionalProperties: false,
};

const tools: readonly AgentToolDefinition[] = [
  {
    name: "get_robot_status",
    description: "Read the robot's current position, battery, status, cleaning statistics, and active navigation summary.",
    parameters: emptyParameters,
    argumentsSchema: emptyArgumentsSchema,
    execute: async (runtime, argumentsValue) => {
      emptyArgumentsSchema.parse(argumentsValue);
      return { ok: true, data: runtime.getRobotStatus() };
    },
  },
  {
    name: "get_house_map",
    description: "Read the house grid, room labels, walls, obstacles, dirt, and charging dock. Cell coordinates use x and y grid indices.",
    parameters: emptyParameters,
    argumentsSchema: emptyArgumentsSchema,
    execute: async (runtime, argumentsValue) => {
      emptyArgumentsSchema.parse(argumentsValue);
      return { ok: true, data: runtime.getHouseMap() };
    },
  },
  {
    name: "navigate_to",
    description: "Navigate to one traversable destination cell using the validated navigation engine. This does not accept movement steps or robot state values.",
    parameters: {
      type: "object",
      properties: {
        x: { type: "integer", minimum: 0, description: "Destination grid x coordinate." },
        y: { type: "integer", minimum: 0, description: "Destination grid y coordinate." },
      },
      required: ["x", "y"],
      additionalProperties: false,
    },
    argumentsSchema: navigateArgumentsSchema,
    execute: async (runtime, argumentsValue) => {
      const { x, y } = navigateArgumentsSchema.parse(argumentsValue);
      const result = await runtime.navigateTo({ x, y });
      return result.status === "arrived"
        ? { ok: true, data: result }
        : { ok: false, data: result, error: { code: result.status, message: result.reason ?? `Navigation ${result.status}` } };
    },
  },
  {
    name: "clean_current_room",
    description: "Clean dirty cells in the room the robot currently occupies. The simulator handles movement, dirt removal, battery, and statistics.",
    parameters: emptyParameters,
    argumentsSchema: emptyArgumentsSchema,
    execute: async (runtime, argumentsValue) => {
      emptyArgumentsSchema.parse(argumentsValue);
      const result = await runtime.cleanCurrentRoom();
      return result.status === "no-room"
        ? { ok: false, data: result, error: { code: "no-room", message: "The robot is not currently inside a named room." } }
        : result.status === "step-limit"
          ? { ok: false, data: result, error: { code: "step-limit", message: "Room cleaning stopped at its safe tick limit." } }
          : { ok: true, data: result };
    },
  },
  {
    name: "pause_robot",
    description: "Pause active navigation or room cleaning at the next simulation tick boundary.",
    parameters: emptyParameters,
    argumentsSchema: emptyArgumentsSchema,
    execute: async (runtime, argumentsValue) => {
      emptyArgumentsSchema.parse(argumentsValue);
      return { ok: true, data: await runtime.pauseRobot() };
    },
  },
  {
    name: "return_to_dock",
    description: "Navigate to the charging dock using the navigation engine and simulator movement validation.",
    parameters: emptyParameters,
    argumentsSchema: emptyArgumentsSchema,
    execute: async (runtime, argumentsValue) => {
      emptyArgumentsSchema.parse(argumentsValue);
      const result = await runtime.returnToDock();
      return result.status === "arrived"
        ? { ok: true, data: result }
        : { ok: false, data: result, error: { code: result.status, message: result.reason ?? `Return ${result.status}` } };
    },
  },
  {
    name: "start_house_cleaning",
    description: "Start the deterministic autonomous task that cleans all reachable named rooms, manages battery, and returns to the charging dock. Returns a task ID for status inspection.",
    parameters: emptyParameters,
    argumentsSchema: emptyArgumentsSchema,
    execute: async (_runtime, argumentsValue) => {
      emptyArgumentsSchema.parse(argumentsValue);
      return { ok: false, error: { code: "task_service_unavailable", message: "Autonomous task execution is unavailable." } };
    },
  },
];

export function getAgentFunctionTools(): FunctionTool[] {
  return tools.map(({ name, description, parameters }) => ({
    type: "function",
    name,
    description,
    strict: true,
    parameters,
  }));
}

export function listAgentToolNames(): readonly AgentToolName[] {
  return tools.map((tool) => tool.name);
}

export async function executeAgentTool(
  runtime: RobotRuntime,
  name: string,
  rawArguments: string,
  startHouseCleaning?: () => unknown | Promise<unknown>,
): Promise<ToolExecutionResult> {
  const tool = tools.find((candidate) => candidate.name === name);
  if (tool === undefined) return { ok: false, error: { code: "unknown_tool", message: `Unknown tool: ${name}` } };

  let parsedArguments: unknown;
  try {
    parsedArguments = JSON.parse(rawArguments) as unknown;
  } catch {
    return { ok: false, error: { code: "invalid_json", message: "Tool arguments must be valid JSON." } };
  }
  const validation = tool.argumentsSchema.safeParse(parsedArguments);
  if (!validation.success) {
    return {
      ok: false,
      error: {
        code: "invalid_arguments",
        message: validation.error.issues.map((issue) => `${issue.path.join(".") || "arguments"}: ${issue.message}`).join("; "),
      },
    };
  }
  try {
    if (tool.name === "start_house_cleaning") {
      if (startHouseCleaning === undefined) {
        return { ok: false, error: { code: "task_service_unavailable", message: "Autonomous task execution is unavailable." } };
      }
      return { ok: true, data: await startHouseCleaning() };
    }
    return await tool.execute(runtime, validation.data);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Tool execution failed.";
    return { ok: false, error: { code: "tool_execution_failed", message } };
  }
}
