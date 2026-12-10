import { describe, expect, it, vi } from "vitest";
import { dashboardEventSchema, dashboardSnapshotSchema } from "@cleanbot/shared";
import { CleanBotApi, ApiError } from "./api.js";
import { dashboardReducer, initialDashboardState } from "./dashboard-state.js";
import { DashboardSocket, type SocketLike } from "./dashboard-socket.js";
import { screenToCell, toHouseMapModel } from "../map/renderer.js";

const snapshot = dashboardSnapshotSchema.parse({
  robot: { position: { x: 1, y: 1 }, batteryPercent: 82, status: "cleaning", currentTarget: { x: 2, y: 1 }, cleaning: { moves: 3, cellsCleaned: 1, dirtRemoved: 1, ticks: 4 } },
  environment: {
    width: 3, height: 3, dock: { x: 1, y: 1 },
    rooms: [{ id: "room", name: "Test room", bounds: { x: 1, y: 1, width: 1, height: 1 } }],
    grid: [
      [{ kind: "wall", roomId: null, dirty: false }, { kind: "wall", roomId: null, dirty: false }, { kind: "wall", roomId: null, dirty: false }],
      [{ kind: "wall", roomId: null, dirty: false }, { kind: "floor", roomId: "room", dirty: false }, { kind: "floor", roomId: "room", dirty: true }],
      [{ kind: "wall", roomId: null, dirty: false }, { kind: "wall", roomId: null, dirty: false }, { kind: "wall", roomId: null, dirty: false }],
    ],
    cleanedCells: [{ x: 1, y: 1 }],
  },
  navigation: { destination: { x: 2, y: 1 }, remainingPath: [{ x: 2, y: 1 }], status: "navigating" },
  task: null,
});

const streamId = "3a03e7c0-a565-4c6f-b07b-7c034fd21fa2";

function stateEvent(sequence: number, eventStreamId = streamId) {
  return dashboardEventSchema.parse({ type: "snapshot", streamId: eventStreamId, sequence, timestamp: new Date(0).toISOString(), snapshot });
}

class FakeSocket implements SocketLike {
  readyState = 0;
  onopen: ((event: Event) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  close(): void { this.readyState = 3; this.onclose?.({} as CloseEvent); }
  open(): void { this.readyState = 1; this.onopen?.({} as Event); }
  message(data: unknown): void { this.onmessage?.({ data: JSON.stringify(data) } as MessageEvent); }
}

describe("dashboard rendering transforms", () => {
  it("maps backend grid cells into distinct draw categories", () => {
    const model = toHouseMapModel(snapshot);
    expect(model.cells[0]?.[0]).toBe("wall");
    expect(model.cells[1]?.[1]).toBe("cleaned");
    expect(model.cells[1]?.[2]).toBe("dirt");
    expect(model.robot.position).toEqual({ x: 1, y: 1 });
  });

  it("converts pointer positions into the shared grid coordinate system", () => {
    expect(screenToCell(82, 54, { cellSize: 24, offsetX: 10, offsetY: 6 })).toEqual({ x: 3, y: 2 });
  });
});

describe("dashboard event state", () => {
  it("replaces the authoritative snapshot and ignores stale or duplicate versions", () => {
    const fresh = dashboardReducer(initialDashboardState, { type: "event", event: stateEvent(3) });
    expect(fresh.snapshot?.robot.batteryPercent).toBe(82);
    expect(dashboardReducer(fresh, { type: "event", event: stateEvent(2) })).toBe(fresh);
    expect(dashboardReducer(fresh, { type: "event", event: stateEvent(3) })).toBe(fresh);
    expect(dashboardReducer(fresh, { type: "event", event: stateEvent(1, "0a42f14b-a2dc-473f-9790-9ed5f0e0a934") }).lastSequence).toBe(1);
  });

  it("stores agent activity and server errors as separate event types", () => {
    const activity = dashboardEventSchema.parse({ type: "agent_activity", streamId, sequence: 1, timestamp: new Date(0).toISOString(), activity: { id: "a", status: "started", instruction: "Clean kitchen", message: null } });
    const withActivity = dashboardReducer(initialDashboardState, { type: "event", event: activity });
    expect(withActivity.activities[0]?.activity.instruction).toBe("Clean kitchen");
    const error = dashboardEventSchema.parse({ type: "error", streamId, sequence: 2, timestamp: new Date(0).toISOString(), message: "Disconnected" });
    expect(dashboardReducer(withActivity, { type: "event", event: error }).errors).toEqual(["Disconnected"]);
  });
});

describe("dashboard websocket recovery", () => {
  it("reconnects with backoff and accepts the fresh snapshot from the new connection", () => {
    const sockets: FakeSocket[] = [];
    const events: unknown[] = [];
    const connections: string[] = [];
    let retry: (() => void) | undefined;
    const client = new DashboardSocket(
      "ws://localhost/ws",
      (event) => events.push(event),
      (connection) => connections.push(connection),
      () => { const socket = new FakeSocket(); sockets.push(socket); return socket; },
      (callback, delay) => { expect(delay).toBe(1_000); retry = callback; return {} as ReturnType<typeof setTimeout>; },
    );
    client.start();
    sockets[0]?.open();
    sockets[0]?.message(stateEvent(4));
    sockets[0]?.close();
    retry?.();
    sockets[1]?.open();
    sockets[1]?.message(stateEvent(9));
    expect(events).toHaveLength(2);
    expect((events[1] as { sequence: number }).sequence).toBe(9);
    expect(connections).toContain("reconnecting");
    client.stop();
  });
});

describe("dashboard API client", () => {
  it("calls task control and chat endpoints and validates their responses", async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/agent/chat")) return Response.json({ reply: "Starting.", status: "completed", toolCalls: [] });
      return Response.json({
        id: "69f1f0da-8f55-4772-8c23-2cf285b6d267", kind: "clean_house_and_return", status: "planning", phase: "observing",
        currentObjective: null, completedRooms: [], remainingRooms: [], cleanedCells: 0, message: "Started", failureReason: null,
        createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString(),
      });
    });
    const api = new CleanBotApi("http://api.test", fetcher);
    expect((await api.taskAction("a/b", "pause")).status).toBe("planning");
    expect((await api.chat("Clean the house")).reply).toBe("Starting.");
    expect(fetcher.mock.calls[0]?.[0]).toBe("http://api.test/api/tasks/a%2Fb/pause");
    expect(fetcher.mock.calls[1]?.[0]).toBe("http://api.test/api/agent/chat");
  });

  it("loads persisted cleaning history", async () => {
    const api = new CleanBotApi("http://api.test", async () => Response.json([{
      id: "69f1f0da-8f55-4772-8c23-2cf285b6d267", taskId: null, status: "completed", startedAt: new Date(0).toISOString(),
      finishedAt: new Date(1).toISOString(), initialBattery: 100, finalBattery: 72.5, cellsCleaned: 4, roomsVisited: ["Kitchen"], interruptionReason: null, summary: "Done",
    }]));
    expect((await api.recentSessions())[0]).toMatchObject({ cellsCleaned: 4, roomsVisited: ["Kitchen"], finalBattery: 72.5 });
  });

  it("surfaces backend errors as loading flows settle", async () => {
    const api = new CleanBotApi("http://api.test", async () => Response.json({ error: { message: "Task already active" } }, { status: 409 }));
    await expect(api.createTask({ kind: "clean_house_and_return" })).rejects.toMatchObject({ status: 409, message: "Task already active" });
  });
});
