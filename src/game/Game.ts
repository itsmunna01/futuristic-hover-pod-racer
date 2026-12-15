import { AudioEngine } from './audio';
import {
  BASE_SPEED,
  BOOST_DRAIN,
  CAM_DIST,
  CAM_HEIGHT,
  CENTRIFUGAL,
  CHAIN_TIME,
  COL,
  DRAW_DISTANCE,
  LAT_SPEED,
  MAX_MULT,
  POD_HALF_W,
  POD_LEN,
  RIVALS_PER_HEAT,
  SEG_LEN,
  START_TIME,
  THEMES,
  Theme,
} from './config';
import { Action, Input } from './input';
import { PT_GLOW, PT_RING, PT_SPARK, PT_STAR, SPACE_SCREEN, SPACE_WORLD, Particles } from './particles';
import { Renderer } from './renderer';
import { Item, Track, fenceX } from './track';
import { clamp, damp, lerp, mulberry32, smooth } from './util';

export type Screen = 'title' | 'countdown' | 'race' | 'gameover';

export interface HudSnapshot {
  time: number;
  score: number;
  speed: number; // km/h
  boost: number; // 0..100
  mult: number;
  chainT: number; // 0..1
  pos: number;
  field: number;
  heat: number;
  countdown: number; // 3, 2, 1, then 0 ("GO!"), -1 = hidden
  boosting: boolean;
  lowTime: boolean;
  bump: number; // increments whenever time is extended
}

export interface RunResult {
  score: number;
  dist: number;
  topSpeed: number; // km/h
  overtakes: number;
  nearMiss: number;
  bestMult: number;
  heat: number;
  sectors: number;
  time: number;
}

export interface Banner {
  id: number;
  kind: 'sector' | 'leader' | 'heat' | 'timeup';
  title: string;
  sub?: string;
}

export interface Callbacks {
  onScreen(s: Screen): void;
  onBanner(b: Banner | null): void;
  onGameOver(r: RunResult): void;
  onFrame(h: HudSnapshot): void;
  onPause(p: boolean): void;
  onToggleSound(): void;
  onTouch(): void;
}

export interface Rival {
  x: number;
  z: number;
  vx: number;
  speed: number;
  cruise: number;
  lane: number;
  laneT: number;
  phase: number;
  pal: number;
  bump: number;
  hitCd: number;
  ahead: boolean;
  leader: boolean;
}

interface Popup {
  text: string;
  x: number;
  y: number;
  life: number;
  max: number;
  color: string;
  size: number;
}

const BEAT = 0.6;

export class Game {
  state: Screen = 'title';
  paused = false;
  clock = 0;
  theme: Theme = THEMES[0];
  heat = 1;
  sector = 0;
  timeLeft = START_TIME;
  score = 0;
  mult = 1;
  pos = RIVALS_PER_HEAT + 1;
  speedFx = 0;
  rivals: Rival[] = [];
  popups: Popup[] = [];

  readonly track = new Track();
  readonly particles = new Particles(700);
  readonly renderer: Renderer;
  readonly audio = new AudioEngine();
  readonly input: Input;

  readonly player = {
    x: 0,
    z: 30,
    y: 0,
    speed: 0,
    vx: 0,
    bank: 0,
    boost: 50,
    boosting: false,
    padBoost: 0,
    invuln: 0,
    wall: false,
  };

  readonly cam = { x: 0, y: 0, z: 0, depth: 1, kick: 0, trauma: 0, shakeX: 0, shakeY: 0, intro: 0, bg: 0, speed: 0 };
  readonly fx = { flash: 0, flashColor: '#ffffff', hitstop: 0, timeScale: 1 };

  readonly hud: HudSnapshot = {
    time: START_TIME,
    score: 0,
    speed: 0,
    boost: 50,
    mult: 1,
    chainT: 0,
    pos: RIVALS_PER_HEAT + 1,
    field: RIVALS_PER_HEAT + 1,
    heat: 1,
    countdown: -1,
    boosting: false,
    lowTime: false,
    bump: 0,
  };

  private cb: Callbacks;
  private raf = 0;
  private last = 0;
  private destroyed = false;
  private time = 0;
  private chain = 0;
  private chainT = 0;
  private countdownT = 0;
  private countdownShown = 4;
  private goT = 0;
  private rocketArmed = false;
  private overT = 0;
  private result: RunResult | null = null;
  private resultSent = false;
  private heatPending = 0;
  private startZ = 30;
  private stats = { overtakes: 0, nearMiss: 0, bestMult: 1, topSpeed: 0 };
  private cellStreak = 0;
  private cellStreakT = 0;
  private cellPts = 0;
  private cellPopup: Popup | null = null;
  private lowBeep = 0;
  private attractT = 0;
  private attractX = 0;
  private exhaustT = 0;
  private bannerId = 0;
  private rng = mulberry32((Date.now() & 0xfffff) + 1);
  private quality = 0;
  private perfAcc = 0;
  private perfN = 0;
  private perfBad = 0;

