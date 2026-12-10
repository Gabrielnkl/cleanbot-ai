import type { GridCell, HouseEnvironment, Position, Room, RoomBounds } from "./types.js";

export class EnvironmentValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EnvironmentValidationError";
  }
}

export interface EnvironmentConfig {
  readonly width: number;
  readonly height: number;
  readonly rooms: readonly Room[];
  readonly dock: Position;
  readonly walls?: readonly Position[];
  readonly obstacles?: readonly Position[];
  readonly dirt?: readonly Position[];
}

export function positionKey(position: Position): string {
  return `${position.x},${position.y}`;
}

function isIntegerPosition(position: Position): boolean {
  return Number.isInteger(position.x) && Number.isInteger(position.y);
}

function contains(bounds: RoomBounds, position: Position): boolean {
  return position.x >= bounds.x && position.y >= bounds.y &&
    position.x < bounds.x + bounds.width && position.y < bounds.y + bounds.height;
}

function isInside(config: EnvironmentConfig, position: Position): boolean {
  return position.x >= 0 && position.y >= 0 && position.x < config.width && position.y < config.height;
}

export function createEnvironment(config: EnvironmentConfig): HouseEnvironment {
  if (!Number.isInteger(config.width) || !Number.isInteger(config.height) || config.width < 3 || config.height < 3) {
    throw new EnvironmentValidationError("Environment width and height must be integers of at least 3");
  }

  const roomIds = new Set<string>();
  for (const room of config.rooms) {
    if (!room.id.trim() || roomIds.has(room.id)) throw new EnvironmentValidationError(`Room id must be non-empty and unique: ${room.id}`);
    roomIds.add(room.id);
    const { x, y, width, height } = room.bounds;
    if (![x, y, width, height].every(Number.isInteger) || width < 1 || height < 1 ||
        x < 0 || y < 0 || x + width > config.width || y + height > config.height) {
      throw new EnvironmentValidationError(`Room bounds are invalid: ${room.id}`);
    }
  }

  const walls = new Set((config.walls ?? []).map(positionKey));
  const obstacles = new Set((config.obstacles ?? []).map(positionKey));
  const dirt = new Set((config.dirt ?? []).map(positionKey));
  const validatePosition = (position: Position, label: string): void => {
    if (!isIntegerPosition(position) || !isInside(config, position)) {
      throw new EnvironmentValidationError(`${label} must be an integer position inside the grid`);
    }
  };

  validatePosition(config.dock, "Dock");
  if (walls.has(positionKey(config.dock)) || obstacles.has(positionKey(config.dock))) {
    throw new EnvironmentValidationError("Dock must be on a traversable cell");
  }

  for (const position of [...(config.walls ?? []), ...(config.obstacles ?? []), ...(config.dirt ?? [])]) {
    validatePosition(position, "Cell feature");
  }

  const grid: GridCell[][] = Array.from({ length: config.height }, (_, y) =>
    Array.from({ length: config.width }, (_, x) => {
      const position = { x, y };
      const key = positionKey(position);
      const room = config.rooms.find((candidate) => contains(candidate.bounds, position));
      const onBorder = x === 0 || y === 0 || x === config.width - 1 || y === config.height - 1;
      const kind = walls.has(key) || onBorder ? "wall" : obstacles.has(key) ? "obstacle" : "floor";
      return { kind, roomId: room?.id ?? null, dirty: dirt.has(key) && kind === "floor" };
    }),
  );

  if (grid[config.dock.y]?.[config.dock.x]?.kind !== "floor") {
    throw new EnvironmentValidationError("Dock must be on a floor cell");
  }
  for (const position of config.dirt ?? []) {
    if (walls.has(positionKey(position)) || obstacles.has(positionKey(position)) ||
        position.x === 0 || position.y === 0 || position.x === config.width - 1 || position.y === config.height - 1) {
      throw new EnvironmentValidationError("Dirt can only be placed on traversable floor cells");
    }
  }

  return {
    width: config.width,
    height: config.height,
    grid,
    rooms: config.rooms.map((room) => ({ ...room, bounds: { ...room.bounds } })),
    dock: { ...config.dock },
  };
}

export function createDefaultEnvironment(): HouseEnvironment {
  const rooms: readonly Room[] = [
    { id: "living-room", name: "Living room", bounds: { x: 1, y: 1, width: 4, height: 3 } },
    { id: "kitchen", name: "Kitchen", bounds: { x: 6, y: 1, width: 4, height: 3 } },
    { id: "bedroom", name: "Bedroom", bounds: { x: 1, y: 5, width: 4, height: 2 } },
    { id: "bathroom", name: "Bathroom", bounds: { x: 6, y: 5, width: 4, height: 2 } },
  ];

  return createEnvironment({
    width: 12,
    height: 9,
    rooms,
    dock: { x: 1, y: 1 },
    walls: [
      { x: 5, y: 1 }, { x: 5, y: 3 }, { x: 5, y: 5 }, { x: 5, y: 7 },
      { x: 1, y: 4 }, { x: 3, y: 4 }, { x: 4, y: 4 },
      { x: 7, y: 4 }, { x: 9, y: 4 }, { x: 10, y: 4 },
    ],
    obstacles: [{ x: 3, y: 2 }, { x: 8, y: 2 }, { x: 3, y: 6 }],
    dirt: [{ x: 2, y: 1 }, { x: 2, y: 2 }, { x: 4, y: 3 }, { x: 7, y: 1 }, { x: 9, y: 3 }, { x: 2, y: 5 }, { x: 7, y: 6 }],
  });
}
