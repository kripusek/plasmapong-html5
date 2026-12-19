// Port of Source/Control.h and Source/Control.cpp

import { scale } from "./misc.js";

export class Control {
  constructor(min = 0, max = 0) {
    this.range = { min, max };
  }

  poll() {
    throw new Error("Control.poll() must be implemented by subclass");
  }
}

export class Human extends Control {
  constructor(mouse, axis, inputRange, outputRange, invert = false) {
    super(outputRange.min, outputRange.max);
    this.mouse = mouse;
    this.axis = axis;
    this.inputRange = inputRange;
    this.invert = invert;
  }

  poll() {
    const axisValue = this.mouse[this.axis];
    const physical = this.invert ? this.inputRange.max - axisValue : axisValue;
    return scale(
      physical,
      this.inputRange.min,
      this.inputRange.max,
      this.range.min,
      this.range.max
    );
  }
}
