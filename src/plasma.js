// High-intensity 2D Navier-Stokes fluid simulation ("Stable Fluids", Jos Stam)
// Tuned to replicate the rich glowing plasma aesthetic of Plasma Pong v1.3b

export class PlasmaFluid {
  constructor(width = 112, height = 72, iter = 6) {
    this.w = width;
    this.h = height;
    this.iter = iter;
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
    this._tmp = new Float32Array(this.size);

    this.visc = 0.00004;
    this.diff = 0.00018;
    this.densityDecay = 0.992;
    this.velocityDecay = 0.994;

    // Advected glowing plasma flecks/sparks
    this.particles = [];
    for (let i = 0; i < 420; ++i) {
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
  }

  /**
   * Seed the fluid with the signature Plasma Pong v1.3b menu backdrop
   * (deep glowing sapphire blue on the left, warm amber/orange on the right).
   */
  seedMenuBackdrop() {
    this.addSplat(0.24, 0.45, 8, -4, 0.12, 0.42, 1.55, 16);
    this.addSplat(0.38, 0.72, 6, -6, 0.08, 0.35, 1.35, 14);
    this.addSplat(0.76, 0.28, -7, 5, 1.35, 0.52, 0.12, 15);
    this.addSplat(0.84, 0.64, -5, -4, 1.05, 0.38, 0.08, 12);
  }

  /**
   * Inject velocity and RGB plasma density at normalized screen coords (0..1, 0..1).
   */
  addSplat(nx, ny, fx, fy, cr, cg, cb, radius = 3) {
    const cx = Math.max(1, Math.min(this.w, Math.round(nx * this.w)));
    const cy = Math.max(1, Math.min(this.h, Math.round(ny * this.h)));
    const r2 = radius * radius;
    const invSigma = 1 / Math.max(0.9, r2 * 0.48);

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
        this.u[idx] += fx * falloff;
        this.v[idx] += fy * falloff;
        this.r[idx] = Math.min(5.0, this.r[idx] + cr * falloff);
        this.g[idx] = Math.min(5.0, this.g[idx] + cg * falloff);
        this.b[idx] = Math.min(5.0, this.b[idx] + cb * falloff);
      }
    }
  }

  /**
   * Sample fluid velocity at normalized coordinates (0..1, 0..1).
   */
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

    const vx =
      s0 * (t0 * this.u[idx00] + t1 * this.u[idx01]) +
      s1 * (t0 * this.u[idx10] + t1 * this.u[idx11]);
    const vy =
      s0 * (t0 * this.v[idx00] + t1 * this.v[idx01]) +
      s1 * (t0 * this.v[idx10] + t1 * this.v[idx11]);
    return { x: vx, y: vy };
  }

  step(dt) {
    const clampedDt = Math.min(0.03, Math.max(0.005, dt));

    this._velStep(clampedDt);
    this._densStep(this.r, this.rPrev, clampedDt);
    this._densStep(this.g, this.gPrev, clampedDt);
    this._densStep(this.b, this.bPrev, clampedDt);

    const vd = this.velocityDecay;
    const dd = this.densityDecay;
    for (let i = 0; i < this.size; ++i) {
      this.u[i] *= vd;
      this.v[i] *= vd;
      this.r[i] *= dd;
      this.g[i] *= dd;
      this.b[i] *= dd;
    }

    // Advect glowing plasma particles along the velocity field
    for (let i = 0; i < this.particles.length; ++i) {
      const p = this.particles[i];
      const vel = this.sampleVelocity(p.x, p.y);
      p.vx = vel.x * 0.08;
      p.vy = vel.y * 0.08;
      p.x += p.vx * clampedDt * 18;
      p.y += p.vy * clampedDt * 18;
      p.life -= clampedDt * 0.16;

      if (p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1 || p.life <= 0) {
        p.x = Math.random();
        p.y = Math.random();
        p.life = 0.6 + Math.random() * 0.4;
        p.vx = 0;
        p.vy = 0;
      }
    }
  }

  _velStep(dt) {
    let tmp;
    tmp = this.uPrev; this.uPrev = this.u; this.u = tmp;
    this._diffuse(1, this.u, this.uPrev, this.visc, dt);

    tmp = this.vPrev; this.vPrev = this.v; this.v = tmp;
    this._diffuse(2, this.v, this.vPrev, this.visc, dt);

    this._project(this.u, this.v, this.uPrev, this.vPrev);

    tmp = this.uPrev; this.uPrev = this.u; this.u = tmp;
    tmp = this.vPrev; this.vPrev = this.v; this.v = tmp;

    this._advect(1, this.u, this.uPrev, this.uPrev, this.vPrev, dt);
    this._advect(2, this.v, this.vPrev, this.uPrev, this.vPrev, dt);

    this._project(this.u, this.v, this.uPrev, this.vPrev);
  }

  _densStep(x, x0, dt) {
    this._tmp.set(x);
    this._diffuse(0, x0, this._tmp, this.diff, dt);
    this._advect(0, x, x0, this.u, this.v, dt);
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
        let x = i - dt0x * u[idx];
        let y = j - dt0y * v[idx];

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
    const hx = 1.0 / this.w;
    const hy = 1.0 / this.h;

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
    let out = 0;

    for (let j = 1; j <= this.h; ++j) {
      let idx = 1 + stride * j;
      for (let i = 1; i <= this.w; ++i, ++idx, ++out) {
        // Vivid HDR-like plasma tone mapping (soft white-hot cores, deep saturated shadows)
        const rr = this.r[idx];
        const gg = this.g[idx];
        const bb = this.b[idx];

        const lum = rr * 0.25 + gg * 0.4 + bb * 0.35;
        const boost = lum > 1.2 ? (lum - 1.2) * 0.35 : 0;

        const rVal = rr + boost;
        const gVal = gg + boost;
        const bVal = bb + boost;

        const rByte = Math.min(255, Math.floor((1 - Math.exp(-rVal * 1.15)) * 255));
        const gByte = Math.min(255, Math.floor((1 - Math.exp(-gVal * 1.15)) * 255));
        const bByte = Math.min(255, Math.floor((1 - Math.exp(-bVal * 1.15)) * 255));

        this.data32[out] = ((0xff << 24) | (bByte << 16) | (gByte << 8) | rByte) >>> 0;
      }
    }

    this.ctx.putImageData(this.imageData, 0, 0);

    targetCtx.save();
    targetCtx.imageSmoothingEnabled = true;
    targetCtx.imageSmoothingQuality = "high";
    targetCtx.drawImage(this.canvas, 0, 0, targetW, targetH);

    // Subtle luminous particle sparks moving along fluid currents
    if (showParticles) {
      targetCtx.globalCompositeOperation = "lighter";
      for (let i = 0; i < this.particles.length; ++i) {
        const p = this.particles[i];
        const speed = Math.hypot(p.vx, p.vy);
        if (speed < 0.015) continue;
        const px = p.x * targetW;
        const py = p.y * targetH;
        const alpha = Math.min(0.65, speed * 2.2) * Math.min(1, p.life * 2);
        targetCtx.strokeStyle = `rgba(255, 225, 255, ${alpha.toFixed(2)})`;
        targetCtx.lineWidth = 1.4;
        targetCtx.beginPath();
        targetCtx.moveTo(px, py);
        targetCtx.lineTo(px - p.vx * targetW * 0.14, py - p.vy * targetH * 0.14);
        targetCtx.stroke();
      }
    }
    targetCtx.restore();
  }
}
