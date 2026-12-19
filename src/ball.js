// Port of Source/Ball.h, Source/Ball.hpp, and Source/Ball.cpp

import { sign } from "./misc.js";

export class Ball {
  static COLOR = 0xffdd22;

  constructor(radius = 0, pos = { x: 0, y: 0 }, speed = { x: 0, y: 0 }, physicsRate = 0) {
    this._radius = radius;
    this._pos = { x: pos.x, y: pos.y };
    this._previous = { x: pos.x, y: pos.y };
    this._speed = { x: speed.x, y: speed.y };
    this.fraction = { x: 0, y: 0 };
    this.PHYSICS_RATE = physicsRate;
  }

  pos() {
    return this._pos;
  }

  previous() {
    return this._previous;
  }

  speed() {
    return this._speed;
  }

  update() {
    this._previous.x = this._pos.x;
    this._previous.y = this._pos.y;

    this._move("x");
    this._move("y");
  }

  draw(buffer) {
    // Matches Ball::draw strictly: [pos - radius, pos + radius) (2x2 for radius=1)
    for (let y = this._pos.y - this._radius; y < this._pos.y + this._radius; ++y) {
      for (let x = this._pos.x - this._radius; x < this._pos.x + this._radius; ++x) {
        buffer.setPixel(x, y, Ball.COLOR);
      }
    }
  }

  _move(axis) {
    const speed = this._speed[axis];
    this.fraction[axis] += sign(speed) * (Math.abs(speed) % this.PHYSICS_RATE);

    if (this.fraction[axis] < 0) {
      this.fraction[axis] += this.PHYSICS_RATE;
      this._pos[axis] -= 1;
    } else if (this.fraction[axis] >= this.PHYSICS_RATE) {
      this.fraction[axis] -= this.PHYSICS_RATE;
      this._pos[axis] += 1;
    }

    this._pos[axis] += Math.trunc(speed / this.PHYSICS_RATE);
  }
}
