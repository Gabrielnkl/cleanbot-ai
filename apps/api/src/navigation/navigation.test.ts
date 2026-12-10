import { describe, expect, it } from "vitest";
import { createEnvironment, createRobotState, createSimulationState, moveRobot, SimulationError } from "../simulator/index.js";
import { addDynamicObstacle, advanceNavigation, findPath, isPathValid, planNavigation } from "./index.js";
import type { HouseEnvironment, Position, SimulationState } from "../simulator/types.js";

function makeEnvironment(options: { readonly obstacles?: readonly Position[]; readonly walls?: readonly Position[] } = {}): HouseEnvironment {
  return createEnvironment({
    width: 7,
    height: 7,
    rooms: [{ id: "test-room", name: "Test room", bounds: { x: 1, y: 1, width: 5, height: 5 } }],
    dock: { x: 1, y: 1 },
    obstacles: options.obstacles,
    walls: options.walls,
  });
}

function makeSimulation(environment = makeEnvironment(), position: Position = environment.dock): SimulationState {
  return createSimulationState(environment, createRobotState(position));
}

describe("A* pathfinding", () => {
  it("returns a shortest path in an empty grid", () => {
    const result = findPath(makeEnvironment(), { x: 1, y: 1 }, { x: 5, y: 5 });

    expect(result.status).toBe("found");
    if (result.status !== "found") return;
    expect(result.path).toHaveLength(9);
    expect(result.path[0]).toEqual({ x: 1, y: 1 });
    expect(result.path.at(-1)).toEqual({ x: 5, y: 5 });
    expect(isPathValid(makeEnvironment(), result.path)).toBe(true);
  });

  it("routes around obstacles while keeping each step adjacent", () => {
    const environment = makeEnvironment({ obstacles: [{ x: 3, y: 2 }] });
    const result = findPath(environment, { x: 2, y: 2 }, { x: 4, y: 2 });

    expect(result.status).toBe("found");
    if (result.status !== "found") return;
    expect(result.path).toHaveLength(5);
    expect(result.path).not.toContainEqual({ x: 3, y: 2 });
    expect(isPathValid(environment, result.path)).toBe(true);
  });

  it("reports unreachable destinations and invalid endpoints explicitly", () => {
    const enclosedDestination = makeEnvironment({ obstacles: [
      { x: 2, y: 3 }, { x: 3, y: 2 }, { x: 3, y: 4 }, { x: 4, y: 3 },
    ] });
    expect(findPath(enclosedDestination, { x: 1, y: 1 }, { x: 3, y: 3 })).toEqual({ status: "no-path", reason: "unreachable" });
    expect(findPath(makeEnvironment(), { x: 1, y: 1 }, { x: 7, y: 1 })).toEqual({ status: "no-path", reason: "invalid-destination" });
    expect(findPath(makeEnvironment(), { x: 0, y: 1 }, { x: 2, y: 2 })).toEqual({ status: "no-path", reason: "invalid-start" });
  });

  it("returns the single-cell path when start equals destination", () => {
    expect(findPath(makeEnvironment(), { x: 2, y: 2 }, { x: 2, y: 2 })).toEqual({
      status: "found",
      path: [{ x: 2, y: 2 }],
    });
  });
});

