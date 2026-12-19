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

// Lightweight 2D Stable Fluids velocity field for multiplayer ball physics
class ServerFluid {
  constructor(w = 40, h = 30, iter = 3) {
    this.w = w;
    this.h = h;
    this.iter = iter;
    this.size = (w + 2) * (h + 2);
    this.u = new Float32Array(this.size);
    this.v = new Float32Array(this.size);
    this.uPrev = new Float32Array(this.size);
    this.vPrev = new Float32Array(this.size);
  }

  clear() {
    this.u.fill(0);
    this.v.fill(0);
    this.uPrev.fill(0);
    this.vPrev.fill(0);
  }

  addSplat(nx, ny, fx, fy, radius = 3) {
    const cx = Math.max(1, Math.min(this.w, Math.round(nx * this.w)));
    const cy = Math.max(1, Math.min(this.h, Math.round(ny * this.h)));
    const r2 = radius * radius;
    const invSigma = 1 / Math.max(0.9, r2 * 0.5);
    const stride = this.w + 2;
    for (let dy = -radius; dy <= radius; ++dy) {
      const y = cy + dy;
      if (y < 1 || y > this.h) continue;
      for (let dx = -radius; dx <= radius; ++dx) {
        const x = cx + dx;
        if (x < 1 || x > this.w) continue;
        const d2 = dx * dx + dy * dy;
        if (d2 > r2) continue;
        const falloff = Math.exp(-d2 * invSigma);
        const idx = x + stride * y;
        this.u[idx] += fx * falloff;
        this.v[idx] += fy * falloff;
      }
    }
  }

  sampleVelocity(nx, ny) {
    const x = Math.max(1, Math.min(this.w, nx * this.w));
    const y = Math.max(1, Math.min(this.h, ny * this.h));
    const i0 = Math.floor(x);
    const j0 = Math.floor(y);
    const i1 = Math.min(this.w + 1, i0 + 1);
    const j1 = Math.min(this.h + 1, j0 + 1);
    const s1 = x - i0;
    const s0 = 1 - s1;
    const t1 = y - j0;
    const t0 = 1 - t1;
    const stride = this.w + 2;
    const i00 = i0 + stride * j0;
    const i01 = i0 + stride * j1;
    const i10 = i1 + stride * j0;
    const i11 = i1 + stride * j1;
    return {
      x: s0 * (t0 * this.u[i00] + t1 * this.u[i01]) + s1 * (t0 * this.u[i10] + t1 * this.u[i11]),
      y: s0 * (t0 * this.v[i00] + t1 * this.v[i01]) + s1 * (t0 * this.v[i10] + t1 * this.v[i11]),
    };
  }

  step(dt) {
    let tmp = this.uPrev; this.uPrev = this.u; this.u = tmp;
    this._diffuse(1, this.u, this.uPrev, 0.00005, dt);
    tmp = this.vPrev; this.vPrev = this.v; this.v = tmp;
    this._diffuse(2, this.v, this.vPrev, 0.00005, dt);
    this._project(this.u, this.v, this.uPrev, this.vPrev);
    tmp = this.uPrev; this.uPrev = this.u; this.u = tmp;
    tmp = this.vPrev; this.vPrev = this.v; this.v = tmp;
    this._advect(1, this.u, this.uPrev, this.uPrev, this.vPrev, dt);
    this._advect(2, this.v, this.vPrev, this.uPrev, this.vPrev, dt);
    this._project(this.u, this.v, this.uPrev, this.vPrev);
    for (let i = 0; i < this.size; ++i) {
      this.u[i] *= 0.985;
      this.v[i] *= 0.985;
    }
  }

  _diffuse(bnd, x, x0, diff, dt) {
    const a = dt * diff * this.w * this.h;
    const c = 1 + 4 * a;
    const stride = this.w + 2;
    for (let k = 0; k < this.iter; ++k) {
      for (let j = 1; j <= this.h; ++j) {
        let idx = 1 + stride * j;
        for (let i = 1; i <= this.w; ++i, ++idx) {
          x[idx] = (x0[idx] + a * (x[idx - 1] + x[idx + 1] + x[idx - stride] + x[idx + stride])) / c;
        }
      }
      this._setBnd(bnd, x);
    }
  }

  _advect(bnd, d, d0, u, v, dt) {
    const dt0x = dt * this.w;
    const dt0y = dt * this.h;
    const maxX = this.w + 0.5;
    const maxY = this.h + 0.5;
    const stride = this.w + 2;
    for (let j = 1; j <= this.h; ++j) {
      let idx = 1 + stride * j;
      for (let i = 1; i <= this.w; ++i, ++idx) {
        let x = Math.max(0.5, Math.min(maxX, i - dt0x * u[idx]));
        let y = Math.max(0.5, Math.min(maxY, j - dt0y * v[idx]));
        const i0 = Math.floor(x);
        const j0 = Math.floor(y);
        const s1 = x - i0;
        const t1 = y - j0;
        const r0 = stride * j0;
        const r1 = stride * (j0 + 1);
        d[idx] = (1 - s1) * ((1 - t1) * d0[i0 + r0] + t1 * d0[i0 + r1]) + s1 * ((1 - t1) * d0[i0 + 1 + r0] + t1 * d0[i0 + 1 + r1]);
      }
    }
    this._setBnd(bnd, d);
  }

