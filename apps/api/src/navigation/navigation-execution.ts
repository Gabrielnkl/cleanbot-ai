import { moveRobot } from "../simulator/movement.js";
import { assertValidSimulationState } from "../simulator/robot-state.js";
import { isRouteValid } from "./path-validation.js";
import { planNavigation } from "./navigation-state.js";
import type { NavigationState, NavigationStepResult } from "./types.js";
import type { SimulationState } from "../simulator/types.js";

export function advanceNavigation(simulation: SimulationState, navigation: NavigationState): NavigationStepResult {
  assertValidSimulationState(simulation);
  if (navigation.status === "arrived") return { simulation, navigation, outcome: "arrived" };
  if (navigation.status === "blocked") return { simulation, navigation, outcome: "blocked" };

  const currentCell = simulation.robot.position;
  const effectiveNavigation = isRouteValid(simulation.environment, currentCell, navigation.remainingPath, navigation.destination)
    ? navigation
    : planNavigation(simulation, navigation.destination);
  if (effectiveNavigation.status === "blocked") {
    return { simulation, navigation: effectiveNavigation, outcome: "blocked" };
  }
  if (effectiveNavigation.remainingPath.length === 0) {
    return { simulation, navigation: { ...effectiveNavigation, status: "arrived" }, outcome: "arrived" };
  }

  const nextPosition = effectiveNavigation.remainingPath[0];
  if (nextPosition === undefined) return { simulation, navigation: effectiveNavigation, outcome: "blocked" };

  // The simulator remains the authority for collision, battery, and transition checks.
  const movement = moveRobot(simulation, nextPosition);
  const remainingPath = effectiveNavigation.remainingPath.slice(1);
  const nextNavigation: NavigationState = {
    ...effectiveNavigation,
    remainingPath,
    status: remainingPath.length === 0 ? "arrived" : "navigating",
    failureReason: null,
  };
  return {
    simulation: movement.state,
    navigation: nextNavigation,
    outcome: nextNavigation.status === "arrived" ? "arrived" : "moved",
  };
}
