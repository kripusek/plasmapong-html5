// Port of Source/PlasmaPong.cpp (PlasmaPong v0.7-alpha / TITLE "PlasmaPong v0.5")
// Plus optional 4-player online multiplayer lobby backed by Cloudflare Workers + Durable Objects

import { PixelBuffer } from "./buffer.js";
import { Human } from "./control.js";
import { HorizPaddle, VertPaddle } from "./paddle.js";
import { Ball } from "./ball.js";
import { sign } from "./misc.js";
import { PlasmaFluid } from "./plasma.js";
import {
  MultiplayerClient,
  SLOT_NAMES,
  generateRoomCode,
  getDefaultServerUrl,
} from "./multiplayer.js";

// Neon plasma color palettes (cycles on every paddle bounce)
const PLASMA_PALETTES = [
  { ball: [1.9, 1.3, 0.25], paddle: [0.15, 1.4, 0.55], jet: [0.2, 1.1, 2.2] },
  { ball: [0.35, 1.7, 2.0], paddle: [1.4, 0.2, 1.6], jet: [1.8, 0.3, 0.9] },
  { ball: [2.0, 0.45, 0.25], paddle: [0.2, 1.6, 1.2], jet: [0.4, 0.5, 2.2] },
  { ball: [1.2, 0.35, 2.1], paddle: [1.6, 1.5, 0.2], jet: [0.2, 1.9, 1.1] },
];

class PlasmaPong {
  static WIDTH = 640;
  static HEIGHT = 480;
  static NUM_BALLS = 1;
  static PHYSICS_RATE = 120; // physics updates / second
  static PHYSICS_STEP = Math.fround(1.0 / 120); // matches 1.0f / PHYSICS_RATE

  static BALL_START_X = Math.trunc(PlasmaPong.WIDTH / 2);
  static BALL_START_Y = Math.trunc(PlasmaPong.HEIGHT / 2);
  static BALL_RADIUS = 1;

  static TITLE = "PlasmaPong v0.5";

  static NUM_CONTROLS = 4;
  static NUM_PADDLES = 4;
  static PADDLE_LENGTH = 40;
  static MARGIN = 10;

  static TOP = 0;
  static BOTTOM = 1;
  static LEFT = 2;
  static RIGHT = 3;

  constructor(ui) {
    this.ui = ui;
    this.canvas = ui.canvas;
    this.ctx = this.canvas.getContext("2d", { alpha: false });
    this.pixels = new PixelBuffer(PlasmaPong.WIDTH, PlasmaPong.HEIGHT, 0x000000);

    // Offscreen overlay canvas for compositing crisp pixels over smooth Navier-Stokes plasma
    this.overlayCanvas = document.createElement("canvas");
    this.overlayCanvas.width = PlasmaPong.WIDTH;
    this.overlayCanvas.height = PlasmaPong.HEIGHT;
    this.overlayCtx = this.overlayCanvas.getContext("2d");

    // Real-time 2D Navier-Stokes plasma simulation (toggleable)
    this.plasma = new PlasmaFluid(96, 72, 6);
    this.plasmaEnabled = true;
    this.paletteIdx = 0;
    this.prevPaddlePos = [320, 320, 240, 240];
    this.prevMpBall = null;
    this.prevMpBounces = 0;
    this.fluidForceFrac = { x: 0, y: 0 };

    // "menu" | "solo" | "mp-connect" | "lobby" | "mp-playing"
    this.mode = "menu";
    this.rafId = null;

    this.mouse = {
      x: PlasmaPong.BALL_START_X,
      y: PlasmaPong.BALL_START_Y,
      buttons: { left: false, middle: false, right: false },
    };

    // Multiplayer state
    this.mpLobby = null;
    this.mpState = null;
    this.myReady = false;
    this.mp = new MultiplayerClient({
      onOpen: (roomCode) => this._onMpOpen(roomCode),
      onWelcome: () => {},
      onLobby: (lobby) => this._onMpLobby(lobby),
      onState: (state) => this._onMpState(state),
      onError: (msg) => this._showMpError(msg),
      onClose: () => this._onMpClose(),
    });

    this._initSoloState();
    this._bindEvents();
    this._initFromUrlAndStorage();
    this._renderSoloFrame();
  }

  _initFromUrlAndStorage() {
    try {
      const savedName = localStorage.getItem("plasmapong_nickname");
      if (savedName) this.ui.inputName.value = savedName;
    } catch {
      // ignore
    }
    this.ui.inputServer.value = getDefaultServerUrl();

    const params = new URLSearchParams(location.search);
    const roomParam = params.get("room");
    if (roomParam) {
      this.ui.inputRoom.value = roomParam.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
      this._showMode("mp-connect");
    } else {
      this._showMode("menu");
    }
  }