describe("navigation state and execution", () => {
  it("executes one cell per call through moveRobot and preserves prior state", () => {
    const originalSimulation = makeSimulation();
    const originalNavigation = planNavigation(originalSimulation, { x: 3, y: 1 });
    const firstStep = advanceNavigation(originalSimulation, originalNavigation);

    expect(firstStep.outcome).toBe("moved");
    expect(firstStep.simulation.robot.position).toEqual(originalNavigation.remainingPath[0]);
    expect(firstStep.simulation.robot.cleaning.ticks).toBe(1);
    expect(firstStep.navigation.remainingPath).toHaveLength(originalNavigation.remainingPath.length - 1);
    expect(originalSimulation.robot.position).toEqual({ x: 1, y: 1 });
    expect(originalNavigation.remainingPath).toHaveLength(2);

    const secondStep = advanceNavigation(firstStep.simulation, firstStep.navigation);
    expect(secondStep.outcome).toBe("arrived");
    expect(secondStep.simulation.robot.position).toEqual({ x: 3, y: 1 });
    expect(secondStep.simulation.robot.cleaning.ticks).toBe(2);
  });

  it("replans rather than treating an incomplete route as arrival", () => {
    const simulation = makeSimulation();
    const planned = planNavigation(simulation, { x: 3, y: 1 });
    const incompleteNavigation = { ...planned, remainingPath: [] };
    const result = advanceNavigation(simulation, incompleteNavigation);

    expect(result.outcome).toBe("moved");
    expect(result.navigation.status).toBe("navigating");
    expect(result.simulation.robot.position).not.toEqual({ x: 3, y: 1 });
  });

  it("replans when a newly introduced obstacle invalidates the remaining path", () => {
    const simulation = makeSimulation();
    const navigation = planNavigation(simulation, { x: 5, y: 1 });
    const blockedCell = navigation.remainingPath[0];
    expect(blockedCell).toBeDefined();

    const updated = addDynamicObstacle(simulation, navigation, blockedCell!);
    expect(updated.outcome).toBe("replanned");
    expect(updated.navigation.status).toBe("navigating");
    expect(updated.navigation.remainingPath).not.toContainEqual(blockedCell);
    expect(updated.simulation.environment.grid[blockedCell!.y]?.[blockedCell!.x]?.kind).toBe("obstacle");
    expect(simulation.environment.grid[blockedCell!.y]?.[blockedCell!.x]?.kind).toBe("floor");
  });

  it("reports blocked when a dynamic obstacle makes the destination unreachable", () => {
    const walls: Position[] = [];
    for (let y = 1; y < 6; y += 1) {
      for (let x = 1; x < 6; x += 1) {
        if (x !== 1) walls.push({ x, y });
      }
    }
    const corridor = makeEnvironment({ walls });
    const simulation = makeSimulation(corridor);
    const navigation = planNavigation(simulation, { x: 1, y: 5 });
    const result = addDynamicObstacle(simulation, navigation, { x: 1, y: 3 });

    expect(result.outcome).toBe("blocked");
    expect(result.navigation.status).toBe("blocked");
    expect(result.navigation.failureReason).toBe("unreachable");
  });

  it("does not bypass movement collision validation", () => {
    const simulation = makeSimulation();
    const navigation = planNavigation(simulation, { x: 3, y: 1 });
    const alteredSimulation = {
      ...simulation,
      environment: {
        ...simulation.environment,
        grid: simulation.environment.grid.map((row, y) => row.map((cell, x) =>
          x === 2 && y === 1 ? { ...cell, kind: "obstacle" as const } : cell,
        )),
      },
    };
    expect(() => moveRobot(alteredSimulation, { x: 2, y: 1 })).toThrow(SimulationError);
    const replannedStep = advanceNavigation(alteredSimulation, navigation);
    expect(replannedStep.outcome).toBe("moved");
    expect(replannedStep.simulation.robot.position).not.toEqual({ x: 2, y: 1 });
  });

  it("rejects obstacle insertion under the robot or on the dock", () => {
    const simulation = makeSimulation();
    const navigation = planNavigation(simulation, { x: 4, y: 1 });
    expect(() => addDynamicObstacle(simulation, navigation, simulation.robot.position)).toThrow(/under the robot/);
    const awayFromDock = moveRobot(simulation, { x: 2, y: 1 }).state;
    const updatedNavigation = planNavigation(awayFromDock, { x: 4, y: 1 });
    expect(() => addDynamicObstacle(awayFromDock, updatedNavigation, simulation.environment.dock)).toThrow(/dock/);
  });
});
