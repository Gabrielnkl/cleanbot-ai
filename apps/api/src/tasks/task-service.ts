import { randomUUID } from "node:crypto";
import type { AutonomousTaskPhase, AutonomousTaskSnapshot, AutonomousTaskStatus } from "@cleanbot/shared";
import { estimateDockReturnEnergy, estimateObjectiveEnergy, environmentSignature, selectNextObjective } from "./planning.js";
import { assertTaskTransition } from "./task-machine.js";
import type { TaskExecutionPort, TaskMutableRecord, TaskServiceOptions } from "./types.js";
import type { SimulationState } from "../simulator/types.js";

const TERMINAL_STATUSES: ReadonlySet<AutonomousTaskStatus> = new Set(["completed", "failed", "cancelled"]);
const ACTIVE_STATUSES: ReadonlySet<AutonomousTaskStatus> = new Set([
  "planning", "navigating", "cleaning", "returning_to_dock", "charging",
]);

export class TaskServiceError extends Error {
  constructor(readonly code: "task_active" | "task_not_found" | "invalid_task_action", message: string) {
    super(message);
    this.name = "TaskServiceError";
  }
}

export class AutonomousTaskService {
  private readonly records = new Map<string, TaskMutableRecord>();
  private readonly maxExecutionCycles: number;
  private readonly safetyReservePercent: number;
  private readonly idFactory: () => string;
  private readonly now: () => Date;
  private readonly onCheckpoint: TaskServiceOptions["onCheckpoint"];
  private activeTaskId: string | null = null;

  constructor(private readonly port: TaskExecutionPort, options: TaskServiceOptions = {}) {
    this.maxExecutionCycles = options.maxExecutionCycles ?? 500;
    this.safetyReservePercent = options.safetyReservePercent ?? 2;
    if (!Number.isInteger(this.maxExecutionCycles) || this.maxExecutionCycles < 1) {
      throw new RangeError("maxExecutionCycles must be a positive integer");
    }
    if (!Number.isFinite(this.safetyReservePercent) || this.safetyReservePercent < 0 || this.safetyReservePercent > 100) {
      throw new RangeError("safetyReservePercent must be between 0 and 100");
    }
    this.idFactory = options.idFactory ?? randomUUID;
    this.now = options.now ?? (() => new Date());
    this.onCheckpoint = options.onCheckpoint;
  }

  startCleanHouseTask(): AutonomousTaskSnapshot {
    if (this.activeTaskId !== null) {
      const active = this.records.get(this.activeTaskId);
      if (active !== undefined && !TERMINAL_STATUSES.has(active.snapshot.status)) {
        throw new TaskServiceError("task_active", "A cleaning task is already active. Resume or cancel it before starting another.");
      }
    }

    const simulation = this.port.getSimulationState();
    const id = this.idFactory();
    const timestamp = this.now().toISOString();
    const initialDirtyRoomIds = new Set(simulation.environment.grid.flat()
      .filter((cell) => cell.dirty && cell.roomId !== null)
      .map((cell) => cell.roomId as string));
    const record: TaskMutableRecord = {
      snapshot: {
        id,
        kind: "clean_house_and_return",
        status: "idle",
        phase: "idle",
        currentObjective: null,
        completedRooms: [],
        remainingRooms: [],
        cleanedCells: 0,
        message: null,
        failureReason: null,
        createdAt: timestamp,
        updatedAt: timestamp,
      },
      baselineDirtRemoved: simulation.robot.cleaning.dirtRemoved,
      initialDirtyRoomIds,
      pauseRequested: false,
      cancelRequested: false,
      runPromise: null,
      failedTargets: new Set(),
      environmentSignature: environmentSignature(simulation),
    };
    this.records.set(id, record);
    this.activeTaskId = id;
    this.updateStatus(record, "planning", "observing", "Task created; observing the house.");
    this.launch(record);
    return this.getTask(id);
  }

  getTask(id: string): AutonomousTaskSnapshot {
    const record = this.requireRecord(id);
    return this.refreshSnapshot(record);
  }

