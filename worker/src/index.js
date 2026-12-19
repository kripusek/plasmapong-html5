import { DurableObject } from "cloudflare:workers";

// Exact PlasmaPong 0.7-alpha constants
const WIDTH = 640;
const HEIGHT = 480;
const PHYSICS_RATE = 120;
const PHYSICS_STEP = Math.fround(1.0 / PHYSICS_RATE);
const BALL_START_X = Math.trunc(WIDTH / 2);
const BALL_START_Y = Math.trunc(HEIGHT / 2);
const PADDLE_LENGTH = 80;
const HALF_PADDLE = Math.trunc(PADDLE_LENGTH / 2); // 40
const MARGIN = 10;
const BASE_SPEED = 110;

const SLOT_NAMES = ["TOP", "BOTTOM", "LEFT", "RIGHT"];
const TOP = 0;
const BOTTOM = 1;
const LEFT = 2;
const RIGHT = 3;

const SNAPSHOT_INTERVAL_MS = 33; // ~30 Hz state broadcast
const AI_MAX_STEP_PER_TICK = 1; // fair, smooth AI tracking speed (120 px/s)

function sign(num) {
  return num >= 0 ? 1 : -1;
}

function clamp(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function sanitizeRoomCode(raw) {
  const cleaned = String(raw || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 8);
  return cleaned.length >= 2 ? cleaned : null;
}

function sanitizeName(raw) {
  const cleaned = String(raw || "")
    .replace(/[\r\n\t]/g, " ")
    .trim()
    .slice(0, 16);
  return cleaned || "Player";
}

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "*";
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };
}

function paddleBounds(slot) {
  if (slot === TOP || slot === BOTTOM) {
    return {
      min: MARGIN + HALF_PADDLE,
      max: WIDTH - MARGIN - HALF_PADDLE - 1,
    };
  }
  return {
    min: MARGIN + HALF_PADDLE,
    max: HEIGHT - MARGIN - HALF_PADDLE - 1,
  };
}

