// WebSocket client for Cloudflare Workers + Durable Objects multiplayer rooms

export const SLOT_NAMES = ["TOP", "BOTTOM", "LEFT", "RIGHT"];

export function generateRoomCode(length = 4) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let code = "";
  for (let i = 0; i < length; ++i) {
    code += chars[bytes[i] % chars.length];
  }
  return code;
}

export function normalizeServerUrl(raw) {
  const trimmed = String(raw || "").trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  if (trimmed.startsWith("http://")) return "ws://" + trimmed.slice(7);
  if (trimmed.startsWith("https://")) return "wss://" + trimmed.slice(8);
  if (trimmed.startsWith("ws://") || trimmed.startsWith("wss://")) return trimmed;
  return "wss://" + trimmed;
}

export function getDefaultServerUrl() {
  try {
    const saved = localStorage.getItem("plasmapong_server_url");
    if (saved) return saved;
  } catch {
    // ignore storage errors
  }
  if (location.hostname === "localhost" || location.hostname === "127.0.0.1") {
    return "ws://localhost:8787";
  }
  return "wss://ppong-ws.kripusek.top";
}

export class MultiplayerClient {
  constructor(callbacks) {
    this.callbacks = callbacks;
    this.ws = null;
    this.roomCode = null;
    this.myId = null;
    this.mySlot = null;
    this.isHost = false;
    this.lastInputSent = 0;
    this.lastSentPos = null;
    this.lastSentAction = 0;
    this.pendingPos = null;
    this.pendingAction = 0;
    this.flushTimer = null;
  }

  connect(serverUrl, roomCode, name) {
    this.disconnect();

    const base = normalizeServerUrl(serverUrl);
    if (!base) {
      this.callbacks.onError("Enter Worker WebSocket URL (e.g. ws://localhost:8787 or wss://...workers.dev).");
      return;
    }

    const cleanRoom = String(roomCode || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
    if (cleanRoom.length < 2) {
      this.callbacks.onError("Room code must be 2–8 letters/numbers.");
      return;
    }

    try {
      localStorage.setItem("plasmapong_server_url", base);
      localStorage.setItem("plasmapong_nickname", name || "Player");
    } catch {
      // ignore storage errors
    }

    this.roomCode = cleanRoom;
    const wsUrl = `${base}/ws/${encodeURIComponent(cleanRoom)}?name=${encodeURIComponent(name || "Player")}`;

    let ws;
    try {
      ws = new WebSocket(wsUrl);
    } catch (err) {
      this.callbacks.onError(`Invalid server URL: ${err.message}`);
      return;
    }

    this.ws = ws;

    ws.addEventListener("open", () => {
      this.callbacks.onOpen?.(cleanRoom);
    });

    ws.addEventListener("message", (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      if (msg.type === "welcome") {
        this.myId = msg.id;
        this.mySlot = msg.slot;
        this.isHost = Boolean(msg.isHost);
        this.callbacks.onWelcome?.(msg);
      } else if (msg.type === "lobby") {
        this.isHost = msg.hostId === this.myId;
        const me = msg.slots.find((s) => s && s.id === this.myId);
        if (me) {
          this.mySlot = me.slot;
        }
        this.callbacks.onLobby?.(msg);
      } else if (msg.type === "state") {
        this.callbacks.onState?.(msg);
      } else if (msg.type === "error") {
        this.callbacks.onError?.(msg.message || "Server error.");
      }
    });

    ws.addEventListener("close", (event) => {
      if (this.ws === ws) {
        this.ws = null;
        this.callbacks.onClose?.(event);
      }
    });

    ws.addEventListener("error", () => {
      this.callbacks.onError?.("Could not connect to multiplayer server.");
    });
  }

  disconnect() {
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    this.pendingPos = null;
    this.pendingAction = 0;
    this.lastSentPos = null;
    this.lastSentAction = 0;
    if (this.ws) {
      const old = this.ws;
      this.ws = null;
      try {
        old.close(1000, "Client left");
      } catch {
        // ignore
      }
    }
    this.roomCode = null;
    this.myId = null;
    this.mySlot = null;
    this.isHost = false;
  }

  send(payload) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  sendInput(pos, action = 0) {
    const cleanPos = Math.trunc(pos);
    const cleanAction = action === 1 || action === 2 ? action : 0;
    if (cleanPos === this.lastSentPos && cleanAction === this.lastSentAction && this.pendingPos === null) return;

    const now = performance.now();
    const elapsed = now - this.lastInputSent;
    if (elapsed >= 16 || cleanAction !== this.lastSentAction) {
      this._emitInput(cleanPos, cleanAction, now);
    } else {
      // Always schedule a trailing flush so the final stopped position is never dropped
      this.pendingPos = cleanPos;
      this.pendingAction = cleanAction;
      if (this.flushTimer === null) {
        this.flushTimer = setTimeout(() => {
          this.flushTimer = null;
          if (this.pendingPos !== null) {
            const p = this.pendingPos;
            const a = this.pendingAction;
            this.pendingPos = null;
            this._emitInput(p, a, performance.now());
          }
        }, Math.max(4, 16 - elapsed));
      }
    }
  }

  _emitInput(pos, action, now) {
    this.lastInputSent = now;
    this.lastSentPos = pos;
    this.lastSentAction = action;
    this.send({ type: "input", pos, action });
  }

  setSlot(slot) {
    this.send({ type: "setSlot", slot });
  }

  setReady(ready) {
    this.send({ type: "setReady", ready });
  }

  startGame() {
    this.send({ type: "start" });
  }

  togglePause() {
    this.send({ type: "pause" });
  }

  returnToLobby() {
    this.send({ type: "returnToLobby" });
  }
}