  _showMode(mode) {
    this.mode = mode;

    this.ui.menuPanel.classList.toggle("hidden", mode !== "menu");
    this.ui.mpConnectPanel.classList.toggle("hidden", mode !== "mp-connect");
    this.ui.lobbyPanel.classList.toggle("hidden", mode !== "lobby");
    this.ui.mpHud.classList.toggle("hidden", mode !== "mp-playing");
    this.canvas.classList.toggle("playing", mode === "solo" || mode === "mp-playing");

    if (mode !== "mp-connect") {
      this._clearMpError();
    }
    if (mode === "menu" || mode === "mp-connect" || mode === "lobby") {
      this.ui.overlay.classList.add("hidden");
      this.ui.overlayActions.classList.add("hidden");
    }
  }

  _showMpError(msg) {
    this.ui.mpError.textContent = msg;
    this.ui.mpError.classList.remove("hidden");
    if (this.mode === "lobby" || this.mode === "mp-playing") {
      this.ui.lobbyStatus.textContent = msg;
    }
  }

  _clearMpError() {
    this.ui.mpError.textContent = "";
    this.ui.mpError.classList.add("hidden");
  }

  // -------------------- SOLO (1:1 ORIGINAL) --------------------

  _initSoloState() {
    this.quit = false;
    this.paused = false;
    this.frames = 0;
    this.seconds = 0.0;
    this.accumulator = 0.0;
    this.lastTime = null;
    this.baseSpeed = 100;
    this.paletteIdx = 0;
    this.fluidForceFrac = { x: 0, y: 0 };
    this.prevPaddlePos = [PlasmaPong.BALL_START_X, PlasmaPong.BALL_START_X, PlasmaPong.BALL_START_Y, PlasmaPong.BALL_START_Y];
    this.plasma.clear();

    this.mouse.x = PlasmaPong.BALL_START_X;
    this.mouse.y = PlasmaPong.BALL_START_Y;

    this.drawObjects = [];
    this.balls = [];
    this.controls = [];
    this.paddles = [];

    for (let i = 0; i < PlasmaPong.NUM_BALLS; ++i) {
      const ball = new Ball(
        PlasmaPong.BALL_RADIUS,
        { x: PlasmaPong.BALL_START_X, y: PlasmaPong.BALL_START_Y },
        { x: this.baseSpeed, y: this.baseSpeed },
        PlasmaPong.PHYSICS_RATE
      );
      this.balls.push(ball);
      this.drawObjects.push(ball);
    }

    const halfLen = Math.trunc(PlasmaPong.PADDLE_LENGTH / 2);
    const widthMax = PlasmaPong.WIDTH - 1;
    const heightMax = PlasmaPong.HEIGHT - 1;

    this.controls[PlasmaPong.TOP] = new Human(
      this.mouse,
      "x",
      { min: 0, max: widthMax },
      { min: PlasmaPong.MARGIN + halfLen, max: PlasmaPong.WIDTH - PlasmaPong.MARGIN - halfLen - 1 },
      true
    );
    this.controls[PlasmaPong.BOTTOM] = new Human(
      this.mouse,
      "x",
      { min: 0, max: widthMax },
      { min: PlasmaPong.MARGIN + halfLen, max: PlasmaPong.WIDTH - PlasmaPong.MARGIN - halfLen - 1 },
      false
    );
    this.controls[PlasmaPong.LEFT] = new Human(
      this.mouse,
      "y",
      { min: 0, max: heightMax },
      { min: PlasmaPong.MARGIN + halfLen, max: PlasmaPong.HEIGHT - PlasmaPong.MARGIN - halfLen - 1 },
      true
    );
    this.controls[PlasmaPong.RIGHT] = new Human(
      this.mouse,
      "y",
      { min: 0, max: heightMax },
      { min: PlasmaPong.MARGIN + halfLen, max: PlasmaPong.HEIGHT - PlasmaPong.MARGIN - halfLen - 1 },
      false
    );

    this.paddles[PlasmaPong.TOP] = new HorizPaddle(
      { x: this.mouse.x, y: PlasmaPong.MARGIN },
      PlasmaPong.PADDLE_LENGTH,
      this.controls[PlasmaPong.TOP]
    );
    this.paddles[PlasmaPong.BOTTOM] = new HorizPaddle(
      { x: this.mouse.x, y: PlasmaPong.HEIGHT - PlasmaPong.MARGIN - 1 },
      PlasmaPong.PADDLE_LENGTH,
      this.controls[PlasmaPong.BOTTOM]
    );
    this.paddles[PlasmaPong.LEFT] = new VertPaddle(
      { x: PlasmaPong.MARGIN, y: this.mouse.y },
      PlasmaPong.PADDLE_LENGTH,
      this.controls[PlasmaPong.LEFT]
    );
    this.paddles[PlasmaPong.RIGHT] = new VertPaddle(
      { x: PlasmaPong.WIDTH - PlasmaPong.MARGIN - 1, y: this.mouse.y },
      PlasmaPong.PADDLE_LENGTH,
      this.controls[PlasmaPong.RIGHT]
    );

    for (let i = 0; i < PlasmaPong.NUM_PADDLES; ++i) {
      this.drawObjects.push(this.paddles[i]);
    }
  }

