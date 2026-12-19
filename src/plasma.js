// 2D Navier-Stokes fluid simulation ("Stable Fluids", Jos Stam GDC03)
// + Vorticity Confinement (Ron Fedkiw) for crisp swirling Plasma Pong eddies
// + 11 LUT colormaps, buoyancy, gravity, jello elasticity, and 3D lighting shading.

import { COLORMAP_LUTS } from "./colormaps.js";

const MAX_VEL = 28.0;
const MAX_DENS = 3.8;

export class PlasmaFluid {
  constructor(width = 110, height = 72) {
    this.w = width;
    this.h = height;
    this.size = (width + 2) * (height + 2);

    this.u = new Float32Array(this.size);
    this.v = new Float32Array(this.size);
    this.uPrev = new Float32Array(this.size);
    this.vPrev = new Float32Array(this.size);

    this.r = new Float32Array(this.size);
    this.g = new Float32Array(this.size);
    this.b = new Float32Array(this.size);
    this.rPrev = new Float32Array(this.size);
    this.gPrev = new Float32Array(this.size);
    this.bPrev = new Float32Array(this.size);

    this.curl = new Float32Array(this.size);
    this.pressure = new Float32Array(this.size);
    this.div = new Float32Array(this.size);
    this._tmp = new Float32Array(this.size);

    // High-energy swirling fluid defaults (fast jets, vivid long-lived vortices)
    this.presIter = 16;
    this.diffIter = 4;
    this.viscIter = 2;
    this.visc = 0.00025;
    this.diff = 0.00008;
    this.vorticity = 0.9;
    this.vorticityEnabled = true;
    this.viscosityEnabled = false;
    this.buoyancyEnabled = false;
    this.gravityEnabled = false;
    this.jelloEnabled = false;
    this.densityDecay = 0.996;
    this.velocityDecay = 0.992;
    this.advectScale = 60.0;

    // Rendering options
    this.shaderMode = "plasma"; // "plasma" | "colormap" | "density" | "velocity" | "curl" | "pressure"
    this.colormap = "blackbody";
    this.lighting3d = false;
    this.lineMode = "none"; // "none" | "velocity"

    // Tiny delicate glowing plasma flecks advected along fluid currents
    this.particles = [];
    for (let i = 0; i < 360; ++i) {
      this.particles.push({
        x: Math.random(),
        y: Math.random(),
        vx: 0,
        vy: 0,
        life: Math.random(),
      });
    }

    this.canvas = document.createElement("canvas");
    this.canvas.width = width;
    this.canvas.height = height;
    this.ctx = this.canvas.getContext("2d", { alpha: false });
    this.imageData = this.ctx.createImageData(width, height);
    this.data32 = new Uint32Array(this.imageData.data.buffer);
  }

  _idx(i, j) {
    return i + (this.w + 2) * j;
  }

  clear() {
    this.u.fill(0);
    this.v.fill(0);
    this.uPrev.fill(0);
    this.vPrev.fill(0);
    this.r.fill(0);
    this.g.fill(0);
    this.b.fill(0);
    this.rPrev.fill(0);
    this.gPrev.fill(0);
    this.bPrev.fill(0);
    this.curl.fill(0);
    this.pressure.fill(0);
    this.div.fill(0);
  }

  seedMenuBackdrop() {
    // Moody, subtle deep-sapphire (left) & warm burnt-amber (right) wisps
    this.addSplat(0.2, 0.55, 1.4, -0.6, 0.04, 0.14, 0.55, 16);
    this.addSplat(0.8, 0.42, -1.4, 0.6, 0.48, 0.17, 0.03, 16);
  }

