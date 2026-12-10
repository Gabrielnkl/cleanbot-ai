import type { Position, SimulationState } from "../simulator/types.js";

export type NoPathReason = "invalid-start" | "invalid-destination" | "unreachable";

export type PathfindingResult =
  | { readonly status: "found"; readonly path: readonly Position[] }
  | { readonly status: "no-path"; readonly reason: NoPathReason };

export type NavigationStatus = "navigating" | "arrived" | "blocked";

export interface NavigationState {
  readonly destination: Position;
  /** Cells still to visit, excluding the robot's current cell. */
  readonly remainingPath: readonly Position[];
  readonly status: NavigationStatus;
  readonly failureReason: NoPathReason | null;
}

export type NavigationOutcome = "moved" | "arrived" | "blocked";

export interface NavigationStepResult {
  readonly simulation: SimulationState;
  readonly navigation: NavigationState;
  readonly outcome: NavigationOutcome;
}

export type ObstacleOutcome = "obstacle-added" | "path-preserved" | "replanned" | "blocked";

export interface ObstacleResult {
  readonly simulation: SimulationState;
  readonly navigation: NavigationState;
  readonly outcome: ObstacleOutcome;
}