  startSolo() {
    this.mp.disconnect();
    this._stopRaf();
    this._initSoloState();
    this._showMode("solo");
    this._updateOverlay();
    this._renderSoloFrame();
    this.lastTime = null;
    this.rafId = requestAnimationFrame(this._soloLoop);
  }

  _stopRaf() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  _bouncePaddles(ball) {
    const pos = ball.pos();
    const prev = ball.previous();
    const speed = ball.speed();

    for (let i = 0; i < PlasmaPong.NUM_PADDLES; ++i) {
      const paddlePos = this.paddles[i].pos();
      const extent = Math.trunc(this.paddles[i].length() / 2);

      if (i === PlasmaPong.TOP || i === PlasmaPong.BOTTOM) {
        this._doBouncePaddle(paddlePos.y, paddlePos.x, extent, pos, prev, speed, "y", "x");
      } else {
        this._doBouncePaddle(paddlePos.x, paddlePos.y, extent, pos, prev, speed, "x", "y");
      }
    }
  }

  _doBouncePaddle(paddleBounce, paddleOther, extent, pos, prev, speed, bounceAxis, otherAxis) {
    const overage = paddleBounce - pos[bounceAxis];
    const prevDiff = paddleBounce - prev[bounceAxis];

    if (sign(overage) !== sign(prevDiff)) {
      const hitPos = pos[otherAxis] - Math.trunc((overage * speed[otherAxis]) / speed[bounceAxis]);
      if (hitPos > paddleOther - extent && hitPos <= paddleOther + extent) {
        const relative = hitPos - paddleOther;
        pos[bounceAxis] = pos[bounceAxis] + 2 * overage - sign(prevDiff);
        speed[bounceAxis] = -speed[bounceAxis];
        speed[otherAxis] = Math.trunc((relative * this.baseSpeed) / extent);

        if (this.plasmaEnabled) {
          this.paletteIdx = (this.paletteIdx + 1) % PLASMA_PALETTES.length;
          const pal = PLASMA_PALETTES[this.paletteIdx];
          this.plasma.addSplat(
            pos.x / PlasmaPong.WIDTH,
            pos.y / PlasmaPong.HEIGHT,
            speed.x * 0.08,
            speed.y * 0.08,
            pal.ball[0] * 1.4,
            pal.ball[1] * 1.4,
            pal.ball[2] * 1.4,
            4
          );
        }
      }
    }
  }

  _injectPlasmaFromState(ballPos, ballVel, paddlePositions, dt) {
    const pal = PLASMA_PALETTES[this.paletteIdx];

    // Ball glowing wake
    this.plasma.addSplat(
      ballPos.x / PlasmaPong.WIDTH,
      ballPos.y / PlasmaPong.HEIGHT,
      ballVel.x * 0.035,
      ballVel.y * 0.035,
      pal.ball[0] * 0.55,
      pal.ball[1] * 0.55,
      pal.ball[2] * 0.55,
      2
    );

    // Paddles motion wisps & LMB push / RMB suck plasma jets
    const push = this.mouse.buttons.left ? 1 : 0;
    const suck = this.mouse.buttons.right ? -1 : 0;
    const jetDir = push + suck; // +1 push, -1 suck, 0 idle

    for (let i = 0; i < 4; ++i) {
      const isHoriz = i === 0 || i === 1;
      const cur = paddlePositions[i];
      const delta = cur - this.prevPaddlePos[i];
      this.prevPaddlePos[i] = cur;

      const nx = isHoriz
        ? cur / PlasmaPong.WIDTH
        : (i === 2 ? PlasmaPong.MARGIN : PlasmaPong.WIDTH - PlasmaPong.MARGIN - 1) / PlasmaPong.WIDTH;
      const ny = isHoriz
        ? (i === 0 ? PlasmaPong.MARGIN : PlasmaPong.HEIGHT - PlasmaPong.MARGIN - 1) / PlasmaPong.HEIGHT
        : cur / PlasmaPong.HEIGHT;

      if (Math.abs(delta) > 0.5) {
        const fx = isHoriz ? Math.max(-18, Math.min(18, delta * 0.8)) : 0;
        const fy = isHoriz ? 0 : Math.max(-18, Math.min(18, delta * 0.8));
        this.plasma.addSplat(nx, ny, fx, fy, pal.paddle[0] * 0.45, pal.paddle[1] * 0.45, pal.paddle[2] * 0.45, 2);
      }

      if (jetDir !== 0 && (this.mode === "solo" || i === this.mp.mySlot)) {
        const jStrength = 22 * jetDir;
        let fx = 0;
        let fy = 0;
        if (i === 0) fy = jStrength;
        if (i === 1) fy = -jStrength;
        if (i === 2) fx = jStrength;
        if (i === 3) fx = -jStrength;
        const jc = jetDir > 0 ? pal.jet : pal.paddle;
        this.plasma.addSplat(nx, ny, fx, fy, jc[0] * 0.75, jc[1] * 0.75, jc[2] * 0.75, 3);
      }
    }

    this.plasma.step(dt);
  }

