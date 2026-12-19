// Plasma Pong v1.3b-style HTML5 port with real-time 2D Navier-Stokes fluid physics,
// Single-Player, Sandbox Mode, Classic 4-Paddle mode, and 4-Player Online Lobby.

import { PlasmaFluid } from "./plasma.js";
import { COLORMAP_NAMES } from "./colormaps.js";
import { SoundFX } from "./audio.js";
import {
  MultiplayerClient,
  SLOT_NAMES,
  generateRoomCode,
  getDefaultServerUrl,
} from "./multiplayer.js";

const ARENA_W = 960;
const ARENA_H = 600;
const PADDLE_W = 24;
const PADDLE_H = 118;
const PADDLE_MARGIN = 34;
const BALL_RADIUS = 10;

// Vivid Plasma Pong v1.3b color palettes
const PALETTES = [
  {
    name: "Neon Magenta",
    ball: [2.2, 0.4, 2.0],
    jet: [2.4, 0.55, 1.45],
    suck: [0.45, 0.85, 2.4],
    leftPad: "rgba(255, 78, 224, 0.82)",
    leftGlow: "#ff4ee0",
    rightPad: "rgba(255, 118, 232, 0.72)",
    rightGlow: "#ff66cc",
  },
  {
    name: "Electric Cyan",
    ball: [0.35, 1.9, 2.4],
    jet: [0.25, 2.2, 1.75],
    suck: [1.5, 0.35, 2.3],
    leftPad: "rgba(62, 224, 255, 0.82)",
    leftGlow: "#3ee0ff",
    rightPad: "rgba(182, 86, 255, 0.75)",
    rightGlow: "#b656ff",
  },
  {
    name: "Solar Amber",
    ball: [2.4, 1.15, 0.25],
    jet: [2.4, 0.65, 0.2],
    suck: [0.25, 0.75, 2.3],
    leftPad: "rgba(255, 168, 56, 0.85)",
    leftGlow: "#ffa838",
    rightPad: "rgba(72, 152, 255, 0.78)",
    rightGlow: "#4898ff",
  },
  {
    name: "Emerald Cobalt",
    ball: [0.25, 2.3, 1.1],
    jet: [0.3, 2.2, 1.85],
    suck: [0.45, 0.55, 2.4],
    leftPad: "rgba(62, 255, 168, 0.82)",
    leftGlow: "#3effa8",
    rightPad: "rgba(88, 132, 255, 0.78)",
    rightGlow: "#5884ff",
  },
];

function sign(num) {
  return num >= 0 ? 1 : -1;
}

class PlasmaPongApp {
  constructor(ui) {
    this.ui = ui;
    this.canvas = ui.canvas;
    this.ctx = this.canvas.getContext("2d", { alpha: false });

    this.plasma = new PlasmaFluid(110, 72);
    this.plasma.seedMenuBackdrop();
    this.sfx = new SoundFX();

    // Options
    this.showParticles = true;
    this.fluidForceEnabled = true;
    this.paletteIdx = 0;
    this.optionsTab = "system";
    this.optionsOpen = false;

    // Modes: "menu" | "options" | "help" | "single" | "sandbox" | "classic4p" | "mp-connect" | "lobby" | "mp-playing"
    this.mode = "menu";
    this.paused = false;
    this.gameOver = false;
    this.lastTime = null;
    this.ambientTime = 0;

    // FPS tracking
    this.fpsAccum = 0;
    this.fpsFrames = 0;
    this.fpsDisplay = 60;

    // Input
    this.mouse = {
      x: ARENA_W / 2,
      y: ARENA_H / 2,
      px: ARENA_W / 2,
      py: ARENA_H / 2,
      left: false,
      right: false,
    };

    // Single-Player state (v1.3b style)
    this.lives = 10;
    this.level = 1;
    this.score = 0;
    this.aiScore = 0;
    this.highScore = this._loadHighScore();
    this.energy = 100;
    this.enemyBar = 0;
    this.leftPadY = ARENA_H / 2;
    this.rightPadY = ARENA_H / 2;
    this.leftPadPrevY = ARENA_H / 2;
    this.rightPadPrevY = ARENA_H / 2;
    this.ball = { x: ARENA_W / 2, y: ARENA_H / 2, vx: 340, vy: 185 };
    this.physicsAccum = 0;
    this.targetBallSpeed = 360;
    this.ballCaught = false;
    this.wasSucking = false;
    this.aiJetTimer = 0;
    this.aiEnergy = 100;
    this.aiPushing = false;
    this.aiSucking = false;
    this.aiCaught = false;
    this.aiHoldTimer = 0;
    this.aiActionTimer = 0;

    // Classic 4P state
    this.c4 = {
      paddles: [ARENA_W / 2, ARENA_W / 2, ARENA_H / 2, ARENA_H / 2],
      prevPaddles: [ARENA_W / 2, ARENA_W / 2, ARENA_H / 2, ARENA_H / 2],
      ball: { x: ARENA_W / 2, y: ARENA_H / 2, vx: 210, vy: -190 },
      bounces: 0,
    };

    // Multiplayer state
    this.mpLobby = null;
    this.mpState = null;
    this.mpPaddleLength = 40; // updated automatically from server lobby.paddleLength
    this.mpLocalPaddlePos = null; // instant client-side prediction for own paddle
    this.myReady = false;
    this.prevMpBall = null;
    this.prevMpBounces = 0;
    this.mpPrevPaddles = [320, 320, 240, 240];
    this.mp = new MultiplayerClient({
      onOpen: (roomCode) => this._onMpOpen(roomCode),
      onWelcome: () => {},
      onLobby: (lobby) => this._onMpLobby(lobby),
      onState: (state) => this._onMpState(state),
      onError: (msg) => this._showMpError(msg),
      onClose: () => this._onMpClose(),
    });

    this._bindEvents();
    this._initFromUrlAndStorage();

    this.rafId = requestAnimationFrame(this._loop);
  }

  _loadHighScore() {
    try {
      return Number(localStorage.getItem("plasmapong_highscore") || 0);
    } catch {
      return 0;
    }
  }

