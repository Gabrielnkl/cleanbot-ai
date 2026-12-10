import type { DashboardSnapshot } from "@cleanbot/shared";

export interface MapTransform {
  readonly cellSize: number;
  readonly offsetX: number;
  readonly offsetY: number;
}

export type RenderCell = "wall" | "obstacle" | "dirt" | "cleaned" | "floor";

export interface HouseMapModel {
  readonly width: number;
  readonly height: number;
  readonly rooms: DashboardSnapshot["environment"]["rooms"];
  readonly dock: DashboardSnapshot["environment"]["dock"];
  readonly cells: readonly (readonly RenderCell[])[];
  readonly robot: DashboardSnapshot["robot"];
  readonly navigation: DashboardSnapshot["navigation"];
}

export function toHouseMapModel(snapshot: DashboardSnapshot): HouseMapModel {
  const cleaned = new Set(snapshot.environment.cleanedCells.map(({ x, y }) => `${x},${y}`));
  return {
    width: snapshot.environment.width,
    height: snapshot.environment.height,
    rooms: snapshot.environment.rooms,
    dock: snapshot.environment.dock,
    cells: snapshot.environment.grid.map((row, y) => row.map((cell, x) => {
      if (cell.kind === "wall") return "wall";
      if (cell.kind === "obstacle") return "obstacle";
      if (cell.dirty) return "dirt";
      return cleaned.has(`${x},${y}`) ? "cleaned" : "floor";
    })),
    robot: snapshot.robot,
    navigation: snapshot.navigation,
  };
}

export function screenToCell(screenX: number, screenY: number, transform: MapTransform): { x: number; y: number } {
  return {
    x: Math.floor((screenX - transform.offsetX) / transform.cellSize),
    y: Math.floor((screenY - transform.offsetY) / transform.cellSize),
  };
}

export function renderHouseMap(
  context: CanvasRenderingContext2D,
  model: HouseMapModel,
  transform: MapTransform,
  robotPosition = model.robot.position,
  orientation = -Math.PI / 2,
): void {
  const { cellSize, offsetX, offsetY } = transform;
  context.save();
  context.translate(offsetX, offsetY);
  context.scale(cellSize, cellSize);

  context.fillStyle = "#111b17";
  context.fillRect(0, 0, model.width, model.height);

  for (const room of model.rooms) {
    const { x, y, width, height } = room.bounds;
    context.fillStyle = "#17241e";
    context.fillRect(x, y, width, height);
    context.strokeStyle = "#34473b";
    context.lineWidth = 0.045;
    for (let cellX = x; cellX < x + width; cellX += 1) {
      if (model.cells[y - 1]?.[cellX] === "wall") drawLine(context, cellX, y, cellX + 1, y);
      if (model.cells[y + height]?.[cellX] === "wall") drawLine(context, cellX, y + height, cellX + 1, y + height);
    }
    for (let cellY = y; cellY < y + height; cellY += 1) {
      if (model.cells[cellY]?.[x - 1] === "wall") drawLine(context, x, cellY, x, cellY + 1);
      if (model.cells[cellY]?.[x + width] === "wall") drawLine(context, x + width, cellY, x + width, cellY + 1);
    }
    if (cellSize > 38) {
      context.fillStyle = "#a8b8ac";
      context.font = "600 0.26px sans-serif";
      context.fillText(room.name.toUpperCase(), x + 0.18, y + 0.38, width - 0.3);
    }
  }

  for (let y = 0; y < model.height; y += 1) {
    for (let x = 0; x < model.width; x += 1) {
      const cell = model.cells[y]?.[x];
      if (cell === "wall") {
        context.fillStyle = "#293b32";
        context.fillRect(x, y, 1, 1);
        context.fillStyle = "#34483d";
        context.fillRect(x + 0.08, y + 0.08, 0.84, 0.84);
      } else if (cell === "obstacle") {
        context.fillStyle = "#48574f";
        roundRect(context, x + 0.13, y + 0.13, 0.74, 0.74, 0.13);
        context.fillStyle = "#7f9085";
        roundRect(context, x + 0.25, y + 0.22, 0.5, 0.12, 0.05);
      } else if (cell === "dirt") {
        context.fillStyle = "#e5a75c";
        context.beginPath();
        context.arc(x + 0.5, y + 0.5, 0.095, 0, Math.PI * 2);
        context.fill();
        context.fillStyle = "#ffd28a";
        context.beginPath();
        context.arc(x + 0.45, y + 0.46, 0.025, 0, Math.PI * 2);
        context.fill();
      } else if (cell === "cleaned") {
        context.strokeStyle = "rgba(157, 226, 120, .32)";
        context.lineWidth = 0.035;
        context.beginPath();
        context.arc(x + 0.5, y + 0.5, 0.23, 0, Math.PI * 2);
        context.stroke();
      }
    }
  }

  if (model.navigation?.status === "navigating") {
    const route = [model.robot.position, ...model.navigation.remainingPath];
    context.strokeStyle = "#a5df65";
    context.lineWidth = 0.055;
    context.setLineDash([0.12, 0.11]);
    context.beginPath();
    route.forEach((position, index) => {
      if (index === 0) context.moveTo(position.x + 0.5, position.y + 0.5);
      else context.lineTo(position.x + 0.5, position.y + 0.5);
    });
    context.stroke();
    context.setLineDash([]);
    drawDestination(context, model.navigation.destination);
  }

  drawDock(context, model.dock);
  drawRobot(context, robotPosition, model.robot.status, model.robot.batteryPercent, orientation);
  context.restore();
}

