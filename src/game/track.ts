import { BASE_HALF_WIDTH, DRAW_DISTANCE, GROUND_Y, SEG_LEN, SECTOR_SEGS } from './config';
import { TAU, clamp, mulberry32, smooth } from './util';

export type ItemType = 'cell' | 'pad' | 'fence' | 'gate' | 'arch' | 'ring' | 'tower';

export interface Item {
  type: ItemType;
  z: number; // absolute position along the track
  x: number; // lateral centre (m)
  w: number; // width (m)
  lane: number;
  taken: boolean; // cell collected
  used: boolean; // pad triggered
  hit: boolean; // fence destroyed
  amp: number; // fence sweep amplitude
  freq: number;
  phase: number;
  num: number; // gate number
  top: number; // tower top height
  base: number;
  variant: number;
}

export interface Segment {
  index: number;
  curve: number;
  y1: number;
  y2: number;
  w1: number; // half width at the near end
  w2: number; // half width at the far end
  items: Item[];
}

function makeItem(type: ItemType, z: number, x: number): Item {
  return {
    type,
    z,
    x,
    w: 0,
    lane: 0,
    taken: false,
    used: false,
    hit: false,
    amp: 0,
    freq: 0,
    phase: 0,
    num: 0,
    top: 0,
    base: 0,
    variant: 0,
  };
}

/** Current lateral centre of a (possibly sweeping) laser fence. */
export function fenceX(it: Item, t: number): number {
  return it.amp ? it.x + Math.sin(t * it.freq + it.phase) * it.amp : it.x;
}

/**
 * Endless procedurally generated track. Segments are produced in "sections"
 * (straights, curves, hills, narrows, tunnels) and old ones are trimmed away.
 */
export class Track {
  segs: Segment[] = [];
  offset = 0; // absolute index of segs[0]
  genIndex = 0; // next absolute index to generate
  difficulty = 1; // 0 = attract mode (no hazards)

  private genY = 0;
  private genW = BASE_HALF_WIDTH;
  private rng: () => number = mulberry32(1);
  private section = 0;
  private lastKind = 'straight';
  private gateNum = 0;
  private cellLane = 2;

  reset(seed: number): void {
    this.segs = [];
    this.offset = 0;
    this.genIndex = 0;
    this.genY = 0;
    this.genW = BASE_HALF_WIDTH;
    this.rng = mulberry32(seed);
    this.section = 0;
    this.lastKind = 'straight';
    this.gateNum = 0;
    this.cellLane = 2;
    this.ensure(DRAW_DISTANCE + 8);
  }

  get(i: number): Segment {
    return this.segs[i - this.offset];
  }

  ensure(until: number): void {
    while (this.genIndex <= until) this.genSection();
  }

  trim(before: number): void {
    const n = before - this.offset;
    if (n > 400) {
      this.segs.splice(0, n);
      this.offset += n;
    }
  }

  heightAt(z: number): number {
    const f = z / SEG_LEN;
    const i = Math.floor(f);
    const s = this.segs[i - this.offset];
    return s.y1 + (s.y2 - s.y1) * (f - i);
  }

  widthAt(z: number): number {
    const f = z / SEG_LEN;
    const i = Math.floor(f);
    const s = this.segs[i - this.offset];
    return s.w1 + (s.w2 - s.w1) * (f - i);
  }

  curveAt(z: number): number {
    return this.segs[Math.floor(z / SEG_LEN) - this.offset].curve;
  }

  laneX(z: number, lane: number): number {
    return (lane - 2) * 0.4 * this.widthAt(z);
  }

  private push(curve: number, y1: number, y2: number, w1: number, w2: number): void {
    this.segs.push({ index: this.genIndex++, curve, y1, y2, w1, w2, items: [] });
  }

  /** Append a section with eased curve, height and width transitions. */
  private add(enter: number, hold: number, leave: number, curve: number, hill: number, wTo: number): void {
    const n = enter + hold + leave;
    const y0 = this.genY;
    const w0 = this.genW;
    for (let k = 0; k < n; k++) {
      let c = curve;
      if (k < enter) c = curve * smooth(k / enter);
      else if (k >= enter + hold) c = leave > 0 ? curve * (1 - smooth((k - enter - hold) / leave)) : 0;
      const y1 = y0 + (hill * (1 - Math.cos((Math.PI * k) / n))) / 2;
      const y2 = y0 + (hill * (1 - Math.cos((Math.PI * (k + 1)) / n))) / 2;
      const w1 = w0 + (wTo - w0) * smooth(k / n);
      const w2 = w0 + (wTo - w0) * smooth((k + 1) / n);
      this.push(c, y1, y2, w1, w2);
    }
    this.genY = y0 + hill;
    this.genW = wTo;
  }

