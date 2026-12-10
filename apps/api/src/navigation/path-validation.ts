import type { HouseEnvironment, Position } from "../simulator/types.js";

function isFloor(environment: HouseEnvironment, position: Position): boolean {
  return Number.isInteger(position.x) && Number.isInteger(position.y) &&
    position.x >= 0 && position.y >= 0 && position.x < environment.width && position.y < environment.height &&
    environment.grid[position.y]?.[position.x]?.kind === "floor";
}

export function isPathValid(environment: HouseEnvironment, path: readonly Position[]): boolean {
  if (path.length === 0 || path.some((position) => !isFloor(environment, position))) return false;
  for (let index = 1; index < path.length; index += 1) {
    const previous = path[index - 1];
    const current = path[index];
    if (previous === undefined || current === undefined ||
        Math.abs(previous.x - current.x) + Math.abs(previous.y - current.y) !== 1) return false;
  }
  return true;
}

export function isRemainingPathValid(
  environment: HouseEnvironment,
  currentPosition: Position,
  remainingPath: readonly Position[],
): boolean {
  return isPathValid(environment, [currentPosition, ...remainingPath]);
}

export function isRouteValid(
  environment: HouseEnvironment,
  currentPosition: Position,
  remainingPath: readonly Position[],
  destination: Position,
): boolean {
  const endpoint = remainingPath.at(-1) ?? currentPosition;
  return endpoint.x === destination.x && endpoint.y === destination.y &&
    isRemainingPathValid(environment, currentPosition, remainingPath);
}
