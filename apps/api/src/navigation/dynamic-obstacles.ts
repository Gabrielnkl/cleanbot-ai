import { assertValidSimulationState, SimulationError } from "../simulator/robot-state.js";
import type { HouseEnvironment, Position, SimulationState } from "../simulator/types.js";
import { isRouteValid } from "./path-validation.js";
import { replanNavigation } from "./navigation-state.js";
import type { NavigationState, ObstacleResult } from "./types.js";

function withObstacle(environment: HouseEnvironment, position: Position): HouseEnvironment {
  if (!Number.isInteger(position.x) || !Number.isInteger(position.y) ||
      position.x < 0 || position.y < 0 || position.x >= environment.width || position.y >= environment.height) {
    throw new SimulationError("Dynamic obstacle position must be an integer cell inside the environment");
  }
  if (position.x === environment.dock.x && position.y === environment.dock.y) {
    throw new SimulationError("A dynamic obstacle cannot cover the charging dock");
  }
  const cell = environment.grid[position.y]?.[position.x];
  if (cell === undefined || cell.kind !== "floor") throw new SimulationError("Dynamic obstacle must be placed on an empty floor cell");
  if (cell.dirty) throw new SimulationError("Dynamic obstacle cannot cover a dirty cell");

  const grid = environment.grid.map((row, y) => row.map((existingCell, x) =>
    x === position.x && y === position.y ? { ...existingCell, kind: "obstacle" as const } : existingCell,
  ));
  return { ...environment, grid };
}

export function addDynamicObstacle(
  simulation: SimulationState,
  navigation: NavigationState,
  position: Position,
): ObstacleResult {
  assertValidSimulationState(simulation);
  if (position.x === simulation.robot.position.x && position.y === simulation.robot.position.y) {
    throw new SimulationError("A dynamic obstacle cannot be placed under the robot");
  }

  const environment = withObstacle(simulation.environment, position);
  const targetBecomesInvalid = simulation.robot.currentTarget !== null &&
    simulation.robot.currentTarget.x === position.x && simulation.robot.currentTarget.y === position.y;
  const nextSimulation: SimulationState = {
    environment,
    robot: targetBecomesInvalid ? { ...simulation.robot, currentTarget: null } : simulation.robot,
  };
  assertValidSimulationState(nextSimulation);

  if (navigation.status !== "navigating") {
    return { simulation: nextSimulation, navigation, outcome: "obstacle-added" };
  }
  if (isRouteValid(environment, nextSimulation.robot.position, navigation.remainingPath, navigation.destination)) {
    return { simulation: nextSimulation, navigation, outcome: "path-preserved" };
  }

  const replanned = replanNavigation(nextSimulation, navigation);
  return {
    simulation: nextSimulation,
    navigation: replanned,
    outcome: replanned.status === "blocked" ? "blocked" : "replanned",
  };
}
