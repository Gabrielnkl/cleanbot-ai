export { createDefaultEnvironment, createEnvironment, EnvironmentValidationError } from "./environment.js";
export type { EnvironmentConfig } from "./environment.js";
export { chargeRobot, CHARGE_PER_TICK, cleanCurrentCell, CLEANING_BATTERY_COST } from "./cleaning.js";
export { moveRobot, MOVEMENT_BATTERY_COST } from "./movement.js";
export { assertValidSimulationState, createRobotState, createSimulationState, SimulationError, transitionRobotStatus } from "./robot-state.js";
export type {
  CellKind,
  CleaningStatistics,
  GridCell,
  HouseEnvironment,
  MoveOutcome,
  Position,
  RobotState,
  RobotStatus,
  Room,
  RoomBounds,
  SimulationActionResult,
  SimulationState,
} from "./types.js";
