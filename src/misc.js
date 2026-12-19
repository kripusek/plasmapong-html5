// Port of Source/Miscelanious.h (Studio_H namespace)

/**
 * Returns 1 if num >= 0, -1 if num < 0.
 * Matches Studio_H::sign exactly (note: sign(0) === 1).
 */
export function sign(num) {
  return num >= 0 ? 1 : -1;
}

/**
 * Integer range scaling matching Studio_H::scale<int> with C++ truncation toward zero.
 */
export function scale(num, inMin, inMax, outMin, outMax) {
  return Math.trunc(((num - inMin) * (outMax - outMin)) / (inMax - inMin)) + outMin;
}
