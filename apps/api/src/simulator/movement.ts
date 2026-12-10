import { positionKey } from "./environment.js";
import { assertValidSimulationState, SimulationError } from "./robot-state.js";
import type { Position, SimulationActionResult, SimulationState } from "./types.js";

export const MOVEMENT_BATTERY_COST = 1;

export function moveRobot(state: SimulationState, destination: Position): SimulationActionResult<"moved"> {
  assertValidSimulationState(state);
  const { environment, robot } = state;
  if (robot.status === "paused" || robot.status === "charging") {
    throw new SimulationError(`Robot cannot move while ${robot.status}`);
  }
  if (!Number.isInteger(destination.x) || !Number.isInteger(destination.y) ||
      Math.abs(destination.x - robot.position.x) + Math.abs(destination.y - robot.position.y) !== 1) {
    throw new SimulationError("Movement destination must be one adjacent cell away");
  }
  if (destination.x < 0 || destination.y < 0 || destination.x >= environment.width || destination.y >= environment.height) {
    throw new SimulationError("Movement destination is outside the environment");
  }
  const targetCell = environment.grid[destination.y]?.[destination.x];
  if (targetCell === undefined || targetCell.kind !== "floor") {
    throw new SimulationError(`Collision at ${positionKey(destination)}: destination is ${targetCell?.kind ?? "outside"}`);
  }
  if (robot.batteryPercent < MOVEMENT_BATTERY_COST) throw new SimulationError("Insufficient battery for movement");

  const nextState: SimulationState = {
    ...state,
    robot: {
      ...robot,
      position: { ...destination },
      currentTarget: { ...destination },
      batteryPercent: robot.batteryPercent - MOVEMENT_BATTERY_COST,
      cleaning: { ...robot.cleaning, moves: robot.cleaning.moves + 1, ticks: robot.cleaning.ticks + 1 },
    },
  };
  assertValidSimulationState(nextState);
  return { state: nextState, outcome: "moved" };
}