  constructor(canvas: HTMLCanvasElement, cb: Callbacks) {
    this.cb = cb;
    this.renderer = new Renderer(canvas);
    this.input = new Input(canvas);
    this.input.onAction = this.onAction;
    this.input.onTouch = () => this.cb.onTouch();
    this.quality = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches ? 1 : 0;
    this.resize();
    window.addEventListener('resize', this.resize);
    window.addEventListener('orientationchange', this.resize);
    document.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('blur', this.onBlur);
    // Browsers only allow audio to start after a user gesture.
    window.addEventListener('pointerdown', this.unlock, true);
    window.addEventListener('keydown', this.unlock, true);
    this.toTitle(false);
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.resize);
    window.removeEventListener('orientationchange', this.resize);
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('blur', this.onBlur);
    window.removeEventListener('pointerdown', this.unlock, true);
    window.removeEventListener('keydown', this.unlock, true);
    this.input.dispose();
    this.audio.dispose();
  }

  // ---------- lifecycle ----------

  private resize = (): void => {
    const el = this.renderer.canvas;
    const cw = Math.max(1, el.clientWidth || window.innerWidth);
    const ch = Math.max(1, el.clientHeight || window.innerHeight);
    const cap = [2, 1.5, 1.25, 1][this.quality];
    const maxPixels = [2.6e6, 2.0e6, 1.5e6, 1.0e6][this.quality];
    let dpr = Math.min(window.devicePixelRatio || 1, cap);
    dpr = Math.min(dpr, Math.sqrt(maxPixels / (cw * ch)));
    this.renderer.bloomOn = this.quality < 2;
    this.renderer.resize(cw, ch, Math.max(0.5, dpr));
  };

  private onVisibility = (): void => {
    if (document.hidden) this.setPaused(true);
  };

  private onBlur = (): void => {
    this.setPaused(true);
  };

  private unlock = (): void => {
    this.audio.init();
    if (this.audio.active) {
      window.removeEventListener('pointerdown', this.unlock, true);
      window.removeEventListener('keydown', this.unlock, true);
    }
  };

  setPaused(v: boolean): void {
    if (v === this.paused) return;
    if (v && this.state !== 'race' && this.state !== 'countdown') return;
    this.paused = v;
    if (v) this.audio.suspend();
    else {
      this.audio.resume();
      this.last = performance.now();
    }
    this.cb.onPause(v);
  }

  toTitle(gesture = true): void {
    if (gesture) this.audio.init();
    if (this.paused) {
      this.paused = false;
      this.cb.onPause(false);
    }
    this.audio.resume();
    this.track.difficulty = 0;
    this.track.reset((Math.random() * 0xffffffff) >>> 0);
    this.resetWorld();
    this.player.speed = 75;
    this.state = 'title';
    this.audio.setMode('title');
    this.cb.onBanner(null);
    this.cb.onScreen('title');
  }

  startRace(): void {
    this.audio.init();
    if (this.paused) {
      this.paused = false;
      this.cb.onPause(false);
    }
    this.audio.resume();
    this.track.difficulty = 1;
    this.track.reset((Math.random() * 0xffffffff) >>> 0);
    this.resetWorld();
    this.spawnField(true);
    this.state = 'countdown';
    this.countdownT = 0;
    this.countdownShown = 4;
    this.goT = 0;
    this.rocketArmed = false;
    this.audio.setMode('race');
    this.audio.click();
    this.flash('#ffffff', 0.7);
    this.cb.onBanner(null);
    this.cb.onScreen('countdown');
  }

  private resetWorld(): void {
    const p = this.player;
    p.x = 0;
    p.z = 30;
    p.y = 0;
    p.speed = 0;
    p.vx = 0;
    p.bank = 0;
    p.boost = 50;
    p.boosting = false;
    p.padBoost = 0;
    p.invuln = 0;
    p.wall = false;
    this.rivals.length = 0;
    this.particles.clear();
    this.popups.length = 0;
    this.score = 0;
    this.chain = 0;
    this.chainT = 0;
    this.mult = 1;
    this.heat = 1;
    this.sector = 0;
    this.timeLeft = START_TIME;
    this.time = 0;
    this.heatPending = 0;
    this.startZ = p.z;
    this.cellStreak = 0;
    this.cellStreakT = 0;
    this.cellPts = 0;
    this.cellPopup = null;
    this.lowBeep = 0;
    this.pos = RIVALS_PER_HEAT + 1;
    this.stats = { overtakes: 0, nearMiss: 0, bestMult: 1, topSpeed: 0 };

    const cam = this.cam;
    cam.z = p.z - CAM_DIST;
    cam.x = 0;
    cam.y = this.track.heightAt(cam.z) + CAM_HEIGHT;
    cam.kick = 0;
    cam.trauma = 0;
    cam.intro = 0;
    cam.speed = 0;
    this.fx.timeScale = 1;
    this.fx.hitstop = 0;
    this.fx.flash = 0;
    this.setTheme(THEMES[0]);
  }

  private setTheme(theme: Theme): void {
    this.theme = theme;
    this.renderer.setTheme(theme);
  }

  private baseTop(): number {
    return Math.min(235, BASE_SPEED * (1 + 0.07 * (this.heat - 1)));
  }

  private onAction = (a: Action): void => {
    switch (a) {
      case 'confirm':
        this.audio.init();
        if (this.paused) this.setPaused(false);
        else if (this.state === 'title') this.startRace();
        else if (this.state === 'gameover' && this.overT > 0.45) this.startRace();
        break;
      case 'pause':
        if (this.state === 'race' || this.state === 'countdown') this.setPaused(!this.paused);
        else if (this.state === 'gameover' && this.overT > 0.45) this.toTitle();
        break;
      case 'restart':
        if (this.state !== 'title') this.startRace();
        break;
      case 'mute':
        this.cb.onToggleSound();
        break;
    }
  };

  // ---------- main loop ----------

  private frame = (now: number): void => {
    if (this.destroyed) return;
    this.raf = requestAnimationFrame(this.frame);
    const raw = (now - this.last) / 1000;
    this.last = now;
    const dt = Math.min(Math.max(raw, 0), 0.05);

    this.input.poll();
    if (!this.paused) this.step(dt);
    this.renderer.draw(this);
    this.cb.onFrame(this.hud);

    // Adaptive quality: step down if the device cannot hold ~45 fps.
    if (raw < 0.25 && !document.hidden) {
      this.perfAcc += raw;
      this.perfN++;
      if (this.perfN >= 90) {
        const avg = this.perfAcc / this.perfN;
        this.perfAcc = 0;
        this.perfN = 0;
        if (avg > 1 / 43) {
          if (++this.perfBad >= 2 && this.quality < 3) {
            this.quality++;
            this.perfBad = 0;
            this.resize();
          }
        } else {
          this.perfBad = 0;
        }
      }
    }
  };

  private step(dt: number): void {
    this.clock += dt;
    let wdt = dt * this.fx.timeScale;
    if (this.fx.hitstop > 0) {
      this.fx.hitstop -= dt;
      wdt = 0;
    }
    const seg = Math.floor(this.player.z / SEG_LEN);
    this.track.ensure(seg + DRAW_DISTANCE + 2);
    this.track.trim(seg - 60);

    switch (this.state) {
      case 'title':
        this.stepAttract(wdt);
        break;
      case 'countdown':
        this.stepCountdown(dt);
        break;
      case 'race':
        this.stepRace(wdt);
        break;
      case 'gameover':
        this.stepOver(dt, wdt);
        break;
    }

    this.updateCamera(wdt, dt);
    this.particles.update(wdt);
    this.fx.flash = Math.max(0, this.fx.flash - dt * 2.2);

    for (let i = this.popups.length - 1; i >= 0; i--) {
      const pp = this.popups[i];
      pp.life -= dt;
      pp.y -= 55 * dt * (this.renderer.H / 1000);
      if (pp.life <= 0) {
        if (pp === this.cellPopup) this.cellPopup = null;
        this.popups.splice(i, 1);
      }
    }

    const p = this.player;
    const sf = p.speed / this.baseTop();
    this.speedFx = clamp((sf - 0.8) * 1.1, 0, 0.45) + this.cam.kick * 0.75;
    this.audio.setEngine(clamp(p.speed / 230, 0, 1.3), p.boosting ? 1 : 0, this.state === 'title' ? 0.3 : 1);
    this.audio.setScrape(p.wall && this.state === 'race');
    this.fillHud();
  }

  private stepAttract(dt: number): void {
    const p = this.player;
    const top = 95 + 20 * Math.sin(this.clock * 0.25);
    this.attractT -= dt;
    if (this.attractT <= 0) {
      this.attractT = 0.15;
      this.attractX = this.findAttractTarget();
    }
    const steer = clamp((this.attractX - p.x) * 0.3, -1, 1);
    const prev = this.advance(dt, steer, top, 45);
    this.walls(dt, false);
    this.interact(prev, dt, false);
    this.exhaust(dt, false);
  }

  private findAttractTarget(): number {
    const p = this.player;
    const i0 = Math.floor(p.z / SEG_LEN) + 2;
    const i1 = i0 + 45;
    for (let i = i0; i <= i1; i++) {
      const items = this.track.get(i).items;
      for (let k = 0; k < items.length; k++) {
        const it = items[k];
        if ((it.type === 'cell' && !it.taken) || (it.type === 'pad' && !it.used)) return it.x;
      }
    }
    return Math.sin(this.clock * 0.35) * 4;
  }

  private stepCountdown(dt: number): void {
    const p = this.player;
    this.countdownT += dt;
    const n = 3 - Math.floor(this.countdownT / BEAT);
    if (n !== this.countdownShown && n >= 1) {
      this.countdownShown = n;
      this.audio.countdown(false);
      this.cam.trauma = Math.max(this.cam.trauma, 0.2);
      this.particles.spawn(PT_RING, SPACE_WORLD, p.x, 0.6, p.z, 0, 0, p.speed, 0.5, 1.0, COL.cyan);
    }
    // Hold boost just before GO for a rocket start.
    this.rocketArmed = this.input.boost && this.countdownT > BEAT * 3 - 0.45;
    p.vx = damp(p.vx, 0, 10, dt);
    p.bank = damp(p.bank, 0, 10, dt);
    this.exhaust(dt, false);
    if (this.countdownT >= BEAT * 3) this.go();
  }

  private go(): void {
    const p = this.player;
    this.state = 'race';
    this.goT = 1;
    this.startZ = p.z;
    this.audio.countdown(true);
    this.flash('#b6ffcb', 0.5);
    this.cam.trauma = Math.max(this.cam.trauma, 0.45);
    this.cb.onScreen('race');
    if (this.rocketArmed) {
      p.padBoost = 1.3;
      this.score += 500;
      this.popup('ROCKET START +500', '#7dffb0', 30);
      this.banner('leader', 'ROCKET START', '+500');
      this.audio.boostStart();
    }
  }

  private stepRace(dt: number): void {
    const p = this.player;
    const inp = this.input;
    this.time += dt;
    this.goT = Math.max(0, this.goT - dt);
    p.invuln = Math.max(0, p.invuln - dt);
    this.cellStreakT -= dt;

    // Boost: pads give it for free, otherwise it burns the meter.
    let boosting = false;
    if (p.padBoost > 0) {
      p.padBoost -= dt;
      boosting = true;
    } else if (inp.boost && (p.boosting ? p.boost > 0 : p.boost >= 8)) {
      boosting = true;
      p.boost = Math.max(0, p.boost - BOOST_DRAIN * dt);
    }
    if (boosting && !p.boosting) {
      this.audio.boostStart();
      this.cam.trauma = Math.max(this.cam.trauma, 0.25);
    }
    p.boosting = boosting;

    const base = this.baseTop();
    const top = boosting ? Math.min(base * 1.55, 340) : base;
    const accel = boosting ? 150 : 52 + 24 * (1 - Math.min(1, p.speed / base));
    const prev = this.advance(dt, inp.steer, top, accel);
    this.score += (p.z - prev) * this.mult;

    this.walls(dt, true);
    this.interact(prev, dt, true);
    this.updateRivals(dt, true);
    this.exhaust(dt, boosting);

    if (this.chainT > 0) {
      this.chainT -= dt;
      if (this.chainT <= 0) {
        this.chain = 0;
        this.mult = 1;
      }
    }

    if (this.heatPending > 0) {
      this.heatPending -= dt;
      if (this.heatPending <= 0) this.nextHeat();
    }

    if (this.timeLeft <= 5) {
      this.lowBeep -= dt;
      if (this.lowBeep <= 0) {
        this.lowBeep = 1;
        this.audio.lowTime();
      }
    } else {
      this.lowBeep = 0;
    }
    this.timeLeft -= dt;
    if (this.timeLeft <= 0) {
      this.endRace();
      return;
    }
    if (p.speed > this.stats.topSpeed) this.stats.topSpeed = p.speed;
  }

  private endRace(): void {
    this.state = 'gameover';
    this.timeLeft = 0;
    this.overT = 0;
    this.resultSent = false;
    this.fx.timeScale = 0.3;
    this.player.boosting = false;
    this.result = {
      score: Math.floor(this.score),
      dist: Math.max(0, Math.floor(this.player.z - this.startZ)),
      topSpeed: this.stats.topSpeed * 3.6,
      overtakes: this.stats.overtakes,
      nearMiss: this.stats.nearMiss,
      bestMult: this.stats.bestMult,
      heat: this.heat,
      sectors: this.sector,
      time: this.time,
    };
    this.audio.gameOver();
    this.audio.setMode('title');
    this.banner('timeup', 'TIME UP');
    this.cb.onScreen('gameover');
  }

  private stepOver(dt: number, wdt: number): void {
    this.overT += dt;
    this.fx.timeScale = lerp(0.3, 1, smooth((this.overT - 0.5) / 1.2));
    const p = this.player;
    const steer = clamp(-p.x * 0.25, -1, 1);
    const prev = this.advance(wdt, steer, this.baseTop() * 0.4, 45);
    this.interact(prev, wdt, false);
    this.updateRivals(wdt, false);
    this.exhaust(wdt, false);
    if (!this.resultSent && this.overT > 1.1 && this.result) {
      this.resultSent = true;
      this.cb.onGameOver(this.result);
    }
  }

  // ---------- player ----------

  private advance(dt: number, steer: number, top: number, accel: number): number {
    const p = this.player;
    const prevZ = p.z;
    if (p.speed < top) p.speed = Math.min(top, p.speed + accel * dt);
    else p.speed = Math.max(top, p.speed - 55 * dt);

    const latMax = LAT_SPEED * (0.55 + 0.45 * Math.min(1, p.speed / 150));
    p.vx += (steer * latMax - p.vx) * (1 - Math.exp(-dt * 15));
    const sf = p.speed / this.baseTop();
    p.x += p.vx * dt - this.track.curveAt(p.z) * CENTRIFUGAL * Math.min(2.2, sf * sf) * dt;
    p.z += p.speed * dt;
    p.bank = damp(p.bank, clamp(p.vx / LAT_SPEED, -1, 1), 10, dt);
    return prevZ;
  }

  private walls(dt: number, live: boolean): void {
    const p = this.player;
    const lim = this.track.widthAt(p.z) - POD_HALF_W - 0.3;
    if (Math.abs(p.x) <= lim) {
      p.wall = false;
      return;
    }
    const side = p.x > 0 ? 1 : -1;
    p.x = side * lim;
    if (p.vx * side > 0) p.vx = -side * 2;
    if (!p.wall) {
      p.wall = true;
      if (live) {
        this.cam.trauma = Math.max(this.cam.trauma, 0.5);
        this.audio.wallHit();
        this.breakChain();
        this.flash('#ff4d6d', 0.2);
        this.sparks(side * (lim + 0.7), 0.6, p.z + 1, 16, COL.cyan, side);
      }
    }
    p.speed = Math.max(p.speed - 80 * dt, this.baseTop() * 0.5);
    if (live) this.sparks(side * (lim + 0.7), 0.5, p.z + 1.5, 2, COL.cyan, side);
  }

  // ---------- items ----------

  private interact(prevZ: number, dt: number, live: boolean): void {
    const p = this.player;
    const track = this.track;
    const i0 = Math.max(0, Math.floor((prevZ - 16) / SEG_LEN));
    const i1 = Math.floor((p.z + 16) / SEG_LEN);
    for (let i = i0; i <= i1; i++) {
      const items = track.get(i).items;
      for (let k = 0; k < items.length; k++) {
        const it = items[k];
        switch (it.type) {
          case 'cell': {
            if (it.taken) break;
            const dz = it.z - p.z;
            // Gentle magnet so near-misses still collect.
            if (dz < 18 && dz > -4 && Math.abs(it.x - p.x) < 5.5) it.x += (p.x - it.x) * Math.min(1, dt * 9);
            if (it.z > prevZ - 3.4 && it.z < p.z + 3.4 && Math.abs(it.x - p.x) < 2.2) {
              it.taken = true;
              this.onCell(it, live);
            }
            break;
          }
          case 'pad': {
            if (!it.used && p.z >= it.z && prevZ <= it.z + 2 * SEG_LEN && Math.abs(it.x - p.x) < it.w * 0.5 + 0.9) {
              it.used = true;
              this.onPad(it, live);
            }
            break;
          }
          case 'fence': {
            if (it.hit || prevZ >= it.z || p.z < it.z) break;
            const xc = fenceX(it, this.clock);
            if (p.x + 1.15 > xc - it.w / 2 && p.x - 1.15 < xc + it.w / 2) {
              it.hit = true;
              if (live) this.onFence(it, xc);
            }
            break;
          }
          case 'gate': {
            if (live && prevZ < it.z && p.z >= it.z) this.onGate(it);
            break;
          }
          default:
            break;
        }
      }
    }
  }

  private onCell(it: Item, live: boolean): void {
    const p = this.player;
    p.boost = Math.min(100, p.boost + 8);
    this.particles.spawn(PT_STAR, SPACE_WORLD, it.x, 1.1, it.z, 0, 0, p.speed, 0.32, 0.8, COL.cell);
    this.particles.spawn(PT_RING, SPACE_WORLD, it.x, 1.1, it.z, 0, 0, p.speed, 0.3, 0.45, COL.cell);
    if (!live) return;

    if (this.cellStreakT <= 0) {
      this.cellStreak = 0;
      this.cellPts = 0;
    }
    this.cellStreak++;
    this.cellStreakT = 0.6;
    const pts = 25 * this.mult;
    this.score += pts;
    this.cellPts += pts;
    this.addChain(1);
    this.audio.cell(this.cellStreak - 1);

    // One popup that keeps counting up while a line of cells is collected.
    if (!this.cellPopup) {
      this.cellPopup = this.popup(`+${this.cellPts}`, '#ffd23f', 18);
    }
    this.cellPopup.text = `+${this.cellPts}`;
    this.cellPopup.life = this.cellPopup.max;
  }

  private onPad(it: Item, live: boolean): void {
    const p = this.player;
    p.padBoost = 1.6;
    p.boost = Math.min(100, p.boost + 12);
    for (let i = 0; i < 14; i++) {
      this.particles.spawn(
        PT_GLOW,
        SPACE_WORLD,
        it.x + (this.rng() - 0.5) * 3,
        0.3 + this.rng() * 1.2,
        p.z + this.rng() * 10,
        (this.rng() - 0.5) * 10,
        2 + this.rng() * 8,
        p.speed * (0.8 + this.rng() * 0.3),
        0.35 + this.rng() * 0.3,
        0.35 + this.rng() * 0.35,
        COL.pad,
      );
    }
    if (!live) return;
    this.score += 150 * this.mult;
    this.addChain(1);
    this.audio.pad();
    this.flash('#7dff5a', 0.3);
    this.cam.trauma = Math.max(this.cam.trauma, 0.32);
    this.popup(`BOOST PAD +${150 * this.mult}`, '#7dff5a', 22);
  }

  private onFence(it: Item, xc: number): void {
    const p = this.player;
    p.speed *= 0.4;
    p.invuln = 0.9;
    this.cam.trauma = Math.max(this.cam.trauma, 0.95);
    this.fx.hitstop = 0.08;
    this.flash('#ff2d4a', 0.5);
    this.breakChain();
    this.audio.fence();
    this.popup('FENCE HIT', '#ff4d6d', 26);
    this.burst(xc, 1, it.z, 30, COL.fence, 1.6);
  }

  private onGate(it: Item): void {
    this.sector++;
    const bonus = Math.max(3.5, 8 - 0.4 * (this.sector - 1));
    this.timeLeft += bonus;
    this.hud.bump++;
    this.score += 1000 * this.mult;
    this.addChain(1);
    this.banner('sector', `SECTOR ${this.sector} CLEAR`, `+${bonus.toFixed(1)}s`);
    this.audio.gate();
    this.flash('#ffffff', 0.28);
    // Shower of light as the pod bursts through the gate.
    const colors = [COL.white, COL.cyan, COL.pink, COL.amber];
    const hw = this.track.widthAt(it.z);
    for (let i = 0; i < 44; i++) {
      this.particles.spawn(
        PT_GLOW,
        SPACE_WORLD,
        (this.rng() - 0.5) * 2 * hw,
        1 + this.rng() * 10,
        it.z + 2,
        (this.rng() - 0.5) * 14,
        (this.rng() - 0.3) * 10,
        this.player.speed * (0.75 + this.rng() * 0.35),
        0.5 + this.rng() * 0.6,
        0.35 + this.rng() * 0.45,
        colors[i & 3],
      );
    }
  }

  // ---------- rivals ----------

  private spawnField(first: boolean): void {
    const p = this.player;
    const base = this.baseTop();
    const fmin = Math.min(0.8, 0.58 + 0.03 * this.heat);
    const fmax = Math.min(0.95, 0.84 + 0.02 * this.heat);
    const grid = [0, 3, 1, 4];
    let prevLane = -1;
    for (let i = 0; i < RIVALS_PER_HEAT; i++) {
      const f = lerp(fmin, fmax, i / (RIVALS_PER_HEAT - 1));
      const z = p.z + (first ? 22 + i * 13 : 240 + i * 42) + this.rng() * 8;
      let lane: number;
      if (first) {
        lane = grid[i % 4];
      } else {
        do {
          lane = Math.floor(this.rng() * 5);
        } while (lane === prevLane);
      }
      prevLane = lane;
      this.rivals.push({
        x: this.track.laneX(z, lane),
        z,
        vx: 0,
        speed: first ? 0 : base * f,
        cruise: base * f,
        lane,
        laneT: 2 + this.rng() * 5,
        phase: this.rng() * 6.28,
        pal: i % 6,
        bump: 0,
        hitCd: 0,
        ahead: true,
        leader: i === RIVALS_PER_HEAT - 1,
      });
    }
    this.pos = RIVALS_PER_HEAT + 1;
  }

  private laneBusy(r: Rival, lane: number): boolean {
    for (const o of this.rivals) {
      if (o !== r && o.lane === lane && Math.abs(o.z - r.z) < 40) return true;
    }
    return false;
  }

  private updateRivals(dt: number, live: boolean): void {
    const p = this.player;
    const track = this.track;
    const rivals = this.rivals;
    let ahead = 0;

    for (let i = 0; i < rivals.length; i++) {
      const r = rivals[i];
      r.hitCd -= dt;
      r.bump = Math.max(0, r.bump - dt);

      let target = r.cruise * (1 + 0.025 * Math.sin(this.clock * 0.8 + r.phase)) + r.bump * 30;
      // Rivals never rear-end the player: they ease off when close behind.
      if (r.z < p.z + 9 && r.z > p.z - 90) target = Math.min(target, Math.max(30, p.speed - 8));
      r.speed = damp(r.speed, target, 2.5, dt);
      r.z += r.speed * dt;

      r.laneT -= dt;
      if (r.laneT <= 0) {
        r.laneT = 2.5 + this.rng() * 4.5;
        const nl = r.lane + (this.rng() < 0.5 ? -1 : 1);
        if (nl >= 0 && nl <= 4 && !this.laneBusy(r, nl)) r.lane = nl;
      }
      const tx = track.laneX(r.z, r.lane);
      const nx = r.x + clamp(tx - r.x, -6 * dt, 6 * dt);
      r.vx = dt > 0 ? (nx - r.x) / dt : 0;
      r.x = nx;

      const nowAhead = r.z > p.z;
      if (r.ahead && !nowAhead) {
        r.ahead = false;
        if (live) this.onPass(r);
      } else if (!r.ahead && nowAhead) {
        r.ahead = true;
      }
      if (nowAhead) ahead++;

      if (live && r.hitCd <= 0 && p.invuln <= 0) {
        const dz = r.z - p.z;
        const dx = r.x - p.x;
        if (Math.abs(dz) < POD_LEN && Math.abs(dx) < POD_HALF_W * 2 - 0.25) {
          if (dz > 1.2) {
            // Rammed from behind.
            r.z = p.z + POD_LEN + 0.4;
            p.speed = Math.min(p.speed, r.speed * 0.92);
            p.vx += (dx >= 0 ? -1 : 1) * 9;
            p.invuln = 0.5;
            r.bump = 1.4;
            r.hitCd = 0.9;
            this.cam.trauma = Math.max(this.cam.trauma, 0.75);
            this.fx.hitstop = 0.06;
            this.flash('#ffffff', 0.35);
            this.breakChain();
            this.audio.ram();
            this.popup('CRASH', '#ff4d6d', 26);
            this.burst((p.x + r.x) / 2, 0.8, p.z + 4, 20, COL.amber);
          } else {
            // Side swipe: shove apart.
            const dir = dx >= 0 ? 1 : -1;
            p.x -= dir * 0.5;
            r.x += dir * 0.5;
            p.vx = -dir * 9;
            r.hitCd = 0.5;
            p.speed *= 0.96;
            this.cam.trauma = Math.max(this.cam.trauma, 0.32);
            this.audio.wallHit();
            this.sparks((p.x + r.x) / 2, 0.7, p.z, 10, COL.amber, -dir);
          }
        }
      }
    }

    for (let i = rivals.length - 1; i >= 0; i--) {
      if (rivals[i].z < this.cam.z - 40) rivals.splice(i, 1);
    }

    this.pos = 1 + ahead;
    if (live && ahead === 0 && this.heatPending <= 0 && rivals.length > 0) this.heatCleared();
  }

  private onPass(r: Rival): void {
    const p = this.player;
    const dx = Math.abs(r.x - p.x);
    this.stats.overtakes++;
    this.addChain(1);
    this.score += 100 * this.mult;
    p.boost = Math.min(100, p.boost + 4);
    if (dx < 5) {
      const perfect = dx < 3.5;
      this.stats.nearMiss++;
      this.score += (perfect ? 500 : 250) * this.mult;
      p.boost = Math.min(100, p.boost + (perfect ? 18 : 12));
      this.popup(perfect ? `PERFECT +${500 * this.mult}` : `NEAR MISS +${250 * this.mult}`, perfect ? '#ffe27a' : '#22e3ff', perfect ? 30 : 24);
      this.audio.nearMiss(perfect);
      this.particles.spawn(PT_RING, SPACE_WORLD, r.x, 0.8, r.z, 0, 0, r.speed, 0.45, 2.2, perfect ? COL.gold : COL.cyan);
    } else {
      this.popup(`OVERTAKE +${100 * this.mult}`, '#ffffff', 18);
      this.audio.overtake();
    }
  }

  private heatCleared(): void {
    const bonus = 5;
    this.heatPending = 1.7;
    this.timeLeft += bonus;
    this.hud.bump++;
    this.score += 5000 * this.heat;
    this.banner('leader', 'LEADER!', `HEAT ${this.heat} WON  +${bonus.toFixed(1)}s`);
    this.audio.heat();
    this.flash('#ffe27a', 0.5);
    this.cam.trauma = Math.max(this.cam.trauma, 0.5);
  }

  private nextHeat(): void {
    this.heat++;
    this.track.difficulty = this.heat;
    this.setTheme(THEMES[(this.heat - 1) % THEMES.length]);
    this.rivals.length = 0;
    this.spawnField(false);
    this.banner('heat', `HEAT ${this.heat}`, this.theme.name);
    this.flash('#ffffff', 0.4);
  }

  // ---------- scoring / feedback ----------

  private addChain(n: number): void {
    this.chain += n;
    this.chainT = CHAIN_TIME;
    const m = Math.min(MAX_MULT, 1 + Math.floor(this.chain / 4));
    if (m > this.mult) this.mult = m;
    if (this.mult > this.stats.bestMult) this.stats.bestMult = this.mult;
  }

  private breakChain(): void {
    this.chain = 0;
    this.chainT = 0;
    this.mult = 1;
  }

  private flash(color: string, amount: number): void {
    this.fx.flashColor = color;
    this.fx.flash = Math.max(this.fx.flash, amount);
  }

  private banner(kind: Banner['kind'], title: string, sub?: string): void {
    this.cb.onBanner({ id: ++this.bannerId, kind, title, sub });
  }

  private popup(text: string, color: string, size: number): Popup {
    const r = this.renderer;
    const u = clamp(r.H / 1000, 0.55, 1.3);
    // Older popups are pushed upwards so several can be read at once.
    for (const o of this.popups) o.y -= 30 * u;
    if (this.popups.length >= 4) {
      if (this.popups[0] === this.cellPopup) this.cellPopup = null;
      this.popups.shift();
    }
    const pp: Popup = {
      text,
      x: r.podX || r.W / 2,
      y: (r.podY || r.H * 0.7) - 72 * u,
      life: 0.95,
      max: 0.95,
      color,
      size,
    };
    this.popups.push(pp);
    return pp;
  }

  private sparks(x: number, y: number, z: number, count: number, color: number, side: number): void {
    const sp = this.player.speed;
    for (let i = 0; i < count; i++) {
      this.particles.spawn(
        PT_SPARK,
        SPACE_WORLD,
        x,
        y + this.rng() * 0.5,
        z + this.rng() * 3,
        -side * (2 + this.rng() * 10),
        2 + this.rng() * 8,
        sp * 0.55 + this.rng() * 25,
        0.3 + this.rng() * 0.5,
        0.12 + this.rng() * 0.12,
        color,
        22,
        1.4,
      );
    }
  }

  private burst(x: number, y: number, z: number, count: number, color: number, spread = 1): void {
    const sp = this.player.speed;
    for (let i = 0; i < count; i++) {
      const a = this.rng() * 6.283;
      const v = 4 + this.rng() * 16;
      this.particles.spawn(
        i % 3 === 0 ? PT_GLOW : PT_SPARK,
        SPACE_WORLD,
        x + (this.rng() - 0.5) * 2 * spread,
        y + this.rng(),
        z,
        Math.cos(a) * v * spread,
        2 + Math.abs(Math.sin(a)) * v,
        sp * 0.6 + this.rng() * 30,
        0.4 + this.rng() * 0.6,
        i % 3 === 0 ? 0.3 + this.rng() * 0.35 : 0.13 + this.rng() * 0.12,
        color,
        20,
        1.2,
      );
    }
  }

  private exhaust(dt: number, boosting: boolean): void {
    const r = this.renderer;
    if (r.podS <= 0) return;
    this.exhaustT -= dt;
    const p = this.player;
    const k = r.podS * 0.82; // px per pod unit: keeps the effect proportional on any screen
    while (this.exhaustT <= 0) {
      this.exhaustT += boosting ? 0.03 : 0.045;
      const side = this.rng() < 0.5 ? -1 : 1;
      this.particles.spawn(
        PT_GLOW,
        SPACE_SCREEN,
        r.podX + side * 0.37 * k + p.bank * 0.2 * k,
        r.podY - 0.2 * k,
        0,
        (this.rng() - 0.5) * 1.6 * k,
        (4.5 + p.speed * 0.035) * k,
        0,
        0.22 + this.rng() * 0.16,
        (boosting ? 0.42 : 0.36) * k * (0.7 + this.rng() * 0.6),
        boosting ? 0xbff6ff : 0x22e3ff,
      );
    }
  }

  private updateCamera(wdt: number, dt: number): void {
    const p = this.player;
    const cam = this.cam;
    cam.kick = damp(cam.kick, p.boosting ? 1 : 0, p.boosting ? 8 : 3, dt);
    cam.depth = lerp(1, 0.84, cam.kick);

    const intro = this.state === 'countdown' ? 1 : 0;
    cam.intro = damp(cam.intro, intro, intro ? 5 : 3, dt);
    cam.z = p.z - (CAM_DIST - cam.intro * 5);

    const k = wdt > 0 ? wdt : dt * 0.25;
    cam.y = damp(cam.y, this.track.heightAt(cam.z) + CAM_HEIGHT - cam.intro * 2, 9, k);
    cam.x = damp(cam.x, p.x * 0.86, 11, k);
    cam.speed = p.speed;
    cam.bg += this.track.curveAt(p.z) * p.speed * wdt * 20 * (this.renderer.W / 1920);

    // Keep camera motion controlled; wall contact should not create a sustained shake.
    cam.trauma = Math.max(0, cam.trauma - dt * 1.8);
    const tr = Math.max(cam.trauma, cam.kick * 0.12, p.wall ? 0.12 : 0);
    const amp = tr * tr * (this.renderer.H / 1080) * 20;
    const t = this.clock * 55;
    cam.shakeX = amp * (Math.sin(t * 1.31) * 0.6 + Math.sin(t * 2.93 + 1.3) * 0.4);
    cam.shakeY = amp * (Math.sin(t * 1.73 + 0.4) * 0.6 + Math.sin(t * 3.37 + 2.1) * 0.4);
  }

  private fillHud(): void {
    const h = this.hud;
    const p = this.player;
    h.time = Math.max(0, this.timeLeft);
    h.score = Math.floor(this.score);
    h.speed = p.speed * 3.6;
    h.boost = p.boost;
    h.mult = this.mult;
    h.chainT = clamp(this.chainT / CHAIN_TIME, 0, 1);
    h.pos = this.pos;
    h.heat = this.heat;
    h.boosting = p.boosting;
    h.lowTime = this.state === 'race' && this.timeLeft < 5;
    if (this.state === 'countdown') h.countdown = Math.max(1, 3 - Math.floor(this.countdownT / BEAT));
    else if (this.state === 'race' && this.goT > 0.3) h.countdown = 0;
    else h.countdown = -1;
  }
}