export class GameRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.players = new Map(); // WebSocket -> { id, name, slot, ready, targetPos }
    this.hostId = null;
    this.phase = "lobby"; // "lobby" | "playing" | "gameover"
    this.paused = false;
    this.bounces = 0;
    this.missedBy = null; // 0..3 or null
    this.lastTickMs = 0;
    this.accumulator = 0;
    this.tickTimer = null;

    this._resetEntities();
  }

  _resetEntities() {
    this.ball = {
      x: BALL_START_X,
      y: BALL_START_Y,
      prevX: BALL_START_X,
      prevY: BALL_START_Y,
      vx: BASE_SPEED,
      vy: BASE_SPEED,
      fx: 0,
      fy: 0,
    };
    this.paddles = [
      { x: BALL_START_X, y: MARGIN }, // TOP
      { x: BALL_START_X, y: HEIGHT - MARGIN - 1 }, // BOTTOM
      { x: MARGIN, y: BALL_START_Y }, // LEFT
      { x: WIDTH - MARGIN - 1, y: BALL_START_Y }, // RIGHT
    ];
    this.bounces = 0;
    this.missedBy = null;
    this.paused = false;
    this.accumulator = 0;
  }

  async fetch(request) {
    const upgrade = request.headers.get("Upgrade");
    if (!upgrade || upgrade.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    const url = new URL(request.url);
    const name = sanitizeName(url.searchParams.get("name"));

    const freeSlot = this._findFreeSlot();
    if (freeSlot === -1) {
      server.accept();
      server.send(JSON.stringify({ type: "error", message: "Room is full (4/4)." }));
      server.close(1008, "Room full");
      return new Response(null, { status: 101, webSocket: client });
    }

    const id = crypto.randomUUID();
    const player = {
      id,
      name,
      slot: freeSlot,
      ready: false,
      targetPos: freeSlot === TOP || freeSlot === BOTTOM ? BALL_START_X : BALL_START_Y,
    };

    server.accept();
    this.players.set(server, player);
    if (!this.hostId) {
      this.hostId = id;
    }

    server.addEventListener("message", (event) => {
      this._handleMessage(server, event.data);
    });

    const onDisconnect = () => {
      this._handleDisconnect(server);
    };
    server.addEventListener("close", onDisconnect);
    server.addEventListener("error", onDisconnect);

    this._send(server, {
      type: "welcome",
      id: player.id,
      slot: player.slot,
      isHost: this.hostId === player.id,
    });

    this._broadcastLobby();

    return new Response(null, { status: 101, webSocket: client });
  }

  _findFreeSlot() {
    const taken = new Set();
    for (const p of this.players.values()) {
      taken.add(p.slot);
    }
    for (let s = 0; s < 4; ++s) {
      if (!taken.has(s)) return s;
    }
    return -1;
  }

  _isSlotTaken(slot, excludeId = null) {
    for (const p of this.players.values()) {
      if (p.slot === slot && p.id !== excludeId) return true;
    }
    return false;
  }

  _handleDisconnect(ws) {
    const player = this.players.get(ws);
    if (!player) return;

    this.players.delete(ws);

    if (this.hostId === player.id) {
      const next = this.players.values().next().value;
      this.hostId = next ? next.id : null;
    }

    if (this.players.size === 0) {
      this._stopLoop();
      this.phase = "lobby";
      this._resetEntities();
      return;
    }

    this._broadcastLobby();
  }

  _handleMessage(ws, raw) {
    const player = this.players.get(ws);
    if (!player) return;

    let msg;
    try {
      msg = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw));
    } catch {
      return;
    }

    if (!msg || typeof msg.type !== "string") return;

    switch (msg.type) {
      case "setName": {
        player.name = sanitizeName(msg.name);
        this._broadcastLobby();
        break;
      }

      case "setSlot": {
        if (this.phase !== "lobby") return;
        const slot = Number(msg.slot);
        if (!Number.isInteger(slot) || slot < 0 || slot > 3) return;
        if (this._isSlotTaken(slot, player.id)) return;
        player.slot = slot;
        const bounds = paddleBounds(slot);
        player.targetPos = clamp(
          slot === TOP || slot === BOTTOM ? BALL_START_X : BALL_START_Y,
          bounds.min,
          bounds.max
        );
        this._broadcastLobby();
        break;
      }

      case "setReady": {
        if (this.phase !== "lobby") return;
        player.ready = Boolean(msg.ready);
        this._broadcastLobby();
        break;
      }

      case "start": {
        if (player.id !== this.hostId) return;
        if (this.phase === "playing") return;
        this._startMatch();
        break;
      }

      case "returnToLobby": {
        if (player.id !== this.hostId) return;
        this._stopLoop();
        this.phase = "lobby";
        this._resetEntities();
        for (const p of this.players.values()) {
          p.ready = false;
        }
        this._broadcastLobby();
        break;
      }

      case "pause": {
        if (this.phase !== "playing") return;
        this.paused = !this.paused;
        this._broadcastState();
        break;
      }

      case "input": {
        const val = Number(msg.pos);
        if (!Number.isFinite(val)) return;
        const bounds = paddleBounds(player.slot);
        player.targetPos = clamp(Math.trunc(val), bounds.min, bounds.max);
        break;
      }

      case "ping": {
        this._send(ws, { type: "pong", t: msg.t });
        break;
      }
    }
  }

  _startMatch() {
    this._resetEntities();
    // Randomize initial diagonal slightly while keeping exact magnitude 100
    const dirX = Math.random() < 0.5 ? 1 : -1;
    const dirY = Math.random() < 0.5 ? 1 : -1;
    this.ball.vx = dirX * BASE_SPEED;
    this.ball.vy = dirY * BASE_SPEED;

    this.phase = "playing";
    this.lastTickMs = Date.now();
    this._broadcastLobby();
    this._startLoop();
  }

  _startLoop() {
    this._stopLoop();
    this.tickTimer = setInterval(() => {
      this._tick();
    }, SNAPSHOT_INTERVAL_MS);
  }

  _stopLoop() {
    if (this.tickTimer !== null) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  _moveBallAxis(posKey, fracKey, velKey) {
    const speed = this.ball[velKey];
    this.ball[fracKey] += sign(speed) * (Math.abs(speed) % PHYSICS_RATE);

    if (this.ball[fracKey] < 0) {
      this.ball[fracKey] += PHYSICS_RATE;
      this.ball[posKey] -= 1;
    } else if (this.ball[fracKey] >= PHYSICS_RATE) {
      this.ball[fracKey] -= PHYSICS_RATE;
      this.ball[posKey] += 1;
    }

    this.ball[posKey] += Math.trunc(speed / PHYSICS_RATE);
  }

  _updatePaddles(humanBySlot) {
    for (let slot = 0; slot < 4; ++slot) {
      const bounds = paddleBounds(slot);
      const isHoriz = slot === TOP || slot === BOTTOM;
      const human = humanBySlot.get(slot);

      if (human) {
        const nextPos = clamp(human.targetPos, bounds.min, bounds.max);
        if (isHoriz) {
          this.paddles[slot].x = nextPos;
        } else {
          this.paddles[slot].y = nextPos;
        }
      } else {
        // Simple AI for empty paddles
        const current = isHoriz ? this.paddles[slot].x : this.paddles[slot].y;
        const target = clamp(isHoriz ? this.ball.x : this.ball.y, bounds.min, bounds.max);
        const diff = target - current;
        const step = clamp(diff, -AI_MAX_STEP_PER_TICK, AI_MAX_STEP_PER_TICK);
        const nextPos = clamp(current + step, bounds.min, bounds.max);
        if (isHoriz) {
          this.paddles[slot].x = nextPos;
        } else {
          this.paddles[slot].y = nextPos;
        }
      }
    }
  }

  _doBouncePaddle(paddleBounce, paddleOther, extent, bounceAxis, prevAxis, velBounce, otherAxis, velOther) {
    const overage = paddleBounce - this.ball[bounceAxis];
    const prevDiff = paddleBounce - this.ball[prevAxis];

    if (sign(overage) !== sign(prevDiff)) {
      const hitPos =
        this.ball[otherAxis] - Math.trunc((overage * this.ball[velOther]) / this.ball[velBounce]);
      if (hitPos > paddleOther - extent && hitPos <= paddleOther + extent) {
        const relative = hitPos - paddleOther;
        this.ball[bounceAxis] = this.ball[bounceAxis] + 2 * overage - sign(prevDiff);
        this.ball[velBounce] = -this.ball[velBounce];
        this.ball[velOther] = Math.trunc((relative * BASE_SPEED) / extent);
        this.bounces += 1;
      }
    }
  }

  _bouncePaddles() {
    for (let i = 0; i < 4; ++i) {
      const p = this.paddles[i];
      if (i === TOP || i === BOTTOM) {
        this._doBouncePaddle(p.y, p.x, HALF_PADDLE, "y", "prevY", "vy", "x", "vx");
      } else {
        this._doBouncePaddle(p.x, p.y, HALF_PADDLE, "x", "prevX", "vx", "y", "vy");
      }
    }
  }

  _tick() {
    if (this.phase !== "playing") {
      this._stopLoop();
      return;
    }

    const now = Date.now();
    const delta = (now - this.lastTickMs) / 1000.0;
    this.lastTickMs = now;

    if (!this.paused) {
      this.accumulator += delta;
    }
    if (this.accumulator > 1.0) {
      this.accumulator = 1.0;
    }

    const humanBySlot = new Map();
    for (const p of this.players.values()) {
      humanBySlot.set(p.slot, p);
    }

    while (this.accumulator >= PHYSICS_STEP) {
      this.ball.prevX = this.ball.x;
      this.ball.prevY = this.ball.y;

      this._moveBallAxis("x", "fx", "vx");
      this._moveBallAxis("y", "fy", "vy");
      this._updatePaddles(humanBySlot);
      this._bouncePaddles();

      if (this.ball.y < 0) {
        this._endMatch(TOP);
        break;
      } else if (this.ball.y >= HEIGHT) {
        this._endMatch(BOTTOM);
        break;
      } else if (this.ball.x < 0) {
        this._endMatch(LEFT);
        break;
      } else if (this.ball.x >= WIDTH) {
        this._endMatch(RIGHT);
        break;
      }

      this.accumulator -= PHYSICS_STEP;
    }

    this._broadcastState();
  }

  _endMatch(missedSlot) {
    this.phase = "gameover";
    this.missedBy = missedSlot;
    this._stopLoop();
    this._broadcastLobby();
  }

  _lobbySnapshot() {
    const slots = [null, null, null, null];
    for (const p of this.players.values()) {
      slots[p.slot] = {
        id: p.id,
        name: p.name,
        slot: p.slot,
        slotName: SLOT_NAMES[p.slot],
        ready: p.ready,
        isHost: p.id === this.hostId,
      };
    }
    return {
      type: "lobby",
      phase: this.phase,
      paused: this.paused,
      hostId: this.hostId,
      bounces: this.bounces,
      missedBy: this.missedBy,
      paddleLength: PADDLE_LENGTH,
      slots,
    };
  }

  _broadcastLobby() {
    this._broadcast(this._lobbySnapshot());
  }

  _broadcastState() {
    this._broadcast({
      type: "state",
      phase: this.phase,
      paused: this.paused,
      bounces: this.bounces,
      missedBy: this.missedBy,
      ball: { x: this.ball.x, y: this.ball.y },
      paddles: [
        this.paddles[0].x,
        this.paddles[1].x,
        this.paddles[2].y,
        this.paddles[3].y,
      ],
    });
  }

  _send(ws, payload) {
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // Socket likely closed
    }
  }

  _broadcast(payload) {
    const text = JSON.stringify(payload);
    for (const ws of this.players.keys()) {
      try {
        ws.send(text);
      } catch {
        // Ignore broken sockets; close handler will clean up
      }
    }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const headers = corsHeaders(request);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }

    if (url.pathname === "/health") {
      return Response.json({ ok: true, service: "plasmapong-multiplayer" }, { headers });
    }

    const wsMatch = url.pathname.match(/^\/ws\/([A-Za-z0-9_-]+)$/);
    if (wsMatch) {
      const roomCode = sanitizeRoomCode(wsMatch[1]);
      if (!roomCode) {
        return Response.json({ error: "Invalid room code" }, { status: 400, headers });
      }
      const stub = env.GAME_ROOM.getByName(roomCode);
      return stub.fetch(request);
    }

    return Response.json(
      {
        service: "plasmapong-multiplayer",
        endpoints: {
          health: "/health",
          websocket: "/ws/<ROOM_CODE>",
        },
      },
      { status: 200, headers }
    );
  },
};
