import type { Position, SimulationState } from "../simulator/types.js";
import { assertValidSimulationState } from "../simulator/robot-state.js";
import { findPath } from "./pathfinding.js";
import type { NavigationState } from "./types.js";

export function planNavigation(simulation: SimulationState, destination: Position): NavigationState {
  assertValidSimulationState(simulation);
  const destinationCopy = { ...destination };
  const result = findPath(simulation.environment, simulation.robot.position, destinationCopy);
  if (result.status === "no-path") {
    return {
      destination: destinationCopy,
      remainingPath: [],
      status: "blocked",
      failureReason: result.reason,
    };
  }

  const remainingPath = result.path.slice(1).map((position) => ({ ...position }));
  return {
    destination: destinationCopy,
    remainingPath,
    status: remainingPath.length === 0 ? "arrived" : "navigating",
    failureReason: null,
  };
}

export function replanNavigation(simulation: SimulationState, navigation: NavigationState): NavigationState {
  return planNavigation(simulation, navigation.destination);
}
