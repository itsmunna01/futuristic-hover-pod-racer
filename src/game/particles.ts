// Fixed-capacity particle pool (struct-of-arrays, no per-frame allocation).

export const PT_GLOW = 0; // soft additive blob
export const PT_SPARK = 1; // velocity-stretched streak
export const PT_RING = 2; // expanding ring
export const PT_STAR = 3; // four-point sparkle

export const SPACE_WORLD = 0; // x = lateral (m), y = height above track (m), z = track position
export const SPACE_SCREEN = 1; // x, y in canvas pixels

export class Particles {
  readonly max: number;
  n = 0;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly z: Float32Array;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  readonly vz: Float32Array;
  readonly life: Float32Array;
  readonly maxLife: Float32Array;
  readonly size: Float32Array;
  readonly grav: Float32Array;
  readonly drag: Float32Array;
  readonly color: Uint32Array;
  readonly type: Uint8Array;
  readonly space: Uint8Array;

  constructor(max = 700) {
    this.max = max;
    this.x = new Float32Array(max);
    this.y = new Float32Array(max);
    this.z = new Float32Array(max);
    this.vx = new Float32Array(max);
    this.vy = new Float32Array(max);
    this.vz = new Float32Array(max);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    this.size = new Float32Array(max);
    this.grav = new Float32Array(max);
    this.drag = new Float32Array(max);
    this.color = new Uint32Array(max);
    this.type = new Uint8Array(max);
    this.space = new Uint8Array(max);
  }

  spawn(
    type: number,
    space: number,
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number,
    color: number,
    grav = 0,
    drag = 0,
  ): void {
    if (this.n >= this.max) return;
    const i = this.n++;
    this.type[i] = type;
    this.space[i] = space;
    this.x[i] = x;
    this.y[i] = y;
    this.z[i] = z;
    this.vx[i] = vx;
    this.vy[i] = vy;
    this.vz[i] = vz;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.size[i] = size;
    this.color[i] = color;
    this.grav[i] = grav;
    this.drag[i] = drag;
  }

  update(dt: number): void {
    let i = 0;
    while (i < this.n) {
      const l = this.life[i] - dt;
      if (l <= 0) {
        const last = --this.n;
        if (i !== last) {
          this.type[i] = this.type[last];
          this.space[i] = this.space[last];
          this.x[i] = this.x[last];
          this.y[i] = this.y[last];
          this.z[i] = this.z[last];
          this.vx[i] = this.vx[last];
          this.vy[i] = this.vy[last];
          this.vz[i] = this.vz[last];
          this.life[i] = this.life[last];
          this.maxLife[i] = this.maxLife[last];
          this.size[i] = this.size[last];
          this.color[i] = this.color[last];
          this.grav[i] = this.grav[last];
          this.drag[i] = this.drag[last];
        }
        continue;
      }
      this.life[i] = l;
      const k = this.drag[i];
      if (k > 0) {
        const f = Math.exp(-k * dt);
        this.vx[i] *= f;
        this.vy[i] *= f;
        this.vz[i] *= f;
      }
      this.vy[i] -= this.grav[i] * dt;
      this.x[i] += this.vx[i] * dt;
      this.y[i] += this.vy[i] * dt;
      this.z[i] += this.vz[i] * dt;
      // World-space sparks bounce off the track surface.
      if (this.space[i] === SPACE_WORLD && this.grav[i] > 0 && this.y[i] < 0.05) {
        this.y[i] = 0.05;
        this.vy[i] = Math.abs(this.vy[i]) * 0.45;
      }
      i++;
    }
  }

  clear(): void {
    this.n = 0;
  }
}
