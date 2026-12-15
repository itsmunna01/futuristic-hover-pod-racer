import { Background } from './background';
import { N, NEAR, POD_HOVER, SEG_LEN, Theme } from './config';
import type { Game, Rival } from './Game';
import { PT_GLOW, PT_RING, PT_SPARK, PT_STAR, SPACE_SCREEN } from './particles';
import { LEADER_PAL, PLAYER_PAL, RIVAL_PALS, drawPod, makeCellSprite, makeGlow, makeStar, makeTowers } from './sprites';
import { Item, fenceX } from './track';
import { TAU, clamp, lerp, mix, mulberry32, rgba } from './util';

interface Pt {
  x: number;
  y: number;
  s: number;
}

function quad(
  p: Path2D,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): void {
  p.moveTo(ax, ay);
  p.lineTo(bx, by);
  p.lineTo(cx, cy);
  p.lineTo(dx, dy);
  p.closePath();
}

const WALL_H = 1.15;
const WALL_T = 0.14;
const K0 = 0.36; // kerb inner offset from the track edge (m)
const K1 = 0.9; // kerb outer offset
const LINES = 46;

/**
 * Pseudo-3D renderer. The track is a chain of segments projected with a
 * classic "mode 7" style perspective; every layer of the track is batched
 * into a handful of Path2D fills so the whole road costs ~12 draw calls.
 */
export class Renderer {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  W = 2;
  H = 2;
  horizon = 0;
  S = 1; // px per metre at unit depth
  f = 1; // focal length in px
  bloomOn = true;

  // Player pod's last screen position (used to anchor score popups).
  podX = 0;
  podY = 0;
  podS = 0;

  private bg = new Background();
  private theme: Theme | null = null;
  private towers: HTMLCanvasElement[] = [];
  private cellSprite = makeCellSprite();
  private glowCache = new Map<number, HTMLCanvasElement>();
  private starCache = new Map<number, HTMLCanvasElement>();
  private cssCache = new Map<number, string>();

  private b1 = document.createElement('canvas');
  private b2 = document.createElement('canvas');
  private b3 = document.createElement('canvas');
  private b1c: CanvasRenderingContext2D;
  private b2c: CanvasRenderingContext2D;
  private b3c: CanvasRenderingContext2D;

  private baseIndex = 0;
  private x1 = new Float32Array(N);
  private y1 = new Float32Array(N);
  private w1 = new Float32Array(N);
  private s1 = new Float32Array(N);
  private x2 = new Float32Array(N);
  private y2 = new Float32Array(N);
  private w2 = new Float32Array(N);
  private s2 = new Float32Array(N);
  private ox1 = new Float32Array(N);
  private clip = new Float32Array(N);
  private vis = new Uint8Array(N);

