import { describe, expect, it } from "vitest";
import { assertValidSimulationState, chargeRobot, cleanCurrentCell, createDefaultEnvironment, createRobotState, createSimulationState, moveRobot, SimulationError, transitionRobotStatus } from "./index.js";

function fixture(position = { x: 1, y: 1 }, batteryPercent = 100) {
  return createSimulationState(createDefaultEnvironment(), createRobotState(position, batteryPercent));
}

describe("deterministic robot simulator", () => {
  it("provides a deterministic house with room doorways, furniture, and a dock", () => {
    const environment = createDefaultEnvironment();
    expect(environment.rooms.map((room) => room.id)).toEqual(["living-room", "kitchen", "bedroom", "bathroom"]);
    expect(environment.grid[2]?.[5]?.kind).toBe("floor");
    expect(environment.grid[4]?.[2]?.kind).toBe("floor");
    expect(environment.grid[4]?.[8]?.kind).toBe("floor");
    expect(environment.grid[2]?.[3]?.kind).toBe("obstacle");
    expect(environment.grid[environment.dock.y]?.[environment.dock.x]?.kind).toBe("floor");
  });

  it("moves one adjacent floor cell and records battery and statistics", () => {
    const initial = fixture();
    const result = moveRobot(initial, { x: 2, y: 1 });

    expect(result.outcome).toBe("moved");
    expect(result.state.robot.position).toEqual({ x: 2, y: 1 });
    expect(result.state.robot.currentTarget).toEqual({ x: 2, y: 1 });
    expect(result.state.robot.batteryPercent).toBe(99);
    expect(result.state.robot.cleaning).toMatchObject({ moves: 1, ticks: 1 });
    expect(initial.robot.position).toEqual({ x: 1, y: 1 });
  });

  it("rejects non-adjacent and out-of-bounds movement without changing state", () => {
    const initial = fixture();
    expect(() => moveRobot(initial, { x: 3, y: 1 })).toThrow(SimulationError);
    expect(() => moveRobot(initial, { x: 1, y: 0 })).toThrow(/Collision/);
    expect(initial.robot.batteryPercent).toBe(100);
    expect(initial.robot.cleaning.moves).toBe(0);
  });

  it("detects collisions with wall and obstacle cells", () => {
    const wallApproach = fixture({ x: 1, y: 1 });
    expect(() => moveRobot(wallApproach, { x: 1, y: 0 })).toThrow(/wall/);

    const obstacleApproach = fixture({ x: 2, y: 2 });
    expect(() => moveRobot(obstacleApproach, { x: 3, y: 2 })).toThrow(/obstacle/);
  });

  it("removes dirt at the robot cell and counts the cleaning tick", () => {
    const initial = fixture({ x: 2, y: 1 });
    const result = cleanCurrentCell(initial);

    expect(result.outcome).toBe("cleaned");
    expect(result.state.environment.grid[1]?.[2]?.dirty).toBe(false);
    expect(result.state.robot.status).toBe("cleaning");
    expect(result.state.robot.batteryPercent).toBe(99.5);
    expect(result.state.robot.cleaning).toMatchObject({ cellsCleaned: 1, dirtRemoved: 1, ticks: 1 });
    expect(initial.environment.grid[1]?.[2]?.dirty).toBe(true);
  });

  it("consumes movement and cleaning battery and refuses an unaffordable action", () => {
    const afterMove = moveRobot(fixture({ x: 1, y: 1 }, 2), { x: 2, y: 1 }).state;
    const afterClean = cleanCurrentCell(afterMove).state;
    expect(afterClean.robot.batteryPercent).toBe(0.5);
    expect(() => cleanCurrentCell({
      ...afterClean,
      robot: { ...afterClean.robot, batteryPercent: 0 },
    })).toThrow(/Insufficient battery/);
  });

  it("charges by a fixed amount at the dock and returns to idle when full", () => {
    const firstCharge = chargeRobot(fixture({ x: 1, y: 1 }, 85));
    expect(firstCharge.outcome).toBe("charged");
    expect(firstCharge.state.robot.status).toBe("charging");
    expect(firstCharge.state.robot.batteryPercent).toBe(95);

    const finalCharge = chargeRobot(firstCharge.state);
    expect(finalCharge.outcome).toBe("fully-charged");
    expect(finalCharge.state.robot.status).toBe("idle");
    expect(finalCharge.state.robot.batteryPercent).toBe(100);
    expect(finalCharge.state.robot.cleaning.ticks).toBe(2);
  });

  it("rejects charging away from the dock and invalid status transitions", () => {
    expect(() => chargeRobot(fixture({ x: 2, y: 1 }, 50))).toThrow(/at the charging dock/);
    const paused = transitionRobotStatus(fixture().robot, "cleaning");
    const pausedRobot = transitionRobotStatus(paused, "paused");
    expect(() => transitionRobotStatus(pausedRobot, "charging")).toThrow(/Invalid robot status transition/);
  });

  it("validates externally supplied simulation state", () => {
    const initial = fixture({ x: 2, y: 1 });
    expect(() => assertValidSimulationState({
      ...initial,
      robot: { ...initial.robot, batteryPercent: 101 },
    })).toThrow(/battery must be between 0 and 100/);
    expect(() => assertValidSimulationState({
      ...initial,
      robot: { ...initial.robot, status: "charging" },
    })).toThrow(/only be charging while positioned at the dock/);
  });
});
