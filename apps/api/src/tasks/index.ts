export { AutonomousTaskService, TaskServiceError } from "./task-service.js";
export { canTransitionTask, assertTaskTransition, transitionTaskStatus, TaskTransitionError } from "./task-machine.js";
export { DEFAULT_BATTERY_SAFETY_RESERVE, estimateDockReturnEnergy, estimateObjectiveEnergy, selectNextObjective } from "./planning.js";
export type { TaskExecutionPort, TaskServiceOptions, ObjectiveCandidate, ObjectiveSelection } from "./types.js";
