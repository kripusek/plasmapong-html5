// 11 256-entry RGB LUT colormaps for real-time Plasma Pong shading
// Clean programmatic ramps matching classic scientific & neon palettes.

const STOPS = {
  blackbody: [
    [0, 0, 0],
    [255, 102, 0],
    [255, 210, 0],
  ],
  neon: [
    [0, 0, 0],
    [230, 0, 128],
    [255, 0, 255],
  ],
  inferno: [
    [0, 0, 0],
    [128, 0, 0],
    [255, 0, 0],
    [255, 128, 0],
    [255, 204, 0],
    [255, 255, 51],
  ],
  crimson: [
    [0, 0, 0],
    [160, 12, 42],
    [255, 64, 96],
    [255, 215, 225],
  ],
  infrared: [
    [0, 0, 0],
    [25, 0, 120],
    [165, 0, 165],
    [255, 50, 0],
    [255, 240, 60],
  ],
  spectrum: [
    [0, 0, 0],
    [40, 80, 255],
    [0, 235, 215],
    [90, 255, 65],
    [255, 225, 30],
    [255, 55, 45],
  ],
  autumn: [
    [0, 0, 0],
    [175, 40, 0],
    [255, 125, 0],
    [255, 230, 75],
  ],
  spring: [
    [0, 0, 0],
    [220, 40, 165],
    [255, 165, 85],
    [255, 245, 90],
  ],
  summer: [
    [0, 0, 0],
    [0, 130, 90],
    [60, 200, 100],
    [245, 255, 105],
  ],
  winter: [
    [0, 0, 0],
    [0, 70, 200],
    [0, 195, 255],
    [130, 255, 220],
  ],
  ink: [
    [0, 0, 0],
    [35, 55, 125],
    [135, 165, 220],
    [245, 248, 255],
  ],
};

export const COLORMAP_NAMES = Object.keys(STOPS);

function buildLut(stops) {
  const lut = new Uint8Array(256 * 3);
  const segs = stops.length - 1;
  for (let i = 0; i < 256; ++i) {
    const t = (i / 255) * segs;
    const s = Math.min(segs - 1, Math.floor(t));
    const f = t - s;
    const a = stops[s];
    const b = stops[s + 1];
    lut[i * 3] = Math.round(a[0] + (b[0] - a[0]) * f);
    lut[i * 3 + 1] = Math.round(a[1] + (b[1] - a[1]) * f);
    lut[i * 3 + 2] = Math.round(a[2] + (b[2] - a[2]) * f);
  }
  return lut;
}

export const COLORMAP_LUTS = {};
for (const name of COLORMAP_NAMES) {
  COLORMAP_LUTS[name] = buildLut(STOPS[name]);
}