  private lines = new Float32Array(LINES * 4);
  private lastClock = 0;
  private rnd = mulberry32(99);
  private p: Pt = { x: 0, y: 0, s: 0 };
  private q: Pt = { x: 0, y: 0, s: 0 };

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D is not available');
    this.ctx = ctx;
    this.b1c = this.b1.getContext('2d')!;
    this.b2c = this.b2.getContext('2d')!;
    this.b3c = this.b3.getContext('2d')!;
    for (let i = 0; i < LINES; i++) {
      this.lines[i * 4] = this.rnd() * TAU;
      this.lines[i * 4 + 1] = 0.1 + this.rnd() * 0.55;
      this.lines[i * 4 + 2] = 0.03 + this.rnd() * 0.06;
      this.lines[i * 4 + 3] = 0.5 + this.rnd() * 0.9;
    }
  }

  resize(cssW: number, cssH: number, dpr: number): void {
    const W = Math.max(2, Math.round(cssW * dpr));
    const H = Math.max(2, Math.round(cssH * dpr));
    this.W = W;
    this.H = H;
    this.canvas.width = W;
    this.canvas.height = H;
    const aspect = W / H;
    this.S = aspect >= 1.5 ? W / 2 : aspect <= 0.75 ? W * 0.8 : lerp(W * 0.8, W / 2, (aspect - 0.75) / 0.75);
    this.horizon = Math.round(H * (aspect >= 1.2 ? 0.44 : 0.4));
    this.b1.width = Math.max(1, W >> 1);
    this.b1.height = Math.max(1, H >> 1);
    this.b2.width = Math.max(1, W >> 2);
    this.b2.height = Math.max(1, H >> 2);
    this.b3.width = Math.max(1, W >> 3);
    this.b3.height = Math.max(1, H >> 3);
    if (this.theme) this.bg.resize(this.ctx, W, H, this.horizon, this.theme);
  }

  setTheme(theme: Theme): void {
    this.theme = theme;
    this.towers = makeTowers(theme);
    this.bg.resize(this.ctx, this.W, this.H, this.horizon, theme);
  }

  private glow(color: number): HTMLCanvasElement {
    let c = this.glowCache.get(color);
    if (!c) {
      c = makeGlow(color);
      this.glowCache.set(color, c);
    }
    return c;
  }

  private star(color: number): HTMLCanvasElement {
    let c = this.starCache.get(color);
    if (!c) {
      c = makeStar(color);
      this.starCache.set(color, c);
    }
    return c;
  }

  private css(color: number): string {
    let s = this.cssCache.get(color);
    if (!s) {
      s = '#' + color.toString(16).padStart(6, '0');
      this.cssCache.set(color, s);
    }
    return s;
  }

  /** Projection of a point on the track centre line at absolute z. */
  private at(z: number, out: Pt): boolean {
    const fi = z / SEG_LEN - this.baseIndex;
    const n = Math.floor(fi);
    if (n < 0 || n >= N) return false;
    const t = fi - n;
    out.x = this.x1[n] + (this.x2[n] - this.x1[n]) * t;
    out.y = this.y1[n] + (this.y2[n] - this.y1[n]) * t;
    out.s = this.s1[n] + (this.s2[n] - this.s1[n]) * t;
    return true;
  }

  draw(g: Game): void {
    const ctx = this.ctx;
    const { W, H } = this;
    const cam = g.cam;
    this.f = this.S * cam.depth;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.imageSmoothingEnabled = true;

    this.bg.draw(ctx, this.f, cam.shakeX, cam.shakeY, cam.bg, cam.x, cam.y, cam.z);
    this.project(g);

    ctx.save();
    ctx.translate(cam.shakeX, cam.shakeY);
    this.drawTowers(ctx, g);
    ctx.drawImage(this.bg.haze, 0, this.horizon - this.bg.hazeH * 0.35, W, this.bg.hazeH);
    this.drawRoad(ctx, g);
    this.drawDecals(ctx, g);
    this.drawSprites(ctx, g);
    this.drawTrail(ctx, g);
    this.drawParticles(ctx, g);
    this.drawSpeedLines(ctx, g);
    ctx.restore();

    this.drawPopups(ctx, g);

    if (g.fx.flash > 0.01) {
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = Math.min(1, g.fx.flash) * 0.55;
      ctx.fillStyle = g.fx.flashColor;
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }

    this.applyBloom();
    this.lastClock = g.clock;
  }

  // ---------- projection ----------

  private project(g: Game): void {
    const track = g.track;
    const cam = g.cam;
    const L = SEG_LEN;
    const camZ = cam.z;
    const baseIndex = Math.floor(camZ / L);
    const pct = (camZ - baseIndex * L) / L;
    track.ensure(baseIndex + N + 1);
    this.baseIndex = baseIndex;

    const f = this.f;
    const cx = this.W / 2;
    const cy = this.horizon;
    const camX = cam.x;
    const camY = cam.y;
    const { x1, y1, w1, s1, x2, y2, w2, s2, ox1, clip, vis } = this;

    let x = 0;
    let dx = -(track.get(baseIndex).curve * pct);
    let maxy = this.H + 60;

    for (let n = 0; n < N; n++) {
      const seg = track.get(baseIndex + n);
      const dz1 = (n - pct) * L;
      const dz2 = dz1 + L;
      const oxa = x;
      const oxb = x + dx;
      x += dx;
      dx += seg.curve;
      ox1[n] = oxa;
      vis[n] = 0;

      if (dz2 <= NEAR) {
        clip[n] = maxy;
        continue;
      }
      const sb = f / dz2;
      let xb = cx + sb * (oxb - camX);
      let yb = cy - sb * (seg.y2 - camY);
      let wb = sb * seg.w2;
      let xa: number;
      let ya: number;
      let wa: number;
      let sa: number;
      if (dz1 < NEAR) {
        const t = (NEAR - dz1) / L;
        sa = f / NEAR;
        xa = cx + sa * (oxa + (oxb - oxa) * t - camX);
        ya = cy - sa * (seg.y1 + (seg.y2 - seg.y1) * t - camY);
        wa = sa * (seg.w1 + (seg.w2 - seg.w1) * t);
      } else {
        sa = f / dz1;
        xa = cx + sa * (oxa - camX);
        ya = cy - sa * (seg.y1 - camY);
        wa = sa * seg.w1;
      }

      // Hill occlusion: a segment is visible while its far edge rises above the
      // nearest crest line; whatever hangs below that line is clipped away.
      // `clip` is that line *before* this segment, used to hide sprites behind crests.
      clip[n] = maxy;
      if (yb < maxy) {
        if (ya > maxy) {
          const t = (maxy - ya) / (yb - ya);
          xa += (xb - xa) * t;
          wa += (wb - wa) * t;
          sa += (sb - sa) * t;
          ya = maxy;
        }
        maxy = yb;
        vis[n] = 1;
      }
      x1[n] = xa;
      y1[n] = ya;
      w1[n] = wa;
      s1[n] = sa;
      x2[n] = xb;
      y2[n] = yb;
      w2[n] = wb;
      s2[n] = sb;
    }
  }

  // ---------- scenery ----------

  private drawTowers(ctx: CanvasRenderingContext2D, g: Game): void {
    const track = g.track;
    const cam = g.cam;
    const f = this.f;
    const cx = this.W / 2;
    const cy = this.horizon;
    for (let n = N - 1; n >= 0; n--) {
      const items = track.get(this.baseIndex + n).items;
      for (let k = 0; k < items.length; k++) {
        const it = items[k];
        if (it.type !== 'tower') continue;
        const dz = it.z - cam.z;
        if (dz < 12) continue;
        const s = f / dz;
        const x = cx + s * (it.x + this.ox1[n] - cam.x);
        const w = s * it.w;
        if (x + w / 2 < -20 || x - w / 2 > this.W + 20) continue;
        const top = cy - s * (it.top - cam.y);
        const bot = cy - s * (it.base - cam.y);
        if (bot < 0 || top > this.H) continue;
        ctx.globalAlpha = clamp(1.15 - dz / 1700, 0.2, 1);
        ctx.drawImage(this.towers[it.variant], x - w / 2, top, w, bot - top);
      }
    }
    ctx.globalAlpha = 1;
  }

  // ---------- track ----------

  private drawRoad(ctx: CanvasRenderingContext2D, g: Game): void {
    const theme = g.theme;
    const { x1, y1, w1, s1, x2, y2, w2, s2, vis } = this;
    const base = this.baseIndex;

    const surfA = new Path2D();
    const surfB = new Path2D();
    const kerb = new Path2D();
    const dash = new Path2D();
    const edge = new Path2D();
    const wall = new Path2D();
    const wallTop = new Path2D();
    const post = new Path2D();
    const tip = new Path2D();
    const seam = new Path2D();

    for (let n = 0; n < N; n++) {
      if (!vis[n]) continue;
      const xa = x1[n];
      const ya = y1[n];
      const wa = w1[n];
      const sa = s1[n];
      const xb = x2[n];
      const yb = y2[n];
      const wb = w2[n];
      const sb = s2[n];
      const idx = base + n;
      const far = n > 110; // beyond this the fine detail is sub-pixel
      const band = (idx >> 1) & 1;

      quad(band && !far ? surfB : surfA, xa - wa, ya, xa + wa, ya, xb + wb, yb, xb - wb, yb);

      for (let side = -1; side <= 1; side += 2) {
        const exa = xa + side * wa;
        const exb = xb + side * wb;
        if (side < 0) quad(edge, exa, ya, exa + 0.32 * sa, ya, exb + 0.32 * sb, yb, exb, yb);
        else quad(edge, exa - 0.32 * sa, ya, exa, ya, exb, yb, exb - 0.32 * sb, yb);

        const ta = ya - WALL_H * sa;
        const tb = yb - WALL_H * sb;
        quad(wall, exa, ya, exb, yb, exb, tb, exa, ta);
        quad(wallTop, exa, ta, exb, tb, exb, tb - WALL_T * sb, exa, ta - WALL_T * sa);

        if (far) continue;
        // Kerb blocks alternate from side to side, just inside the edge line.
        if (band) {
          if (side < 0) quad(kerb, exa + K0 * sa, ya, exa + K1 * sa, ya, exb + K1 * sb, yb, exb + K0 * sb, yb);
        } else if (side > 0) {
          quad(kerb, exa - K1 * sa, ya, exa - K0 * sa, ya, exb - K0 * sb, yb, exb - K1 * sb, yb);
        }
      }
      if (far) continue;

      // Faint panel seam every other segment.
      if ((idx & 1) === 0) {
        const th = 0.28 * sa;
        quad(seam, xa - wa, ya, xa + wa, ya, xa + wa, ya - th, xa - wa, ya - th);
      }

      if ((idx & 3) < 2) {
        for (let d = -0.6; d <= 0.61; d += 0.4) {
          const ca = xa + d * wa;
          const cb = xb + d * wb;
          quad(dash, ca - 0.09 * sa, ya, ca + 0.09 * sa, ya, cb + 0.09 * sb, yb, cb - 0.09 * sb, yb);
        }
      }

      if (idx % 6 === 0) {
        const ph = 3.4;
        for (let side = -1; side <= 1; side += 2) {
          const ex = xa + side * (wa + 0.45 * sa);
          quad(post, ex - 0.13 * sa, ya, ex + 0.13 * sa, ya, ex + 0.13 * sa, ya - ph * sa, ex - 0.13 * sa, ya - ph * sa);
          quad(
            tip,
            ex - 0.2 * sa,
            ya - ph * sa,
            ex + 0.2 * sa,
            ya - ph * sa,
            ex + 0.2 * sa,
            ya - (ph + 0.4) * sa,
            ex - 0.2 * sa,
            ya - (ph + 0.4) * sa,
          );
        }
      }
    }

    ctx.fillStyle = theme.surfaceA;
    ctx.fill(surfA);
    ctx.fillStyle = theme.surfaceB;
    ctx.fill(surfB);
    ctx.globalAlpha = 0.8;
    ctx.fillStyle = mix(theme.edge, '#ffffff', 0.7);
    ctx.fill(kerb);
    ctx.globalAlpha = 0.55;
    ctx.fillStyle = theme.accent;
    ctx.fill(dash);
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#161c48';
    ctx.fill(post);

    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.14;
    ctx.fillStyle = theme.edge;
    ctx.fill(seam);
    ctx.globalAlpha = 0.2;
    ctx.fill(wall);
    ctx.globalAlpha = 0.9;
    ctx.fill(wallTop);
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = theme.accent;
    ctx.fill(tip);
    ctx.globalAlpha = 1;
    ctx.fillStyle = theme.edge;
    ctx.fill(edge);
    ctx.globalCompositeOperation = 'source-over';
  }

  private drawDecals(ctx: CanvasRenderingContext2D, g: Game): void {
    const track = g.track;
    const t = g.clock;
    const a = this.p;
    const b = this.q;
    ctx.globalCompositeOperation = 'lighter';
    for (let n = N - 1; n >= 1; n--) {
      const items = track.get(this.baseIndex + n).items;
      for (let k = 0; k < items.length; k++) {
        const it = items[k];
        if (it.type === 'pad') {
          if (it.used || !this.at(it.z, a) || !this.at(it.z + 2 * SEG_LEN, b)) continue;
          this.drawPad(ctx, it, a, b, t, this.clip[n]);
        } else if (it.type === 'fence') {
          if (it.hit || !this.at(it.z - 14, a) || !this.at(it.z, b)) continue;
          // Red danger zone on the track in front of the fence.
          const xc = fenceX(it, t);
          const hw = it.w / 2;
          ctx.globalAlpha = 0.2;
          ctx.fillStyle = '#ff2d4a';
          ctx.beginPath();
          ctx.moveTo(a.x + (xc - hw) * a.s, a.y);
          ctx.lineTo(a.x + (xc + hw) * a.s, a.y);
          ctx.lineTo(b.x + (xc + hw) * b.s, b.y);
          ctx.lineTo(b.x + (xc - hw) * b.s, b.y);
          ctx.closePath();
          ctx.fill();
        }
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  private drawPad(ctx: CanvasRenderingContext2D, it: Item, a: Pt, b: Pt, t: number, clipY: number): void {
    if (a.y < 0 || b.y > this.H) return;
    const hw = it.w / 2;
    const ax1 = a.x - hw * a.s;
    const ax2 = a.x + hw * a.s;
    const bx1 = b.x - hw * b.s;
    const bx2 = b.x + hw * b.s;
    const clipped = clipY < this.H;
    if (clipped) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, this.W, clipY);
      ctx.clip();
    }
    const X = (u: number, v: number): number => lerp(lerp(ax1, ax2, (u + 1) / 2), lerp(bx1, bx2, (u + 1) / 2), v);
    const Y = (v: number): number => lerp(a.y, b.y, v);

    ctx.globalAlpha = 0.24;
    ctx.fillStyle = '#7dff5a';
    ctx.beginPath();
    ctx.moveTo(ax1, a.y);
    ctx.lineTo(ax2, a.y);
    ctx.lineTo(bx2, b.y);
    ctx.lineTo(bx1, b.y);
    ctx.closePath();
    ctx.fill();

    // Chevrons scrolling forward.
    ctx.globalAlpha = 0.95;
    ctx.fillStyle = '#eaffd8';
    const ph = (t * 2.4) % 1;
    for (let k = 0; k < 3; k++) {
      const v = (k + ph) / 3;
      if (v < 0.1 || v > 0.78) continue;
      const v2 = v + 0.16;
      ctx.beginPath();
      ctx.moveTo(X(-1, v), Y(v));
      ctx.lineTo(X(0, v2), Y(v2));
      ctx.lineTo(X(1, v), Y(v));
      ctx.lineTo(X(1, v + 0.07), Y(v + 0.07));
      ctx.lineTo(X(0, v2 + 0.07), Y(v2 + 0.07));
      ctx.lineTo(X(-1, v + 0.07), Y(v + 0.07));
      ctx.closePath();
      ctx.fill();
    }
    if (clipped) ctx.restore();
  }

  // ---------- sprites ----------

  private drawSprites(ctx: CanvasRenderingContext2D, g: Game): void {
    const track = g.track;
    const cam = g.cam;
    const t = g.clock;
    const p = this.p;
    const rivals = g.rivals;
    rivals.sort((a, b) => b.z - a.z);
    const rel = (z: number): number => Math.floor(z / SEG_LEN) - this.baseIndex;
    let ri = 0;
    while (ri < rivals.length && rel(rivals[ri].z) < 0) ri++; // behind the camera

    const playerSeg = rel(g.player.z);

    for (let n = N - 1; n >= 0; n--) {
      while (ri < rivals.length && rel(rivals[ri].z) > n) ri++;
      const seg = track.get(this.baseIndex + n);
      const items = seg.items;
      const rivalHere = ri < rivals.length && rel(rivals[ri].z) === n;
      if (items.length === 0 && !rivalHere && n !== playerSeg) continue;

      // The player is right in front of the camera and can never be behind a
      // crest, so its segment is never clipped.
      const clipY = this.clip[n];
      const clipped = clipY < this.H && n !== playerSeg;
      if (clipped) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, this.W, clipY);
        ctx.clip();
      }

      for (let k = 0; k < items.length; k++) {
        const it = items[k];
        if (it.type === 'tower' || it.type === 'pad') continue;
        if (it.type === 'cell' && it.taken) continue;
        if (it.type === 'fence' && it.hit) continue;
        if (!this.at(it.z, p)) continue;
        const dz = it.z - cam.z;
        const alpha = clamp(1.25 - dz / 1500, 0.2, 1);
        switch (it.type) {
          case 'cell': {
            const sz = p.s * 2.7;
            const bob = Math.sin(t * 4 + it.z * 0.05) * 0.12;
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = alpha;
            ctx.drawImage(this.cellSprite, p.x + p.s * it.x - sz / 2, p.y - p.s * (1.15 + bob) - sz / 2, sz, sz);
            ctx.globalCompositeOperation = 'source-over';
            break;
          }
          case 'gate':
            this.drawGate(ctx, g, it, p.x, p.y, p.s, seg.w1, alpha);
            break;
          case 'arch':
            this.drawArch(ctx, g, p.x, p.y, p.s, seg.w1, alpha);
            break;
          case 'ring':
            this.drawRing(ctx, g, p.x, p.y, p.s, seg.w1, alpha);
            break;
          case 'fence':
            this.drawFence(ctx, it, p.x, p.y, p.s, t, alpha);
            break;
          default:
            break;
        }
      }

      while (ri < rivals.length && rel(rivals[ri].z) === n) {
        this.drawRival(ctx, g, rivals[ri]);
        ri++;
      }

      if (n === playerSeg) this.drawPlayer(ctx, g, p);

      if (clipped) ctx.restore();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  private drawGate(
    ctx: CanvasRenderingContext2D,
    g: Game,
    it: Item,
    cx: number,
    cy: number,
    sc: number,
    hw: number,
    a: number,
  ): void {
    const x1 = cx - sc * (hw + 1.4);
    const x2 = cx + sc * (hw + 1.4);
    const yt = cy - sc * 11.5;
    const pw = Math.max(1.5, sc * 0.9);
    const bh = sc * 2.6;

    // Energy curtain.
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = a * 0.07;
    ctx.fillStyle = g.theme.edge;
    ctx.fillRect(x1, yt, x2 - x1, cy - yt);

    // Frame.
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = a;
    ctx.fillStyle = '#0a0d2c';
    ctx.fillRect(x1 - pw / 2, yt, pw, cy - yt);
    ctx.fillRect(x2 - pw / 2, yt, pw, cy - yt);
    ctx.fillRect(x1 - pw / 2, yt, x2 - x1 + pw, bh);

    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = a * 0.95;
    ctx.strokeStyle = '#fff3c4';
    ctx.lineWidth = Math.max(1, sc * 0.22);
    ctx.strokeRect(x1 - pw / 2, yt, pw, cy - yt);
    ctx.strokeRect(x2 - pw / 2, yt, pw, cy - yt);
    ctx.strokeRect(x1 - pw / 2, yt, x2 - x1 + pw, bh);

    const fs = sc * 1.5;
    if (fs > 5) {
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#ffffff';
      ctx.font = `900 ${fs.toFixed(1)}px Orbitron, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`SECTOR ${it.num}`, cx, yt + bh * 0.52);
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  private drawArch(
    ctx: CanvasRenderingContext2D,
    g: Game,
    cx: number,
    cy: number,
    sc: number,
    hw: number,
    a: number,
  ): void {
    const x1 = cx - sc * (hw + 1);
    const x2 = cx + sc * (hw + 1);
    const yt = cy - sc * 8.5;
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = g.theme.edge;
    ctx.globalAlpha = a * 0.55;
    ctx.lineWidth = Math.max(1, sc * 0.3);
    ctx.lineJoin = 'miter';
    ctx.beginPath();
    ctx.moveTo(x1, cy);
    ctx.lineTo(x1, yt);
    ctx.lineTo(x2, yt);
    ctx.lineTo(x2, cy);
    ctx.stroke();
    ctx.globalCompositeOperation = 'source-over';
  }

  private drawRing(
    ctx: CanvasRenderingContext2D,
    g: Game,
    cx: number,
    cy: number,
    sc: number,
    hw: number,
    a: number,
  ): void {
    const ox = sc * (hw + 2.2);
    const oh = sc * 6;
    const ot = sc * 10.5;
    const oi = sc * hw * 0.5;
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = g.theme.accent;
    ctx.globalAlpha = a * 0.75;
    ctx.lineWidth = Math.max(1, sc * 0.5);
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - ox, cy);
    ctx.lineTo(cx - ox, cy - oh);
    ctx.lineTo(cx - oi, cy - ot);
    ctx.lineTo(cx + oi, cy - ot);
    ctx.lineTo(cx + ox, cy - oh);
    ctx.lineTo(cx + ox, cy);
    ctx.stroke();
    ctx.strokeStyle = '#ffffff';
    ctx.globalAlpha = a * 0.5;
    ctx.lineWidth = Math.max(0.6, sc * 0.14);
    ctx.stroke();
    ctx.globalCompositeOperation = 'source-over';
  }

  private drawFence(
    ctx: CanvasRenderingContext2D,
    it: Item,
    cx: number,
    cy: number,
    sc: number,
    t: number,
    a: number,
  ): void {
    const xc = cx + sc * fenceX(it, t);
    const x1 = xc - (sc * it.w) / 2;
    const x2 = xc + (sc * it.w) / 2;
    const y1 = cy - sc * 1.9;
    const pw = Math.max(1.5, sc * 0.36);

    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = a;
    ctx.fillStyle = '#1c0d20';
    ctx.fillRect(x1 - pw / 2, y1, pw, cy - y1);
    ctx.fillRect(x2 - pw / 2, y1, pw, cy - y1);

    ctx.globalCompositeOperation = 'lighter';
    const pulse = 0.75 + 0.25 * Math.sin(t * 14 + it.phase);
    ctx.strokeStyle = '#ff2d4a';
    ctx.lineWidth = Math.max(1, sc * 0.17);
    ctx.globalAlpha = a * pulse;
    ctx.beginPath();
    for (let h = 0.55; h < 1.7; h += 0.5) {
      const y = cy - sc * h;
      ctx.moveTo(x1, y);
      ctx.lineTo(x2, y);
    }
    ctx.stroke();
    ctx.strokeStyle = '#ffd0d6';
    ctx.lineWidth = Math.max(0.5, sc * 0.05);
    ctx.stroke();

    ctx.fillStyle = '#ff5a6e';
    ctx.globalAlpha = a;
    ctx.fillRect(x1 - pw, y1 - sc * 0.2, pw * 2, Math.max(1.5, sc * 0.3));
    ctx.fillRect(x2 - pw, y1 - sc * 0.2, pw * 2, Math.max(1.5, sc * 0.3));
    ctx.globalCompositeOperation = 'source-over';
  }

  private drawRival(ctx: CanvasRenderingContext2D, g: Game, r: Rival): void {
    const p = this.p;
    if (!this.at(r.z, p)) return;
    const dz = r.z - g.cam.z;
    const alpha = clamp(1.2 - dz / 1500, 0.25, 1);
    const bob = Math.sin(g.clock * 3 + r.phase) * 0.12;
    const x = p.x + p.s * r.x;
    const y = p.y - p.s * (0.85 + bob);
    drawPod(ctx, x, y, p.s, r.leader ? LEADER_PAL : RIVAL_PALS[r.pal], clamp(r.vx / 7, -1, 1), 0.5 + r.bump * 0.5, g.clock + r.phase, alpha);

    if (r.leader && dz > 45) {
      const ty = y - Math.max(10, p.s * 2.4) - 6;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = '#ffd23f';
      ctx.beginPath();
      ctx.moveTo(x - 6, ty - 8);
      ctx.lineTo(x + 6, ty - 8);
      ctx.lineTo(x, ty);
      ctx.closePath();
      ctx.fill();
      ctx.font = '700 12px Orbitron, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`${Math.round(dz)}m`, x, ty - 10);
    }
  }

  private drawPlayer(ctx: CanvasRenderingContext2D, g: Game, p: Pt): void {
    const pl = g.player;
    if (!this.at(pl.z, p)) return;
    const bob = Math.sin(g.clock * 5) * 0.07;
    const x = p.x + p.s * pl.x;
    const y = p.y - p.s * (POD_HOVER + pl.y + bob);
    this.podX = x;
    this.podY = y;
    this.podS = p.s;
    // Keep the player pod fully opaque during its brief post-hit invulnerability.
    // The previous frame-rate-dependent alpha toggle made the controlled pod
    // visibly flash, especially on high-refresh displays.
    drawPod(ctx, x, y, p.s, PLAYER_PAL, pl.bank, 0.45 + g.cam.kick * 0.55, g.clock, 1);
    ctx.globalCompositeOperation = 'source-over';
  }

  private trailL = new Float32Array(8);
  private trailR = new Float32Array(8);
  private trailY = new Float32Array(8);

  /** Thin light streaks from the engines back towards the camera (unclipped). */
  private drawTrail(ctx: CanvasRenderingContext2D, g: Game): void {
    if (this.podS <= 0) return;
    const pl = g.player;
    const boost = g.cam.kick;
    const theme = g.theme;
    const q = this.q;
    const steps = 8;
    const lx = this.trailL;
    const rx = this.trailR;
    const yy = this.trailY;
    ctx.globalCompositeOperation = 'lighter';
    for (let e = -1; e <= 1; e++) {
      if (e === 0 && boost < 0.05) continue;
      const wide = e === 0 ? 0.06 + boost * 0.1 : 0.07 + boost * 0.04;
      let ok = true;
      for (let k = 0; k < steps; k++) {
        if (!this.at(pl.z - 1.4 - k * 1.9, q)) {
          ok = false;
          break;
        }
        const cxp = q.x + q.s * (pl.x + e * 0.37 + pl.bank * 0.3);
        const cyp = q.y - q.s * 0.55;
        lx[k] = cxp - q.s * wide;
        rx[k] = cxp + q.s * wide;
        yy[k] = cyp;
      }
      if (!ok) continue;
      const grad = ctx.createLinearGradient(lx[0], yy[0], lx[steps - 1], yy[steps - 1]);
      grad.addColorStop(0, rgba(e === 0 ? '#bff6ff' : theme.edge, e === 0 ? boost * 0.2 : 0.3 + boost * 0.1));
      grad.addColorStop(1, rgba(theme.edge, 0));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(lx[0], yy[0]);
      for (let k = 1; k < steps; k++) ctx.lineTo(lx[k], yy[k]);
      for (let k = steps - 1; k >= 0; k--) ctx.lineTo(rx[k], yy[k]);
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  // ---------- effects ----------

  private drawParticles(ctx: CanvasRenderingContext2D, g: Game): void {
    const ps = g.particles;
    const p = this.p;
    const q = this.q;
    const camSpeed = g.cam.speed;
    const { W, H } = this;
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (let i = 0; i < ps.n; i++) {
      const life = ps.life[i] / ps.maxLife[i];
      let sx: number;
      let sy: number;
      let sc: number;
      if (ps.space[i] === SPACE_SCREEN) {
        sx = ps.x[i];
        sy = ps.y[i];
        sc = 1;
      } else {
        if (!this.at(ps.z[i], p)) continue;
        sc = p.s;
        sx = p.x + sc * ps.x[i];
        sy = p.y - sc * ps.y[i];
      }
      if (sx < -60 || sx > W + 60 || sy < -60 || sy > H + 60) continue;
      const size = ps.size[i] * sc;
      switch (ps.type[i]) {
        case PT_GLOW: {
          const d = Math.max(2, size * 2);
          ctx.globalAlpha = life;
          ctx.drawImage(this.glow(ps.color[i]), sx - d / 2, sy - d / 2, d, d);
          break;
        }
        case PT_STAR: {
          const d = Math.max(3, size * 2);
          ctx.globalAlpha = Math.min(1, life * 1.5);
          ctx.drawImage(this.star(ps.color[i]), sx - d / 2, sy - d / 2, d, d);
          break;
        }
        case PT_SPARK: {
          if (ps.space[i] === SPACE_SCREEN) {
            q.x = sx - ps.vx[i] * 0.03;
            q.y = sy - ps.vy[i] * 0.03;
          } else {
            const k = 0.022;
            if (!this.at(ps.z[i] - (ps.vz[i] - camSpeed) * k, q)) continue;
            q.x += q.s * (ps.x[i] - ps.vx[i] * k);
            q.y -= q.s * (ps.y[i] - ps.vy[i] * k);
          }
          ctx.globalAlpha = Math.min(1, life * 1.6);
          ctx.strokeStyle = this.css(ps.color[i]);
          ctx.lineWidth = Math.max(1, size * 0.55);
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(q.x, q.y);
          ctx.stroke();
          break;
        }
        case PT_RING: {
          const rad = size * (1 + (1 - life) * 2.2);
          ctx.globalAlpha = life;
          ctx.strokeStyle = this.css(ps.color[i]);
          ctx.lineWidth = Math.max(1, sc * 0.14);
          ctx.beginPath();
          ctx.ellipse(sx, sy, rad, rad * 0.42, 0, 0, TAU);
          ctx.stroke();
          break;
        }
        default:
          break;
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.lineCap = 'butt';
  }

  private drawSpeedLines(ctx: CanvasRenderingContext2D, g: Game): void {
    const amt = g.speedFx;
    if (amt < 0.03) return;
    const { W, H, horizon } = this;
    const cx = W / 2;
    const cy = horizon + H * 0.02;
    const diag = Math.hypot(W, H);
    const dt = Math.min(0.05, Math.max(0, g.clock - this.lastClock));
    const L = this.lines;
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (let i = 0; i < LINES; i++) {
      const o = i * 4;
      let r = L[o + 1] + L[o + 3] * dt * (0.5 + amt * 1.3);
      if (r > 0.72) {
        r = 0.08 + this.rnd() * 0.14;
        L[o] = this.rnd() * TAU;
      }
      L[o + 1] = r;
      const ca = Math.cos(L[o]);
      const sa = Math.sin(L[o]);
      const r2 = r + L[o + 2] * (0.5 + amt);
      ctx.globalAlpha = amt * Math.min(1, r / 0.3) * 0.5;
      ctx.strokeStyle = i % 3 === 0 ? g.theme.edge : '#ffffff';
      ctx.lineWidth = 1 + (i % 3) * 0.5;
      ctx.beginPath();
      ctx.moveTo(cx + ca * r * diag, cy + sa * r * diag * 0.62);
      ctx.lineTo(cx + ca * r2 * diag, cy + sa * r2 * diag * 0.62);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.lineCap = 'butt';
  }

  private drawPopups(ctx: CanvasRenderingContext2D, g: Game): void {
    if (g.popups.length === 0) return;
    const u = clamp(this.H / 1000, 0.55, 1.3);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    for (const p of g.popups) {
      const k = p.life / p.max;
      const size = Math.round(p.size * u * (1 + Math.max(0, k - 0.82) * 3));
      ctx.globalAlpha = Math.min(1, k * 2.4);
      ctx.font = `900 ${size}px Orbitron, sans-serif`;
      ctx.lineWidth = Math.max(2, size * 0.22);
      ctx.strokeStyle = 'rgba(5,3,15,0.8)';
      ctx.strokeText(p.text, p.x, p.y);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x, p.y);
    }
    ctx.globalAlpha = 1;
  }

  /** Cheap bloom: downsample the frame, square it (keeps only brights), add it back. */
  private applyBloom(): void {
    if (!this.bloomOn) return;
    const { W, H } = this;
    const { b1, b2, b3, b1c, b2c, b3c } = this;
    b1c.globalCompositeOperation = 'copy';
    b1c.drawImage(this.canvas, 0, 0, b1.width, b1.height);
    b2c.globalCompositeOperation = 'copy';
    b2c.drawImage(b1, 0, 0, b2.width, b2.height);
    b2c.globalCompositeOperation = 'multiply';
    b2c.drawImage(b1, 0, 0, b2.width, b2.height);
    b3c.globalCompositeOperation = 'copy';
    b3c.drawImage(b2, 0, 0, b3.width, b3.height);

    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.globalAlpha = 0.6;
    ctx.drawImage(b2, 0, 0, W, H);
    ctx.globalAlpha = 0.55;
    ctx.drawImage(b3, 0, 0, W, H);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.imageSmoothingQuality = 'low';
  }
}
