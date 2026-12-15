import { GROUND_Y, Theme } from './config';
import { TAU, mix, mulberry32, rgba } from './util';

function makeCanvas(): HTMLCanvasElement {
  return document.createElement('canvas');
}

/**
 * Static parallax backdrop: gradient sky, stars and nebulae, retro sun,
 * two layers of neon city skyline, and a perspective ground grid far below.
 * Everything expensive is pre-rendered into offscreen canvases.
 */
export class Background {
  haze = makeCanvas();
  hazeH = 1;

  private W = 0;
  private H = 0;
  private horizon = 0;
  private sunSize = 0;
  private cityH = 0;
  private sky: CanvasGradient | null = null;
  private stars = makeCanvas();
  private sun = makeCanvas();
  private cityFar = makeCanvas();
  private cityNear = makeCanvas();
  private theme: Theme | null = null;

  resize(ctx: CanvasRenderingContext2D, W: number, H: number, horizon: number, theme: Theme): void {
    const changed = W !== this.W || H !== this.H || horizon !== this.horizon;
    this.W = W;
    this.H = H;
    this.horizon = horizon;
    if (changed) {
      this.sunSize = Math.round(Math.min(H * 0.26, W * 0.36));
      this.cityH = Math.round(H * 0.3);
      this.hazeH = Math.round(H * 0.5);
    }
    this.build(ctx, theme);
  }

  private build(ctx: CanvasRenderingContext2D, theme: Theme): void {
    const { W, H, horizon } = this;
    this.theme = theme;
    const hk = horizon / H;

    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, theme.skyTop);
    sky.addColorStop(hk * 0.55, theme.skyMid);
    sky.addColorStop(hk * 0.93, theme.skyLow);
    sky.addColorStop(hk, theme.horizon);
    sky.addColorStop(Math.min(1, hk + 0.0001), mix(theme.skyLow, '#000000', 0.6));
    sky.addColorStop(1, '#020108');
    this.sky = sky;