  private genSection(): void {
    const r = this.rng;
    const d = this.difficulty;
    const start = this.genIndex;
    let kind = 'straight';

    if (this.section === 0) {
      kind = 'start';
    } else {
      const roll = r();
      const pSharp = clamp(0.08 + 0.035 * d, 0, 0.26);
      const pNarrow = this.section > 4 ? clamp(0.03 + 0.025 * d, 0, 0.12) : 0;
      const pTunnel = this.section > 2 ? 0.09 : 0;
      let acc = 0.16;
      if (roll < acc) kind = 'straight';
      acc += 0.27;
      if (roll < acc) kind = 'gentle';
      acc += pSharp;
      if (roll < acc) kind = 'sharp';
      acc += 0.13;
      if (roll < acc) kind = 'ess';
      acc += 0.15;
      if (roll < acc) kind = 'hill';
      acc += pNarrow;
      if (roll < acc) kind = 'narrow';
      acc += pTunnel;
      if (roll < acc) kind = 'tunnel';
      if (kind === this.lastKind && (kind === 'narrow' || kind === 'tunnel')) kind = 'gentle';
    }
    this.lastKind = kind;

    const dir = r() < 0.5 ? -1 : 1;
    const mag = 1 + Math.min(0.5, 0.1 * (d - 1));
    const W = BASE_HALF_WIDTH;

    switch (kind) {
      case 'start':
        this.add(0, 70, 0, 0, 0, W);
        break;
      case 'straight':
        this.add(0, 14 + Math.floor(r() * 22), 0, 0, 0, W);
        break;
      case 'gentle':
        this.add(14, 28 + Math.floor(r() * 34), 14, dir * (0.022 + r() * 0.022) * mag, 0, W);
        break;
      case 'sharp':
        this.add(18, 20 + Math.floor(r() * 24), 18, dir * (0.065 + r() * 0.045) * mag, 0, W);
        break;
      case 'ess': {
        const c = (0.04 + r() * 0.04) * mag;
        this.add(12, 16 + Math.floor(r() * 14), 0, dir * c, 0, W);
        this.add(0, 16 + Math.floor(r() * 14), 12, -dir * c, 0, W);
        break;
      }
      case 'hill': {
        // Bias back towards y = 0 so the track never drifts too far up or down.
        let up: number;
        if (this.genY > 12) up = r() < 0.8 ? -1 : 1;
        else if (this.genY < -12) up = r() < 0.8 ? 1 : -1;
        else up = r() < 0.5 ? 1 : -1;
        const half = 22 + Math.floor(r() * 13);
        this.add(half, 4, half, dir * 0.02 * r(), up * (14 + r() * 26), W);
        break;
      }
      case 'narrow': {
        const third = 14 + Math.floor(r() * 7);
        this.add(third, third, third, 0, 0, 7.4 + r() * 1.2);
        break;
      }
      case 'tunnel': {
        const n = 36 + Math.floor(r() * 14);
        this.add(8, n - 16, 8, 0, 0, W);
        break;
      }
    }

    this.decorate(kind, start, this.genIndex);
    this.section++;
  }

  private addCell(idx: number, lane: number): void {
    const z = (idx + 0.5) * SEG_LEN;
    const it = makeItem('cell', z, this.laneX(z, lane));
    it.lane = lane;
    this.get(idx).items.push(it);
  }

  private addPad(idx: number, lane: number): void {
    const z = idx * SEG_LEN + 2;
    const it = makeItem('pad', z, this.laneX(z, lane));
    it.lane = lane;
    it.w = 4;
    this.get(idx).items.push(it);
  }