  listTasks(): readonly AutonomousTaskSnapshot[] {
    return [...this.records.values()].map((record) => this.refreshSnapshot(record));
  }

  async pauseTask(id: string): Promise<AutonomousTaskSnapshot> {
    const record = this.requireRecord(id);
    if (record.snapshot.status === "paused") return this.refreshSnapshot(record);
    if (!ACTIVE_STATUSES.has(record.snapshot.status)) {
      throw new TaskServiceError("invalid_task_action", `Cannot pause task while it is ${record.snapshot.status}.`);
    }

    record.pauseRequested = true;
    const execution = record.runPromise;
    await this.port.pauseRobot();
    if (execution !== null) await execution;
    if (!TERMINAL_STATUSES.has(record.snapshot.status)) {
      this.updateStatus(record, "paused", "paused", "Paused at a safe execution boundary.");
    }
    return this.refreshSnapshot(record);
  }

  async resumeTask(id: string): Promise<AutonomousTaskSnapshot> {
    const record = this.requireRecord(id);
    if (record.snapshot.status !== "paused" && record.snapshot.status !== "blocked") {
      throw new TaskServiceError("invalid_task_action", `Cannot resume task while it is ${record.snapshot.status}.`);
    }
    if (this.activeTaskId !== null && this.activeTaskId !== id) {
      throw new TaskServiceError("task_active", "Another task is already active.");
    }

    record.pauseRequested = false;
    record.cancelRequested = false;
    record.failedTargets.clear();
    this.activeTaskId = id;
    this.updateStatus(record, "planning", "observing", "Resumed; replanning from the current environment.");
    this.launch(record);
    return this.getTask(id);
  }

  async cancelTask(id: string): Promise<AutonomousTaskSnapshot> {
    const record = this.requireRecord(id);
    if (TERMINAL_STATUSES.has(record.snapshot.status)) return this.refreshSnapshot(record);
    record.cancelRequested = true;
    record.pauseRequested = true;
    const execution = record.runPromise;
    if (execution !== null) {
      await this.port.pauseRobot();
      await execution;
    }
    if (!TERMINAL_STATUSES.has(record.snapshot.status)) {
      this.updateStatus(record, "cancelled", "cancelled", "Task cancelled at a safe execution boundary.");
    }
    this.releaseIfTerminal(record);
    return this.refreshSnapshot(record);
  }

  async waitForTask(id: string): Promise<AutonomousTaskSnapshot> {
    const record = this.requireRecord(id);
    const execution = record.runPromise;
    if (execution !== null) await execution;
    return this.refreshSnapshot(record);
  }

