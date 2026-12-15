import { COL, Theme } from './config';
import { TAU, mix, mulberry32, rgba, rgbOf } from './util';

export interface PodPalette {
  hullTop: string;
  hullBot: string;
  trim: string;
  glow: string;
  glass: string;
}

export const PLAYER_PAL: PodPalette = {
  hullTop: '#eef8ff',
  hullBot: '#465c9c',
  trim: '#22e3ff',
  glow: '#22e3ff',
  glass: '#0a1230',
};

export const RIVAL_PALS: PodPalette[] = [
  { hullTop: '#6a3f7e', hullBot: '#1c0f30', trim: '#ff3d9e', glow: '#ff3d9e', glass: '#12081f' },
  { hullTop: '#80552f', hullBot: '#2c1508', trim: '#ff8a3d', glow: '#ff8a3d', glass: '#1f0e06' },
  { hullTop: '#2f6a52', hullBot: '#0a2419', trim: '#7dff5a', glow: '#7dff5a', glass: '#06180f' },
  { hullTop: '#53418c', hullBot: '#160f36', trim: '#b56bff', glow: '#b56bff', glass: '#0d0924' },
  { hullTop: '#80303f', hullBot: '#2c0a13', trim: '#ff4d6d', glow: '#ff4d6d', glass: '#1f060b' },
  { hullTop: '#2f5580', hullBot: '#0a1a33', trim: '#4d9bff', glow: '#4d9bff', glass: '#060f1f' },
];

export const LEADER_PAL: PodPalette = {
  hullTop: '#fff3c0',
  hullBot: '#8f5d12',
  trim: '#ffd23f',
  glow: '#ffd23f',
  glass: '#2a1a04',
};

// Pod outlines in metres (origin at the bottom centre, y up is negative).
const HULL = [-0.7, -0.1, -0.86, -0.42, -0.52, -0.82, -0.2, -1.0, 0.2, -1.0, 0.52, -0.82, 0.86, -0.42, 0.7, -0.1];
const WING = [-0.5, -0.5, -1.75, -0.22, -1.8, -0.08, -0.6, -0.12];
const CANOPY = [-0.24, -0.97, -0.3, -0.76, 0.3, -0.76, 0.24, -0.97];

function poly(ctx: CanvasRenderingContext2D, pts: number[], k: number): void {
  ctx.beginPath();
  ctx.moveTo(pts[0] * k, pts[1] * k);
  for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i] * k, pts[i + 1] * k);
  ctx.closePath();
}

/**
 * Draw a hover pod seen from behind. `s` is the perspective scale in px per metre,
 * `bank` is -1..1 and `thrust` is 0..1.
 */