  _stepSoloSimulation(delta) {
    if (!this.paused) {
      this.accumulator += delta;
    }
    if (this.accumulator > 1.0) {
      this.accumulator = 1.0;
    }

    while (this.accumulator >= PlasmaPong.PHYSICS_STEP) {
      for (let i = 0; i < this.drawObjects.length; ++i) {
        this.drawObjects[i].update();
      }
      for (let i = 0; i < PlasmaPong.NUM_BALLS; ++i) {
        const ball = this.balls[i];
        const pos = ball.pos();
        const speed = ball.speed();

        // In Plasma mode, Navier-Stokes velocity subtly bends/pushes the ball
        if (this.plasmaEnabled) {
          const fv = this.plasma.sampleVelocity(pos.x / PlasmaPong.WIDTH, pos.y / PlasmaPong.HEIGHT);
          this.fluidForceFrac.x += fv.x * 0.35;
          this.fluidForceFrac.y += fv.y * 0.35;
          const dx = Math.trunc(this.fluidForceFrac.x);
          const dy = Math.trunc(this.fluidForceFrac.y);
          if (dx !== 0) {
            this.fluidForceFrac.x -= dx;
            speed.x = Math.max(-280, Math.min(280, speed.x + dx));
            if (Math.abs(speed.x) < 35) speed.x = sign(speed.x) * 35;
          }
          if (dy !== 0) {
            this.fluidForceFrac.y -= dy;
            speed.y = Math.max(-280, Math.min(280, speed.y + dy));
            if (Math.abs(speed.y) < 35) speed.y = sign(speed.y) * 35;
          }
        }

        this._bouncePaddles(ball);
        if (pos.x < 0 || pos.x >= PlasmaPong.WIDTH || pos.y < 0 || pos.y >= PlasmaPong.HEIGHT) {
          this.quit = true;
        }
      }
      this.accumulator -= PlasmaPong.PHYSICS_STEP;
    }

    if (this.plasmaEnabled && !this.paused && this.balls[0]) {
      const b = this.balls[0];
      const padPos = [
        this.paddles[0].pos().x,
        this.paddles[1].pos().x,
        this.paddles[2].pos().y,
        this.paddles[3].pos().y,
      ];
      this._injectPlasmaFromState(b.pos(), b.speed(), padPos, delta);
    }
  }

  _renderSoloFrame() {
    if (this.plasmaEnabled) {
      this.plasma.render(this.ctx, PlasmaPong.WIDTH, PlasmaPong.HEIGHT);
      this.pixels.clearTransparent();
      for (let i = 0; i < this.drawObjects.length; ++i) {
        this.drawObjects[i].draw(this.pixels);
      }
      this.pixels.outputOverlay(this.ctx, this.overlayCanvas, this.overlayCtx);
      this.pixels.clearTransparent();
    } else {
      for (let i = 0; i < this.drawObjects.length; ++i) {
        this.drawObjects[i].draw(this.pixels);
      }
      this.pixels.output(this.ctx);
      this.pixels.clear();
    }
  }

  _soloLoop = (now) => {
    if (this.mode !== "solo" || this.quit) {
      this.rafId = null;
      if (this.mode === "solo") this._updateOverlay();
      return;
    }

    if (this.lastTime === null) {
      this.lastTime = now;
    }

    const delta = (now - this.lastTime) / 1000.0;
    this.lastTime = now;
    this.seconds += delta;

    this._stepSoloSimulation(delta);
    this._renderSoloFrame();
    ++this.frames;

    if (this.quit) {
      this.rafId = null;
      this._updateOverlay();
      return;
    }

    this.rafId = requestAnimationFrame(this._soloLoop);
  };

  // -------------------- MULTIPLAYER --------------------