  _saveHighScore(val) {
    if (val > this.highScore) {
      this.highScore = val;
      try {
        localStorage.setItem("plasmapong_highscore", String(val));
      } catch {
        // ignore
      }
    }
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
      this._setMode("mp-connect");
    } else {
      this._setMode("menu");
    }
  }

  _setMode(mode) {
    this.mode = mode;

    this.ui.menuPanel.classList.toggle("hidden", !(mode === "menu" || mode === "options"));
    this.ui.optionsStack.classList.toggle("hidden", mode !== "options");
    this.ui.optionsPanel.classList.toggle("hidden", !(mode === "options" && this.optionsOpen));
    this.ui.helpPanel.classList.toggle("hidden", mode !== "help");
    this.ui.mpConnectPanel.classList.toggle("hidden", mode !== "mp-connect");
    this.ui.lobbyPanel.classList.toggle("hidden", mode !== "lobby");
    this.ui.gameHud.classList.toggle(
      "hidden",
      !(mode === "single" || mode === "classic4p")
    );
    this.ui.sandboxTop.classList.toggle("hidden", mode !== "sandbox");
    this.ui.sandboxBottom.classList.toggle("hidden", mode !== "sandbox");
    this.ui.cornerTitle.classList.toggle("hidden", mode === "sandbox");
    this.ui.mpHud.classList.toggle("hidden", mode !== "mp-playing");
    this.canvas.classList.toggle(
      "playing",
      mode === "single" || mode === "classic4p" || mode === "mp-playing"
    );

    if (mode === "menu" || mode === "options" || mode === "help" || mode === "mp-connect" || mode === "lobby") {
      this._unlockPointer();
      this.ui.overlay.classList.add("hidden");
      this.ui.overlayActions.classList.add("hidden");
    }
    if (mode !== "mp-connect") {
      this.ui.mpError.classList.add("hidden");
    }
  }

  _pal() {
    return PALETTES[this.paletteIdx % PALETTES.length];
  }

  // -------------------- SINGLE-PLAYER (v1.3b) --------------------

  startSinglePlayer() {
    this.mp.disconnect();
    this.paused = false;
    this.gameOver = false;
    this.lives = 10;
    this.level = 1;
    this.score = 0;
    this.aiScore = 0;
    this.energy = 100;
    this.enemyBar = 18;
    this.leftPadY = ARENA_H / 2;
    this.rightPadY = ARENA_H / 2;
    this.leftPadPrevY = ARENA_H / 2;
    this.rightPadPrevY = ARENA_H / 2;
    this.plasma.clear();
    this._burstArena();
    this._serveBall(1);
    this._updateGameHud();
    this._updateOverlay();
    this._setMode("single");
  }

  startSandbox() {
    this.mp.disconnect();
    this.paused = false;
    this.gameOver = false;
    this.plasma.clear();
    this._burstArena();
    this._serveBall(1);
    this.ui.hudLives.textContent = "SANDBOX";
    this.ui.hudLevel.textContent = "FLUID FREE";
    this.ui.hudLeftBar.style.width = "100%";
    this.ui.hudRightBar.style.width = "100%";
    this._updateOverlay();
    this._setMode("sandbox");
  }

  startClassic4P() {
    this.mp.disconnect();
    this.paused = false;
    this.gameOver = false;
    this.c4 = {
      paddles: [ARENA_W / 2, ARENA_W / 2, ARENA_H / 2, ARENA_H / 2],
      prevPaddles: [ARENA_W / 2, ARENA_W / 2, ARENA_H / 2, ARENA_H / 2],
      ball: { x: ARENA_W / 2, y: ARENA_H / 2, vx: 215, vy: -185 },
      bounces: 0,
    };
    this.plasma.clear();
    this._burstArena();
    this._updateOverlay();
    this._setMode("classic4p");
  }

  _burstArena() {
    const pal = this._pal();
    this.plasma.addSplat(0.32, 0.5, 16, -6, pal.ball[0] * 1.1, pal.ball[1] * 0.9, pal.ball[2] * 1.2, 10);
    this.plasma.addSplat(0.68, 0.5, -16, 6, pal.jet[0] * 1.0, pal.jet[1] * 0.9, pal.jet[2] * 1.2, 10);
  }

  _serveBall(dirX = 1) {
    const speed = 350 + (this.level - 1) * 26;
    this.targetBallSpeed = speed;
    this.ballCaught = false;
    this.wasSucking = false;
    this.aiPushing = false;
    this.aiSucking = false;
    this.aiCaught = false;
    this.aiHoldTimer = 0;
    this.aiEnergy = 100;
    const angle = (Math.random() - 0.5) * 0.72;
    this.ball.x = ARENA_W / 2;
    this.ball.y = ARENA_H / 2;
    this.ball.vx = Math.cos(angle) * speed * dirX;
    this.ball.vy = Math.sin(angle) * speed;
  }

  _updateGameHud() {
    if (this.mode === "single") {
      this.ui.hudLives.textContent = `Lives: ${this.lives}`;
      this.ui.hudLevel.textContent = `Level: ${this.level}`;
      this.ui.hudLeftBar.style.width = `${Math.max(0, Math.min(100, this.energy))}%`;
      this.ui.hudRightBar.style.width = `${Math.max(0, Math.min(100, this.enemyBar))}%`;
    } else if (this.mode === "classic4p") {
      this.ui.hudLives.textContent = "CLASSIC 4P";
      this.ui.hudLevel.textContent = `Bounces: ${this.c4.bounces}`;
      this.ui.hudLeftBar.style.width = "100%";
      this.ui.hudRightBar.style.width = "100%";
    }
  }

  _stepSinglePlayer(dt) {
    if (this.paused || this.gameOver) return;

    const pal = this._pal();
    const minY = PADDLE_H / 2 + 34;
    const maxY = ARENA_H - PADDLE_H / 2 - 14;
    const leftFace = PADDLE_MARGIN + PADDLE_W;
    const rightFace = ARENA_W - PADDLE_MARGIN - PADDLE_W;
    const wallTop = 34 + BALL_RADIUS;
    const wallBottom = ARENA_H - 6 - BALL_RADIUS;

    // 1. Direct, instant mouse tracking for player's paddle (zero lag)
    this.leftPadPrevY = this.leftPadY;
    this.leftPadY = Math.max(minY, Math.min(maxY, this.mouse.y));
    const padDy = this.leftPadY - this.leftPadPrevY;
    const padVelY = dt > 0 ? Math.max(-900, Math.min(900, padDy / dt)) : 0;

    // Visual paddle plasma wisp
    if (Math.abs(padDy) > 0.6) {
      this.plasma.addSplat(
        (leftFace + 4) / ARENA_W,
        this.leftPadY / ARENA_H,
        Math.min(18, Math.abs(padDy) * 0.5),
        Math.max(-18, Math.min(18, padDy * 0.6)),
        pal.ball[0] * 0.45,
        pal.ball[1] * 0.45,
        pal.ball[2] * 0.45,
        4
      );
    }

    // 2. Active AI paddle with real Plasma Pong PUSH jets & SUCK → CATCH → BLAST!
    this.rightPadPrevY = this.rightPadY;
    const aiSpeed = 240 + this.level * 40;
    const aimY = this.aiCaught ? ARENA_H / 2 + Math.sin(this.ambientTime * 3) * 140 : this.ball.vx > 0 ? this.ball.y : ARENA_H / 2;
    const aiDiff = aimY - this.rightPadY;
    this.rightPadY += Math.max(-aiSpeed * dt, Math.min(aiSpeed * dt, aiDiff));
    this.rightPadY = Math.max(minY, Math.min(maxY, this.rightPadY));
    const aiDy = this.rightPadY - this.rightPadPrevY;
    if (Math.abs(aiDy) > 0.6) {
      this.plasma.addSplat(
        (rightFace - 4) / ARENA_W,
        this.rightPadY / ARENA_H,
        -Math.min(18, Math.abs(aiDy) * 0.55),
        Math.max(-18, Math.min(18, aiDy * 0.65)),
        pal.jet[0] * 0.55,
        pal.jet[1] * 0.55,
        pal.jet[2] * 0.55,
        5
      );
    }

    // AI plasma decision logic
    this.aiActionTimer -= dt;
    const aiDistX = rightFace - this.ball.x;
    const aiAligned = Math.abs(this.ball.y - this.rightPadY) < 120;

    if (this.aiCaught) {
      this.aiSucking = true;
      this.aiPushing = false;
      this.aiHoldTimer -= dt;
      this.aiEnergy = Math.max(0, this.aiEnergy - dt * 28);
      this.plasma.addSplat(
        (rightFace - 24) / ARENA_W,
        this.rightPadY / ARENA_H,
        42,
        0,
        pal.suck[0] * 1.15,
        pal.suck[1] * 1.15,
        pal.suck[2] * 1.15,
        5
      );
      if (this.aiHoldTimer <= 0 || this.aiEnergy <= 10) {
        // AI unleashes plasma BLAST!
        this.aiCaught = false;
        this.aiSucking = false;
        this.sfx.blast();
        const blastSpeed = 620 + Math.min(150, this.level * 22);
        const angle = (Math.random() - 0.5) * 0.65;
        this.ball.x = rightFace - BALL_RADIUS - 4;
        this.ball.vx = -Math.cos(angle) * blastSpeed;
        this.ball.vy = Math.sin(angle) * blastSpeed;
        this.plasma.addSplat(
          (rightFace - 12) / ARENA_W,
          this.rightPadY / ARENA_H,
          -140,
          angle * 80,
          pal.jet[0] * 2.3,
          pal.jet[1] * 2.3,
          pal.jet[2] * 2.3,
          10
        );
        this.plasma.addSplat(
          (rightFace - 44) / ARENA_W,
          this.rightPadY / ARENA_H,
          -95,
          angle * 55,
          pal.ball[0] * 1.9,
          pal.ball[1] * 1.9,
          pal.ball[2] * 1.9,
          8
        );
        this.aiEnergy = Math.max(0, this.aiEnergy - 16);
        this.aiActionTimer = 0.8;
      }
    } else if (this.aiActionTimer <= 0 && !this.ballCaught) {
      if (this.ball.vx > 0 && aiDistX > 10 && aiDistX < 380 && aiAligned && this.aiEnergy > 30) {
        // Choose between PUSH jet (65%) and SUCK catch (35%)
        if (Math.random() < 0.35 + Math.min(0.25, this.level * 0.03)) {
          this.aiSucking = true;
          this.aiPushing = false;
          this.aiActionTimer = 0.55;
        } else {
          this.aiPushing = true;
          this.aiSucking = false;
          this.aiActionTimer = 0.45 + Math.random() * 0.25;
        }
      } else {
        this.aiPushing = false;
        this.aiSucking = false;
        this.aiActionTimer = 0.12;
      }
    }

    if (this.aiPushing && !this.aiCaught) {
      this.aiEnergy = Math.max(0, this.aiEnergy - dt * 24);
      if (this.aiEnergy <= 2) this.aiPushing = false;
      this.plasma.addSplat(
        (rightFace - 10) / ARENA_W,
        this.rightPadY / ARENA_H,
        -56,
        aiDy * 0.35,
        pal.jet[0] * 1.35,
        pal.jet[1] * 1.35,
        pal.jet[2] * 1.35,
        6
      );
    } else if (this.aiSucking && !this.aiCaught) {
      this.aiEnergy = Math.max(0, this.aiEnergy - dt * 20);
      if (this.aiEnergy <= 2) this.aiSucking = false;
      this.plasma.addSplat(
        (rightFace - 28) / ARENA_W,
        this.rightPadY / ARENA_H,
        42,
        0,
        pal.suck[0] * 1.25,
        pal.suck[1] * 1.25,
        pal.suck[2] * 1.25,
        5
      );
    } else if (!this.aiCaught) {
      this.aiEnergy = Math.min(100, this.aiEnergy + dt * 26);
    }
    this.enemyBar = this.aiEnergy;

    // 3. Authentic Plasma Pong PUSH (LMB) & SUCK → CATCH → BLAST (RMB)
    const pushing = this.mouse.left && this.energy > 1 && !this.ballCaught;
    const sucking = this.mouse.right && this.energy > 1;

    // Release blast when player lets go of RMB OR energy depletes while holding the ball!
    const releaseBlast = this.ballCaught && (!this.mouse.right || this.energy <= 1);
    if (releaseBlast) {
      this.sfx.blast();
      this.ballCaught = false;
      const blastSpeed = 680 + Math.min(140, this.level * 18);
      const aimAngle = Math.max(-0.55, Math.min(0.55, padVelY / 1600));
      this.ball.x = leftFace + BALL_RADIUS + 4;
      this.ball.vx = Math.cos(aimAngle) * blastSpeed;
      this.ball.vy = Math.sin(aimAngle) * blastSpeed;
      this.targetBallSpeed = Math.max(this.targetBallSpeed, 420);
      // Massive shockwave explosion straight across the fluid arena!
      this.plasma.addSplat(
        (leftFace + 12) / ARENA_W,
        this.leftPadY / ARENA_H,
        140,
        aimAngle * 80,
        pal.ball[0] * 2.2,
        pal.ball[1] * 2.2,
        pal.ball[2] * 2.2,
        9
      );
      this.plasma.addSplat(
        (leftFace + 40) / ARENA_W,
        this.leftPadY / ARENA_H,
        95,
        aimAngle * 60,
        pal.jet[0] * 1.8,
        pal.jet[1] * 1.8,
        pal.jet[2] * 1.8,
        7
      );
      this.energy = Math.max(0, this.energy - 14);
    }

    if (pushing) {
      this.sfx.jetShoot();
      this.energy = Math.max(0, this.energy - dt * 22);
      this.plasma.addSplat(
        (leftFace + 10) / ARENA_W,
        this.leftPadY / ARENA_H,
        52,
        padVelY * 0.02,
        pal.jet[0] * 1.25,
        pal.jet[1] * 1.25,
        pal.jet[2] * 1.25,
        5
      );
    } else if (sucking) {
      this.sfx.suckHum();
      this.energy = Math.max(0, this.energy - dt * (this.ballCaught ? 30 : 18));
      this.plasma.addSplat(
        (leftFace + 28) / ARENA_W,
        this.leftPadY / ARENA_H,
        -42,
        0,
        pal.suck[0] * 1.15,
        pal.suck[1] * 1.15,
        pal.suck[2] * 1.15,
        5
      );
    } else if (!releaseBlast) {
      this.energy = Math.min(100, this.energy + dt * 30);
    }

    this.wasSucking = sucking;

    // 4. Fixed-timestep ball physics (120 Hz)
    const STEP = 1 / 120;
    this.physicsAccum = Math.min(0.05, this.physicsAccum + dt);

    while (this.physicsAccum >= STEP) {
      this.physicsAccum -= STEP;

      // If ball is magnetically caught on either paddle face, jiggle it right there!
      if (this.ballCaught) {
        this.ball.x = leftFace + BALL_RADIUS + 6 + (Math.random() - 0.5) * 3.5;
        this.ball.y = this.leftPadY + (Math.random() - 0.5) * 3.5;
        this.ball.vx = 0;
        this.ball.vy = 0;
        continue;
      }
      if (this.aiCaught) {
        this.ball.x = rightFace - BALL_RADIUS - 6 + (Math.random() - 0.5) * 3.5;
        this.ball.y = this.rightPadY + (Math.random() - 0.5) * 3.5;
        this.ball.vx = 0;
        this.ball.vy = 0;
        continue;
      }

      // Live Navier-Stokes fluid velocity curve (visible, snappy, non-runaway)
      if (this.fluidForceEnabled) {
        const fv = this.plasma.sampleVelocity(this.ball.x / ARENA_W, this.ball.y / ARENA_H);
        const curveX = Math.max(-420, Math.min(420, fv.x * 46));
        const curveY = Math.max(-420, Math.min(420, fv.y * 46));
        this.ball.vx += curveX * STEP;
        this.ball.vy += curveY * STEP;
      }

      // Apply AI plasma PUSH / SUCK physics on the right side
      if (this.aiSucking && !sucking) {
        const tx = rightFace - BALL_RADIUS - 6;
        const ty = this.rightPadY;
        const dx = tx - this.ball.x;
        const dy = ty - this.ball.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 30 && this.ball.x <= rightFace + 8) {
          this.aiCaught = true;
          this.aiHoldTimer = 0.25 + Math.random() * 0.35;
          this.ball.x = tx;
          this.ball.y = ty;
          this.ball.vx = 0;
          this.ball.vy = 0;
          continue;
        }
        if (dist < ARENA_W * 0.55) {
          const fall = 1 - dist / (ARENA_W * 0.55);
          const targetVx = (dx / dist) * (260 + 210 * fall);
          const targetVy = (dy / dist) * (260 + 210 * fall);
          const blend = Math.min(1, STEP * (5.5 + 4.5 * fall));
          this.ball.vx += (targetVx - this.ball.vx) * blend;
          this.ball.vy += (targetVy - this.ball.vy) * blend;
        }
      } else if (this.aiPushing && !pushing) {
        const dx = rightFace - this.ball.x;
        const dy = this.ball.y - this.rightPadY;
        const maxDist = ARENA_W * 0.65;
        const coneHalfH = 115 + Math.max(0, dx) * 0.16;
        if (dx > -10 && dx < maxDist && Math.abs(dy) < coneHalfH) {
          const power = (1 - Math.max(0, dx) / maxDist) * (1 - Math.abs(dy) / coneHalfH);
          const targetVx = -(520 + 220 * power);
          const blend = Math.min(1, STEP * (4.6 * power + 1.5));
          this.ball.vx += (targetVx - this.ball.vx) * blend;
        }
      }

      // Magnetic RMB SUCK pull → catches the ball when close!
      if (sucking) {
        const tx = leftFace + BALL_RADIUS + 6;
        const ty = this.leftPadY;
        const dx = tx - this.ball.x;
        const dy = ty - this.ball.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 28 && this.ball.x >= leftFace - 8) {
          this.ballCaught = true;
          this.ball.x = tx;
          this.ball.y = ty;
          this.ball.vx = 0;
          this.ball.vy = 0;
          continue;
        }
        if (dist < ARENA_W * 0.78) {
          const fall = 1 - dist / (ARENA_W * 0.78);
          const targetVx = (dx / dist) * (280 + 240 * fall);
          const targetVy = (dy / dist) * (280 + 240 * fall);
          const blend = Math.min(1, STEP * (6.5 + 5.5 * fall));
          this.ball.vx += (targetVx - this.ball.vx) * blend;
          this.ball.vy += (targetVy - this.ball.vy) * blend;
        }
      } else if (pushing) {
        // Strong, unmistakable LMB PUSH plasma cone (can halt & reverse an incoming ball!)
        const dx = this.ball.x - leftFace;
        const dy = this.ball.y - this.leftPadY;
        const dist = Math.hypot(Math.max(0, dx), dy);
        const maxDist = ARENA_W * 0.85;
        const coneHalfH = 120 + Math.max(0, dx) * 0.18;
        if (dx > -10 && dist < maxDist && Math.abs(dy) < coneHalfH) {
          const xFall = 1 - Math.max(0, dx) / maxDist;
          const yFall = 1 - Math.abs(dy) / coneHalfH;
          const power = (0.35 + 0.65 * xFall) * (0.4 + 0.6 * yFall);
          // Push strongly away along a plasma cone from the paddle face
          const targetVx = 580 + 240 * power;
          const targetVy = this.ball.vy * 0.85 + Math.sign(dy || 1) * 45 * power;
          const blend = Math.min(1, STEP * (5.2 * power + 2.0));
          this.ball.vx += (targetVx - this.ball.vx) * blend;
          this.ball.vy += (targetVy - this.ball.vy) * blend;
        }
        // Cap max push speed so ball stays readable & playable
        const pSpd = Math.hypot(this.ball.vx, this.ball.vy);
        if (pSpd > 820) {
          const s = 820 / pSpd;
          this.ball.vx *= s;
          this.ball.vy *= s;
        }
      } else {
        // Smooth relaxation toward rally target speed so ball never stalls or drags
        const spd = Math.hypot(this.ball.vx, this.ball.vy);
        if (spd > 1) {
          const relaxed = spd + (this.targetBallSpeed - spd) * Math.min(1, STEP * 1.15);
          const s = relaxed / spd;
          this.ball.vx *= s;
          this.ball.vy *= s;
        }
        if (Math.abs(this.ball.vx) < 165) {
          this.ball.vx = (this.ball.vx >= 0 ? 1 : -1) * 165;
        }
      }

      const prevX = this.ball.x;
      this.ball.x += this.ball.vx * STEP;
      this.ball.y += this.ball.vy * STEP;

      // Top / bottom wall bounce
      if (this.ball.y < wallTop) {
        this.sfx.wallHit();
        this.ball.y = wallTop;
        this.ball.vy = Math.abs(this.ball.vy);
        this.plasma.addSplat(this.ball.x / ARENA_W, 0.06, this.ball.vx * 0.025, 12, pal.ball[0] * 0.85, pal.ball[1] * 0.85, pal.ball[2] * 0.85, 3);
      } else if (this.ball.y > wallBottom) {
        this.sfx.wallHit();
        this.ball.y = wallBottom;
        this.ball.vy = -Math.abs(this.ball.vy);
        this.plasma.addSplat(this.ball.x / ARENA_W, 0.96, this.ball.vx * 0.025, -12, pal.ball[0] * 0.85, pal.ball[1] * 0.85, pal.ball[2] * 0.85, 3);
      }

      // Swept Left paddle collision (never tunnels!)
      if (
        this.ball.vx < 0 &&
        prevX - BALL_RADIUS >= leftFace - 6 &&
        this.ball.x - BALL_RADIUS <= leftFace &&
        Math.abs(this.ball.y - this.leftPadY) <= PADDLE_H / 2 + BALL_RADIUS + 2
      ) {
        const rel = Math.max(-1, Math.min(1, (this.ball.y - this.leftPadY) / (PADDLE_H / 2)));
        const maxAngle = 0.88;
        const spinOffset = Math.max(-0.22, Math.min(0.22, padVelY / 2600));
        const angle = Math.max(-0.98, Math.min(0.98, rel * maxAngle + spinOffset));
        this.targetBallSpeed = Math.min(680, this.targetBallSpeed + 12);
        const outSpeed = pushing ? Math.min(760, this.targetBallSpeed + 180) : this.targetBallSpeed;
        this.ball.x = leftFace + BALL_RADIUS;
        this.ball.vx = Math.cos(angle) * outSpeed;
        this.ball.vy = Math.sin(angle) * outSpeed;
        this.sfx.paddleHit(outSpeed / 400);
        this.plasma.addSplat(
          this.ball.x / ARENA_W,
          this.ball.y / ARENA_H,
          36,
          rel * 16,
          pal.ball[0] * 1.8,
          pal.ball[1] * 1.8,
          pal.ball[2] * 1.8,
          7
        );
        this.enemyBar = Math.min(100, this.enemyBar + 10);
      }

      // Swept Right paddle collision
      if (
        this.ball.vx > 0 &&
        prevX + BALL_RADIUS <= rightFace + 6 &&
        this.ball.x + BALL_RADIUS >= rightFace &&
        Math.abs(this.ball.y - this.rightPadY) <= PADDLE_H / 2 + BALL_RADIUS + 2
      ) {
        const rel = Math.max(-1, Math.min(1, (this.ball.y - this.rightPadY) / (PADDLE_H / 2)));
        const angle = rel * 0.82;
        this.targetBallSpeed = Math.min(680, this.targetBallSpeed + 10);
        this.ball.x = rightFace - BALL_RADIUS;
        this.ball.vx = -Math.cos(angle) * this.targetBallSpeed;
        this.ball.vy = Math.sin(angle) * this.targetBallSpeed;
        this.sfx.paddleHit(this.targetBallSpeed / 400);
        this.plasma.addSplat(
          this.ball.x / ARENA_W,
          this.ball.y / ARENA_H,
          -36,
          rel * 16,
          pal.jet[0] * 1.6,
          pal.jet[1] * 1.6,
          pal.jet[2] * 1.6,
          7
        );
      }

      // Score / Miss with wall plasma explosion (just like fluid_table_tennis explode()!)
      if (this.ball.x < -BALL_RADIUS) {
        this.sfx.ballPop();
        this.lives -= 1;
        this.aiScore += 1;
        this.plasma.addSplat(0.03, this.ball.y / ARENA_H, 120, 0, 2.5, 0.35, 0.45, 11);
        if (this.lives <= 0) {
          this.gameOver = true;
          this._saveHighScore(this.score);
          this._updateOverlay();
        } else {
          this._serveBall(1);
        }
        break;
      } else if (this.ball.x > ARENA_W + BALL_RADIUS) {
        this.sfx.ballPop();
        this.score += 1;
        this._saveHighScore(this.score);
        this.enemyBar = 0;
        if (this.score % 2 === 0) {
          this.level += 1;
          this.paletteIdx = (this.paletteIdx + 1) % PALETTES.length;
        }
        this.plasma.addSplat(0.97, this.ball.y / ARENA_H, -120, 0, pal.ball[0] * 2.4, pal.ball[1] * 2.4, pal.ball[2] * 2.4, 11);
        this._serveBall(-1);
        break;
      }
    }

    // Lush vivid glowing ball wake during gameplay
    this.plasma.addSplat(
      this.ball.x / ARENA_W,
      this.ball.y / ARENA_H,
      this.ball.vx * 0.025,
      this.ball.vy * 0.025,
      pal.ball[0] * 1.45,
      pal.ball[1] * 1.45,
      pal.ball[2] * 1.45,
      6
    );

    this.plasma.step(dt);
    this._updateGameHud();
  }

  _stepSandbox(dt) {
    if (this.paused) return;
    const pal = this._pal();

    const mdx = this.mouse.x - this.mouse.px;
    const mdy = this.mouse.y - this.mouse.py;

    if (this.mouse.left || Math.hypot(mdx, mdy) > 2) {
      const strength = this.mouse.left ? 1.8 : 0.7;
      this.plasma.addSplat(
        this.mouse.x / ARENA_W,
        this.mouse.y / ARENA_H,
        mdx * 1.4 * strength,
        mdy * 1.4 * strength,
        pal.jet[0] * strength,
        pal.jet[1] * strength,
        pal.jet[2] * strength,
        this.mouse.left ? 6 : 4
      );
      if (this.mouse.left) {
        // Repel ball away from cursor in Sandbox when holding LMB (mirror of RMB attract)
        const dx = this.ball.x - this.mouse.x;
        const dy = this.ball.y - this.mouse.y;
        const dist = Math.hypot(dx, dy) + 1;
        if (dist < 320) {
          const repel = 920 * (1 - dist / 320) * dt;
          this.ball.vx += (dx / dist) * repel;
          this.ball.vy += (dy / dist) * repel;
        }
      }
    }

    if (this.mouse.right) {
      const dx = this.mouse.x - this.ball.x;
      const dy = this.mouse.y - this.ball.y;
      const dist = Math.hypot(dx, dy) + 1;
      this.ball.vx += (dx / dist) * 620 * dt;
      this.ball.vy += (dy / dist) * 620 * dt;
      this.plasma.addSplat(
        this.mouse.x / ARENA_W,
        this.mouse.y / ARENA_H,
        (Math.random() - 0.5) * 20,
        (Math.random() - 0.5) * 20,
        pal.suck[0] * 1.2,
        pal.suck[1] * 1.2,
        pal.suck[2] * 1.2,
        5
      );
    }

    const fv = this.plasma.sampleVelocity(this.ball.x / ARENA_W, this.ball.y / ARENA_H);
    this.ball.vx += Math.max(-1300, Math.min(1300, fv.x * 110)) * dt;
    this.ball.vy += Math.max(-1300, Math.min(1300, fv.y * 110)) * dt;
    this.ball.vx *= 0.992;
    this.ball.vy *= 0.992;

    const sSpd = Math.hypot(this.ball.vx, this.ball.vy);
    if (sSpd > 720) {
      const s = 720 / sSpd;
      this.ball.vx *= s;
      this.ball.vy *= s;
    }

    this.ball.x += this.ball.vx * dt;
    this.ball.y += this.ball.vy * dt;

    if (this.ball.x < BALL_RADIUS) { this.ball.x = BALL_RADIUS; this.ball.vx = Math.abs(this.ball.vx); }
    if (this.ball.x > ARENA_W - BALL_RADIUS) { this.ball.x = ARENA_W - BALL_RADIUS; this.ball.vx = -Math.abs(this.ball.vx); }
    if (this.ball.y < 34 + BALL_RADIUS) { this.ball.y = 34 + BALL_RADIUS; this.ball.vy = Math.abs(this.ball.vy); }
    if (this.ball.y > ARENA_H - BALL_RADIUS) { this.ball.y = ARENA_H - BALL_RADIUS; this.ball.vy = -Math.abs(this.ball.vy); }

    this.plasma.addSplat(
      this.ball.x / ARENA_W,
      this.ball.y / ARENA_H,
      this.ball.vx * 0.05,
      this.ball.vy * 0.05,
      pal.ball[0] * 0.9,
      pal.ball[1] * 0.9,
      pal.ball[2] * 0.9,
      4
    );

    this.plasma.step(dt);
  }

  _stepClassic4P(dt) {
    if (this.paused || this.gameOver) return;
    const pal = this._pal();
    const len = 90;
    const half = len / 2;
    const margin = 22;

    const p = this.c4.paddles;
    const prev = this.c4.prevPaddles;
    for (let i = 0; i < 4; ++i) prev[i] = p[i];

    // Exact Studio H mirrored control mapping
    p[0] = Math.max(margin + half, Math.min(ARENA_W - margin - half, ARENA_W - this.mouse.x));
    p[1] = Math.max(margin + half, Math.min(ARENA_W - margin - half, this.mouse.x));
    p[2] = Math.max(margin + half + 20, Math.min(ARENA_H - margin - half, ARENA_H - this.mouse.y));
    p[3] = Math.max(margin + half + 20, Math.min(ARENA_H - margin - half, this.mouse.y));

    const b = this.c4.ball;
    if (this.fluidForceEnabled) {
      const fv = this.plasma.sampleVelocity(b.x / ARENA_W, b.y / ARENA_H);
      b.vx += Math.max(-950, Math.min(950, fv.x * 80)) * dt;
      b.vy += Math.max(-950, Math.min(950, fv.y * 80)) * dt;
    }

    const oldX = b.x;
    const oldY = b.y;
    b.x += b.vx * dt;
    b.y += b.vy * dt;

    // Bounce checks
    const checkHoriz = (py, px, dir) => {
      if (dir < 0 && oldY >= py && b.y < py && Math.abs(b.x - px) <= half + BALL_RADIUS) {
        b.y = py + 1;
        b.vy = Math.abs(b.vy);
        b.vx = ((b.x - px) / half) * 280;
        this.c4.bounces += 1;
        this.paletteIdx = (this.paletteIdx + 1) % PALETTES.length;
        this.plasma.addSplat(b.x / ARENA_W, b.y / ARENA_H, 0, 22, pal.ball[0] * 1.6, pal.ball[1] * 1.6, pal.ball[2] * 1.6, 6);
      } else if (dir > 0 && oldY <= py && b.y > py && Math.abs(b.x - px) <= half + BALL_RADIUS) {
        b.y = py - 1;
        b.vy = -Math.abs(b.vy);
        b.vx = ((b.x - px) / half) * 280;
        this.c4.bounces += 1;
        this.paletteIdx = (this.paletteIdx + 1) % PALETTES.length;
        this.plasma.addSplat(b.x / ARENA_W, b.y / ARENA_H, 0, -22, pal.ball[0] * 1.6, pal.ball[1] * 1.6, pal.ball[2] * 1.6, 6);
      }
    };
    const checkVert = (px, py, dir) => {
      if (dir < 0 && oldX >= px && b.x < px && Math.abs(b.y - py) <= half + BALL_RADIUS) {
        b.x = px + 1;
        b.vx = Math.abs(b.vx);
        b.vy = ((b.y - py) / half) * 280;
        this.c4.bounces += 1;
        this.paletteIdx = (this.paletteIdx + 1) % PALETTES.length;
        this.plasma.addSplat(b.x / ARENA_W, b.y / ARENA_H, 22, 0, pal.ball[0] * 1.6, pal.ball[1] * 1.6, pal.ball[2] * 1.6, 6);
      } else if (dir > 0 && oldX <= px && b.x > px && Math.abs(b.y - py) <= half + BALL_RADIUS) {
        b.x = px - 1;
        b.vx = -Math.abs(b.vx);
        b.vy = ((b.y - py) / half) * 280;
        this.c4.bounces += 1;
        this.paletteIdx = (this.paletteIdx + 1) % PALETTES.length;
        this.plasma.addSplat(b.x / ARENA_W, b.y / ARENA_H, -22, 0, pal.ball[0] * 1.6, pal.ball[1] * 1.6, pal.ball[2] * 1.6, 6);
      }
    };

    checkHoriz(margin + 22, p[0], -1);
    checkHoriz(ARENA_H - margin, p[1], 1);
    checkVert(margin, p[2], -1);
    checkVert(ARENA_W - margin, p[3], 1);

    if (b.x < -12 || b.x > ARENA_W + 12 || b.y < -12 || b.y > ARENA_H + 12) {
      this.gameOver = true;
      this._updateOverlay();
    }

    this.plasma.addSplat(b.x / ARENA_W, b.y / ARENA_H, b.vx * 0.05, b.vy * 0.05, pal.ball[0] * 0.9, pal.ball[1] * 0.9, pal.ball[2] * 0.9, 4);
    this.plasma.step(dt);
    this._updateGameHud();
  }

  _stepAmbientMenu(dt) {
    this.ambientTime += dt;
    // Whisper-soft, moody deep-sapphire & burnt-amber wisps matching official v1.3b menu
    const t = this.ambientTime;
    const bx = 0.22 + Math.sin(t * 0.24) * 0.14;
    const by = 0.56 + Math.cos(t * 0.2) * 0.2;
    const ax = 0.78 + Math.cos(t * 0.22) * 0.14;
    const ay = 0.42 + Math.sin(t * 0.25) * 0.2;

    this.plasma.addSplat(bx, by, Math.cos(t * 0.32) * 0.55, Math.sin(t * 0.27) * 0.55, 0.005, 0.018, 0.062, 16);
    this.plasma.addSplat(ax, ay, Math.sin(t * 0.27) * 0.55, -Math.cos(t * 0.32) * 0.55, 0.056, 0.022, 0.005, 16);

    // Subtle interactive mouse swirl right on the menu
    const mdx = this.mouse.x - this.mouse.px;
    const mdy = this.mouse.y - this.mouse.py;
    if (Math.hypot(mdx, mdy) > 1.5) {
      this.plasma.addSplat(
        this.mouse.x / ARENA_W,
        this.mouse.y / ARENA_H,
        Math.max(-3.5, Math.min(3.5, mdx * 0.18)),
        Math.max(-3.5, Math.min(3.5, mdy * 0.18)),
        0.02,
        0.055,
        0.13,
        6
      );
    }

    this.plasma.step(dt);
  }

  // -------------------- RENDERING --------------------

  _drawGlowPaddle(x, y, w, h, fill, glow) {
    this.ctx.save();
    this.ctx.shadowColor = glow;
    this.ctx.shadowBlur = 22;
    this.ctx.fillStyle = fill;
    this.ctx.fillRect(x, y, w, h);
    this.ctx.strokeStyle = "rgba(255, 240, 255, 0.65)";
    this.ctx.lineWidth = 1.5;
    this.ctx.strokeRect(x, y, w, h);
    this.ctx.restore();
  }

  _drawPlasmaBall(x, y, r = BALL_RADIUS) {
    this.ctx.save();
    this.ctx.shadowColor = "#ffffff";
    this.ctx.shadowBlur = 16;
    this.ctx.beginPath();
    this.ctx.arc(x, y, r, 0, Math.PI * 2);
    this.ctx.fillStyle = "#08020c";
    this.ctx.fill();
    this.ctx.lineWidth = 2.6;
    this.ctx.strokeStyle = "#ffffff";
    this.ctx.stroke();
    this.ctx.restore();
  }

  _render() {
    const inGame =
      this.mode === "single" ||
      this.mode === "sandbox" ||
      this.mode === "classic4p" ||
      this.mode === "mp-playing";
    this.plasma.render(this.ctx, ARENA_W, ARENA_H, this.showParticles && inGame);

    const pal = this._pal();

    if (this.mode === "single") {
      // Visual PUSH beam / SUCK vortex indicator right at the player's paddle
      const leftFace = PADDLE_MARGIN + PADDLE_W;
      if (this.mouse.left && this.energy > 1 && !this.ballCaught) {
        const grad = this.ctx.createLinearGradient(leftFace, this.leftPadY, leftFace + 280, this.leftPadY);
        grad.addColorStop(0, "rgba(255, 130, 220, 0.42)");
        grad.addColorStop(1, "rgba(255, 130, 220, 0)");
        this.ctx.save();
        this.ctx.fillStyle = grad;
        this.ctx.beginPath();
        this.ctx.moveTo(leftFace, this.leftPadY - PADDLE_H * 0.45);
        this.ctx.lineTo(leftFace + 280, this.leftPadY - PADDLE_H * 1.15);
        this.ctx.lineTo(leftFace + 280, this.leftPadY + PADDLE_H * 1.15);
        this.ctx.lineTo(leftFace, this.leftPadY + PADDLE_H * 0.45);
        this.ctx.closePath();
        this.ctx.fill();
        this.ctx.restore();
      } else if (this.mouse.right && this.energy > 1) {
        const grad = this.ctx.createRadialGradient(leftFace + 10, this.leftPadY, 8, leftFace + 10, this.leftPadY, 175);
        grad.addColorStop(0, "rgba(80, 195, 255, 0.46)");
        grad.addColorStop(1, "rgba(80, 195, 255, 0)");
        this.ctx.save();
        this.ctx.fillStyle = grad;
        this.ctx.beginPath();
        this.ctx.arc(leftFace + 10, this.leftPadY, 175, -Math.PI * 0.48, Math.PI * 0.48);
        this.ctx.lineTo(leftFace + 10, this.leftPadY);
        this.ctx.closePath();
        this.ctx.fill();
        this.ctx.restore();
      }

      // Visual PUSH beam / SUCK vortex indicator on AI paddle too!
      const rightFace = ARENA_W - PADDLE_MARGIN - PADDLE_W;
      if (this.aiPushing && !this.aiCaught) {
        const grad = this.ctx.createLinearGradient(rightFace, this.rightPadY, rightFace - 280, this.rightPadY);
        grad.addColorStop(0, "rgba(255, 130, 220, 0.38)");
        grad.addColorStop(1, "rgba(255, 130, 220, 0)");
        this.ctx.save();
        this.ctx.fillStyle = grad;
        this.ctx.beginPath();
        this.ctx.moveTo(rightFace, this.rightPadY - PADDLE_H * 0.45);
        this.ctx.lineTo(rightFace - 280, this.rightPadY - PADDLE_H * 1.15);
        this.ctx.lineTo(rightFace - 280, this.rightPadY + PADDLE_H * 1.15);
        this.ctx.lineTo(rightFace, this.rightPadY + PADDLE_H * 0.45);
        this.ctx.closePath();
        this.ctx.fill();
        this.ctx.restore();
      } else if (this.aiSucking) {
        const grad = this.ctx.createRadialGradient(rightFace - 10, this.rightPadY, 8, rightFace - 10, this.rightPadY, 175);
        grad.addColorStop(0, "rgba(80, 195, 255, 0.42)");
        grad.addColorStop(1, "rgba(80, 195, 255, 0)");
        this.ctx.save();
        this.ctx.fillStyle = grad;
        this.ctx.beginPath();
        this.ctx.arc(rightFace - 10, this.rightPadY, 175, Math.PI * 0.52, Math.PI * 1.48);
        this.ctx.lineTo(rightFace - 10, this.rightPadY);
        this.ctx.closePath();
        this.ctx.fill();
        this.ctx.restore();
      }

      this._drawGlowPaddle(
        PADDLE_MARGIN,
        this.leftPadY - PADDLE_H / 2,
        PADDLE_W,
        PADDLE_H,
        pal.leftPad,
        pal.leftGlow
      );
      this._drawGlowPaddle(
        ARENA_W - PADDLE_MARGIN - PADDLE_W,
        this.rightPadY - PADDLE_H / 2,
        PADDLE_W,
        PADDLE_H,
        pal.rightPad,
        pal.rightGlow
      );
      this._drawPlasmaBall(this.ball.x, this.ball.y);
    } else if (this.mode === "sandbox") {
      this._drawPlasmaBall(this.ball.x, this.ball.y);
    } else if (this.mode === "classic4p") {
      const len = 90;
      const thick = 14;
      const margin = 22;
      const p = this.c4.paddles;
      this._drawGlowPaddle(p[0] - len / 2, margin + 22 - thick / 2, len, thick, pal.leftPad, pal.leftGlow);
      this._drawGlowPaddle(p[1] - len / 2, ARENA_H - margin - thick / 2, len, thick, pal.leftPad, pal.leftGlow);
      this._drawGlowPaddle(margin - thick / 2, p[2] - len / 2, thick, len, pal.rightPad, pal.rightGlow);
      this._drawGlowPaddle(ARENA_W - margin - thick / 2, p[3] - len / 2, thick, len, pal.rightPad, pal.rightGlow);
      this._drawPlasmaBall(this.c4.ball.x, this.c4.ball.y);
    } else if (this.mode === "mp-playing" && this.mpState) {
      this._renderMultiplayer(this.mpState);
    }
  }

  _renderMultiplayer(state) {
    const pal = this._pal();
    const sx = ARENA_W / 640;
    const sy = ARENA_H / 480;
    const pLenH = Math.max(40, this.mpPaddleLength * sx);
    const pLenV = Math.max(40, this.mpPaddleLength * sy);
    const thick = 14;

    // Instant client-side prediction for own paddle (0ms latency)
    const paddles = [
      state.paddles[0],
      state.paddles[1],
      state.paddles[2],
      state.paddles[3],
    ];
    if (this.mp.mySlot !== null && this.mpLocalPaddlePos !== null) {
      paddles[this.mp.mySlot] = this.mpLocalPaddlePos;
    }

    const topX = paddles[0] * sx;
    const botX = paddles[1] * sx;
    const leftY = paddles[2] * sy;
    const rightY = paddles[3] * sy;

    const mineFill = "rgba(255, 224, 92, 0.92)";
    const mineGlow = "#ffdd22";

    this._drawGlowPaddle(
      topX - pLenH / 2,
      10 * sy - thick / 2,
      pLenH,
      thick,
      this.mp.mySlot === 0 ? mineFill : pal.leftPad,
      this.mp.mySlot === 0 ? mineGlow : pal.leftGlow
    );
    this._drawGlowPaddle(
      botX - pLenH / 2,
      469 * sy - thick / 2,
      pLenH,
      thick,
      this.mp.mySlot === 1 ? mineFill : pal.leftPad,
      this.mp.mySlot === 1 ? mineGlow : pal.leftGlow
    );
    this._drawGlowPaddle(
      10 * sx - thick / 2,
      leftY - pLenV / 2,
      thick,
      pLenV,
      this.mp.mySlot === 2 ? mineFill : pal.rightPad,
      this.mp.mySlot === 2 ? mineGlow : pal.rightGlow
    );
    this._drawGlowPaddle(
      629 * sx - thick / 2,
      rightY - pLenV / 2,
      thick,
      pLenV,
      this.mp.mySlot === 3 ? mineFill : pal.rightPad,
      this.mp.mySlot === 3 ? mineGlow : pal.rightGlow
    );

    this._drawPlasmaBall(state.ball.x * sx, state.ball.y * sy);
  }

  // -------------------- LOOP --------------------

  _loop = (now) => {
    if (this.lastTime === null) this.lastTime = now;
    const dt = Math.min(0.05, (now - this.lastTime) / 1000.0);
    this.lastTime = now;

    // FPS counter
    this.fpsAccum += dt;
    this.fpsFrames += 1;
    if (this.fpsAccum >= 0.45) {
      this.fpsDisplay = Math.round(this.fpsFrames / this.fpsAccum);
      this.ui.cornerFps.textContent = `FPS: ${this.fpsDisplay}`;
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }

    // Dynamic decay: moody dark nebula in menu, lush swirling plasma in gameplay!
    if (this.mode === "single" || this.mode === "sandbox" || this.mode === "classic4p" || this.mode === "mp-playing") {
      this.plasma.densityDecay = 0.994;
      this.plasma.velocityDecay = 0.988;
    } else {
      this.plasma.densityDecay = 0.984;
      this.plasma.velocityDecay = 0.978;
    }

    if (this.mode === "single") {
      this._stepSinglePlayer(dt);
    } else if (this.mode === "sandbox") {
      this._stepSandbox(dt);
    } else if (this.mode === "classic4p") {
      this._stepClassic4P(dt);
    } else if (this.mode === "mp-playing") {
      this._stepMpPlasma(dt);
    } else {
      this._stepAmbientMenu(dt);
    }

    this._render();

    this.mouse.px = this.mouse.x;
    this.mouse.py = this.mouse.y;

    this.rafId = requestAnimationFrame(this._loop);
  };

  _stepMpPlasma(dt) {
    if (!this.mpState || this.mpState.paused) return;
    const pal = this._pal();
    const bx = this.mpState.ball.x / 640;
    const by = this.mpState.ball.y / 480;
    const vx = this.prevMpBall ? (bx - this.prevMpBall.x) * 45 : 8;
    const vy = this.prevMpBall ? (by - this.prevMpBall.y) * 45 : 8;
    this.prevMpBall = { x: bx, y: by };

    if ((this.mpState.bounces ?? 0) > this.prevMpBounces) {
      this.prevMpBounces = this.mpState.bounces;
      this.paletteIdx = (this.paletteIdx + 1) % PALETTES.length;
      this.plasma.addSplat(bx, by, vx * 1.4, vy * 1.4, pal.ball[0] * 1.8, pal.ball[1] * 1.8, pal.ball[2] * 1.8, 7);
    }

    // Render synchronized LMB PUSH / RMB SUCK plasma jets for all 4 multiplayer paddles
    const actions = this.mpState.actions || [0, 0, 0, 0];
    const p = this.mpState.paddles || [320, 320, 240, 240];
    const jetSpots = [
      [p[0] / 640, 24 / 480, 0, 26],
      [p[1] / 640, 456 / 480, 0, -26],
      [24 / 640, p[2] / 480, 26, 0],
      [616 / 640, p[3] / 480, -26, 0],
    ];
    for (let s = 0; s < 4; ++s) {
      const act = actions[s];
      if (act === 1) {
        const [jx, jy, fx, fy] = jetSpots[s];
        this.plasma.addSplat(jx, jy, fx, fy, pal.jet[0] * 1.1, pal.jet[1] * 1.1, pal.jet[2] * 1.1, 5);
      } else if (act === 2) {
        const [jx, jy, fx, fy] = jetSpots[s];
        this.plasma.addSplat(jx, jy, -fx * 0.85, -fy * 0.85, pal.suck[0] * 1.1, pal.suck[1] * 1.1, pal.suck[2] * 1.1, 5);
      }
    }

    this.plasma.addSplat(bx, by, vx * 0.45, vy * 0.45, pal.ball[0] * 0.9, pal.ball[1] * 0.9, pal.ball[2] * 0.9, 4);
    this.plasma.step(dt);
  }

  // -------------------- MULTIPLAYER --------------------

  _connectMp(roomCode) {
    this.ui.mpError.classList.add("hidden");
    const name = this.ui.inputName.value.trim() || "Player";
    const serverUrl = this.ui.inputServer.value.trim();

    this.ui.inputRoom.value = roomCode;
    const url = new URL(location.href);
    url.searchParams.set("room", roomCode);
    history.replaceState(null, "", url.toString());

    this.mp.connect(serverUrl, roomCode, name);
  }

  _showMpError(msg) {
    this.ui.mpError.textContent = msg;
    this.ui.mpError.classList.remove("hidden");
    if (this.mode === "lobby" || this.mode === "mp-playing") {
      this.ui.lobbyStatus.textContent = msg;
    }
  }

  _onMpOpen(roomCode) {
    this.myReady = false;
    this.ui.lobbyRoomCode.textContent = roomCode;
    this.ui.lobbyStatus.textContent = "CONNECTED";
    this._setMode("lobby");
  }

  _onMpLobby(lobby) {
    this.mpLobby = lobby;
    if (typeof lobby.paddleLength === "number" && lobby.paddleLength > 0) {
      this.mpPaddleLength = lobby.paddleLength;
    } else {
      this.mpPaddleLength = 40;
    }
    if (lobby.phase === "lobby") {
      this.prevMpBall = null;
      this.prevMpBounces = 0;
      this.mpLocalPaddlePos = null;
      this._setMode("lobby");
      this._renderLobby(lobby);
    } else if (lobby.phase === "playing") {
      this._setMode("mp-playing");
      this.ui.hudRoom.textContent = `ROOM: ${this.mp.roomCode}`;
      this.ui.hudSlot.textContent = `YOU: ${SLOT_NAMES[this.mp.mySlot] ?? "?"}`;
      this.ui.hudBounces.textContent = `BOUNCES: ${lobby.bounces ?? 0}`;
      this._updateOverlay();
    } else if (lobby.phase === "gameover") {
      this._setMode("mp-playing");
      this._updateOverlay();
    }
  }

  _onMpState(state) {
    this.mpState = state;
    if (this.mode !== "mp-playing") return;
    this.ui.hudBounces.textContent = `BOUNCES: ${state.bounces ?? 0}`;
    if (this.mpLobby) {
      this.mpLobby.paused = state.paused;
      this.mpLobby.phase = state.phase;
      this.mpLobby.missedBy = state.missedBy;
      this.mpLobby.bounces = state.bounces;
      this._updateOverlay();
    }
  }

  _onMpClose() {
    if (this.mode === "lobby" || this.mode === "mp-playing") {
      this._setMode("mp-connect");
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
    if (this.mode === "single" || this.mode === "classic4p") {
      if (this.gameOver) {
        this.ui.overlay.classList.remove("hidden");
        this.ui.overlayText.textContent = "GAME OVER";
        this.ui.overlayHint.textContent =
          this.mode === "single"
            ? `SCORE: ${this.score} • BEST: ${this.highScore}`
            : `BOUNCES: ${this.c4.bounces}`;
        this.ui.overlayActions.classList.remove("hidden");
        this.ui.btnOverlayLobby.classList.add("hidden");
        this.ui.btnOverlayRematch.classList.remove("hidden");
        this.ui.btnOverlayRematch.textContent = "PLAY AGAIN";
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
        const ms = this.mpLobby.missedBy;
        const name =
          ms !== null && this.mpLobby.slots[ms]
            ? `${SLOT_NAMES[ms]} (${this.mpLobby.slots[ms].name})`
            : ms !== null
            ? `${SLOT_NAMES[ms]} (AI BOT)`
            : "";
        this.ui.overlay.classList.remove("hidden");
        this.ui.overlayText.textContent = `GAME OVER — ${name} MISSED`;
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

  // -------------------- EVENTS --------------------

  _lockPointer() {
    if (document.pointerLockElement !== this.canvas && this.canvas.requestPointerLock) {
      try {
        const res = this.canvas.requestPointerLock();
        if (res && typeof res.catch === "function") res.catch(() => {});
      } catch {
        // ignore if browser refuses pointer lock
      }
    }
  }

  _unlockPointer() {
    if (document.pointerLockElement && document.exitPointerLock) {
      try {
        document.exitPointerLock();
      } catch {
        // ignore
      }
    }
  }

  _updateMouse(e) {
    let nx, ny;
    if (document.pointerLockElement === this.canvas) {
      // Relative movement while cursor is locked (never leaves the arena!)
      this.mouse.x = Math.max(0, Math.min(ARENA_W, this.mouse.x + e.movementX));
      this.mouse.y = Math.max(0, Math.min(ARENA_H, this.mouse.y + e.movementY));
      nx = this.mouse.x / ARENA_W;
      ny = this.mouse.y / ARENA_H;
    } else {
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      this.mouse.x = nx * ARENA_W;
      this.mouse.y = ny * ARENA_H;
    }

    if (this.mode === "mp-playing" && this.mp.mySlot !== null) {
      const slot = this.mp.mySlot;
      const half = Math.trunc(this.mpPaddleLength / 2);
      const isHoriz = slot === 0 || slot === 1;
      const minBound = 10 + half;
      const maxBound = (isHoriz ? 640 : 480) - 10 - half - 1;
      const raw = isHoriz ? Math.floor(nx * 639) : Math.floor(ny * 479);
      const clamped = Math.max(minBound, Math.min(maxBound, raw));
      this.mpLocalPaddlePos = clamped;
      const action = this.mouse.left ? 1 : this.mouse.right ? 2 : 0;
      this.mp.sendInput(clamped, action);
    }
  }

  _syncMpAction() {
    if (this.mode === "mp-playing" && this.mp.mySlot !== null && this.mpLocalPaddlePos !== null) {
      const action = this.mouse.left ? 1 : this.mouse.right ? 2 : 0;
      this.mp.sendInput(this.mpLocalPaddlePos, action);
    }
  }

  _syncSandboxButtons() {
    this.ui.sbLight?.classList.toggle("active", this.plasma.lighting3d);
    this.ui.sbVisc?.classList.toggle("active", this.plasma.viscosityEnabled);
    this.ui.sbBuoy?.classList.toggle("active", this.plasma.buoyancyEnabled);
    this.ui.sbGrav?.classList.toggle("active", this.plasma.gravityEnabled);
    this.ui.sbVort?.classList.toggle("active", this.plasma.vorticityEnabled);
    this.ui.sbJello?.classList.toggle("active", this.plasma.jelloEnabled);
  }

  _bindEvents() {
    // Populate colormap LUT dropdowns (all 11 colormaps)
    const populateColormaps = (selectEl) => {
      if (!selectEl) return;
      selectEl.innerHTML = "";
      for (const name of COLORMAP_NAMES) {
        const opt = document.createElement("option");
        opt.value = name;
        opt.textContent = `${name.toUpperCase()} COLORMAP`;
        selectEl.appendChild(opt);
      }
      selectEl.value = this.plasma.colormap;
    };
    populateColormaps(this.ui.sbColormap);
    populateColormaps(this.ui.optColormap);

    // Helper for Options tabs
    const showOptTab = (tab) => {
      this.optionsTab = tab;
      this.optionsOpen = true;
      const titles = {
        system: "SYSTEM OPTIONS",
        performance: "PERFORMANCE OPTIONS",
        fluid: "FLUID SETTINGS",
        game: "GAME SETTINGS",
      };
      this.ui.optionsPanelTitle.textContent = titles[tab] || "OPTIONS";
      this.ui.optTabSystem.classList.toggle("hidden", tab !== "system");
      this.ui.optTabPerformance.classList.toggle("hidden", tab !== "performance");
      this.ui.optTabFluid.classList.toggle("hidden", tab !== "fluid");
      this.ui.optTabGame.classList.toggle("hidden", tab !== "game");
      this.ui.optionsStack.querySelectorAll("[data-opt-tab]").forEach((b) => {
        b.classList.toggle("active", b.dataset.optTab === tab);
      });
      this.ui.optionsPanel.classList.remove("hidden");
    };

    // Main menu parallelogram buttons
    this.ui.btnOptions.addEventListener("click", () => {
      this.sfx.buttonPress();
      if (this.mode === "options") {
        this.optionsOpen = false;
        this._setMode("menu");
      } else {
        this.optionsOpen = false;
        this._setMode("options");
      }
    });
    this.ui.btnSolo.addEventListener("click", () => {
      this.sfx.buttonPress();
      this.startSinglePlayer();
      this._lockPointer();
    });
    this.ui.btnOpenMp.addEventListener("click", () => { this.sfx.buttonPress(); this._setMode("mp-connect"); });
    this.ui.btnSandbox.addEventListener("click", () => { this.sfx.buttonPress(); this.startSandbox(); });

    // Options vertical stack buttons
    this.ui.optionsStack.querySelectorAll("[data-opt-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.sfx.buttonPress();
        showOptTab(btn.dataset.optTab);
      });
    });
    this.ui.btnOptDefaults.addEventListener("click", () => {
      this.sfx.buttonPress();
      this.sfx.setVolume(85);
      this.ui.optSfxVol.value = "85";
      this.ui.optSfxVal.textContent = "85";
      this.plasma.presIter = 16;
      this.ui.optPresIter.value = "16";
      this.ui.optPresVal.textContent = "16";
      this.plasma.vorticity = 0.8;
      this.plasma.vorticityEnabled = true;
      this.ui.optVort.value = "8";
      this.ui.optVortVal.textContent = "0.8";
      this.plasma.viscosityEnabled = false;
      this.plasma.buoyancyEnabled = false;
      this.plasma.gravityEnabled = false;
      this.plasma.jelloEnabled = false;
      this.plasma.lighting3d = false;
      this.plasma.shaderMode = "plasma";
      this.plasma.colormap = "blackbody";
      this.fluidForceEnabled = true;
      this.showParticles = true;
      this.ui.optVisc.checked = false;
      this.ui.optBuoy.checked = false;
      this.ui.optGrav.checked = false;
      this.ui.optLight.checked = false;
      this.ui.optParticles.checked = true;
      this.ui.optFluidForce.checked = true;
      this.ui.optShader.value = "plasma";
      this.ui.optColormap.value = "blackbody";
      this.ui.sbShader.value = "plasma";
      this.ui.sbColormap.value = "blackbody";
      this._syncSandboxButtons();
    });

    // Sub-rail links
    this.ui.btnHighScores.addEventListener("click", () => {
      this.sfx.buttonPress();
      this.ui.overlay.classList.remove("hidden");
      this.ui.overlayText.textContent = `HIGH SCORE: ${this.highScore}`;
      this.ui.overlayHint.textContent = "SINGLE-PLAYER BEST RALLY";
      this.ui.overlayActions.classList.remove("hidden");
      this.ui.btnOverlayRematch.classList.add("hidden");
      this.ui.btnOverlayLobby.classList.add("hidden");
    });
    this.ui.btnHelp.addEventListener("click", () => { this.sfx.buttonPress(); this._setMode("help"); });
    this.ui.btnQuit.addEventListener("click", () => {
      this.sfx.buttonPress();
      this.startClassic4P();
      this._lockPointer();
    });

    // Options controls
    this.ui.optSfxVol.addEventListener("input", (e) => {
      const v = Number(e.target.value);
      this.sfx.setVolume(v);
      this.ui.optSfxVal.textContent = String(v);
    });
    this.ui.optLight.addEventListener("change", (e) => {
      this.plasma.lighting3d = e.target.checked;
      this._syncSandboxButtons();
    });
    this.ui.btnFullscreen.addEventListener("click", () => {
      if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
      else document.exitFullscreen?.();
    });
    this.ui.optPresIter.addEventListener("input", (e) => {
      const v = Number(e.target.value);
      this.plasma.presIter = v;
      this.ui.optPresVal.textContent = String(v);
    });
    this.ui.optParticles.addEventListener("change", (e) => {
      this.showParticles = e.target.checked;
    });
    this.ui.optVort.addEventListener("input", (e) => {
      const v = Number(e.target.value) / 10;
      this.plasma.vorticity = v;
      this.plasma.vorticityEnabled = v > 0;
      this.ui.optVortVal.textContent = v.toFixed(1);
      this._syncSandboxButtons();
    });
    this.ui.optFluidForce.addEventListener("change", (e) => {
      this.fluidForceEnabled = e.target.checked;
    });
    this.ui.optVisc.addEventListener("change", (e) => {
      this.plasma.viscosityEnabled = e.target.checked;
      this._syncSandboxButtons();
    });
    this.ui.optBuoy.addEventListener("change", (e) => {
      this.plasma.buoyancyEnabled = e.target.checked;
      this._syncSandboxButtons();
    });
    this.ui.optGrav.addEventListener("change", (e) => {
      this.plasma.gravityEnabled = e.target.checked;
      this._syncSandboxButtons();
    });
    this.ui.optPalette.addEventListener("change", (e) => {
      this.paletteIdx = Number(e.target.value) || 0;
    });
    this.ui.optColormap.addEventListener("change", (e) => {
      this.plasma.colormap = e.target.value;
      this.ui.sbColormap.value = e.target.value;
    });
    this.ui.optShader.addEventListener("change", (e) => {
      this.plasma.shaderMode = e.target.value;
      this.ui.sbShader.value = e.target.value;
    });
    this.ui.btnOptionsBack.addEventListener("click", () => {
      this.sfx.buttonPress();
      this.optionsOpen = false;
      this.ui.optionsPanel.classList.add("hidden");
    });
    this.ui.btnHelpBack.addEventListener("click", () => { this.sfx.buttonPress(); this._setMode("menu"); });

    // Sandbox Top & Bottom Toolbars
    this.ui.sbShader.addEventListener("change", (e) => {
      this.plasma.shaderMode = e.target.value;
      this.ui.optShader.value = e.target.value;
    });
    this.ui.sbLines.addEventListener("change", (e) => {
      this.plasma.lineMode = e.target.value;
    });
    this.ui.sbColormap.addEventListener("change", (e) => {
      this.plasma.colormap = e.target.value;
      this.ui.optColormap.value = e.target.value;
      this.plasma.shaderMode = "colormap";
      this.ui.sbShader.value = "colormap";
      this.ui.optShader.value = "colormap";
    });
    this.ui.sbLight.addEventListener("click", () => {
      this.plasma.lighting3d = !this.plasma.lighting3d;
      this.ui.optLight.checked = this.plasma.lighting3d;
      this._syncSandboxButtons();
    });
    this.ui.sbVisc.addEventListener("click", () => {
      this.plasma.viscosityEnabled = !this.plasma.viscosityEnabled;
      this.ui.optVisc.checked = this.plasma.viscosityEnabled;
      this._syncSandboxButtons();
    });
    this.ui.sbBuoy.addEventListener("click", () => {
      this.plasma.buoyancyEnabled = !this.plasma.buoyancyEnabled;
      this.ui.optBuoy.checked = this.plasma.buoyancyEnabled;
      this._syncSandboxButtons();
    });
    this.ui.sbGrav.addEventListener("click", () => {
      this.plasma.gravityEnabled = !this.plasma.gravityEnabled;
      this.ui.optGrav.checked = this.plasma.gravityEnabled;
      this._syncSandboxButtons();
    });
    this.ui.sbVort.addEventListener("click", () => {
      this.plasma.vorticityEnabled = !this.plasma.vorticityEnabled;
      this._syncSandboxButtons();
    });
    this.ui.sbJello.addEventListener("click", () => {
      this.plasma.jelloEnabled = !this.plasma.jelloEnabled;
      this._syncSandboxButtons();
    });
    this.ui.sbRandDye.addEventListener("click", () => {
      this.paletteIdx = (this.paletteIdx + 1) % PALETTES.length;
      const randMap = COLORMAP_NAMES[Math.floor(Math.random() * COLORMAP_NAMES.length)];
      this.plasma.colormap = randMap;
      this.ui.sbColormap.value = randMap;
      this.ui.optColormap.value = randMap;
    });
    this.ui.sbClear.addEventListener("click", () => this.plasma.clear());
    this.ui.sbHelp.addEventListener("click", () => this._setMode("help"));
    this.ui.sbExit.addEventListener("click", () => this._setMode("menu"));

    // Hover sound on menu buttons
    document.querySelectorAll(".para-btn, .stack-btn").forEach((el) => {
      el.addEventListener("mouseenter", () => this.sfx.buttonSelect());
    });

    // Multiplayer connect
    this.ui.btnBackMenu.addEventListener("click", () => this._setMode("menu"));
    this.ui.btnCreateRoom.addEventListener("click", () => this._connectMp(generateRoomCode(4)));
    this.ui.btnJoinRoom.addEventListener("click", () => this._connectMp(this.ui.inputRoom.value.trim().toUpperCase()));

    // Waiting lobby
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
      this.mp.setSlot(Number(card.dataset.slot));
    });
    this.ui.btnReady.addEventListener("click", () => this.mp.setReady(!this.myReady));
    this.ui.btnStartMp.addEventListener("click", () => this.mp.startGame());
    this.ui.btnLeaveRoom.addEventListener("click", () => {
      this.mp.disconnect();
      const url = new URL(location.href);
      url.searchParams.delete("room");
      history.replaceState(null, "", url.toString());
      this._setMode("menu");
    });

    // Overlay actions
    this.ui.btnOverlayRematch.addEventListener("click", () => {
      if (this.mode === "single") this.startSinglePlayer();
      else if (this.mode === "classic4p") this.startClassic4P();
      else if (this.mode === "mp-playing" && this.mp.isHost) this.mp.startGame();
    });
    this.ui.btnOverlayLobby.addEventListener("click", () => {
      if (this.mode === "mp-playing" && this.mp.isHost) this.mp.returnToLobby();
    });
    this.ui.btnOverlayMenu.addEventListener("click", () => {
      this.mp.disconnect();
      const url = new URL(location.href);
      url.searchParams.delete("room");
      history.replaceState(null, "", url.toString());
      this._setMode("menu");
    });

    // Canvas & window input
    this.canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    this.canvas.addEventListener("mousedown", () => {
      if ((this.mode === "single" || this.mode === "classic4p" || this.mode === "mp-playing") && !this.gameOver && !this.paused) {
        this._lockPointer();
      }
    });
    window.addEventListener("mousemove", (e) => this._updateMouse(e));
    window.addEventListener("mousedown", (e) => {
      if (e.button === 0) this.mouse.left = true;
      if (e.button === 2) this.mouse.right = true;
      this._syncMpAction();
    });
    window.addEventListener("mouseup", (e) => {
      if (e.button === 0) this.mouse.left = false;
      if (e.button === 2) this.mouse.right = false;
      this._syncMpAction();
    });

    window.addEventListener("keydown", (e) => {
      if (e.target.tagName === "INPUT") return;

      if (e.code === "Escape") {
        this.mp.disconnect();
        this._setMode("menu");
      } else if (e.code === "Space") {
        if (this.mode === "single" || this.mode === "classic4p" || this.mode === "sandbox") {
          e.preventDefault();
          if (this.gameOver) {
            if (this.mode === "single") this.startSinglePlayer();
            else this.startClassic4P();
          } else {
            this.paused = !this.paused;
            this._updateOverlay();
          }
        } else if (this.mode === "mp-playing") {
          e.preventDefault();
          if (this.mpLobby && this.mpLobby.phase === "playing") this.mp.togglePause();
          else if (this.mpLobby && this.mpLobby.phase === "gameover" && this.mp.isHost) this.mp.startGame();
        }
      } else if (e.key === "1") {
        this.plasma.shaderMode = "plasma";
      } else if (e.key === "2") {
        this.plasma.shaderMode = "density";
      } else if (e.key === "4") {
        this.plasma.shaderMode = "velocity";
      } else if (e.key === "5") {
        this.plasma.shaderMode = "curl";
      } else if (e.key === "6") {
        this.plasma.shaderMode = "pressure";
      } else if (e.key === "-" || e.key === "_") {
        this.paletteIdx = (this.paletteIdx + PALETTES.length - 1) % PALETTES.length;
        if (this.ui.optPalette) this.ui.optPalette.value = String(this.paletteIdx);
      } else if (e.key === "+" || e.key === "=") {
        this.paletteIdx = (this.paletteIdx + 1) % PALETTES.length;
        if (this.ui.optPalette) this.ui.optPalette.value = String(this.paletteIdx);
      } else if (e.code === "KeyV") {
        this.plasma.vorticityEnabled = !this.plasma.vorticityEnabled;
        this._syncSandboxButtons();
      } else if (e.code === "KeyL") {
        this.plasma.lighting3d = !this.plasma.lighting3d;
        if (this.ui.optLight) this.ui.optLight.checked = this.plasma.lighting3d;
        this._syncSandboxButtons();
      } else if (e.code === "KeyC" && this.mode === "sandbox") {
        this.plasma.clear();
      } else if (e.code === "KeyB" && this.mode === "sandbox") {
        this.plasma.buoyancyEnabled = !this.plasma.buoyancyEnabled;
        this._syncSandboxButtons();
      } else if (e.code === "KeyG" && this.mode === "sandbox") {
        this.plasma.gravityEnabled = !this.plasma.gravityEnabled;
        this._syncSandboxButtons();
      } else if (e.code === "KeyZ" && this.mode === "sandbox") {
        this.plasma.viscosityEnabled = !this.plasma.viscosityEnabled;
        this._syncSandboxButtons();
      } else if (e.code === "KeyJ" && this.mode === "sandbox") {
        this.plasma.jelloEnabled = !this.plasma.jelloEnabled;
        this._syncSandboxButtons();
      }
    });
  }
}

