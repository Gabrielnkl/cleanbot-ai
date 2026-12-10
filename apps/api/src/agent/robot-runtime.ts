import { advanceNavigation, planNavigation } from "../navigation/index.js";
import type { NavigationState } from "../navigation/index.js";
import { cleanCurrentCell, createDefaultEnvironment, createSimulationState, transitionRobotStatus } from "../simulator/index.js";
import type { Position, RobotStatus, SimulationState } from "../simulator/index.js";
import { RobotBusyError } from "./errors.js";

export type TickYield = () => Promise<void>;

export interface RobotRuntimeOptions {
  readonly initialState?: SimulationState;
  readonly yieldBetweenTicks?: TickYield;
}

export interface NavigationToolResult {
  readonly status: "arrived" | "blocked" | "paused";
  readonly destination: Position;
  readonly steps: number;
  readonly position: Position;
  readonly batteryPercent: number;
  readonly reason?: string;
}

export interface CleanRoomToolResult {
  readonly status: "completed" | "paused" | "no-room" | "step-limit";
  readonly room: string | null;
  readonly cleanedCells: number;
  readonly unreachableCells: number;
  readonly steps: number;
}

export class RobotRuntime {
  private simulation: SimulationState;
  private navigation: NavigationState | null = null;
  private activeOperation: "cleaning" | "returning" | null = null;
  private pauseRequested = false;
  private readonly pauseWaiters: Array<() => void> = [];
  private readonly yieldBetweenTicks: TickYield;

  constructor(options: RobotRuntimeOptions = {}) {
    this.simulation = options.initialState ?? createSimulationState(createDefaultEnvironment());
    this.yieldBetweenTicks = options.yieldBetweenTicks ?? (() => new Promise((resolve) => setTimeout(resolve, 50)));
  }

  getSimulationState(): SimulationState {
    return this.simulation;
  }

  getNavigationState(): NavigationState | null {
    return this.navigation;
  }

  getRobotStatus(): object {
    const { robot, environment } = this.simulation;
    const roomId = environment.grid[robot.position.y]?.[robot.position.x]?.roomId ?? null;
    const roomName = environment.rooms.find((room) => room.id === roomId)?.name ?? null;
    return {
      position: robot.position,
      batteryPercent: robot.batteryPercent,
      status: robot.status,
      currentTarget: robot.currentTarget,
      currentRoom: roomName,
      cleaning: robot.cleaning,
      navigation: this.navigation === null ? null : {
        destination: this.navigation.destination,
        status: this.navigation.status,
        remainingCells: this.navigation.remainingPath.length,
      },
    };
  }

  getHouseMap(): object {
    const { environment } = this.simulation;
    return {
      width: environment.width,
      height: environment.height,
      dock: environment.dock,
      rooms: environment.rooms,
      grid: environment.grid.map((row) => row.map((cell) => ({
        kind: cell.kind,
        roomId: cell.roomId,
        dirty: cell.dirty,
      }))),
    };
  }

  async navigateTo(destination: Position): Promise<NavigationToolResult> {
    return this.runOperation("cleaning", async () => {
      const navigation = planNavigation(this.simulation, destination);
      this.navigation = navigation;
      const steps = await this.advanceToDestination(navigation);
      if (steps.status === "paused") return this.navigationResult("paused", destination, steps.steps);
      if (steps.status === "blocked") return this.navigationResult("blocked", destination, steps.steps, steps.reason);
      return this.navigationResult("arrived", destination, steps.steps);
    });
  }

  async returnToDock(): Promise<NavigationToolResult> {
    const dock = this.simulation.environment.dock;
    return this.runOperation("returning", async () => {
      const navigation = planNavigation(this.simulation, dock);
      this.navigation = navigation;
      const steps = await this.advanceToDestination(navigation);
      if (steps.status === "paused") return this.navigationResult("paused", dock, steps.steps);
      if (steps.status === "blocked") return this.navigationResult("blocked", dock, steps.steps, steps.reason);
      return this.navigationResult("arrived", dock, steps.steps);
    });
  }

