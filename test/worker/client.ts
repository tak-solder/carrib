import { exports } from "cloudflare:workers";
import type { ServerMessage } from "../../src/shared/protocol";

/** Sends a request to the Worker under test. */
export function workerFetch(path: string, init?: RequestInit): Promise<Response> {
  return exports.default.fetch(new Request(new URL(path, "https://carrib.test"), init));
}

type Waiter = { match: (m: ServerMessage) => boolean; resolve: (m: ServerMessage) => void; reject: (e: Error) => void };

/** A test WebSocket client that records every server message. */
export class TestClient {
  readonly messages: ServerMessage[] = [];
  closeCode: number | null = null;
  private readonly socket: WebSocket;
  private readonly waiters: Waiter[] = [];
  private readonly closed: Promise<number>;

  private constructor(socket: WebSocket) {
    this.socket = socket;
    this.socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data)) as ServerMessage;
      this.messages.push(message);
      for (const waiter of this.waiters.slice()) {
        if (waiter.match(message)) {
          this.waiters.splice(this.waiters.indexOf(waiter), 1);
          waiter.resolve(message);
        }
      }
    });
    this.closed = new Promise((resolve) => {
      this.socket.addEventListener("close", (event) => {
        this.closeCode = event.code;
        for (const waiter of this.waiters.splice(0)) waiter.reject(new Error(`socket closed (${event.code})`));
        resolve(event.code);
      });
    });
  }

  static async connect(room: string, player: string, extra: Record<string, string> = {}): Promise<TestClient> {
    const params = new URLSearchParams({ player, ...extra });
    const response = await workerFetch(`/api/rooms/${room}/ws?${params}`, { headers: { Upgrade: "websocket" } });
    const socket = response.webSocket;
    if (response.status !== 101 || !socket) throw new Error(`could not connect (${response.status})`);
    const client = new TestClient(socket);
    socket.accept();
    return client;
  }

  /** Resolves with the first message (already received or upcoming) that matches. */
  next<T extends ServerMessage["type"]>(
    type: T,
    match: (m: Extract<ServerMessage, { type: T }>) => boolean = () => true,
    timeoutMs = 10_000,
  ): Promise<Extract<ServerMessage, { type: T }>> {
    type M = Extract<ServerMessage, { type: T }>;
    const test = (m: ServerMessage): m is M => m.type === type && match(m as M);
    const seen = this.messages.find(test);
    if (seen) return Promise.resolve(seen);
    return new Promise<M>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timed out waiting for ${type}`)), timeoutMs);
      this.waiters.push({
        match: test,
        resolve: (m) => {
          clearTimeout(timer);
          resolve(m as M);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
    });
  }

  /** Resolves with the first message the server sent on this socket. */
  first(timeoutMs = 10_000): Promise<ServerMessage> {
    if (this.messages[0]) return Promise.resolve(this.messages[0]);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timed out waiting for a message")), timeoutMs);
      this.waiters.push({
        match: () => true,
        resolve: (m) => {
          clearTimeout(timer);
          resolve(m);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
    });
  }

  /** Forgets messages received so far, so `next` only sees new ones. */
  clear(): void {
    this.messages.length = 0;
  }

  send(message: unknown): void {
    this.socket.send(typeof message === "string" ? message : JSON.stringify(message));
  }

  /** Resolves once the server has closed this socket, with its close code. */
  async waitUntilClosed(timeoutMs = 10_000): Promise<number> {
    return Promise.race([
      this.closed,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("socket is still open")), timeoutMs)),
    ]);
  }

  async close(): Promise<void> {
    if (this.closeCode === null) {
      this.socket.close(1000);
      // Don't hang a test if the server never answers the close.
      await Promise.race([this.closed, new Promise((resolve) => setTimeout(resolve, 2_000))]);
    }
  }
}