  addSplat(nx, ny, fx, fy, cr, cg, cb, radius = 3) {
    const cx = Math.max(1, Math.min(this.w, Math.round(nx * this.w)));
    const cy = Math.max(1, Math.min(this.h, Math.round(ny * this.h)));
    const r2 = radius * radius;
    const invSigma = 1 / Math.max(0.9, r2 * 0.42);

    for (let dy = -radius; dy <= radius; ++dy) {
      const y = cy + dy;
      if (y < 1 || y > this.h) continue;
      for (let dx = -radius; dx <= radius; ++dx) {
        const x = cx + dx;
        if (x < 1 || x > this.w) continue;
        const d2 = dx * dx + dy * dy;
        if (d2 > r2) continue;
        const falloff = Math.exp(-d2 * invSigma);
        const idx = this._idx(x, y);
        const nu = this.u[idx] + fx * falloff;
        const nv = this.v[idx] + fy * falloff;
        this.u[idx] = Math.max(-MAX_VEL, Math.min(MAX_VEL, nu));
        this.v[idx] = Math.max(-MAX_VEL, Math.min(MAX_VEL, nv));
        this.r[idx] = Math.min(MAX_DENS, this.r[idx] + cr * falloff);
        this.g[idx] = Math.min(MAX_DENS, this.g[idx] + cg * falloff);
        this.b[idx] = Math.min(MAX_DENS, this.b[idx] + cb * falloff);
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

    const idx00 = this._idx(i0, j0);
    const idx01 = this._idx(i0, j1);
    const idx10 = this._idx(i1, j0);
    const idx11 = this._idx(i1, j1);

    return {
      x: s0 * (t0 * this.u[idx00] + t1 * this.u[idx01]) + s1 * (t0 * this.u[idx10] + t1 * this.u[idx11]),
      y: s0 * (t0 * this.v[idx00] + t1 * this.v[idx01]) + s1 * (t0 * this.v[idx10] + t1 * this.v[idx11]),
    };
  }

  step(dt) {
    const clampedDt = Math.min(0.03, Math.max(0.005, dt));

    if (this.buoyancyEnabled || this.gravityEnabled || this.jelloEnabled) {
      const stride = this.w + 2;
      for (let j = 1; j <= this.h; ++j) {
        let idx = 1 + stride * j;
        for (let i = 1; i <= this.w; ++i, ++idx) {
          const dens = (this.r[idx] + this.g[idx] + this.b[idx]) * 0.33;
          if (this.buoyancyEnabled) {
            this.v[idx] -= dens * 8.5 * clampedDt;
          }
          if (this.gravityEnabled) {
            this.v[idx] += 9.5 * clampedDt;
          }
          if (this.jelloEnabled) {
            this.u[idx] *= 0.92;
            this.v[idx] *= 0.92;
          }
        }
      }
    }

    if (this.vorticityEnabled && this.vorticity > 0) {
      this._applyVorticityConfinement(clampedDt);
    }

    this._velStep(clampedDt);
    this._densStep(this.r, this.rPrev, clampedDt);
    this._densStep(this.g, this.gPrev, clampedDt);
    this._densStep(this.b, this.bPrev, clampedDt);

    const vd = this.velocityDecay;
    const dd = this.densityDecay;
    for (let i = 0; i < this.size; ++i) {
      let uVal = this.u[i] * vd;
      let vVal = this.v[i] * vd;
      if (uVal > MAX_VEL) uVal = MAX_VEL;
      else if (uVal < -MAX_VEL) uVal = -MAX_VEL;
      if (vVal > MAX_VEL) vVal = MAX_VEL;
      else if (vVal < -MAX_VEL) vVal = -MAX_VEL;
      this.u[i] = uVal;
      this.v[i] = vVal;
      this.r[i] *= dd;
      this.g[i] *= dd;
      this.b[i] *= dd;
    }

    // Advect tiny delicate sparks
    for (let i = 0; i < this.particles.length; ++i) {
      const p = this.particles[i];
      const vel = this.sampleVelocity(p.x, p.y);
      p.vx = vel.x * 0.028;
      p.vy = vel.y * 0.028;
      p.x += p.vx * clampedDt * 8.5;
      p.y += p.vy * clampedDt * 8.5;
      p.life -= clampedDt * 0.22;

      if (p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1 || p.life <= 0) {
        p.x = Math.random();
        p.y = Math.random();
        p.life = 0.55 + Math.random() * 0.45;
        p.vx = 0;
        p.vy = 0;
      }
    }
  }

  _applyVorticityConfinement(dt) {
    const stride = this.w + 2;
    // Scale up so curl confinement actively spins real mushroom clouds & eddies!
    const eps = this.vorticity * 14.0;

    for (let j = 1; j <= this.h; ++j) {
      let idx = 1 + stride * j;
      for (let i = 1; i <= this.w; ++i, ++idx) {
        const dvdx = (this.v[idx + 1] - this.v[idx - 1]) * 0.5;
        const dudy = (this.u[idx + stride] - this.u[idx - stride]) * 0.5;
        this.curl[idx] = dvdx - dudy;
      }
    }

    for (let j = 2; j < this.h; ++j) {
      let idx = 2 + stride * j;
      for (let i = 2; i < this.w; ++i, ++idx) {
        const cL = Math.abs(this.curl[idx - 1]);
        const cR = Math.abs(this.curl[idx + 1]);
        const cD = Math.abs(this.curl[idx - stride]);
        const cU = Math.abs(this.curl[idx + stride]);

        let nx = (cR - cL) * 0.5;
        let ny = (cU - cD) * 0.5;
        const len = Math.hypot(nx, ny);
        if (len > 1e-5) {
          nx /= len;
          ny /= len;
          const wVal = Math.max(-5, Math.min(5, this.curl[idx]));
          this.u[idx] = Math.max(-MAX_VEL, Math.min(MAX_VEL, this.u[idx] + eps * ny * wVal * dt));
          this.v[idx] = Math.max(-MAX_VEL, Math.min(MAX_VEL, this.v[idx] - eps * nx * wVal * dt));
        }
      }
    }
  }

  _velStep(dt) {
    const viscVal = this.viscosityEnabled ? this.visc * 8.0 : this.visc;

    this.uPrev.set(this.u);
    this._diffuse(1, this.u, this.uPrev, viscVal, dt, this.viscIter);

    this.vPrev.set(this.v);
    this._diffuse(2, this.v, this.vPrev, viscVal, dt, this.viscIter);

    this._project(this.u, this.v, this.pressure, this.div);

    this.uPrev.set(this.u);
    this.vPrev.set(this.v);

    this._advect(1, this.u, this.uPrev, this.uPrev, this.vPrev, dt);
    this._advect(2, this.v, this.vPrev, this.uPrev, this.vPrev, dt);

    this._project(this.u, this.v, this.pressure, this.div);
  }

  _densStep(x, x0, dt) {
    x0.set(x);
    this._diffuse(0, x, x0, this.diff, dt, this.diffIter);
    x0.set(x);
    this._advect(0, x, x0, this.u, this.v, dt);
  }

  _diffuse(bnd, x, x0, diff, dt, iters) {
    const a = dt * diff * this.w * this.h;
    const c = 1 + 4 * a;
    const stride = this.w + 2;

    for (let k = 0; k < iters; ++k) {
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
    // Fast advection so plasma jets shoot across the full arena and curl into eddies
    const dt0 = dt * this.advectScale;
    const maxX = this.w + 0.5;
    const maxY = this.h + 0.5;
    const stride = this.w + 2;

    for (let j = 1; j <= this.h; ++j) {
      let idx = 1 + stride * j;
      for (let i = 1; i <= this.w; ++i, ++idx) {
        let x = i - dt0 * u[idx];
        let y = j - dt0 * v[idx];

        if (x < 0.5) x = 0.5;
        if (x > maxX) x = maxX;
        const i0 = Math.floor(x);
        const i1 = i0 + 1;

        if (y < 0.5) y = 0.5;
        if (y > maxY) y = maxY;
        const j0 = Math.floor(y);
        const j1 = j0 + 1;

        const s1 = x - i0;
        const s0 = 1 - s1;
        const t1 = y - j0;
        const t0 = 1 - t1;

        const row0 = stride * j0;
        const row1 = stride * j1;
        d[idx] =
          s0 * (t0 * d0[i0 + row0] + t1 * d0[i0 + row1]) +
          s1 * (t0 * d0[i1 + row0] + t1 * d0[i1 + row1]);
      }
    }
    this._setBnd(bnd, d);
  }

  _project(u, v, p, div) {
    const stride = this.w + 2;

    for (let j = 1; j <= this.h; ++j) {
      let idx = 1 + stride * j;
      for (let i = 1; i <= this.w; ++i, ++idx) {
        div[idx] = -0.5 * ((u[idx + 1] - u[idx - 1]) + (v[idx + stride] - v[idx - stride]));
        p[idx] = 0;
      }
    }
    this._setBnd(0, div);
    this._setBnd(0, p);

    for (let k = 0; k < this.presIter; ++k) {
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
        u[idx] -= 0.5 * (p[idx + 1] - p[idx - 1]);
        v[idx] -= 0.5 * (p[idx + stride] - p[idx - stride]);
      }
    }
    this._setBnd(1, u);
    this._setBnd(2, v);
  }

  _setBnd(bnd, x) {
    const w = this.w;
    const h = this.h;
    const stride = w + 2;

    for (let i = 1; i <= w; ++i) {
      x[i] = bnd === 2 ? -x[i + stride] : x[i + stride];
      x[i + (h + 1) * stride] = bnd === 2 ? -x[i + h * stride] : x[i + h * stride];
    }
    for (let j = 1; j <= h; ++j) {
      x[j * stride] = bnd === 1 ? -x[1 + j * stride] : x[1 + j * stride];
      x[w + 1 + j * stride] = bnd === 1 ? -x[w + j * stride] : x[w + j * stride];
    }

    x[0] = 0.5 * (x[1] + x[stride]);
    x[(h + 1) * stride] = 0.5 * (x[1 + (h + 1) * stride] + x[h * stride]);
    x[w + 1] = 0.5 * (x[w] + x[w + 1 + stride]);
    x[w + 1 + (h + 1) * stride] = 0.5 * (x[w + (h + 1) * stride] + x[w + 1 + h * stride]);
  }

  render(targetCtx, targetW, targetH, showParticles = true) {
    const stride = this.w + 2;
    const mode = this.shaderMode;
    let out = 0;

    for (let j = 1; j <= this.h; ++j) {
      let idx = 1 + stride * j;
      for (let i = 1; i <= this.w; ++i, ++idx, ++out) {
        let rByte = 0;
        let gByte = 0;
        let bByte = 0;

        if (mode === "velocity") {
          rByte = Math.min(255, Math.floor(Math.abs(this.u[idx]) * 42));
          gByte = Math.min(255, Math.floor(Math.abs(this.v[idx]) * 42));
          bByte = Math.min(255, Math.floor(Math.hypot(this.u[idx], this.v[idx]) * 26));
        } else if (mode === "curl") {
          const c = this.curl[idx] * 90;
          rByte = c > 0 ? Math.min(255, Math.floor(c)) : 0;
          bByte = c < 0 ? Math.min(255, Math.floor(-c)) : 0;
          gByte = Math.min(255, Math.floor(Math.abs(c) * 0.3));
        } else if (mode === "pressure") {
          const p = this.pressure[idx] * 1400;
          rByte = p > 0 ? Math.min(255, Math.floor(p)) : 0;
          gByte = Math.min(255, Math.floor(Math.abs(p) * 0.65));
          bByte = p < 0 ? Math.min(255, Math.floor(-p)) : 0;
        } else if (mode === "density") {
          const d = (this.r[idx] + this.g[idx] + this.b[idx]) * 0.35;
          const v = Math.min(255, Math.floor((1 - Math.exp(-d * 1.1)) * 255));
          rByte = v;
          gByte = v;
          bByte = v;
        } else if (mode === "colormap") {
          const lut = COLORMAP_LUTS[this.colormap] || COLORMAP_LUTS.blackbody;
          const dens = (this.r[idx] + this.g[idx] + this.b[idx]) * 0.38;
          const lutIdx = Math.min(255, Math.max(0, Math.floor((1 - Math.exp(-dens * 1.0)) * 255))) * 3;
          rByte = lut[lutIdx];
          gByte = lut[lutIdx + 1];
          bByte = lut[lutIdx + 2];
        } else {
          // Electric Plasma Pong tone curve: deep dark voids + rich saturated neon swirls
          const rr = this.r[idx];
          const gg = this.g[idx];
          const bb = this.b[idx];
          const lum = rr * 0.25 + gg * 0.4 + bb * 0.35;
          const core = lum > 2.2 ? (lum - 2.2) * 0.16 : 0;
          rByte = Math.min(255, Math.floor(Math.pow(1 - Math.exp(-(rr + core) * 1.1), 1.12) * 255));
          gByte = Math.min(255, Math.floor(Math.pow(1 - Math.exp(-(gg + core) * 1.1), 1.12) * 255));
          bByte = Math.min(255, Math.floor(Math.pow(1 - Math.exp(-(bb + core) * 1.1), 1.12) * 255));
        }

        if (this.lighting3d) {
          const dR = this.r[idx + 1] + this.g[idx + 1] + this.b[idx + 1];
          const dL = this.r[idx - 1] + this.g[idx - 1] + this.b[idx - 1];
          const dD = this.r[idx + stride] + this.g[idx + stride] + this.b[idx + stride];
          const dU = this.r[idx - stride] + this.g[idx - stride] + this.b[idx - stride];
          const shade = Math.max(0.45, Math.min(1.65, 1.0 + ((dL - dR) + (dU - dD)) * 0.28));
          rByte = Math.min(255, Math.floor(rByte * shade));
          gByte = Math.min(255, Math.floor(gByte * shade));
          bByte = Math.min(255, Math.floor(bByte * shade));
        }

        this.data32[out] = ((0xff << 24) | (bByte << 16) | (gByte << 8) | rByte) >>> 0;
      }
    }

    this.ctx.putImageData(this.imageData, 0, 0);

    targetCtx.save();
    targetCtx.imageSmoothingEnabled = true;
    targetCtx.imageSmoothingQuality = "high";
    targetCtx.drawImage(this.canvas, 0, 0, targetW, targetH);

    if (this.lineMode === "velocity") {
      targetCtx.strokeStyle = "rgba(180, 225, 255, 0.55)";
      targetCtx.lineWidth = 1;
      const step = 4;
      for (let j = 2; j < this.h; j += step) {
        for (let i = 2; i < this.w; i += step) {
          const idx = this._idx(i, j);
          const vx = this.u[idx];
          const vy = this.v[idx];
          if (Math.hypot(vx, vy) < 0.25) continue;
          const px = (i / this.w) * targetW;
          const py = (j / this.h) * targetH;
          targetCtx.beginPath();
          targetCtx.moveTo(px, py);
          targetCtx.lineTo(px + vx * 2.5, py + vy * 2.5);
          targetCtx.stroke();
        }
      }
    }

    // Delicate glowing flecks — strictly capped length (max 10px), never giant white sticks!
    if (showParticles && (mode === "plasma" || mode === "colormap")) {
      targetCtx.globalCompositeOperation = "lighter";
      for (let i = 0; i < this.particles.length; ++i) {
        const p = this.particles[i];
        const dxRaw = p.vx * targetW * 0.045;
        const dyRaw = p.vy * targetH * 0.045;
        const len = Math.hypot(dxRaw, dyRaw);
        if (len < 0.8) continue;
        const scale = len > 10 ? 10 / len : 1;
        const px = p.x * targetW;
        const py = p.y * targetH;
        const alpha = Math.min(0.42, len * 0.07) * Math.min(1, p.life * 2);
        targetCtx.strokeStyle = `rgba(255, 225, 255, ${alpha.toFixed(2)})`;
        targetCtx.lineWidth = 1.25;
        targetCtx.beginPath();
        targetCtx.moveTo(px, py);
        targetCtx.lineTo(px - dxRaw * scale, py - dyRaw * scale);
        targetCtx.stroke();
      }
    }
    targetCtx.restore();
  }
}
