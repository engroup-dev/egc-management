import { api, API_ENABLED } from "./apiClient";

// =====================================================================
// Live updates from the EGC API's Reverb server (Phase 5).
// =====================================================================
// Reverb speaks the Pusher protocol over a WebSocket. This is a small,
// dependency-free client for it (the same file runs in the Fields app,
// where pusher-js would need a native module): one shared connection,
// private channels authorised through POST /broadcasting/auth with the
// user's token, the server's pings answered, and reconnects with backoff.
//
// Only ids arrive in events; screens refetch through the API, which
// applies the same access rules as everywhere else.
// =====================================================================

const REVERB_URL = import.meta.env.VITE_REVERB_URL as string | undefined;
const REVERB_KEY = import.meta.env.VITE_REVERB_KEY as string | undefined;

/** Live updates come from the API's Reverb server (else Supabase Realtime). */
export const REALTIME_ENABLED = API_ENABLED && !!REVERB_URL && !!REVERB_KEY;

type Handler = (data: Record<string, unknown>) => void;

interface Subscription {
  handlers: Map<string, Set<Handler>>;
  subscribed: boolean;
  /** An authorisation request is in flight (don't send a second). */
  authorising: boolean;
}

const subscriptions = new Map<string, Subscription>();
let socket: WebSocket | null = null;
let socketId: string | null = null;
let retry = 0;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;

// The server pings every activity timeout; ping it ourselves after two
// minutes of silence so a dead connection is noticed and replaced.
const IDLE_MS = 120_000;

function send(event: string, data: unknown) {
  if (socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ event, data }));
  }
}

function resetIdle() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => send("pusher:ping", {}), IDLE_MS);
}

async function authorise(channel: string, sub: Subscription) {
  if (!socketId || sub.subscribed || sub.authorising) return;
  sub.authorising = true;
  const forSocket = socketId;
  try {
    const { auth } = await api.post<{ auth: string }>("/broadcasting/auth", {
      socket_id: forSocket,
      channel_name: channel,
    });
    // Unsubscribed or reconnected while the request was out: nothing to send.
    if (subscriptions.get(channel) !== sub || socketId !== forSocket) return;
    send("pusher:subscribe", { channel, auth });
    sub.subscribed = true;
  } catch (err) {
    console.warn(`realtime: not allowed on ${channel}`, err);
  } finally {
    sub.authorising = false;
  }
}

function connect() {
  if (!REALTIME_ENABLED || !REVERB_URL || socket) return;
  const url = `${REVERB_URL.replace(/\/$/, "")}/app/${REVERB_KEY}?protocol=7&client=js&version=8.4.0&flash=false`;
  const ws = new WebSocket(url);
  socket = ws;

  ws.onmessage = (message) => {
    resetIdle();
    let frame: { event?: string; channel?: string; data?: unknown };
    try {
      frame = JSON.parse(String(message.data));
    } catch {
      return;
    }
    const data = typeof frame.data === "string" ? safeParse(frame.data) : (frame.data as Record<string, unknown>) ?? {};

    switch (frame.event) {
      case "pusher:connection_established":
        retry = 0;
        socketId = String(data.socket_id ?? "");
        for (const [channel, sub] of subscriptions) {
          sub.subscribed = false;
          sub.authorising = false;
          void authorise(channel, sub);
        }
        return;
      case "pusher:ping":
        send("pusher:pong", {});
        return;
      case "pusher:pong":
      case "pusher_internal:subscription_succeeded":
        return;
      case "pusher:error":
        console.warn("realtime: server error", data);
        return;
    }

    if (!frame.channel || !frame.event) return;
    subscriptions.get(frame.channel)?.handlers.get(frame.event)?.forEach((handler) => {
      try {
        handler(data);
      } catch (err) {
        console.error("realtime: handler failed", err);
      }
    });
  };

  ws.onclose = () => {
    if (socket !== ws) return;
    socket = null;
    socketId = null;
    if (idleTimer) clearTimeout(idleTimer);
    if (subscriptions.size === 0) return;
    const delay = Math.min(30_000, 1000 * 2 ** retry++);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delay);
  };

  ws.onerror = () => ws.close();
}

function safeParse(text: string): Record<string, unknown> {
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
}

/**
 * Listens for `event` on a private channel (name without the "private-"
 * prefix, e.g. "notify.<userId>"). Returns the unsubscribe function.
 */
export function subscribePrivate(channel: string, event: string, handler: Handler): () => void {
  if (!REALTIME_ENABLED) return () => undefined;
  const name = `private-${channel}`;
  let sub = subscriptions.get(name);
  if (!sub) {
    sub = { handlers: new Map(), subscribed: false, authorising: false };
    subscriptions.set(name, sub);
  }
  if (!sub.handlers.has(event)) sub.handlers.set(event, new Set());
  sub.handlers.get(event)?.add(handler);

  if (socket?.readyState === WebSocket.OPEN && socketId) void authorise(name, sub);
  else connect();

  return () => {
    const current = subscriptions.get(name);
    if (!current) return;
    current.handlers.get(event)?.delete(handler);
    if (current.handlers.get(event)?.size === 0) current.handlers.delete(event);
    if (current.handlers.size > 0) return;
    subscriptions.delete(name);
    send("pusher:unsubscribe", { channel: name });
    if (subscriptions.size === 0) {
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = null;
      socket?.close();
      socket = null;
      socketId = null;
    }
  };
}
