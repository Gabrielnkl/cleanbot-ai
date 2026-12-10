import type { CleaningStatistics, Position, RobotState, RobotStatus, SimulationState } from "./types.js";

export class SimulationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SimulationError";
  }
}

const initialCleaningStatistics: CleaningStatistics = {
  moves: 0,
  cellsCleaned: 0,
  dirtRemoved: 0,
  ticks: 0,
};

export function createRobotState(position: Position, batteryPercent = 100): RobotState {
  return {
    position: { ...position },
    batteryPercent,
    status: "idle",
    currentTarget: null,
    cleaning: { ...initialCleaningStatistics },
  };
}

const allowedTransitions: Readonly<Record<RobotStatus, readonly RobotStatus[]>> = {
  idle: ["cleaning", "returning", "charging"],
  cleaning: ["idle", "paused", "returning", "charging"],
  paused: ["idle", "cleaning", "returning"],
  returning: ["idle", "paused", "charging"],
  charging: ["idle", "cleaning", "returning"],
};

export function transitionRobotStatus(robot: RobotState, nextStatus: RobotStatus): RobotState {
  if (robot.status === nextStatus) return robot;
  if (!allowedTransitions[robot.status].includes(nextStatus)) {
    throw new SimulationError(`Invalid robot status transition: ${robot.status} -> ${nextStatus}`);
  }
  return { ...robot, status: nextStatus };
}

export function assertValidSimulationState(state: SimulationState): void {
  const { environment, robot } = state;
  if (!Number.isInteger(environment.width) || !Number.isInteger(environment.height) || environment.width < 3 || environment.height < 3 ||
      environment.grid.length !== environment.height || environment.grid.some((row) => row.length !== environment.width)) {
    throw new SimulationError("Environment grid dimensions do not match its declared size");
  }
  const roomIds = new Set(environment.rooms.map((room) => room.id));
  for (const row of environment.grid) {
    for (const cell of row) {
      if (!(["floor", "wall", "obstacle"] as const).includes(cell.kind)) throw new SimulationError("Environment contains an unknown cell kind");
      if (cell.dirty && cell.kind !== "floor") throw new SimulationError("Dirt can only exist on a floor cell");
      if (cell.roomId !== null && !roomIds.has(cell.roomId)) throw new SimulationError(`Cell references unknown room: ${cell.roomId}`);
    }
  }
  const dock = environment.dock;
  if (!Number.isInteger(dock.x) || !Number.isInteger(dock.y) || dock.x < 0 || dock.y < 0 ||
      dock.x >= environment.width || dock.y >= environment.height || environment.grid[dock.y]?.[dock.x]?.kind !== "floor") {
    throw new SimulationError("Charging dock must be on a floor cell inside the environment");
  }
  const inBounds = (position: Position): boolean => Number.isInteger(position.x) && Number.isInteger(position.y) &&
    position.x >= 0 && position.y >= 0 && position.x < environment.width && position.y < environment.height;
  if (!inBounds(robot.position)) throw new SimulationError("Robot position must be inside the environment");
  const cell = environment.grid[robot.position.y]?.[robot.position.x];
  if (cell === undefined || cell.kind !== "floor") throw new SimulationError("Robot must occupy a traversable floor cell");
  if (!Number.isFinite(robot.batteryPercent) || robot.batteryPercent < 0 || robot.batteryPercent > 100) {
    throw new SimulationError("Robot battery must be between 0 and 100 percent");
  }
  if (!(["idle", "cleaning", "paused", "returning", "charging"] as const).includes(robot.status)) {
    throw new SimulationError("Robot has an unknown status");
  }
  if (robot.currentTarget !== null && !inBounds(robot.currentTarget)) {
    throw new SimulationError("Robot target must be inside the environment");
  }
  if (robot.currentTarget !== null && environment.grid[robot.currentTarget.y]?.[robot.currentTarget.x]?.kind !== "floor") {
    throw new SimulationError("Robot target must be a traversable floor cell");
  }
  for (const [name, value] of Object.entries(robot.cleaning)) {
    if (!Number.isInteger(value) || value < 0) throw new SimulationError(`Cleaning statistic ${name} must be a non-negative integer`);
  }
  if (robot.status === "charging" && (robot.position.x !== environment.dock.x || robot.position.y !== environment.dock.y)) {
    throw new SimulationError("Robot can only be charging while positioned at the dock");
  }
}

export function createSimulationState(environment: SimulationState["environment"], robot = createRobotState(environment.dock)): SimulationState {
  const state = { environment, robot };
  assertValidSimulationState(state);
  return state;
}
