export interface Position {
  readonly x: number;
  readonly y: number;
}

export type CellKind = "floor" | "wall" | "obstacle";
export type RobotStatus = "idle" | "cleaning" | "paused" | "returning" | "charging";

export interface GridCell {
  readonly kind: CellKind;
  readonly roomId: string | null;
  readonly dirty: boolean;
}

export interface RoomBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface Room {
  readonly id: string;
  readonly name: string;
  readonly bounds: RoomBounds;
}

export interface HouseEnvironment {
  readonly width: number;
  readonly height: number;
  readonly grid: readonly (readonly GridCell[])[];
  readonly rooms: readonly Room[];
  readonly dock: Position;
}

export interface CleaningStatistics {
  readonly moves: number;
  readonly cellsCleaned: number;
  readonly dirtRemoved: number;
  readonly ticks: number;
}

export interface RobotState {
  readonly position: Position;
  readonly batteryPercent: number;
  readonly status: RobotStatus;
  readonly currentTarget: Position | null;
  readonly cleaning: CleaningStatistics;
}

export interface SimulationState {
  readonly environment: HouseEnvironment;
  readonly robot: RobotState;
}

export type MoveOutcome = "moved";

export interface SimulationActionResult<TOutcome extends string = string> {
  readonly state: SimulationState;
  readonly outcome: TOutcome;
}
