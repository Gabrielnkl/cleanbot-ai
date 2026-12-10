import OpenAI from "openai";
import type {
  Response,
  ResponseCreateParamsNonStreaming,
  ResponseInputItem,
  ResponseFunctionToolCall,
} from "openai/resources/responses/responses";

export interface AgentModelResponse {
  readonly id: string;
  readonly status: string;
  readonly outputText: string;
  readonly functionCalls: readonly ResponseFunctionToolCall[];
  readonly errorMessage: string | null;
}

export interface ResponsesClient {
  create(request: ResponseCreateParamsNonStreaming): Promise<AgentModelResponse>;
}

export class OpenAIResponsesClient implements ResponsesClient {
  constructor(
    private readonly client: OpenAI,
    private readonly model: string,
  ) {}

  async create(request: ResponseCreateParamsNonStreaming): Promise<AgentModelResponse> {
    const response: Response = await this.client.responses.create({
      ...request,
      model: this.model,
      parallel_tool_calls: false,
    });
    return {
      id: response.id,
      status: response.status ?? "unknown",
      outputText: response.output_text,
      functionCalls: response.output.filter((item): item is ResponseFunctionToolCall => item.type === "function_call"),
      errorMessage: response.error?.message ?? response.incomplete_details?.reason ?? null,
    };
  }
}

export function createOpenAIResponsesClient(apiKey: string, model: string, timeoutMs: number): ResponsesClient {
  const openAI = new OpenAI({ apiKey, timeout: timeoutMs, maxRetries: 0 });
  return new OpenAIResponsesClient(openAI, model);
}

export function functionOutputItem(callId: string, output: string): ResponseInputItem {
  return { type: "function_call_output", call_id: callId, output };
}