  _connectMp(roomCode) {
    this._clearMpError();
    const name = this.ui.inputName.value.trim() || "Player";
    const serverUrl = this.ui.inputServer.value.trim();

    this.ui.inputRoom.value = roomCode;
    const url = new URL(location.href);
    url.searchParams.set("room", roomCode);
    history.replaceState(null, "", url.toString());

    this.mp.connect(serverUrl, roomCode, name);
  }

  _onMpOpen(roomCode) {
    this.myReady = false;
    this.ui.lobbyRoomCode.textContent = roomCode;
    this.ui.lobbyStatus.textContent = "CONNECTED";
    this._showMode("lobby");
  }

  _onMpLobby(lobby) {
    this.mpLobby = lobby;

    if (lobby.phase === "lobby") {
      this._stopRaf();
      this.prevMpBall = null;
      this.prevMpBounces = 0;
      this.plasma.clear();
      this._showMode("lobby");
      this._renderLobby(lobby);
      this._renderSoloFrame();
    } else if (lobby.phase === "playing") {
      this._showMode("mp-playing");
      this.ui.hudRoom.textContent = `ROOM: ${this.mp.roomCode}`;
      this.ui.hudSlot.textContent = `YOU: ${SLOT_NAMES[this.mp.mySlot] ?? "?"}`;
      this.ui.hudBounces.textContent = `BOUNCES: ${lobby.bounces ?? 0}`;
      this._updateOverlay();
    } else if (lobby.phase === "gameover") {
      this._showMode("mp-playing");
      this._updateOverlay();
    }
  }

  _onMpState(state) {
    this.mpState = state;
    if (this.mode !== "mp-playing") return;

    this.ui.hudBounces.textContent = `BOUNCES: ${state.bounces ?? 0}`;
    this._renderMpFrame(state);

    if (state.paused !== undefined && this.mpLobby) {
      this.mpLobby.paused = state.paused;
      this.mpLobby.phase = state.phase;
      this.mpLobby.missedBy = state.missedBy;
      this.mpLobby.bounces = state.bounces;
      this._updateOverlay();
    }
  }

  _onMpClose() {
    if (this.mode === "lobby" || this.mode === "mp-playing") {
      this._showMode("mp-connect");
      this._showMpError("Disconnected from room.");
    }
  }

  _renderLobby(lobby) {
    const cards = this.ui.slotsGrid.querySelectorAll(".slot-card");
    let allOthersReady = true;
    let playerCount = 0;

    for (let s = 0; s < 4; ++s) {
      const card = cards[s];
      const occupant = lobby.slots[s];
      card.classList.remove("mine", "occupied", "bot");

      if (occupant) {
        ++playerCount;
        const isMine = occupant.id === this.mp.myId;
        if (isMine) card.classList.add("mine");
        card.classList.add("occupied");
        if (!occupant.isHost && !occupant.ready) allOthersReady = false;

        const badges = [];
        if (occupant.isHost) badges.push('<span class="badge">HOST</span>');
        if (isMine) badges.push('<span class="badge">YOU</span>');
        if (occupant.ready) badges.push('<span class="badge badge-ready">READY</span>');

        card.innerHTML = `
          <div class="slot-top">
            <span>${SLOT_NAMES[s]}</span>
            <span>${badges.join(" ")}</span>
          </div>
          <div class="slot-name">${this._escapeHtml(occupant.name)}</div>
        `;
      } else {
        card.classList.add("bot");
        card.innerHTML = `
          <div class="slot-top">
            <span>${SLOT_NAMES[s]}</span>
            <span>CLICK TO JOIN</span>
          </div>
          <div class="slot-name">AI BOT</div>
        `;
      }
    }

    const me = lobby.slots.find((p) => p && p.id === this.mp.myId);
    if (me) {
      this.myReady = me.ready;
      this.ui.btnReady.textContent = me.ready ? "UNREADY" : "READY";
    }

    if (this.mp.isHost) {
      this.ui.btnStartMp.classList.remove("hidden");
      this.ui.lobbyStatus.textContent =
        playerCount === 1
          ? "1/4 PLAYERS — READY TO START VS AI BOTS"
          : allOthersReady
          ? `${playerCount}/4 PLAYERS — EVERYONE READY`
          : `${playerCount}/4 PLAYERS — WAITING FOR READY (OR START NOW)`;
    } else {
      this.ui.btnStartMp.classList.add("hidden");
      this.ui.lobbyStatus.textContent = `${playerCount}/4 PLAYERS — WAITING FOR HOST`;
    }
  }

