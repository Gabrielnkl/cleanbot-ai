import {
  agentChatResponseSchema,
  autonomousTaskSnapshotSchema,
  cleaningSessionRecordSchema,
  type AgentChatResponse,
  type AutonomousTaskSnapshot,
  type CreateAutonomousTaskRequest,
  type CleaningSessionRecord,
} from "@cleanbot/shared";

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "ApiError";
  }
}

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export class CleanBotApi {
  private readonly fetcher: FetchLike;

  constructor(private readonly baseUrl: string, fetcher?: FetchLike) {
    this.fetcher = fetcher ?? ((input, init) => globalThis.fetch(input, init));
  }

  async createTask(request: CreateAutonomousTaskRequest): Promise<AutonomousTaskSnapshot> {
    return autonomousTaskSnapshotSchema.parse(await this.request("/api/tasks", { method: "POST", body: JSON.stringify(request) }));
  }

  async getTask(taskId: string): Promise<AutonomousTaskSnapshot> {
    return autonomousTaskSnapshotSchema.parse(await this.request(`/api/tasks/${encodeURIComponent(taskId)}`));
  }

  async taskAction(taskId: string, action: "pause" | "resume" | "cancel"): Promise<AutonomousTaskSnapshot> {
    return autonomousTaskSnapshotSchema.parse(await this.request(`/api/tasks/${encodeURIComponent(taskId)}/${action}`, { method: "POST" }));
  }

  async chat(instruction: string): Promise<AgentChatResponse> {
    return agentChatResponseSchema.parse(await this.request("/api/agent/chat", { method: "POST", body: JSON.stringify({ instruction }) }));
  }

  async recentSessions(): Promise<readonly CleaningSessionRecord[]> {
    return cleaningSessionRecordSchema.array().parse(await this.request("/api/history/sessions"));
  }

  private async request(path: string, init: RequestInit = {}): Promise<unknown> {
    const response = await this.fetcher(`${this.baseUrl}${path}`, {
      ...init,
      headers: { "content-type": "application/json", ...init.headers },
    });
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const message = typeof payload === "object" && payload !== null && "error" in payload &&
        typeof payload.error === "object" && payload.error !== null && "message" in payload.error &&
        typeof payload.error.message === "string"
        ? payload.error.message
        : `API request failed (${response.status}).`;
      throw new ApiError(message, response.status);
    }
    return payload;
  }
}

export const cleanBotApi = new CleanBotApi(import.meta.env.VITE_API_URL ?? "http://127.0.0.1:3001");