    // Stars and nebulae.
    const st = this.stars;
    st.width = W;
    st.height = Math.max(1, Math.ceil(horizon));
    const g = st.getContext('2d')!;
    g.clearRect(0, 0, W, st.height);
    const rnd = mulberry32(4242);
    for (let i = 0; i < 4; i++) {
      const x = rnd() * W;
      const y = rnd() * horizon * 0.6;
      const r = (0.12 + rnd() * 0.2) * Math.max(W, H) * 0.5;
      const col = i % 2 ? theme.accent : theme.edge;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, rgba(col, 0.16));
      gr.addColorStop(1, rgba(col, 0));
      g.fillStyle = gr;
      g.fillRect(0, 0, W, st.height);
    }
    const count = Math.floor((W * horizon) / 2600);
    for (let i = 0; i < count; i++) {
      const x = rnd() * W;
      const y = rnd() * horizon * 0.95;
      const a = (0.25 + rnd() * 0.75) * (1 - (y / horizon) * 0.7);
      g.fillStyle = `rgba(255,255,255,${a.toFixed(3)})`;
      g.fillRect(x, y, rnd() < 0.12 ? 2 : 1, rnd() < 0.12 ? 2 : 1);
    }

    // Retro sun with slit bands.
    const R = this.sunSize;
    const sc = this.sun;
    sc.width = sc.height = R * 2 + 8;
    const g2 = sc.getContext('2d')!;
    const c = R + 4;
    const halo = g2.createRadialGradient(c, c, R * 0.7, c, c, c);
    halo.addColorStop(0, rgba(theme.sunBot, 0.45));
    halo.addColorStop(1, rgba(theme.sunBot, 0));
    g2.fillStyle = halo;
    g2.fillRect(0, 0, sc.width, sc.height);
    const disc = g2.createLinearGradient(0, c - R, 0, c + R);
    disc.addColorStop(0, theme.sunTop);
    disc.addColorStop(1, theme.sunBot);
    g2.fillStyle = disc;
    g2.beginPath();
    g2.arc(c, c, R, 0, TAU);
    g2.fill();
    g2.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 7; i++) {
      const y = c + R * (0.05 + i * 0.14);
      g2.fillRect(0, y, sc.width, R * (0.025 + i * 0.014));
    }
    g2.globalCompositeOperation = 'source-over';

    this.buildCity(this.cityFar, theme, 1337, 0.34, mix(theme.skyMid, '#000000', 0.2), 0.35);
    this.buildCity(this.cityNear, theme, 7331, 0.56, mix(theme.skyMid, '#000000', 0.5), 0.8);

    // Horizon haze (a 4px-wide gradient stretched across the screen).
    const hz = this.haze;
    hz.width = 4;
    hz.height = Math.max(2, this.hazeH);
    const g3 = hz.getContext('2d')!;
    const hg = g3.createLinearGradient(0, 0, 0, hz.height);
    hg.addColorStop(0, rgba(theme.haze, 0));
    hg.addColorStop(0.34, rgba(theme.haze, 0.85));
    hg.addColorStop(0.36, rgba(theme.haze, 0.8));
    hg.addColorStop(0.62, rgba(theme.haze, 0.25));
    hg.addColorStop(1, rgba(theme.haze, 0));
    g3.fillStyle = hg;
    g3.fillRect(0, 0, 4, hz.height);
  }

  private buildCity(
    canvas: HTMLCanvasElement,
    theme: Theme,
    seed: number,
    hScale: number,
    body: string,
    lit: number,
  ): void {
    const W = this.W;
    const ch = this.cityH;
    canvas.width = W;
    canvas.height = ch;
    const g = canvas.getContext('2d')!;
    g.clearRect(0, 0, W, ch);
    const rnd = mulberry32(seed);
    const u = Math.max(0.6, this.H / 1080);
    let x = 0;
    while (x < W) {
      const bw = Math.min(W - x, (18 + rnd() * 54) * u);
      const bh = ch * hScale * (0.25 + rnd() * 0.75);
      g.fillStyle = body;
      g.fillRect(x, ch - bh, bw + 1, bh);
      const cols = Math.max(2, Math.floor(bw / (7 * u)));
      const rows = Math.floor(bh / (9 * u));
      const cw = bw / cols;
      for (let r = 0; r < rows; r++) {
        for (let q = 0; q < cols; q++) {
          if (rnd() > 0.3) continue;
          const col = rnd() < 0.5 ? theme.edge : rnd() < 0.6 ? theme.accent : '#ffffff';
          g.fillStyle = rgba(col, lit * (0.3 + rnd() * 0.7));
          g.fillRect(x + q * cw + cw * 0.3, ch - bh + 4 * u + r * 9 * u, Math.max(1, cw * 0.4), 3.5 * u);
        }
      }
      if (rnd() < 0.3) {
        g.fillStyle = body;
        g.fillRect(x + bw * 0.5 - u, ch - bh - 14 * u, 2 * u, 14 * u);
        g.fillStyle = rgba(theme.accent, 0.9);
        g.fillRect(x + bw * 0.5 - u, ch - bh - 16 * u, 2.5 * u, 2.5 * u);
      }
      if (rnd() < 0.25) {
        g.fillStyle = rgba(theme.edge, 0.55 * lit);
        g.fillRect(x, ch - bh, bw, Math.max(1, 1.5 * u));
      }
      x += bw;
    }
  }

  private tile(ctx: CanvasRenderingContext2D, img: HTMLCanvasElement, off: number, y: number): void {
    const W = this.W;
    const x = -(((off % W) + W) % W);
    ctx.drawImage(img, x, y);
    ctx.drawImage(img, x + W, y);
    if (x > 0) ctx.drawImage(img, x - W, y);
  }

  draw(
    ctx: CanvasRenderingContext2D,
    f: number,
    shakeX: number,
    shakeY: number,
    bg: number,
    camX: number,
    camY: number,
    camZ: number,
  ): void {
    const { W, H, horizon } = this;
    const theme = this.theme;
    if (!theme || !this.sky) return;

    ctx.fillStyle = this.sky;
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    ctx.translate(shakeX, shakeY);

    this.tile(ctx, this.stars, bg * 0.012, 0);

    // Sun wraps around slowly as the track winds.
    const s = this.sunSize * 2 + 8;
    const span = W + s;
    const off = (((bg * 0.02) % span) + span) % span;
    const sy = horizon - s * 0.62;
    ctx.drawImage(this.sun, W / 2 - s / 2 - off, sy);
    ctx.drawImage(this.sun, W / 2 - s / 2 - off + span, sy);

    this.tile(ctx, this.cityFar, bg * 0.06, horizon - this.cityH);
    this.tile(ctx, this.cityNear, bg * 0.11, horizon - this.cityH);

    // Ground grid far below the floating track.
    const camH = camY - GROUND_Y;
    const cx = W / 2;
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineWidth = Math.max(1, H / 720);

    const sz = 90;
    const first = Math.ceil((camZ + 30) / sz);
    const far = 5200;
    ctx.beginPath();
    for (let k = 0; k < 34; k++) {
      const dz = (first + k) * sz - camZ;
      const y = horizon + (f * camH) / dz;
      if (y > H + 20) continue;
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
    }
    ctx.strokeStyle = rgba(theme.grid, 0.5);
    ctx.stroke();

    const sx = 45;
    const dzB = (f * camH) / Math.max(1, H - horizon);
    const shift = camX + ((((bg * 0.5) % sx) + sx) % sx);
    const reach = ((W / 2) * dzB) / f;
    const j0 = Math.ceil((shift - reach) / sx);
    const j1 = Math.floor((shift + reach) / sx);
    ctx.beginPath();
    for (let j = j0; j <= j1; j++) {
      const wx = j * sx - shift;
      ctx.moveTo(cx + (f * wx) / far, horizon + (f * camH) / far);
      ctx.lineTo(cx + (f * wx) / dzB, H);
    }
    ctx.strokeStyle = rgba(theme.grid, 0.42);
    ctx.stroke();

    ctx.globalCompositeOperation = 'source-over';
    ctx.restore();
  }
}