  private addFence(idx: number, s: number, width: number): void {
    const z = (idx + 0.5) * SEG_LEN;
    const hw = this.widthAt(z);
    const centre = (s + (width - 1) / 2 - 2) * 0.4 * hw;
    const span = (width - 1) * 0.4 * hw + 4;
    const it = makeItem('fence', z, centre);
    it.lane = s;
    it.w = span;
    if (this.difficulty >= 3 && this.rng() < 0.25) {
      const room = hw - 0.6 - (Math.abs(centre) + span / 2);
      it.amp = Math.min(0.4 * hw, Math.max(0, room));
      it.freq = 0.9 + this.rng() * 0.7;
      it.phase = this.rng() * TAU;
    }
    this.get(idx).items.push(it);
  }

  private decorate(kind: string, a: number, b: number): void {
    const r = this.rng;
    const d = this.difficulty;
    const len = b - a;

    // Scenery: sector gates, arches, tunnel rings and city towers.
    for (let i = a; i < b; i++) {
      const seg = this.get(i);
      if (i > 0 && i % SECTOR_SEGS === 0) {
        const g = makeItem('gate', i * SEG_LEN, 0);
        g.num = ++this.gateNum;
        seg.items.push(g);
      } else if (i % 24 === 0 && kind !== 'tunnel') {
        seg.items.push(makeItem('arch', i * SEG_LEN, 0));
      }
      if (kind === 'tunnel' && i % 3 === 0) seg.items.push(makeItem('ring', i * SEG_LEN, 0));
      if (r() < 0.2) {
        const side = r() < 0.5 ? -1 : 1;
        const t = makeItem('tower', i * SEG_LEN, side * (42 + r() * 140));
        const tall = r() < 0.35;
        t.top = seg.y1 + (tall ? 10 + r() * 75 : -8 - r() * 45);
        t.base = GROUND_Y;
        t.w = 14 + r() * 26;
        t.variant = Math.floor(r() * 4);
        seg.items.push(t);
      }
    }

    // Opening straight: a line of cells down the free centre lane, then a pad.
    if (kind === 'start') {
      for (let k = 0; k < 9; k++) this.addCell(a + 24 + k * 2, 2);
      this.addPad(a + 50, 2);
      return;
    }

    // Laser fences (never in narrow sections).
    let fenceAt = -1;
    let blockedA = 0;
    let blockedB = -1;
    const pFence = kind === 'narrow' || d <= 0 ? 0 : clamp(0.2 + 0.11 * d, 0, 0.75);
    if (this.section >= 3 && r() < pFence) {
      let idx = a + Math.floor(len * (0.4 + r() * 0.35));
      if (idx % 24 === 0 || idx % SECTOR_SEGS === 0) idx++;
      const width = d < 2.5 ? 2 : 3;
      const s = Math.floor(r() * (6 - width));
      this.addFence(idx, s, width);
      fenceAt = idx;
      blockedA = s;
      blockedB = s + width - 1;
      if (d >= 3 && r() < 0.3 && idx + 6 < b - 2) {
        const s2 = clamp(s + (r() < 0.5 ? -1 : 1), 0, 5 - width);
        if (s2 !== s) this.addFence(idx + 6, s2, width);
      }
    }

    // Lines of energy cells.
    if (r() < 0.74) {
      let lane = Math.floor(r() * 5);
      if (lane === this.cellLane) lane = (lane + 2) % 5;
      const count = 6 + Math.floor(r() * 4);
      const startIdx = a + 1 + Math.floor(r() * Math.max(1, len - count * 2 - 2));
      const drift = r() < 0.35 ? (r() < 0.5 ? -1 : 1) : 0;
      for (let k = 0; k < count; k++) {
        if (drift && k > 0 && k % 3 === 0) lane = clamp(lane + drift, 0, 4);
        const idx = startIdx + k * 2;
        if (idx >= b) break;
        if (fenceAt >= 0 && idx >= fenceAt - 2 && idx <= fenceAt + 8 && lane >= blockedA && lane <= blockedB) continue;
        this.addCell(idx, lane);
      }
      this.cellLane = lane;
    }

    // Boost pads.
    if (kind !== 'narrow' && r() < 0.45) {
      const idx = a + Math.floor(r() * len);
      let lane = Math.floor(r() * 5);
      if (lane === this.cellLane) lane = (lane + 1) % 5;
      if (!(fenceAt >= 0 && idx >= fenceAt - 3 && idx <= fenceAt + 9)) this.addPad(idx, lane);
    }
  }
}