export function drawPod(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  s: number,
  pal: PodPalette,
  bank: number,
  thrust: number,
  t: number,
  alpha: number,
): void {
  if (s < 1.3) {
    // Too far away for detail: a glowing tail-light bar.
    ctx.globalAlpha = alpha;
    ctx.fillStyle = pal.trim;
    ctx.fillRect(x - s * 1.3, y - s * 0.85, s * 2.6, s * 0.85);
    return;
  }
  const k = s * 0.82;
  ctx.save();
  ctx.translate(x, y);

  // Hover glow on the track surface.
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = alpha * 0.22;
  ctx.fillStyle = pal.glow;
  ctx.beginPath();
  ctx.ellipse(0, k * 1.0, k * 1.6, k * 0.26, 0, 0, TAU);
  ctx.fill();

  // Roll and lean into the turn.
  ctx.globalCompositeOperation = 'source-over';
  ctx.rotate(bank * 0.2);
  ctx.transform(1 - Math.abs(bank) * 0.1, 0, -bank * 0.22, 1, bank * k * 0.18, 0);
  ctx.globalAlpha = alpha;

  // Wings.
  ctx.fillStyle = pal.hullBot;
  poly(ctx, WING, k);
  ctx.fill();
  ctx.save();
  ctx.scale(-1, 1);
  poly(ctx, WING, k);
  ctx.fill();
  ctx.restore();

  // Hull.
  const g = ctx.createLinearGradient(0, -k, 0, 0);
  g.addColorStop(0, pal.hullTop);
  g.addColorStop(1, pal.hullBot);
  ctx.fillStyle = g;
  poly(ctx, HULL, k);
  ctx.fill();

  // Canopy and tail fin.
  ctx.fillStyle = pal.glass;
  poly(ctx, CANOPY, k);
  ctx.fill();
  ctx.fillStyle = pal.hullTop;
  ctx.beginPath();
  ctx.moveTo(-0.05 * k, -0.98 * k);
  ctx.lineTo(0, -1.34 * k);
  ctx.lineTo(0.05 * k, -0.98 * k);
  ctx.closePath();
  ctx.fill();

  // Neon trim and tail light.
  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = pal.trim;
  ctx.lineWidth = Math.max(1, k * 0.05);
  ctx.globalAlpha = alpha * 0.9;
  ctx.beginPath();
  ctx.moveTo(-0.5 * k, -0.5 * k);
  ctx.lineTo(-1.75 * k, -0.22 * k);
  ctx.moveTo(0.5 * k, -0.5 * k);
  ctx.lineTo(1.75 * k, -0.22 * k);
  ctx.stroke();
  ctx.fillStyle = pal.trim;
  ctx.globalAlpha = alpha * 0.85;
  ctx.fillRect(-0.5 * k, -0.64 * k, k, Math.max(1, 0.07 * k));

  // Engine nozzles.
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = alpha;
  ctx.fillStyle = '#05060f';
  for (let sx = -1; sx <= 1; sx += 2) {
    ctx.beginPath();
    ctx.ellipse(sx * 0.45 * k, -0.36 * k, 0.22 * k, 0.19 * k, 0, 0, TAU);
    ctx.fill();
  }

  // Exhaust flames (they point towards the camera, i.e. down the screen).
  ctx.globalCompositeOperation = 'lighter';
  for (let sx = -1; sx <= 1; sx += 2) {
    const ex = sx * 0.45 * k;
    const ey = -0.36 * k;
    const fl = (0.35 + thrust * 0.85) * (0.97 + 0.03 * Math.sin(t * 18 + sx * 2.1));
    ctx.fillStyle = pal.glow;
    ctx.globalAlpha = alpha * 0.6;
    ctx.beginPath();
    ctx.moveTo(ex - 0.18 * k, ey);
    ctx.quadraticCurveTo(ex - 0.2 * k, ey + 0.6 * k * fl, ex, ey + k * fl);
    ctx.quadraticCurveTo(ex + 0.2 * k, ey + 0.6 * k * fl, ex + 0.18 * k, ey);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.globalAlpha = alpha * 0.95;
    ctx.beginPath();
    ctx.ellipse(ex, ey, 0.11 * k, 0.1 * k + 0.1 * k * thrust, 0, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

function canvasOf(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

/** Soft additive blob used for glow particles. */
export function makeGlow(color: number, size = 64): HTMLCanvasElement {
  const [c, g] = canvasOf(size, size);
  const r = size / 2;
  const [cr, cg, cb] = rgbOf(color);
  const grad = g.createRadialGradient(r, r, 0, r, r, r);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.2, `rgba(${cr},${cg},${cb},0.95)`);
  grad.addColorStop(0.5, `rgba(${cr},${cg},${cb},0.35)`);
  grad.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

/** Four-point sparkle. */
export function makeStar(color: number, size = 48): HTMLCanvasElement {
  const [c, g] = canvasOf(size, size);
  const [cr, cg, cb] = rgbOf(color);
  g.translate(size / 2, size / 2);
  const grad = g.createRadialGradient(0, 0, 0, 0, 0, size / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, `rgba(${cr},${cg},${cb},0.85)`);
  grad.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
  g.fillStyle = grad;
  g.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * TAU) / 8;
    const rad = i % 2 === 0 ? size / 2 - 1 : size * 0.07;
    g.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
  }
  g.closePath();
  g.fill();
  return c;
}

/** Energy cell pickup: an amber halo, a thin ring and a small hot core. */
export function makeCellSprite(): HTMLCanvasElement {
  const [c, g] = canvasOf(64, 64);
  const [cr, cg, cb] = rgbOf(COL.cell);
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,224,120,0.85)');
  grad.addColorStop(0.28, `rgba(${cr},${cg},${cb},0.5)`);
  grad.addColorStop(0.62, `rgba(${cr},${cg},${cb},0.14)`);
  grad.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  g.strokeStyle = 'rgba(255,246,205,0.95)';
  g.lineWidth = 2.5;
  g.beginPath();
  g.arc(32, 32, 11.5, 0, TAU);
  g.stroke();
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.arc(32, 32, 5, 0, TAU);
  g.fill();
  return c;
}

/** City tower silhouettes (top of the sprite is the top of the tower). */
export function makeTowers(theme: Theme): HTMLCanvasElement[] {
  const out: HTMLCanvasElement[] = [];
  const w = 160;
  const h = 640;
  for (let variant = 0; variant < 4; variant++) {
    const [c, g] = canvasOf(w, h);
    const rnd = mulberry32(977 + variant * 131);
    const grad = g.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, mix(theme.skyMid, '#000000', 0.3));
    grad.addColorStop(0.5, mix(theme.skyMid, '#000000', 0.62));
    grad.addColorStop(1, mix(theme.skyMid, '#000000', 0.42));
    g.fillStyle = grad;
    g.fillRect(0, 0, w, h);

    const cols = 5 + variant;
    const rows = 46;
    const cw = w / cols;
    const rh = h / rows;
    for (let r = 1; r < rows; r++) {
      for (let q = 0; q < cols; q++) {
        if (rnd() > 0.3) continue;
        const col = rnd() < 0.55 ? theme.edge : rnd() < 0.5 ? theme.accent : '#ffffff';
        g.fillStyle = rgba(col, 0.3 + rnd() * 0.6);
        g.fillRect(q * cw + cw * 0.25, r * rh + rh * 0.3, cw * 0.5, rh * 0.4);
      }
    }
    g.fillStyle = rgba(theme.edge, 0.8);
    g.fillRect(0, 0, 2, h);
    g.fillRect(w - 2, 0, 2, h);
    g.fillStyle = rgba(theme.accent, 0.95);
    g.fillRect(0, 0, w, 4);
    if (variant % 2 === 1) {
      g.fillStyle = rgba(theme.accent, 0.5);
      g.fillRect(w * 0.48, 0, w * 0.04, h);
    }
    out.push(c);
  }
  return out;
}
