import { assertValidSimulationState, SimulationError, transitionRobotStatus } from "./robot-state.js";
import type { SimulationActionResult, SimulationState } from "./types.js";

export const CLEANING_BATTERY_COST = 0.5;
export const CHARGE_PER_TICK = 10;

export function cleanCurrentCell(state: SimulationState): SimulationActionResult<"cleaned" | "already-clean"> {
  assertValidSimulationState(state);
  const { environment, robot } = state;
  if (robot.status === "paused" || robot.status === "charging" || robot.status === "returning") {
    throw new SimulationError(`Robot cannot clean while ${robot.status}`);
  }
  if (robot.batteryPercent < CLEANING_BATTERY_COST) throw new SimulationError("Insufficient battery for cleaning");

  const currentCell = environment.grid[robot.position.y]?.[robot.position.x];
  if (currentCell === undefined) throw new SimulationError("Robot current cell is missing from the environment");
  const cleaned = currentCell.dirty;
  const nextGrid = environment.grid.map((row, y) => row.map((cell, x) =>
    x === robot.position.x && y === robot.position.y ? { ...cell, dirty: false } : cell,
  ));
  const activeRobot = robot.status === "idle" ? transitionRobotStatus(robot, "cleaning") : robot;
  const nextState: SimulationState = {
    environment: { ...environment, grid: nextGrid },
    robot: {
      ...activeRobot,
      currentTarget: { ...robot.position },
      batteryPercent: robot.batteryPercent - CLEANING_BATTERY_COST,
      cleaning: {
        ...robot.cleaning,
        cellsCleaned: robot.cleaning.cellsCleaned + (cleaned ? 1 : 0),
        dirtRemoved: robot.cleaning.dirtRemoved + (cleaned ? 1 : 0),
        ticks: robot.cleaning.ticks + 1,
      },
    },
  };
  assertValidSimulationState(nextState);
  return { state: nextState, outcome: cleaned ? "cleaned" : "already-clean" };
}

export function chargeRobot(state: SimulationState): SimulationActionResult<"charged" | "fully-charged"> {
  assertValidSimulationState(state);
  const { environment, robot } = state;
  if (robot.position.x !== environment.dock.x || robot.position.y !== environment.dock.y) {
    throw new SimulationError("Robot must be at the charging dock to charge");
  }
  if (robot.status !== "idle" && robot.status !== "charging") {
    throw new SimulationError(`Robot cannot charge while ${robot.status}`);
  }
  if (robot.batteryPercent >= 100) {
    const idleRobot = robot.status === "charging" ? transitionRobotStatus(robot, "idle") : robot;
    return { state: { ...state, robot: idleRobot }, outcome: "fully-charged" };
  }

  const chargingRobot = robot.status === "idle" ? transitionRobotStatus(robot, "charging") : robot;
  const batteryPercent = Math.min(100, chargingRobot.batteryPercent + CHARGE_PER_TICK);
  const complete = batteryPercent === 100;
  const chargedRobot = {
    ...chargingRobot,
    batteryPercent,
    status: complete ? "idle" as const : "charging" as const,
    cleaning: { ...chargingRobot.cleaning, ticks: chargingRobot.cleaning.ticks + 1 },
  };
  const nextState = { ...state, robot: chargedRobot };
  assertValidSimulationState(nextState);
  return { state: nextState, outcome: complete ? "fully-charged" : "charged" };
}
