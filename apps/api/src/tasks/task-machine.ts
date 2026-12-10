import type { AutonomousTaskStatus } from "@cleanbot/shared";

export class TaskTransitionError extends Error {
  constructor(from: AutonomousTaskStatus, to: AutonomousTaskStatus) {
    super(`Invalid task state transition: ${from} -> ${to}`);
    this.name = "TaskTransitionError";
  }
}

const transitions: Readonly<Record<AutonomousTaskStatus, readonly AutonomousTaskStatus[]>> = {
  idle: ["planning", "cancelled"],
  planning: ["navigating", "cleaning", "returning_to_dock", "charging", "completed", "paused", "blocked", "failed", "cancelled"],
  navigating: ["planning", "cleaning", "returning_to_dock", "charging", "completed", "paused", "blocked", "failed", "cancelled"],
  cleaning: ["planning", "navigating", "returning_to_dock", "charging", "completed", "paused", "blocked", "failed", "cancelled"],
  returning_to_dock: ["planning", "charging", "completed", "paused", "blocked", "failed", "cancelled"],
  charging: ["planning", "returning_to_dock", "paused", "blocked", "failed", "cancelled"],
  paused: ["planning", "cancelled", "failed"],
  blocked: ["planning", "cancelled"],
  completed: [],
  failed: [],
  cancelled: [],
};

export function canTransitionTask(from: AutonomousTaskStatus, to: AutonomousTaskStatus): boolean {
  return from === to || transitions[from].includes(to);
}

export function assertTaskTransition(from: AutonomousTaskStatus, to: AutonomousTaskStatus): void {
  if (!canTransitionTask(from, to)) throw new TaskTransitionError(from, to);
}

export function transitionTaskStatus(from: AutonomousTaskStatus, to: AutonomousTaskStatus): AutonomousTaskStatus {
  assertTaskTransition(from, to);
  return to;
}
