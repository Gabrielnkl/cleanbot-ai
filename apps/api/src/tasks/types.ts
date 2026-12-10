import type { AutonomousTaskPhase, AutonomousTaskSnapshot, AutonomousTaskStatus, TaskObjective } from "@cleanbot/shared";
import type { Position, RobotStatus, SimulationState } from "../simulator/types.js";

export interface CleanCellTaskResult {
  readonly status: "cleaned" | "already-clean" | "paused";
  readonly batteryPercent: number;
}

export interface ChargeTaskResult {
  readonly status: "charged" | "fully-charged" | "paused";
  readonly batteryPercent: number;
  readonly ticks: number;
}

export interface TaskNavigationResult {
  readonly status: "moving" | "arrived" | "blocked" | "paused";
  readonly reason?: string;
}

export interface TaskPauseResult {
  readonly paused: boolean;
  readonly status: RobotStatus;
  readonly reason?: string;
}

export interface TaskExecutionPort {
  getSimulationState(): SimulationState;
  navigateOneTick(destination: Position): Promise<TaskNavigationResult>;
  cleanCurrentCell(): Promise<CleanCellTaskResult>;
  returnToDockOneTick(): Promise<TaskNavigationResult>;
  chargeAtDock(): Promise<ChargeTaskResult>;
  pauseRobot(): Promise<TaskPauseResult>;
}

export interface ObjectiveCandidate {
  readonly objective: TaskObjective;
  readonly travelMoves: number;
  readonly returnMoves: number;
  readonly cleanCost: number;
  readonly requiredBattery: number;
  readonly feasibleAtCurrentBattery: boolean;
  readonly feasibleAtFullBattery: boolean;
}

export type ObjectiveSelection =
  | { readonly status: "selected"; readonly candidate: ObjectiveCandidate }
  | { readonly status: "no-reachable-objective"; readonly remainingRoomIds: readonly string[] };

export interface TaskServiceOptions {
  readonly maxExecutionCycles?: number;
  readonly safetyReservePercent?: number;
  readonly idFactory?: () => string;
  readonly now?: () => Date;
  readonly onCheckpoint?: (snapshot: AutonomousTaskSnapshot, simulation: SimulationState) => void;
}

export interface TaskMutableRecord {
  snapshot: AutonomousTaskSnapshot;
  baselineDirtRemoved: number;
  initialDirtyRoomIds: Set<string>;
  pauseRequested: boolean;
  cancelRequested: boolean;
  runPromise: Promise<void> | null;
  failedTargets: Set<string>;
  environmentSignature: string;
}

export type { AutonomousTaskPhase, AutonomousTaskSnapshot, AutonomousTaskStatus, TaskObjective };