  _renderMpFrame(state) {
    if (this.plasmaEnabled) {
      const bx = state.ball.x;
      const by = state.ball.y;
      const vx = this.prevMpBall ? (bx - this.prevMpBall.x) * 30 : 80;
      const vy = this.prevMpBall ? (by - this.prevMpBall.y) * 30 : 80;
      this.prevMpBall = { x: bx, y: by };

      if ((state.bounces ?? 0) > this.prevMpBounces) {
        this.prevMpBounces = state.bounces;
        this.paletteIdx = (this.paletteIdx + 1) % PLASMA_PALETTES.length;
        const pal = PLASMA_PALETTES[this.paletteIdx];
        this.plasma.addSplat(
          bx / PlasmaPong.WIDTH,
          by / PlasmaPong.HEIGHT,
          vx * 0.08,
          vy * 0.08,
          pal.ball[0] * 1.4,
          pal.ball[1] * 1.4,
          pal.ball[2] * 1.4,
          4
        );
      }

      if (!state.paused) {
        this._injectPlasmaFromState({ x: bx, y: by }, { x: vx, y: vy }, state.paddles, 0.033);
      }
      this.plasma.render(this.ctx, PlasmaPong.WIDTH, PlasmaPong.HEIGHT);
      this.pixels.clearTransparent();
    }

    const half = Math.trunc(PlasmaPong.PADDLE_LENGTH / 2);

    // Ball (exact 2x2 square matching Ball::draw)
    const bx = state.ball.x;
    const by = state.ball.y;
    for (let y = by - PlasmaPong.BALL_RADIUS; y < by + PlasmaPong.BALL_RADIUS; ++y) {
      for (let x = bx - PlasmaPong.BALL_RADIUS; x < bx + PlasmaPong.BALL_RADIUS; ++x) {
        this.pixels.setPixel(x, y, Ball.COLOR);
      }
    }

    // TOP (0)
    const topX = state.paddles[0];
    for (let x = topX - half; x <= topX + half; ++x) {
      this.pixels.setPixel(x, PlasmaPong.MARGIN, PaddleColor(0, this.mp.mySlot));
    }
    // BOTTOM (1)
    const botX = state.paddles[1];
    for (let x = botX - half; x <= botX + half; ++x) {
      this.pixels.setPixel(x, PlasmaPong.HEIGHT - PlasmaPong.MARGIN - 1, PaddleColor(1, this.mp.mySlot));
    }
    // LEFT (2)
    const leftY = state.paddles[2];
    for (let y = leftY - half; y <= leftY + half; ++y) {
      this.pixels.setPixel(PlasmaPong.MARGIN, y, PaddleColor(2, this.mp.mySlot));
    }
    // RIGHT (3)
    const rightY = state.paddles[3];
    for (let y = rightY - half; y <= rightY + half; ++y) {
      this.pixels.setPixel(PlasmaPong.WIDTH - PlasmaPong.MARGIN - 1, y, PaddleColor(3, this.mp.mySlot));
    }

    if (this.plasmaEnabled) {
      this.pixels.outputOverlay(this.ctx, this.overlayCanvas, this.overlayCtx);
      this.pixels.clearTransparent();
    } else {
      this.pixels.output(this.ctx);
      this.pixels.clear();
    }
  }