  _project(u, v, p, div) {
    const stride = this.w + 2;
    const hx = 1 / this.w;
    const hy = 1 / this.h;
    for (let j = 1; j <= this.h; ++j) {
      let idx = 1 + stride * j;
      for (let i = 1; i <= this.w; ++i, ++idx) {
        div[idx] = -0.5 * (hx * (u[idx + 1] - u[idx - 1]) + hy * (v[idx + stride] - v[idx - stride]));
        p[idx] = 0;
      }
    }
    this._setBnd(0, div);
    this._setBnd(0, p);
    for (let k = 0; k < this.iter; ++k) {
      for (let j = 1; j <= this.h; ++j) {
        let idx = 1 + stride * j;
        for (let i = 1; i <= this.w; ++i, ++idx) {
          p[idx] = (div[idx] + p[idx - 1] + p[idx + 1] + p[idx - stride] + p[idx + stride]) * 0.25;
        }
      }
      this._setBnd(0, p);
    }
    for (let j = 1; j <= this.h; ++j) {
      let idx = 1 + stride * j;
      for (let i = 1; i <= this.w; ++i, ++idx) {
        u[idx] -= 0.5 * this.w * (p[idx + 1] - p[idx - 1]);
        v[idx] -= 0.5 * this.h * (p[idx + stride] - p[idx - stride]);
      }
    }
    this._setBnd(1, u);
    this._setBnd(2, v);
  }

  _setBnd(b, x) {
    const stride = this.w + 2;
    for (let i = 1; i <= this.w; ++i) {
      x[i] = b === 2 ? -x[i + stride] : x[i + stride];
      x[i + stride * (this.h + 1)] = b === 2 ? -x[i + stride * this.h] : x[i + stride * this.h];
    }
    for (let j = 1; j <= this.h; ++j) {
      x[stride * j] = b === 1 ? -x[1 + stride * j] : x[1 + stride * j];
      x[this.w + 1 + stride * j] = b === 1 ? -x[this.w + stride * j] : x[this.w + stride * j];
    }
    x[0] = 0.5 * (x[1] + x[stride]);
    x[this.w + 1] = 0.5 * (x[this.w] + x[this.w + 1 + stride]);
    x[stride * (this.h + 1)] = 0.5 * (x[1 + stride * (this.h + 1)] + x[stride * this.h]);
    x[this.w + 1 + stride * (this.h + 1)] = 0.5 * (x[this.w + stride * (this.h + 1)] + x[this.w + 1 + stride * this.h]);
  }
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
    this.fluid = new ServerFluid(40, 30, 3);
    this.actions = [0, 0, 0, 0];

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
    this.actions = [0, 0, 0, 0];
    this.fluid?.clear();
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
      action: 0,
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
        if (msg.action === 1 || msg.action === 2 || msg.action === 0) {
          player.action = msg.action;
        }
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
    this.actions = [0, 0, 0, 0];
    for (const p of this.players.values()) {
      humanBySlot.set(p.slot, p);
      this.actions[p.slot] = p.action || 0;
    }

    if (!this.paused) {
      // Inject player LMB push / RMB suck plasma jets + fluid step
      const jetSpots = [
        [this.paddles[0].x / WIDTH, 24 / HEIGHT, 0, 12],
        [this.paddles[1].x / WIDTH, 456 / HEIGHT, 0, -12],
        [24 / WIDTH, this.paddles[2].y / HEIGHT, 12, 0],
        [616 / WIDTH, this.paddles[3].y / HEIGHT, -12, 0],
      ];
      for (let s = 0; s < 4; ++s) {
        if (this.actions[s] === 1) {
          const [jx, jy, fx, fy] = jetSpots[s];
          this.fluid.addSplat(jx, jy, fx, fy, 3);
        } else if (this.actions[s] === 2) {
          const [jx, jy, fx, fy] = jetSpots[s];
          this.fluid.addSplat(jx, jy, -fx * 0.9, -fy * 0.9, 3);
        }
      }
      this.fluid.step(SNAPSHOT_INTERVAL_MS / 1000.0);

      // Apply fluid force to ball velocity
      const fv = this.fluid.sampleVelocity(this.ball.x / WIDTH, this.ball.y / HEIGHT);
      const dtSec = Math.min(0.08, delta);
      this.ball.vx += clamp(fv.x * 260, -450, 450) * dtSec;
      this.ball.vy += clamp(fv.y * 260, -450, 450) * dtSec;
      const spd = Math.hypot(this.ball.vx, this.ball.vy);
      if (spd > 280) {
        const s = 280 / spd;
        this.ball.vx *= s;
        this.ball.vy *= s;
      } else if (spd < BASE_SPEED && spd > 0.1) {
        const s = BASE_SPEED / spd;
        this.ball.vx *= s;
        this.ball.vy *= s;
      }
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
      actions: this.actions,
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
