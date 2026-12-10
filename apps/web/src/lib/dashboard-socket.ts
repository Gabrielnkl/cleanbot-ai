import { dashboardEventSchema } from "@cleanbot/shared";
import type { DashboardEvent } from "@cleanbot/shared";

export interface SocketLike {
  readonly readyState: number;
  onopen: ((event: Event) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  close(): void;
}

export type SocketFactory = (url: string) => SocketLike;
export type TimerFactory = (callback: () => void, delay: number) => ReturnType<typeof setTimeout>;

export class DashboardSocket {
  private socket: SocketLike | null = null;
  private retryTimer: unknown = null;
  private retryCount = 0;
  private stopped = true;

  constructor(
    private readonly url: string,
    private readonly onEvent: (event: DashboardEvent) => void,
    private readonly onConnection: (status: "connecting" | "connected" | "reconnecting" | "offline") => void,
    private readonly createSocket: SocketFactory = (url) => new WebSocket(url),
    private readonly schedule: TimerFactory = (callback, delay) => setTimeout(callback, delay),
  ) {}

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.retryTimer !== null) clearTimeout(this.retryTimer as ReturnType<typeof setTimeout>);
    this.retryTimer = null;
    this.socket?.close();
    this.socket = null;
    this.onConnection("offline");
  }

  private connect(): void {
    if (this.stopped) return;
    this.onConnection(this.retryCount === 0 ? "connecting" : "reconnecting");
    const socket = this.createSocket(this.url);
    this.socket = socket;
    socket.onopen = () => {
      this.retryCount = 0;
      this.onConnection("connected");
    };
    socket.onmessage = ({ data }) => {
      try {
        const raw = typeof data === "string" ? JSON.parse(data) as unknown : data;
        const parsed = dashboardEventSchema.safeParse(raw);
        if (parsed.success) this.onEvent(parsed.data);
      } catch {
        // Ignore malformed frames; the next reconnect snapshot will restore state.
      }
    };
    socket.onerror = () => socket.close();
    socket.onclose = () => {
      if (this.stopped || this.socket !== socket) return;
      this.socket = null;
      this.onConnection("reconnecting");
      const delay = Math.min(1_000 * (2 ** this.retryCount), 15_000);
      this.retryCount += 1;
      this.retryTimer = this.schedule(() => this.connect(), delay);
    };
  }
}

export function websocketUrl(apiUrl: string): string {
  const url = new URL("/ws", apiUrl);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.toString();
}
