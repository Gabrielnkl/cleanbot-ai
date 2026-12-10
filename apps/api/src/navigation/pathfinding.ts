import type { HouseEnvironment, Position } from "../simulator/types.js";
import { isPathValid } from "./path-validation.js";
import type { PathfindingResult } from "./types.js";

interface SearchNode {
  readonly position: Position;
  readonly key: string;
  readonly score: number;
}

const DIRECTIONS: readonly Position[] = [
  { x: 0, y: -1 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
];

function keyOf(position: Position): string {
  return `${position.x},${position.y}`;
}

function isFloor(environment: HouseEnvironment, position: Position): boolean {
  return Number.isInteger(position.x) && Number.isInteger(position.y) &&
    position.x >= 0 && position.y >= 0 && position.x < environment.width && position.y < environment.height &&
    environment.grid[position.y]?.[position.x]?.kind === "floor";
}

function manhattanDistance(left: Position, right: Position): number {
  return Math.abs(left.x - right.x) + Math.abs(left.y - right.y);
}

function compareNodes(left: SearchNode, right: SearchNode, destination: Position): number {
  const leftHeuristic = manhattanDistance(left.position, destination);
  const rightHeuristic = manhattanDistance(right.position, destination);
  return left.score - right.score || leftHeuristic - rightHeuristic ||
    left.position.y - right.position.y || left.position.x - right.position.x;
}

function reconstructPath(cameFrom: ReadonlyMap<string, string>, start: Position, destination: Position): Position[] {
  const reversedPath = [destination];
  let currentKey = keyOf(destination);
  const startKey = keyOf(start);
  while (currentKey !== startKey) {
    const parentKey = cameFrom.get(currentKey);
    if (parentKey === undefined) return [];
    const [xText, yText] = parentKey.split(",");
    reversedPath.push({ x: Number(xText), y: Number(yText) });
    currentKey = parentKey;
  }
  return reversedPath.reverse();
}

/** Finds a shortest four-directional path, including both start and destination. */
export function findPath(environment: HouseEnvironment, start: Position, destination: Position): PathfindingResult {
  if (!isFloor(environment, start)) return { status: "no-path", reason: "invalid-start" };
  if (!isFloor(environment, destination)) return { status: "no-path", reason: "invalid-destination" };
  if (start.x === destination.x && start.y === destination.y) {
    return { status: "found", path: [{ ...start }] };
  }

  const startKey = keyOf(start);
  const destinationKey = keyOf(destination);
  const open: SearchNode[] = [{ position: { ...start }, key: startKey, score: manhattanDistance(start, destination) }];
  const closed = new Set<string>();
  const cameFrom = new Map<string, string>();
  const gScore = new Map<string, number>([[startKey, 0]]);

  while (open.length > 0) {
    open.sort((left, right) => compareNodes(left, right, destination));
    const current = open.shift();
    if (current === undefined || closed.has(current.key)) continue;
    if (current.key === destinationKey) {
      const path = reconstructPath(cameFrom, start, destination);
      return isPathValid(environment, path)
        ? { status: "found", path }
        : { status: "no-path", reason: "unreachable" };
    }
    closed.add(current.key);

    const currentG = gScore.get(current.key);
    if (currentG === undefined) continue;
    for (const direction of DIRECTIONS) {
      const neighbor = { x: current.position.x + direction.x, y: current.position.y + direction.y };
      if (!isFloor(environment, neighbor)) continue;
      const neighborKey = keyOf(neighbor);
      if (closed.has(neighborKey)) continue;
      const tentativeG = currentG + 1;
      if (tentativeG >= (gScore.get(neighborKey) ?? Number.POSITIVE_INFINITY)) continue;

      cameFrom.set(neighborKey, current.key);
      gScore.set(neighborKey, tentativeG);
      const existingNode = open.find((node) => node.key === neighborKey);
      const nextNode = { position: neighbor, key: neighborKey, score: tentativeG + manhattanDistance(neighbor, destination) };
      if (existingNode === undefined) open.push(nextNode);
      else open[open.indexOf(existingNode)] = nextNode;
    }
  }

  return { status: "no-path", reason: "unreachable" };
}