  _escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, (ch) => {
      switch (ch) {
        case "&": return "&amp;";
        case "<": return "&lt;";
        case ">": return "&gt;";
        case '"': return "&quot;";
        default: return "&#39;";
      }
    });
  }

  // -------------------- OVERLAY --------------------

  _updateOverlay() {
    if (this.mode === "solo") {
      if (this.quit) {
        this.ui.overlay.classList.remove("hidden");
        this.ui.overlayText.textContent = "GAME OVER";
        this.ui.overlayHint.textContent = "SPACE / CLICK TO RESTART";
        this.ui.overlayActions.classList.remove("hidden");
        this.ui.btnOverlayLobby.classList.add("hidden");
        this.ui.btnOverlayRematch.classList.remove("hidden");
        this.ui.btnOverlayRematch.textContent = "RESTART";
      } else if (this.paused) {
        this.ui.overlay.classList.remove("hidden");
        this.ui.overlayText.textContent = "PAUSED";
        this.ui.overlayHint.textContent = "SPACE TO RESUME";
        this.ui.overlayActions.classList.add("hidden");
      } else {
        this.ui.overlay.classList.add("hidden");
        this.ui.overlayActions.classList.add("hidden");
      }
      return;
    }

    if (this.mode === "mp-playing" && this.mpLobby) {
      if (this.mpLobby.phase === "gameover") {
        const missedSlot = this.mpLobby.missedBy;
        const missedName =
          missedSlot !== null && this.mpLobby.slots[missedSlot]
            ? `${SLOT_NAMES[missedSlot]} (${this.mpLobby.slots[missedSlot].name})`
            : missedSlot !== null
            ? `${SLOT_NAMES[missedSlot]} (AI BOT)`
            : "";

        this.ui.overlay.classList.remove("hidden");
        this.ui.overlayText.textContent = `GAME OVER — ${missedName} MISSED`;
        this.ui.overlayHint.textContent = `BOUNCES: ${this.mpLobby.bounces ?? 0}${
          this.mp.isHost ? "" : " • WAITING FOR HOST..."
        }`;
        this.ui.overlayActions.classList.remove("hidden");
        this.ui.btnOverlayLobby.classList.toggle("hidden", !this.mp.isHost);
        this.ui.btnOverlayRematch.classList.toggle("hidden", !this.mp.isHost);
        this.ui.btnOverlayRematch.textContent = "PLAY AGAIN";
      } else if (this.mpLobby.paused) {
        this.ui.overlay.classList.remove("hidden");
        this.ui.overlayText.textContent = "PAUSED";
        this.ui.overlayHint.textContent = "SPACE TO RESUME";
        this.ui.overlayActions.classList.add("hidden");
      } else {
        this.ui.overlay.classList.add("hidden");
        this.ui.overlayActions.classList.add("hidden");
      }
    }
  }

  // -------------------- INPUT & EVENTS --------------------

  _updateMouseFromEvent(e) {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const rawX = Math.floor(((e.clientX - rect.left) / rect.width) * PlasmaPong.WIDTH);
    const rawY = Math.floor(((e.clientY - rect.top) / rect.height) * PlasmaPong.HEIGHT);

    this.mouse.x = Math.max(0, Math.min(PlasmaPong.WIDTH - 1, rawX));
    this.mouse.y = Math.max(0, Math.min(PlasmaPong.HEIGHT - 1, rawY));

    if (this.mode === "mp-playing" && this.mp.mySlot !== null) {
      const slot = this.mp.mySlot;
      const pos = slot === PlasmaPong.TOP || slot === PlasmaPong.BOTTOM ? this.mouse.x : this.mouse.y;
      this.mp.sendInput(pos);
    }
  }

  _bindEvents() {
    // Menu buttons
    this.ui.btnSolo.addEventListener("click", () => this.startSolo());
    this.ui.btnOpenMp.addEventListener("click", () => this._showMode("mp-connect"));
    this.ui.btnBackMenu.addEventListener("click", () => this._showMode("menu"));
    this.ui.btnTogglePlasma.addEventListener("click", () => {
      this.plasmaEnabled = !this.plasmaEnabled;
      this.ui.btnTogglePlasma.textContent = `PLASMA: ${this.plasmaEnabled ? "ON" : "OFF"}`;
      if (!this.plasmaEnabled) {
        this.plasma.clear();
        this._renderSoloFrame();
      }
    });

    // Prevent browser context menu on canvas so Right-Click SUCK works cleanly
    this.canvas.addEventListener("contextmenu", (e) => e.preventDefault());

    // Connect buttons
    this.ui.btnCreateRoom.addEventListener("click", () => {
      const code = generateRoomCode(4);
      this._connectMp(code);
    });
    this.ui.btnJoinRoom.addEventListener("click", () => {
      const code = this.ui.inputRoom.value.trim().toUpperCase();
      this._connectMp(code);
    });

    // Lobby buttons
    this.ui.btnCopyLink.addEventListener("click", async () => {
      const link = `${location.origin}${location.pathname}?room=${encodeURIComponent(this.mp.roomCode || "")}`;
      try {
        await navigator.clipboard.writeText(link);
        this.ui.lobbyStatus.textContent = "INVITE LINK COPIED!";
      } catch {
        this.ui.lobbyStatus.textContent = link;
      }
    });

    this.ui.slotsGrid.addEventListener("click", (e) => {
      const card = e.target.closest(".slot-card");
      if (!card || card.classList.contains("occupied")) return;
      const slot = Number(card.dataset.slot);
      this.mp.setSlot(slot);
    });

    this.ui.btnReady.addEventListener("click", () => {
      this.mp.setReady(!this.myReady);
    });

    this.ui.btnStartMp.addEventListener("click", () => {
      this.mp.startGame();
    });

    this.ui.btnLeaveRoom.addEventListener("click", () => {
      this.mp.disconnect();
      const url = new URL(location.href);
      url.searchParams.delete("room");
      history.replaceState(null, "", url.toString());
      this._showMode("menu");
    });

    // Overlay actions
    this.ui.btnOverlayRematch.addEventListener("click", () => {
      if (this.mode === "solo") {
        this.startSolo();
      } else if (this.mode === "mp-playing" && this.mp.isHost) {
        this.mp.startGame();
      }
    });

    this.ui.btnOverlayLobby.addEventListener("click", () => {
      if (this.mode === "mp-playing" && this.mp.isHost) {
        this.mp.returnToLobby();
      }
    });

    this.ui.btnOverlayMenu.addEventListener("click", () => {
      this.mp.disconnect();
      this._stopRaf();
      const url = new URL(location.href);
      url.searchParams.delete("room");
      history.replaceState(null, "", url.toString());
      this._showMode("menu");
    });

    // Mouse & Keyboard
    window.addEventListener("mousemove", (e) => this._updateMouseFromEvent(e));

    window.addEventListener("mousedown", (e) => {
      if (e.button === 0) this.mouse.buttons.left = true;
      if (e.button === 1) this.mouse.buttons.middle = true;
      if (e.button === 2) this.mouse.buttons.right = true;
      if (this.mode === "solo" && this.quit && !e.target.closest("button")) {
        this.startSolo();
      }
    });

    window.addEventListener("mouseup", (e) => {
      if (e.button === 0) this.mouse.buttons.left = false;
      if (e.button === 1) this.mouse.buttons.middle = false;
      if (e.button === 2) this.mouse.buttons.right = false;
    });

    window.addEventListener("keydown", (e) => {
      if (e.target.tagName === "INPUT") return;

      if (e.code === "Escape") {
        if (this.mode === "solo") {
          this.quit = true;
          this._stopRaf();
          this._showMode("menu");
        } else if (this.mode === "mp-playing" || this.mode === "lobby") {
          this.mp.disconnect();
          this._showMode("menu");
        } else if (this.mode === "mp-connect") {
          this._showMode("menu");
        }
      } else if (e.code === "Space") {
        if (this.mode === "solo") {
          e.preventDefault();
          if (this.quit) {
            this.startSolo();
          } else {
            this.paused = !this.paused;
            this._updateOverlay();
          }
        } else if (this.mode === "mp-playing") {
          e.preventDefault();
          if (this.mpLobby && this.mpLobby.phase === "playing") {
            this.mp.togglePause();
          } else if (this.mpLobby && this.mpLobby.phase === "gameover" && this.mp.isHost) {
            this.mp.startGame();
          }
        }
      }
    });

    window.addEventListener("blur", () => {
      if (this.mode === "solo" && !this.quit) {
        this.paused = true;
        this._updateOverlay();
      }
    });

    window.addEventListener("focus", () => {
      if (this.mode === "solo" && !this.quit) {
        this.paused = false;
        this.lastTime = null;
        this._updateOverlay();
      }
    });
  }
}

