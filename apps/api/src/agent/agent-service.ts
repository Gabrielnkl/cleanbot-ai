import type { AgentChatResponse, AgentToolCallRecord } from "@cleanbot/shared";
import type { ResponseCreateParamsNonStreaming, ResponseInputItem } from "openai/resources/responses/responses";
import { agentChatRequestSchema } from "@cleanbot/shared";
import { AgentModelError } from "./errors.js";
import { DEFAULT_AGENT_CONFIG } from "./config.js";
import type { AgentConfig } from "./config.js";
import type { AgentModelResponse, ResponsesClient } from "./model-client.js";
import { functionOutputItem } from "./model-client.js";
import { RobotRuntime } from "./robot-runtime.js";
import { executeAgentTool, getAgentFunctionTools } from "./tools.js";

const SAFETY_INSTRUCTIONS = [
  "You are CleanBot, an assistant for a simulated vacuum robot.",
  "Use the provided tools to inspect the robot and carry out user requests.",
  "Never claim an action succeeded unless its tool result confirms success.",
  "You can only cause physical actions through the provided tools. Never request raw coordinates except as the destination argument to navigate_to.",
  "Do not invent house map, battery, cleaning, or navigation facts. Explain blocked or unsafe actions clearly.",
  "clean_current_room only cleans the room the robot is currently in. For an entire-house request, use start_house_cleaning and report that it has started unless the returned task is already complete.",
].join(" ");

export interface AgentServiceOptions {
  readonly client: ResponsesClient;
  readonly runtime: RobotRuntime;
  readonly config?: AgentConfig;
  readonly startHouseCleaning?: () => unknown | Promise<unknown>;
}

export class AgentService {
  private readonly config: AgentConfig;

  constructor(private readonly options: AgentServiceOptions) {
    this.config = options.config ?? DEFAULT_AGENT_CONFIG;
  }

  async run(instruction: string): Promise<AgentChatResponse> {
    const validated = agentChatRequestSchema.parse({ instruction });
    const toolCalls: AgentToolCallRecord[] = [];
    let callCount = 0;
    let invalidArgumentCount = 0;
    let previousResponseId: string | undefined;
    let input: string | ResponseInputItem[] = validated.instruction;
    const tools = getAgentFunctionTools();

    for (let iteration = 0; iteration < this.config.maxModelIterations; iteration += 1) {
      const request: ResponseCreateParamsNonStreaming = {
        model: this.config.model,
        instructions: this.instructions(),
        input,
        tools,
        parallel_tool_calls: false,
        max_output_tokens: this.config.maxOutputTokens,
        ...(previousResponseId === undefined ? {} : { previous_response_id: previousResponseId }),
      };

      let response: AgentModelResponse;
      try {
        response = await this.options.client.create(request);
      } catch (error) {
        throw new AgentModelError("The language model request failed or timed out.", { cause: error });
      }
      if (response.status !== "completed") {
        throw new AgentModelError(`The language model returned ${response.status}${response.errorMessage ? `: ${response.errorMessage}` : "."}`);
      }

      if (response.functionCalls.length === 0) {
        const reply = response.outputText.trim();
        if (reply.length === 0) throw new AgentModelError("The language model returned neither a final answer nor a tool call.");
        return { reply, status: "completed", toolCalls };
      }

      const outputs: ResponseInputItem[] = [];
      for (const call of response.functionCalls) {
        if (callCount >= this.config.maxToolCalls) {
          return {
            reply: "I stopped before executing more actions because the tool-call safety limit was reached.",
            status: "limited",
            toolCalls,
          };
        }
        callCount += 1;
        const execution = await executeAgentTool(this.options.runtime, call.name, call.arguments, this.options.startHouseCleaning);
        const record: AgentToolCallRecord = {
          callId: call.call_id,
          name: call.name,
          arguments: call.arguments,
          success: execution.ok,
          result: execution,
        };
        toolCalls.push(record);
        outputs.push(functionOutputItem(call.call_id, JSON.stringify(execution)));

        if (!execution.ok && (execution.error.code === "invalid_json" || execution.error.code === "invalid_arguments")) {
          invalidArgumentCount += 1;
          if (invalidArgumentCount >= this.config.maxInvalidToolArguments) {
            return {
              reply: "I stopped because the tool arguments repeatedly failed validation. Please restate the request.",
              status: "limited",
              toolCalls,
            };
          }
        }
      }

      if (iteration === this.config.maxModelIterations - 1) {
        return {
          reply: "I reached the model-iteration limit after processing the available actions.",
          status: "limited",
          toolCalls,
        };
      }
      previousResponseId = response.id;
      input = outputs;
    }

    return { reply: "I stopped at the model-iteration safety limit.", status: "limited", toolCalls };
  }

  private instructions(): string {
    return `${SAFETY_INSTRUCTIONS}\nInitial robot observation: ${JSON.stringify(this.options.runtime.getRobotStatus())}`;
  }
}

export function createAgentService(
  client: ResponsesClient,
  runtime: RobotRuntime,
  config?: AgentConfig,
  startHouseCleaning?: () => unknown | Promise<unknown>,
): AgentService {
  return new AgentService({ client, runtime, ...(config === undefined ? {} : { config }), ...(startHouseCleaning === undefined ? {} : { startHouseCleaning }) });
}