const ui = {
  canvas: document.getElementById("screen"),
  cornerTitle: document.getElementById("corner-title"),
  cornerFps: document.getElementById("corner-fps"),
  gameHud: document.getElementById("game-hud"),
  hudLeftBar: document.getElementById("hud-left-bar"),
  hudRightBar: document.getElementById("hud-right-bar"),
  hudLives: document.getElementById("hud-lives"),
  hudLevel: document.getElementById("hud-level"),
  sandboxTop: document.getElementById("sandbox-top"),
  sandboxBottom: document.getElementById("sandbox-bottom"),
  sbShader: document.getElementById("sb-shader"),
  sbLines: document.getElementById("sb-lines"),
  sbColormap: document.getElementById("sb-colormap"),
  sbLight: document.getElementById("sb-light"),
  sbVisc: document.getElementById("sb-visc"),
  sbBuoy: document.getElementById("sb-buoy"),
  sbGrav: document.getElementById("sb-grav"),
  sbVort: document.getElementById("sb-vort"),
  sbJello: document.getElementById("sb-jello"),
  sbRandDye: document.getElementById("sb-rand-dye"),
  sbClear: document.getElementById("sb-clear"),
  sbHelp: document.getElementById("sb-help"),
  sbExit: document.getElementById("sb-exit"),
  mpHud: document.getElementById("mp-hud"),
  hudRoom: document.getElementById("hud-room"),
  hudSlot: document.getElementById("hud-slot"),
  hudBounces: document.getElementById("hud-bounces"),
  menuPanel: document.getElementById("menu-panel"),
  optionsStack: document.getElementById("options-stack"),
  btnOptDefaults: document.getElementById("btn-opt-defaults"),
  btnOptions: document.getElementById("btn-options"),
  btnSolo: document.getElementById("btn-solo"),
  btnOpenMp: document.getElementById("btn-open-mp"),
  btnSandbox: document.getElementById("btn-sandbox"),
  btnHighScores: document.getElementById("btn-highscores"),
  btnHelp: document.getElementById("btn-help"),
  btnQuit: document.getElementById("btn-quit"),
  optionsPanel: document.getElementById("options-panel"),
  optionsPanelTitle: document.getElementById("options-panel-title"),
  optTabSystem: document.getElementById("opt-tab-system"),
  optTabPerformance: document.getElementById("opt-tab-performance"),
  optTabFluid: document.getElementById("opt-tab-fluid"),
  optTabGame: document.getElementById("opt-tab-game"),
  optSfxVol: document.getElementById("opt-sfx-vol"),
  optSfxVal: document.getElementById("opt-sfx-val"),
  optLight: document.getElementById("opt-light"),
  btnFullscreen: document.getElementById("btn-fullscreen"),
  optPresIter: document.getElementById("opt-pres-iter"),
  optPresVal: document.getElementById("opt-pres-val"),
  optParticles: document.getElementById("opt-particles"),
  optVort: document.getElementById("opt-vort"),
  optVortVal: document.getElementById("opt-vort-val"),
  optFluidForce: document.getElementById("opt-fluid-force"),
  optVisc: document.getElementById("opt-visc"),
  optBuoy: document.getElementById("opt-buoy"),
  optGrav: document.getElementById("opt-grav"),
  optPalette: document.getElementById("opt-palette"),
  optColormap: document.getElementById("opt-colormap"),
  optShader: document.getElementById("opt-shader"),
  btnOptionsBack: document.getElementById("btn-options-back"),
  helpPanel: document.getElementById("help-panel"),
  btnHelpBack: document.getElementById("btn-help-back"),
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

new PlasmaPongApp(ui);