  private launch(record: TaskMutableRecord): void {
    if (record.runPromise !== null) throw new TaskServiceError("task_active", "This task is already executing.");
    record.runPromise = Promise.resolve()
      .then(() => this.execute(record))
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : "Unexpected task execution failure.";
        if (!TERMINAL_STATUSES.has(record.snapshot.status)) {
          this.updateStatus(record, "failed", "failed", "Task execution failed.", message);
        }
      })
      .finally(() => {
        record.runPromise = null;
        this.releaseIfTerminal(record);
      });
  }

  private async execute(record: TaskMutableRecord): Promise<void> {
    for (let cycle = 0; cycle < this.maxExecutionCycles; cycle += 1) {
      if (this.shouldStop(record)) return;
      this.setPhase(record, "observing");
      const simulation = this.port.getSimulationState();
      this.refreshSnapshot(record, simulation);

      const signature = environmentSignature(simulation);
      if (signature !== record.environmentSignature) {
        record.failedTargets.clear();
        record.environmentSignature = signature;
      }

      if (record.snapshot.status === "returning_to_dock") {
        if (!await this.advanceReturnTick(record, simulation)) return;
        continue;
      }

      const dirtyCells = this.dirtyCells(simulation);
      const unassignedDirt = dirtyCells.some((entry) => entry.roomId === null);
      if (dirtyCells.length === 0) {
        if (await this.finishAtDock(record, simulation)) continue;
        return;
      }

      this.setPhase(record, "selecting_objective");
      const selection = selectNextObjective(
        simulation,
        this.safetyReservePercent,
        record.failedTargets,
      );
      if (selection.status === "no-reachable-objective") {
        if (unassignedDirt && simulation.robot.position.x === simulation.environment.dock.x &&
            simulation.robot.position.y === simulation.environment.dock.y) {
          this.updateStatus(record, "blocked", "blocked", "Some dirt is outside a named room and has no cleaning objective.", "unassigned_dirt");
          return;
        }
        if (!this.atDock(simulation)) {
          const returned = await this.returnSafely(record, simulation, "No dirty room is reachable from the current position.");
          if (returned) continue;
          return;
        }
        const rooms = selection.remainingRoomIds.join(", ");
        this.updateStatus(record, "blocked", "blocked", "No reachable cleaning objective remains.",
          rooms.length > 0 ? `unreachable_rooms:${rooms}` : "no_reachable_objective");
        return;
      }

      let candidate = selection.candidate;
      const pending = record.snapshot.currentObjective;
      if (record.snapshot.status === "navigating" && pending !== null) {
        const pendingCandidate = estimateObjectiveEnergy(simulation, pending.position, this.safetyReservePercent);
        if (pendingCandidate !== null && !record.failedTargets.has(`${pending.position.x},${pending.position.y}`)) {
          candidate = pendingCandidate;
        } else {
          this.updateObjective(record, null);
        }
      }
      this.updateObjective(record, candidate.objective);
      if (!candidate.feasibleAtCurrentBattery) {
        if (!candidate.feasibleAtFullBattery) {
          this.updateStatus(record, "blocked", "blocked", "No cleaning objective can be completed with a safe return reserve, even at full battery.", "objective_exceeds_full_battery");
          return;
        }
        if (this.atDock(simulation)) {
          if (simulation.robot.batteryPercent >= 100) {
            this.updateStatus(record, "blocked", "blocked", "Battery reserve prevents every remaining cleaning objective.", "insufficient_battery_at_full_charge");
            return;
          }
          if (!await this.chargeAndResume(record)) return;
          continue;
        }
        if (!await this.returnSafely(record, simulation, "Returning to charge before the next cleaning objective.")) return;
        continue;
      }

      this.updateStatus(record, "navigating", "navigating", `Navigating to ${candidate.objective.roomName}.`);
      const environmentBeforeNavigation = environmentSignature(simulation);
      const navigation = await this.port.navigateOneTick(candidate.objective.position);
      if (this.shouldStop(record)) return;
      if (navigation.status === "paused") {
        this.pauseAtBoundary(record);
        return;
      }
      if (navigation.status === "moving") continue;
      if (navigation.status === "blocked") {
        const afterNavigation = this.port.getSimulationState();
        const afterSignature = environmentSignature(afterNavigation);
        if (afterSignature === environmentBeforeNavigation) {
          record.failedTargets.add(`${candidate.objective.position.x},${candidate.objective.position.y}`);
        } else {
          record.failedTargets.clear();
        }
        this.updateStatus(record, "planning", "observing", "Navigation was blocked; observing and replanning.");
        continue;
      }

      const arrivedState = this.port.getSimulationState();
      this.refreshSnapshot(record, arrivedState);
      const objectiveCell = arrivedState.environment.grid[candidate.objective.position.y]?.[candidate.objective.position.x];
      if (arrivedState.robot.position.x !== candidate.objective.position.x ||
          arrivedState.robot.position.y !== candidate.objective.position.y ||
          objectiveCell?.kind !== "floor" || !objectiveCell.dirty || objectiveCell.roomId !== candidate.objective.roomId) {
        this.updateStatus(record, "planning", "observing", "The environment changed during navigation; replanning objectives.");
        continue;
      }

      const currentObjectiveEstimate = estimateObjectiveEnergy(arrivedState, candidate.objective.position, this.safetyReservePercent);
      if (currentObjectiveEstimate === null || !currentObjectiveEstimate.feasibleAtCurrentBattery) {
        this.updateStatus(record, "planning", "observing", "Battery reserve changed during navigation; returning to charge.");
        if (!await this.returnSafely(record, arrivedState, "Returning to charge before cleaning.")) return;
        continue;
      }

      this.updateStatus(record, "cleaning", "cleaning", `Cleaning one reachable cell in ${candidate.objective.roomName}.`);
      const cleaned = await this.port.cleanCurrentCell();
      if (this.shouldStop(record)) return;
      if (cleaned.status === "paused") {
        this.pauseAtBoundary(record);
        return;
      }
      const afterCleaning = this.port.getSimulationState();
      this.refreshSnapshot(record, afterCleaning);
      this.updateStatus(record, "planning", "observing", cleaned.status === "cleaned" ? "Cell cleaned; replanning." : "Cell was already clean; replanning.");
    }

    if (!TERMINAL_STATUSES.has(record.snapshot.status) && record.snapshot.status !== "paused") {
      this.updateStatus(record, "blocked", "blocked", "Task stopped at the bounded planning-cycle limit.", "execution_cycle_limit");
    }
  }

  private async finishAtDock(record: TaskMutableRecord, simulation: SimulationState): Promise<boolean> {
    if (this.atDock(simulation)) {
      this.updateStatus(record, "completed", "completed", "All room dirt is clean and the robot is at the charging dock.");
      return false;
    }
    const dockEstimate = estimateDockReturnEnergy(simulation, this.safetyReservePercent);
    if (!dockEstimate.reachable || simulation.robot.batteryPercent < dockEstimate.requiredBattery) {
      this.updateStatus(record, "blocked", "blocked", "Cleaning is complete, but the robot cannot safely reach the dock with its remaining battery.", "unsafe_return_to_dock");
      return false;
    }
    this.updateStatus(record, "returning_to_dock", "returning_to_dock", "Cleaning is complete; returning to the dock.");
    return true;
  }

  private async returnSafely(record: TaskMutableRecord, simulation: ReturnType<TaskExecutionPort["getSimulationState"]>, message: string): Promise<boolean> {
    const estimate = estimateDockReturnEnergy(simulation, this.safetyReservePercent);
    if (!estimate.reachable || simulation.robot.batteryPercent < estimate.requiredBattery) {
      this.updateStatus(record, "blocked", "blocked", "The robot cannot safely reach the dock with its remaining battery.", "unsafe_return_to_dock");
      return false;
    }
    this.updateStatus(record, "returning_to_dock", "returning_to_dock", message);
    return true;
  }

  private async advanceReturnTick(
    record: TaskMutableRecord,
    simulation: ReturnType<TaskExecutionPort["getSimulationState"]>,
  ): Promise<boolean> {
    if (this.atDock(simulation)) {
      this.updateStatus(record, "planning", "observing", "At the dock; observing remaining objectives.");
      return true;
    }
    const estimate = estimateDockReturnEnergy(simulation, this.safetyReservePercent);
    if (!estimate.reachable || simulation.robot.batteryPercent < estimate.requiredBattery) {
      this.updateStatus(record, "blocked", "blocked", "The robot cannot safely reach the dock with its remaining battery.", "unsafe_return_to_dock");
      return false;
    }
    const result = await this.port.returnToDockOneTick();
    if (this.shouldStop(record)) return false;
    if (result.status === "paused") {
      this.pauseAtBoundary(record);
      return false;
    }
    if (result.status === "blocked") {
      this.updateStatus(record, "blocked", "blocked", "The navigation layer could not complete the return to dock.", result.reason ?? "return_navigation_blocked");
      return false;
    }
    const after = this.port.getSimulationState();
    if (this.atDock(after)) this.updateStatus(record, "planning", "observing", "At the dock; observing remaining objectives.");
    return true;
  }

  private async chargeAndResume(record: TaskMutableRecord): Promise<boolean> {
    this.updateStatus(record, "charging", "charging", "Charging before resuming unfinished cleaning objectives.");
    const result = await this.port.chargeAtDock();
    if (this.shouldStop(record)) return false;
    if (result.status === "paused") {
      this.pauseAtBoundary(record);
      return false;
    }
    this.updateStatus(record, "planning", "observing", "Charging complete; re-evaluating remaining objectives.");
    return true;
  }

  private shouldStop(record: TaskMutableRecord): boolean {
    if (record.cancelRequested) {
      if (!TERMINAL_STATUSES.has(record.snapshot.status)) {
        this.updateStatus(record, "cancelled", "cancelled", "Task cancelled at a safe execution boundary.");
      }
      return true;
    }
    if (record.pauseRequested) {
      if (!TERMINAL_STATUSES.has(record.snapshot.status) && record.snapshot.status !== "paused") {
        this.updateStatus(record, "paused", "paused", "Paused at a safe execution boundary.");
      }
      return true;
    }
    return false;
  }

  private pauseAtBoundary(record: TaskMutableRecord): void {
    record.pauseRequested = true;
    if (!TERMINAL_STATUSES.has(record.snapshot.status) && record.snapshot.status !== "paused") {
      this.updateStatus(record, "paused", "paused", "Paused at a safe execution boundary.");
    }
  }

  private dirtyCells(simulation: ReturnType<TaskExecutionPort["getSimulationState"]>): Array<{ roomId: string | null }> {
    return simulation.environment.grid.flat()
      .filter((cell) => cell.kind === "floor" && cell.dirty)
      .map((cell) => ({ roomId: cell.roomId }));
  }

  private atDock(simulation: ReturnType<TaskExecutionPort["getSimulationState"]>): boolean {
    return simulation.robot.position.x === simulation.environment.dock.x &&
      simulation.robot.position.y === simulation.environment.dock.y;
  }

  private updateStatus(
    record: TaskMutableRecord,
    status: AutonomousTaskStatus,
    phase: AutonomousTaskPhase,
    message: string | null,
    failureReason: string | null = null,
  ): void {
    assertTaskTransition(record.snapshot.status, status);
    record.snapshot = {
      ...record.snapshot,
      status,
      phase,
      message,
      failureReason,
      updatedAt: this.now().toISOString(),
    };
    this.refreshSnapshot(record);
    this.onCheckpoint?.(record.snapshot, this.port.getSimulationState());
  }

  private setPhase(record: TaskMutableRecord, phase: AutonomousTaskPhase): void {
    record.snapshot = { ...record.snapshot, phase, updatedAt: this.now().toISOString() };
    if (phase === "observing") this.onCheckpoint?.(record.snapshot, this.port.getSimulationState());
  }

  private updateObjective(record: TaskMutableRecord, objective: TaskMutableRecord["snapshot"]["currentObjective"]): void {
    record.snapshot = { ...record.snapshot, currentObjective: objective, updatedAt: this.now().toISOString() };
    this.onCheckpoint?.(record.snapshot, this.port.getSimulationState());
  }

  private refreshSnapshot(record: TaskMutableRecord, simulation = this.port.getSimulationState()): AutonomousTaskSnapshot {
    const dirtyRoomIds = new Set<string>();
    const roomNames = new Map(simulation.environment.rooms.map((room) => [room.id, room.name]));
    for (const cell of simulation.environment.grid.flat()) {
      if (cell.kind === "floor" && cell.dirty && cell.roomId !== null) dirtyRoomIds.add(cell.roomId);
    }
    const completedRooms = [...record.initialDirtyRoomIds]
      .filter((roomId) => !dirtyRoomIds.has(roomId))
      .map((roomId) => roomNames.get(roomId) ?? roomId)
      .sort();
    record.snapshot = {
      ...record.snapshot,
      completedRooms,
      remainingRooms: [...dirtyRoomIds].map((roomId) => roomNames.get(roomId) ?? roomId).sort(),
      cleanedCells: Math.max(0, simulation.robot.cleaning.dirtRemoved - record.baselineDirtRemoved),
    };
    return record.snapshot;
  }

  private requireRecord(id: string): TaskMutableRecord {
    const record = this.records.get(id);
    if (record === undefined) throw new TaskServiceError("task_not_found", `Task not found: ${id}`);
    return record;
  }

  private releaseIfTerminal(record: TaskMutableRecord): void {
    if (TERMINAL_STATUSES.has(record.snapshot.status) && this.activeTaskId === record.snapshot.id) {
      this.activeTaskId = null;
    }
  }
}
