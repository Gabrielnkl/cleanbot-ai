import type { AgentActivity, DashboardEvent, DashboardSnapshot } from "@cleanbot/shared";

export type ConnectionStatus = "connecting" | "connected" | "reconnecting" | "offline";
export interface AgentActivityEntry {
  readonly activity: AgentActivity;
  readonly timestamp: string;
}

export interface DashboardUiState {
  readonly snapshot: DashboardSnapshot | null;
  readonly streamId: string | null;
  readonly lastSequence: number;
  readonly connection: ConnectionStatus;
  readonly activities: readonly AgentActivityEntry[];
  readonly errors: readonly string[];
}

export const initialDashboardState: DashboardUiState = {
  snapshot: null,
  streamId: null,
  lastSequence: 0,
  connection: "connecting",
  activities: [],
  errors: [],
};

export type DashboardAction =
  | { readonly type: "connection"; readonly status: ConnectionStatus }
  | { readonly type: "event"; readonly event: DashboardEvent };

export function dashboardReducer(state: DashboardUiState, action: DashboardAction): DashboardUiState {
  if (action.type === "connection") return { ...state, connection: action.status };
  const event = action.event;
  if (event.streamId === state.streamId && event.sequence <= state.lastSequence) return state;
  const streamChanged = event.streamId !== state.streamId;
  const next = {
    ...state,
    streamId: event.streamId,
    lastSequence: event.sequence,
    ...(streamChanged ? { activities: [], errors: [] } : {}),
  };
  switch (event.type) {
    case "snapshot":
    case "robot_state":
    case "environment_update":
    case "navigation_update":
    case "task_state":
    case "cleaning_progress":
      return { ...next, snapshot: event.snapshot };
    case "agent_activity":
      return { ...next, activities: [...state.activities, { activity: event.activity, timestamp: event.timestamp }].slice(-30) };
    case "error":
      return { ...next, errors: [...state.errors, event.message].slice(-10) };
  }
}