  async cleanCurrentRoom(): Promise<CleanRoomToolResult> {
    const { environment, robot } = this.simulation;
    const roomId = environment.grid[robot.position.y]?.[robot.position.x]?.roomId ?? null;
    const room = environment.rooms.find((candidate) => candidate.id === roomId);
    if (room === undefined) return { status: "no-room", room: null, cleanedCells: 0, unreachableCells: 0, steps: 0 };

    return this.runOperation("cleaning", async () => {
      let cleanedCells = 0;
      let unreachableCells = 0;
      let steps = 0;
      const maxSteps = this.simulation.environment.width * this.simulation.environment.height * 4;
      const targets: Position[] = [];
      for (let y = 0; y < environment.height; y += 1) {
        for (let x = 0; x < environment.width; x += 1) {
          const cell = environment.grid[y]?.[x];
          if (cell?.kind === "floor" && cell.roomId === room.id && cell.dirty) targets.push({ x, y });
        }
      }

      for (const target of targets) {
        const navigation = planNavigation(this.simulation, target);
        this.navigation = navigation;
        const advanced = await this.advanceToDestination(navigation, maxSteps - steps);
        steps += advanced.steps;
        if (advanced.status === "paused") {
          return { status: "paused", room: room.name, cleanedCells, unreachableCells, steps };
        }
        if (advanced.status === "blocked") {
          unreachableCells += 1;
          continue;
        }
        if (steps >= maxSteps) return { status: "step-limit", room: room.name, cleanedCells, unreachableCells, steps };
        if (await this.pauseAtTickBoundary()) {
          return { status: "paused", room: room.name, cleanedCells, unreachableCells, steps };
        }
        const cleaned = cleanCurrentCell(this.simulation);
        this.simulation = cleaned.state;
        if (cleaned.outcome === "cleaned") cleanedCells += 1;
        steps += 1;
      }
      return { status: "completed", room: room.name, cleanedCells, unreachableCells, steps };
    });
  }

  async pauseRobot(): Promise<{ readonly paused: boolean; readonly status: RobotStatus; readonly reason?: string }> {
    if (this.activeOperation === null) {
      if (this.simulation.robot.status === "paused") return { paused: true, status: "paused" };
      if (this.simulation.robot.status === "cleaning" || this.simulation.robot.status === "returning") {
        this.updateRobot(transitionRobotStatus(this.simulation.robot, "paused"));
        return { paused: true, status: "paused" };
      }
      return { paused: false, status: this.simulation.robot.status, reason: "No active operation to pause" };
    }

    this.pauseRequested = true;
    await new Promise<void>((resolve) => this.pauseWaiters.push(resolve));
    return { paused: this.simulation.robot.status === "paused", status: this.simulation.robot.status };
  }

  private async runOperation<T>(status: "cleaning" | "returning", action: () => Promise<T>): Promise<T> {
    if (this.activeOperation !== null) throw new RobotBusyError();
    const nextRobot = this.simulation.robot.status === status
      ? this.simulation.robot
      : transitionRobotStatus(this.simulation.robot, status);
    this.updateRobot(nextRobot);
    this.activeOperation = status;
    this.pauseRequested = false;
    try {
      return await action();
    } finally {
      if (this.pauseRequested) this.applyPause();
      if (this.simulation.robot.status !== "paused" && this.simulation.robot.status !== "idle") {
        this.updateRobot(transitionRobotStatus(this.simulation.robot, "idle"));
      }
      this.activeOperation = null;
      this.resolvePauseWaiters();
    }
  }

  private async advanceToDestination(
    initialNavigation: NavigationState,
    maxSteps = this.simulation.environment.width * this.simulation.environment.height,
  ): Promise<{ readonly status: "arrived" | "blocked" | "paused"; readonly steps: number; readonly reason?: string }> {
    if (initialNavigation.status === "blocked") {
      return { status: "blocked", steps: 0, reason: initialNavigation.failureReason ?? "No valid route" };
    }
    let steps = 0;
    while (this.navigation?.status === "navigating") {
      if (steps >= maxSteps) return { status: "blocked", steps, reason: "Navigation step limit reached" };
      if (await this.pauseAtTickBoundary()) return { status: "paused", steps };
      const next = advanceNavigation(this.simulation, this.navigation);
      this.simulation = next.simulation;
      this.navigation = next.navigation;
      if (next.outcome === "blocked") return { status: "blocked", steps, reason: next.navigation.failureReason ?? "Navigation blocked" };
      steps += 1;
    }
    return { status: "arrived", steps };
  }

  private async pauseAtTickBoundary(): Promise<boolean> {
    await this.yieldBetweenTicks();
    if (!this.pauseRequested) return false;
    this.applyPause();
    return true;
  }

  private applyPause(): void {
    if (this.simulation.robot.status === "cleaning" || this.simulation.robot.status === "returning") {
      this.updateRobot(transitionRobotStatus(this.simulation.robot, "paused"));
    }
    this.pauseRequested = false;
    this.resolvePauseWaiters();
  }

  private resolvePauseWaiters(): void {
    while (this.pauseWaiters.length > 0) this.pauseWaiters.shift()?.();
  }

  private navigationResult(
    status: NavigationToolResult["status"],
    destination: Position,
    steps: number,
    reason?: string,
  ): NavigationToolResult {
    return {
      status,
      destination: { ...destination },
      steps,
      position: { ...this.simulation.robot.position },
      batteryPercent: this.simulation.robot.batteryPercent,
      ...(reason === undefined ? {} : { reason }),
    };
  }

  private updateRobot(robot: SimulationState["robot"]): void {
    this.simulation = { ...this.simulation, robot };
  }
}
