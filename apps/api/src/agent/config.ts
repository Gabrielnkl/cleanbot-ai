export interface AgentConfig {
  readonly model: string;
  readonly requestTimeoutMs: number;
  readonly maxOutputTokens: number;
  readonly maxModelIterations: number;
  readonly maxToolCalls: number;
  readonly maxInvalidToolArguments: number;
}

export const DEFAULT_AGENT_CONFIG: AgentConfig = {
  model: "gpt-5.4-mini",
  requestTimeoutMs: 20_000,
  maxOutputTokens: 800,
  maxModelIterations: 6,
  maxToolCalls: 12,
  maxInvalidToolArguments: 3,
};

export function readAgentConfig(environment: NodeJS.ProcessEnv = process.env): AgentConfig {
  return {
    ...DEFAULT_AGENT_CONFIG,
    model: environment.OPENAI_MODEL?.trim() || DEFAULT_AGENT_CONFIG.model,
  };
}
