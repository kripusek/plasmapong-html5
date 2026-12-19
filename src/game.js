// Port of Source/PlasmaPong.cpp (PlasmaPong v0.7-alpha / TITLE "PlasmaPong v0.5")

import { PixelBuffer } from "./buffer.js";
import { Human } from "./control.js";
import { HorizPaddle, VertPaddle } from "./paddle.js";
import { Ball } from "./ball.js";
import { sign } from "./misc.js";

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

  constructor(canvas, overlayEl, overlayTextEl, overlayHintEl) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false });
    this.overlayEl = overlayEl;
    this.overlayTextEl = overlayTextEl;
    this.overlayHintEl = overlayHintEl;

    this.pixels = new PixelBuffer(PlasmaPong.WIDTH, PlasmaPong.HEIGHT, 0x000000);
    this.rafId = null;

    this._initState();
    this._bindEvents();
    this._renderFrame();
  }

  _initState() {
    this.quit = false;
    this.paused = false;
    this.frames = 0;
    this.seconds = 0.0;
    this.accumulator = 0.0;
    this.lastTime = null;
    this.baseSpeed = 100;

    this.drawObjects = [];
    this.balls = [];
    this.controls = [];
    this.paddles = [];

    this._initMouse();
    this._initBalls();
    this._initControls();
    this._initPaddles();
    this._updateOverlay();
  }

  _initMouse() {
    this.mouse = {
      x: Math.trunc(PlasmaPong.WIDTH / 2),
      y: Math.trunc(PlasmaPong.HEIGHT / 2),
      buttons: { left: false, middle: false, right: false },
    };
  }

  _initBalls() {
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
  }

  _initControls() {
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
  }

  _initPaddles() {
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

  _bouncePaddles(ball) {
    const pos = ball.pos();
    const prev = ball.previous();
    const speed = ball.speed();

    for (let i = 0; i < PlasmaPong.NUM_PADDLES; ++i) {
      const paddlePos = this.paddles[i].pos();
      const extent = Math.trunc(this.paddles[i].length() / 2);

      if (i === PlasmaPong.TOP || i === PlasmaPong.BOTTOM) {
        this._doBouncePaddle(
          paddlePos.y,
          paddlePos.x,
          extent,
          pos,
          prev,
          speed,
          "y",
          "x"
        );
      } else {
        this._doBouncePaddle(
          paddlePos.x,
          paddlePos.y,
          extent,
          pos,
          prev,
          speed,
          "x",
          "y"
        );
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
      }
    }
  }

  _stepSimulation(delta) {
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
        this._bouncePaddles(ball);

        const pos = ball.pos();
        if (
          pos.x < 0 ||
          pos.x >= PlasmaPong.WIDTH ||
          pos.y < 0 ||
          pos.y >= PlasmaPong.HEIGHT
        ) {
          this.quit = true;
        }
      }

      this.accumulator -= PlasmaPong.PHYSICS_STEP;
    }
  }

  _renderFrame() {
    for (let i = 0; i < this.drawObjects.length; ++i) {
      this.drawObjects[i].draw(this.pixels);
    }

    this.pixels.output(this.ctx);
    this.pixels.clear();
  }

  _updateOverlay() {
    if (this.quit) {
      this.overlayEl.classList.remove("hidden");
      this.overlayTextEl.textContent = "GAME OVER";
      this.overlayHintEl.textContent = "SPACE / CLICK TO RESTART";
    } else if (this.paused) {
      this.overlayEl.classList.remove("hidden");
      this.overlayTextEl.textContent = "PAUSED";
      this.overlayHintEl.textContent = "SPACE TO RESUME";
    } else {
      this.overlayEl.classList.add("hidden");
      this.overlayTextEl.textContent = "";
      this.overlayHintEl.textContent = "";
    }
  }

  _loop = (now) => {
    if (this.quit) {
      this.rafId = null;
      this._updateOverlay();
      return;
    }

    if (this.lastTime === null) {
      this.lastTime = now;
    }

    const delta = (now - this.lastTime) / 1000.0;
    this.lastTime = now;
    this.seconds += delta;

    this._stepSimulation(delta);
    this._renderFrame();
    ++this.frames;

    if (this.quit) {
      this.rafId = null;
      this._updateOverlay();
      return;
    }

    this.rafId = requestAnimationFrame(this._loop);
  };

  run() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
    }
    this.lastTime = null;
    this.rafId = requestAnimationFrame(this._loop);
  }

  restart() {
    this._initState();
    this._renderFrame();
    this.run();
  }

  _updateMouseFromEvent(e) {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const rawX = Math.floor(((e.clientX - rect.left) / rect.width) * PlasmaPong.WIDTH);
    const rawY = Math.floor(((e.clientY - rect.top) / rect.height) * PlasmaPong.HEIGHT);

    this.mouse.x = Math.max(0, Math.min(PlasmaPong.WIDTH - 1, rawX));
    this.mouse.y = Math.max(0, Math.min(PlasmaPong.HEIGHT - 1, rawY));
  }

  _bindEvents() {
    window.addEventListener("mousemove", (e) => {
      this._updateMouseFromEvent(e);
    });

    window.addEventListener("mousedown", (e) => {
      if (e.button === 0) this.mouse.buttons.left = true;
      if (e.button === 1) this.mouse.buttons.middle = true;
      if (e.button === 2) this.mouse.buttons.right = true;
      if (this.quit) {
        this.restart();
      }
    });

    window.addEventListener("mouseup", (e) => {
      if (e.button === 0) this.mouse.buttons.left = false;
      if (e.button === 1) this.mouse.buttons.middle = false;
      if (e.button === 2) this.mouse.buttons.right = false;
    });

    window.addEventListener("keydown", (e) => {
      if (e.code === "Escape") {
        this.quit = true;
        this._updateOverlay();
      } else if (e.code === "Space") {
        e.preventDefault();
        if (this.quit) {
          this.restart();
        } else {
          this.paused = !this.paused;
          this._updateOverlay();
        }
      }
    });

    window.addEventListener("blur", () => {
      if (!this.quit) {
        this.paused = true;
        this._updateOverlay();
      }
    });

    window.addEventListener("focus", () => {
      if (!this.quit) {
        this.paused = false;
        this.lastTime = null;
        this._updateOverlay();
      }
    });
  }
}

document.title = PlasmaPong.TITLE;

const canvas = document.getElementById("screen");
const overlayEl = document.getElementById("overlay");
const overlayTextEl = document.getElementById("overlay-text");
const overlayHintEl = document.getElementById("overlay-hint");

const game = new PlasmaPong(canvas, overlayEl, overlayTextEl, overlayHintEl);
game.run();
