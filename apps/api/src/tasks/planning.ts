import type { Position, SimulationState } from "../simulator/types.js";
import { CLEANING_BATTERY_COST, MOVEMENT_BATTERY_COST } from "../simulator/index.js";
import { findPath } from "../navigation/index.js";
import type { ObjectiveCandidate, ObjectiveSelection } from "./types.js";

export const DEFAULT_BATTERY_SAFETY_RESERVE = 2;

export interface DockEnergyEstimate {
  readonly reachable: boolean;
  readonly movementCost: number;
  readonly requiredBattery: number;
}

export function estimateDockReturnEnergy(state: SimulationState, safetyReservePercent = DEFAULT_BATTERY_SAFETY_RESERVE): DockEnergyEstimate {
  const path = findPath(state.environment, state.robot.position, state.environment.dock);
  if (path.status !== "found") {
    return { reachable: false, movementCost: Number.POSITIVE_INFINITY, requiredBattery: Number.POSITIVE_INFINITY };
  }
  const movementCost = Math.max(0, path.path.length - 1) * MOVEMENT_BATTERY_COST;
  return { reachable: true, movementCost, requiredBattery: movementCost + safetyReservePercent };
}

export function estimateObjectiveEnergy(
  state: SimulationState,
  position: Position,
  safetyReservePercent = DEFAULT_BATTERY_SAFETY_RESERVE,
): ObjectiveCandidate | null {
  const cell = state.environment.grid[position.y]?.[position.x];
  if (cell?.kind !== "floor" || !cell.dirty || cell.roomId === null) return null;
  const room = state.environment.rooms.find((candidate) => candidate.id === cell.roomId);
  if (room === undefined) return null;

  const outbound = findPath(state.environment, state.robot.position, position);
  const inbound = findPath(state.environment, position, state.environment.dock);
  if (outbound.status !== "found" || inbound.status !== "found") return null;
  const travelMoves = Math.max(0, outbound.path.length - 1);
  const returnMoves = Math.max(0, inbound.path.length - 1);
  const cleanCost = CLEANING_BATTERY_COST;
  const requiredBattery = travelMoves * MOVEMENT_BATTERY_COST + cleanCost +
    returnMoves * MOVEMENT_BATTERY_COST + safetyReservePercent;

  return {
    objective: { roomId: room.id, roomName: room.name, position: { ...position } },
    travelMoves,
    returnMoves,
    cleanCost,
    requiredBattery,
    feasibleAtCurrentBattery: requiredBattery <= state.robot.batteryPercent,
    feasibleAtFullBattery: requiredBattery <= 100,
  };
}

function compareCandidates(left: ObjectiveCandidate, right: ObjectiveCandidate): number {
  if (left.feasibleAtCurrentBattery !== right.feasibleAtCurrentBattery) return left.feasibleAtCurrentBattery ? -1 : 1;
  if (left.feasibleAtFullBattery !== right.feasibleAtFullBattery) return left.feasibleAtFullBattery ? -1 : 1;
  if (left.travelMoves !== right.travelMoves) return left.travelMoves - right.travelMoves;
  if (left.requiredBattery !== right.requiredBattery) return left.requiredBattery - right.requiredBattery;
  if (left.objective.roomId !== right.objective.roomId) return left.objective.roomId < right.objective.roomId ? -1 : 1;
  return left.objective.position.y - right.objective.position.y || left.objective.position.x - right.objective.position.x;
}

export function selectNextObjective(
  state: SimulationState,
  safetyReservePercent = DEFAULT_BATTERY_SAFETY_RESERVE,
  excludedTargetKeys: ReadonlySet<string> = new Set(),
): ObjectiveSelection {
  const candidates: ObjectiveCandidate[] = [];
  const remainingRoomIds = new Set<string>();

  for (let y = 0; y < state.environment.height; y += 1) {
    for (let x = 0; x < state.environment.width; x += 1) {
      const cell = state.environment.grid[y]?.[x];
      if (cell?.kind !== "floor" || !cell.dirty || cell.roomId === null) continue;
      remainingRoomIds.add(cell.roomId);
      if (excludedTargetKeys.has(`${x},${y}`)) continue;
      const candidate = estimateObjectiveEnergy(state, { x, y }, safetyReservePercent);
      if (candidate !== null) candidates.push(candidate);
    }
  }

  candidates.sort(compareCandidates);
  const selected = candidates[0];
  if (selected !== undefined) return { status: "selected", candidate: selected };
  return { status: "no-reachable-objective", remainingRoomIds: [...remainingRoomIds].sort() };
}

export function environmentSignature(state: SimulationState): string {
  return state.environment.grid.map((row) => row.map((cell) => `${cell.kind[0]}${cell.dirty ? "1" : "0"}`).join("")).join("/");
}