function PaddleColor(slot, mySlot) {
  return slot === mySlot ? 0xffdd22 : 0x00ff00;
}

document.title = PlasmaPong.TITLE;

const ui = {
  canvas: document.getElementById("screen"),
  mpHud: document.getElementById("mp-hud"),
  hudRoom: document.getElementById("hud-room"),
  hudSlot: document.getElementById("hud-slot"),
  hudBounces: document.getElementById("hud-bounces"),
  menuPanel: document.getElementById("menu-panel"),
  btnSolo: document.getElementById("btn-solo"),
  btnOpenMp: document.getElementById("btn-open-mp"),
  btnTogglePlasma: document.getElementById("btn-toggle-plasma"),
  mpConnectPanel: document.getElementById("mp-connect-panel"),
  inputName: document.getElementById("input-name"),
  inputRoom: document.getElementById("input-room"),
  inputServer: document.getElementById("input-server"),
  mpError: document.getElementById("mp-error"),
  btnCreateRoom: document.getElementById("btn-create-room"),
  btnJoinRoom: document.getElementById("btn-join-room"),
  btnBackMenu: document.getElementById("btn-back-menu"),
  lobbyPanel: document.getElementById("lobby-panel"),
  lobbyRoomCode: document.getElementById("lobby-room-code"),
  btnCopyLink: document.getElementById("btn-copy-link"),
  slotsGrid: document.getElementById("slots-grid"),
  lobbyStatus: document.getElementById("lobby-status"),
  btnReady: document.getElementById("btn-ready"),
  btnStartMp: document.getElementById("btn-start-mp"),
  btnLeaveRoom: document.getElementById("btn-leave-room"),
  overlay: document.getElementById("overlay"),
  overlayText: document.getElementById("overlay-text"),
  overlayHint: document.getElementById("overlay-hint"),
  overlayActions: document.getElementById("overlay-actions"),
  btnOverlayRematch: document.getElementById("btn-overlay-rematch"),
  btnOverlayLobby: document.getElementById("btn-overlay-lobby"),
  btnOverlayMenu: document.getElementById("btn-overlay-menu"),
};

new PlasmaPong(ui);
