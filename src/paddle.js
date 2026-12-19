// Port of Source/Paddle.h and Source/Paddle.cpp

export class Paddle {
  static COLOR = 0x00ff00;

  constructor(pos, length, control) {
    this._pos = { x: pos.x, y: pos.y };
    this._length = length;
    this.control = control;
  }

  pos() {
    return this._pos;
  }

  length() {
    return this._length;
  }

  update() {
    throw new Error("Paddle.update() must be implemented by subclass");
  }

  draw(_buffer) {
    throw new Error("Paddle.draw() must be implemented by subclass");
  }
}

export class HorizPaddle extends Paddle {
  update() {
    this._pos.x = this.control.poll();
  }

  draw(buffer) {
    const half = Math.trunc(this._length / 2);
    for (let x = this._pos.x - half; x <= this._pos.x + half; ++x) {
      buffer.setPixel(x, this._pos.y, Paddle.COLOR);
    }
  }
}

export class VertPaddle extends Paddle {
  update() {
    this._pos.y = this.control.poll();
  }

  draw(buffer) {
    const half = Math.trunc(this._length / 2);
    for (let y = this._pos.y - half; y <= this._pos.y + half; ++y) {
      buffer.setPixel(this._pos.x, y, Paddle.COLOR);
    }
  }
}
