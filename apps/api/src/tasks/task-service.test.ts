import { describe, expect, it } from "vitest";
import { RobotRuntime } from "../agent/robot-runtime.js";
import { chargeRobot, cleanCurrentCell, createEnvironment, createRobotState, createSimulationState } from "../simulator/index.js";
import { advanceNavigation, planNavigation } from "../navigation/index.js";
import type { TaskExecutionPort } from "./types.js";
import { estimateDockReturnEnergy, estimateObjectiveEnergy, selectNextObjective } from "./planning.js";
import { canTransitionTask } from "./task-machine.js";
import { AutonomousTaskService } from "./task-service.js";

function fixture(batteryPercent = 100) {
  const environment = createEnvironment({
    width: 8,
    height: 7,
    rooms: [
      { id: "living", name: "Living room", bounds: { x: 1, y: 1, width: 3, height: 5 } },
      { id: "bedroom", name: "Bedroom", bounds: { x: 4, y: 1, width: 3, height: 5 } },
    ],
    dock: { x: 1, y: 1 },
    dirt: [{ x: 2, y: 2 }, { x: 5, y: 2 }],
  });
  return createSimulationState(environment, createRobotState(environment.dock, batteryPercent));
}

describe("autonomous task planning", () => {
  it("selects the nearest safe objective and estimates a reserved return route", () => {
    const state = fixture();
    const selected = selectNextObjective(state);
    expect(selected.status).toBe("selected");
    if (selected.status === "selected") expect(selected.candidate.objective.roomId).toBe("living");
    expect(estimateDockReturnEnergy(state)).toMatchObject({ reachable: true, requiredBattery: 2 });
    expect(estimateObjectiveEnergy(state, { x: 2, y: 2 })?.requiredBattery).toBeGreaterThan(2);
  });

  it("cleans multiple rooms, charges as needed, and returns to the dock", async () => {
    const runtime = new RobotRuntime({ initialState: fixture(), yieldBetweenTicks: async () => undefined });
    const tasks = new AutonomousTaskService(runtime);
    const started = tasks.startCleanHouseTask();
    const result = await tasks.waitForTask(started.id);

    expect(result.status).toBe("completed");
    expect(result.completedRooms).toEqual(["Bedroom", "Living room"]);
    expect(result.cleanedCells).toBe(2);
    expect(runtime.getSimulationState().robot.position).toEqual(runtime.getSimulationState().environment.dock);
    expect(runtime.getSimulationState().environment.grid.flat().filter((cell) => cell.dirty)).toHaveLength(0);
  });

  it("charges at the dock before resuming a task that fits only at a higher battery level", async () => {
    const initial = fixture(0);
    const runtime = new RobotRuntime({ initialState: initial, yieldBetweenTicks: async () => undefined });
    const service = new AutonomousTaskService(runtime);
    const task = service.startCleanHouseTask();
    const result = await service.waitForTask(task.id);
    expect(result.status).toBe("completed");
    expect(runtime.getSimulationState().robot.batteryPercent).toBeGreaterThan(0);
  });

  it("supports legal lifecycle transitions and rejects nonsensical transitions", () => {
    expect(canTransitionTask("planning", "navigating")).toBe(true);
    expect(canTransitionTask("completed", "planning")).toBe(false);
  });

  it("pauses at a safe boundary and replans when resumed", async () => {
    const runtime = new RobotRuntime({ initialState: fixture(), yieldBetweenTicks: async () => new Promise((resolve) => setTimeout(resolve, 1)) });
    const service = new AutonomousTaskService(runtime);
    const task = service.startCleanHouseTask();
    const paused = await service.pauseTask(task.id);
    expect(paused.status).toBe("paused");
    const resumed = await service.resumeTask(task.id);
    expect(["planning", "navigating", "cleaning", "returning_to_dock", "completed"].includes(resumed.status)).toBe(true);
    expect((await service.waitForTask(task.id)).status).toBe("completed");
  });

  it("cancels a task at an execution boundary", async () => {
    const runtime = new RobotRuntime({ initialState: fixture(), yieldBetweenTicks: async () => new Promise((resolve) => setTimeout(resolve, 1)) });
    const service = new AutonomousTaskService(runtime);
    const task = service.startCleanHouseTask();
    const cancelled = await service.cancelTask(task.id);
    expect(cancelled.status).toBe("cancelled");
    expect((await service.waitForTask(task.id)).status).toBe("cancelled");
  });

  it("reports unreachable rooms and honors the execution-cycle bound", async () => {
    const enclosed = createEnvironment({
      width: 7,
      height: 7,
      rooms: [
        { id: "left", name: "Left room", bounds: { x: 1, y: 1, width: 2, height: 5 } },
        { id: "right", name: "Right room", bounds: { x: 4, y: 1, width: 2, height: 5 } },
      ],
      dock: { x: 1, y: 1 },
      walls: [{ x: 3, y: 1 }, { x: 3, y: 2 }, { x: 3, y: 3 }, { x: 3, y: 4 }, { x: 3, y: 5 }],
      dirt: [{ x: 5, y: 2 }],
    });
    const blockedRuntime = new RobotRuntime({ initialState: createSimulationState(enclosed), yieldBetweenTicks: async () => undefined });
    const blockedService = new AutonomousTaskService(blockedRuntime);
    const blocked = blockedService.startCleanHouseTask();
    expect((await blockedService.waitForTask(blocked.id)).status).toBe("blocked");

    const limitedRuntime = new RobotRuntime({ initialState: fixture(), yieldBetweenTicks: async () => undefined });
    const limitedService = new AutonomousTaskService(limitedRuntime, { maxExecutionCycles: 1 });
    const limited = limitedService.startCleanHouseTask();
    const result = await limitedService.waitForTask(limited.id);
    expect(result.status).toBe("blocked");
    expect(result.failureReason).toBe("execution_cycle_limit");
  });

  it("observes a newly blocked objective, replans, and cleans another reachable room", async () => {
    let state = fixture();
    state = {
      ...state,
      environment: {
        ...state.environment,
        grid: state.environment.grid.map((row, y) => row.map((cell, x) => ({
          ...cell,
          dirty: (x === 2 && y === 4) || (x === 5 && y === 2),
        }))),
      },
    };
    let injected = false;
    const port: TaskExecutionPort = {
      getSimulationState: () => state,
      navigateOneTick: async (destination) => {
        if (!injected) {
          injected = true;
          const blockedCells = new Set(["2,3", "1,4", "3,4", "2,5"]);
          state = {
            ...state,
            environment: {
              ...state.environment,
              grid: state.environment.grid.map((row, y) => row.map((cell, x) =>
                blockedCells.has(`${x},${y}`) ? { ...cell, kind: "obstacle" as const, dirty: false } : cell,
              )),
            },
          };
        }
        const navigation = planNavigation(state, destination);
        if (navigation.status === "blocked") return { status: "blocked", reason: navigation.failureReason ?? undefined };
        const result = advanceNavigation(state, navigation);
        state = result.simulation;
        return { status: result.outcome === "arrived" ? "arrived" : "moving" };
      },
      cleanCurrentCell: async () => {
        const result = cleanCurrentCell(state);
        state = result.state;
        return { status: result.outcome, batteryPercent: state.robot.batteryPercent };
      },
      returnToDockOneTick: async () => {
        const navigation = planNavigation(state, state.environment.dock);
        if (navigation.status === "blocked") return { status: "blocked", reason: navigation.failureReason ?? undefined };
        const result = advanceNavigation(state, navigation);
        state = result.simulation;
        return { status: result.outcome === "arrived" ? "arrived" : "moving" };
      },
      chargeAtDock: async () => {
        let ticks = 0;
        while (state.robot.batteryPercent < 100) {
          state = chargeRobot(state).state;
          ticks += 1;
        }
        return { status: ticks === 0 ? "fully-charged" : "charged", batteryPercent: 100, ticks };
      },
      pauseRobot: async () => ({ paused: false, status: state.robot.status }),
    };
    const service = new AutonomousTaskService(port);
    const task = service.startCleanHouseTask();
    const result = await service.waitForTask(task.id);

    expect(injected).toBe(true);
    expect(result.status).toBe("blocked");
    expect(result.completedRooms).toContain("Bedroom");
    expect(result.remainingRooms).toContain("Living room");
  });
});