function drawDestination(context: CanvasRenderingContext2D, point: { x: number; y: number }): void {
  context.strokeStyle = "#c9f27a";
  context.lineWidth = 0.055;
  context.beginPath();
  context.arc(point.x + 0.5, point.y + 0.5, 0.32, 0, Math.PI * 2);
  context.stroke();
}

function drawDock(context: CanvasRenderingContext2D, point: { x: number; y: number }): void {
  context.fillStyle = "#4d8a70";
  roundRect(context, point.x + 0.18, point.y + 0.18, 0.64, 0.64, 0.14);
  context.fillStyle = "#c8f184";
  context.beginPath();
  context.arc(point.x + 0.5, point.y + 0.49, 0.16, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = "#17241e";
  context.fillRect(point.x + 0.37, point.y + 0.66, 0.26, 0.055);
}

function drawRobot(context: CanvasRenderingContext2D, point: { x: number; y: number }, status: string, battery: number, orientation: number): void {
  const centerX = point.x + 0.5;
  const centerY = point.y + 0.5;
  context.fillStyle = "rgba(0,0,0,.35)";
  context.beginPath();
  context.ellipse(centerX + 0.03, centerY + 0.06, 0.36, 0.3, 0, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = status === "paused" ? "#b7c0bc" : status === "charging" ? "#c8f184" : "#e7ede7";
  context.beginPath();
  context.arc(centerX, centerY, 0.34, 0, Math.PI * 2);
  context.fill();
  context.strokeStyle = "#a8b6ad";
  context.lineWidth = 0.055;
  context.stroke();
  context.fillStyle = battery < 20 ? "#df725f" : "#34463c";
  context.beginPath();
  context.arc(centerX + 0.14, centerY - 0.12, 0.055, 0, Math.PI * 2);
  context.fill();
  context.strokeStyle = "#829286";
  context.lineWidth = 0.07;
  context.beginPath();
  context.moveTo(centerX + Math.cos(orientation) * 0.13, centerY + Math.sin(orientation) * 0.13);
  context.lineTo(centerX + Math.cos(orientation) * 0.29, centerY + Math.sin(orientation) * 0.29);
  context.stroke();
  context.strokeStyle = "#78877d";
  context.lineWidth = 0.04;
  context.beginPath();
  context.arc(centerX, centerY, 0.22, 0.16 * Math.PI, 0.84 * Math.PI);
  context.stroke();
}

function drawLine(context: CanvasRenderingContext2D, startX: number, startY: number, endX: number, endY: number): void {
  context.beginPath();
  context.moveTo(startX, startY);
  context.lineTo(endX, endY);
  context.stroke();
}

function roundRect(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number): void {
  context.beginPath();
  context.roundRect(x, y, width, height, radius);
  context.fill();
}
