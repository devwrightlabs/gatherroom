/**
 * GatherRoom Durable Object — WebSocket Hibernation API RoomHub
 *
 * Production real-time room fan-out for 50+ player trivia, live photo wall updates,
 * projector mode switching, emoji reactions, and 1-tap Freeze/Hide panic broadcasts.
 *
 * Guardrails:
 * - Hard-capped at 100 concurrent WebSockets per room (MAX_SOCKETS = 100).
 * - Automatic idle close after 2 hours (IDLE_CLOSE_MS = 2 * 60 * 60 * 1000) via Durable Object Alarm.
 * - Reconnect resilience via guest `session_id` stored in WebSocket attachment metadata.
 */

export const MAX_SOCKETS = 100;
export const IDLE_CLOSE_MS = 2 * 60 * 60 * 1000;

export interface SocketAttachment {
  sessionId: string;
  displayName: string;
  role: 'host' | 'cohost' | 'screen' | 'guest';
  connectedAt: number;
}

export class RoomHub {
  private state: any;

  constructor(state: any) {
    this.state = state;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response(
        JSON.stringify({
          ok: true,
          sockets: this.state.getWebSockets().length,
          maxSockets: MAX_SOCKETS,
          idleCloseMs: IDLE_CLOSE_MS,
        }),
        { headers: { 'content-type': 'application/json; charset=utf-8' } }
      );
    }

    const active = this.state.getWebSockets();
    const sessionId = (url.searchParams.get('session_id') || crypto.randomUUID()).slice(0, 64);
    const displayName = (url.searchParams.get('name') || 'Guest').slice(0, 40);
    const roleParam = url.searchParams.get('role');
    const role: SocketAttachment['role'] =
      roleParam === 'host' || roleParam === 'cohost' || roleParam === 'screen' ? roleParam : 'guest';

    // Replace existing socket for same session_id on reconnect
    for (const ws of active) {
      const att = ws.deserializeAttachment?.() as SocketAttachment | null;
      if (att && att.sessionId === sessionId) {
        try {
          ws.close(1000, 'Reconnected from new socket');
        } catch {
          // ignore
        }
      }
    }

    if (this.state.getWebSockets().length >= MAX_SOCKETS) {
      return new Response(JSON.stringify({ error: 'Room socket cap reached (100 max)' }), {
        status: 429,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      });
    }

    const pair = new (globalThis as any).WebSocketPair();
    const [client, server] = Object.values(pair) as [any, any];
    const attachment: SocketAttachment = {
      sessionId,
      displayName,
      role,
      connectedAt: Date.now(),
    };
    this.state.acceptWebSocket(server);
    server.serializeAttachment(attachment);

    // Reset 2-hour idle alarm on every join
    await this.state.storage.setAlarm(Date.now() + IDLE_CLOSE_MS);

    this.broadcast({
      type: 'presence',
      count: this.state.getWebSockets().length,
      joined: { sessionId, displayName, role },
    });

    return new Response(null, { status: 101, webSocket: client } as any);
  }

  async webSocketMessage(ws: any, message: string | ArrayBuffer): Promise<void> {
    await this.state.storage.setAlarm(Date.now() + IDLE_CLOSE_MS);
    const att = (ws.deserializeAttachment?.() as SocketAttachment | null) || {
      sessionId: 'unknown',
      displayName: 'Guest',
      role: 'guest',
    };
    let parsed: any;
    try {
      parsed = JSON.parse(typeof message === 'string' ? message : new TextDecoder().decode(message));
    } catch {
      return;
    }

    // Only host/cohost can broadcast mode switches, freeze/hide panic, or kicks
    const hostOnlyTypes = new Set(['mode_switch', 'freeze_toggle', 'kick_guest', 'announcement']);
    if (hostOnlyTypes.has(parsed?.type) && att.role !== 'host' && att.role !== 'cohost') {
      ws.send(JSON.stringify({ type: 'error', message: 'Host permission required' }));
      return;
    }

    this.broadcast({
      ...parsed,
      fromSessionId: att.sessionId,
      fromName: att.displayName,
      ts: Date.now(),
    });
  }

  async webSocketClose(ws: any): Promise<void> {
    try {
      ws.close(1000, 'Closed');
    } catch {
      // ignore
    }
    this.broadcast({ type: 'presence', count: this.state.getWebSockets().length });
  }

  async alarm(): Promise<void> {
    for (const ws of this.state.getWebSockets()) {
      try {
        ws.close(1000, 'Room closed after 2 hours of inactivity');
      } catch {
        // ignore
      }
    }
  }

  private broadcast(payload: unknown): void {
    const text = JSON.stringify(payload);
    for (const ws of this.state.getWebSockets()) {
      try {
        ws.send(text);
      } catch {
        // ignore closed sockets
      }
    }
  }
}
