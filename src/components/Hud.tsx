import { forwardRef, useImperativeHandle, useRef } from 'react';
import type { HudSnapshot } from '../game/Game';
import type { Input } from '../game/input';

export interface HudApi {
  update(h: HudSnapshot, input: Input): void;
}

interface Props {
  touch: boolean;
  hint: boolean;
  onPause(): void;
  onBoost(on: boolean): void;
}

function retrigger(el: HTMLElement | null, cls: string): void {
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth; // restart the CSS animation
  el.classList.add(cls);
}

/**
 * In-race HUD. Values change every frame, so they are written straight to the
 * DOM (only when the displayed string actually changes) instead of via state.
 */
export const Hud = forwardRef<HudApi, Props>(function Hud({ touch, hint, onPause, onBoost }, ref) {
  const timeBox = useRef<HTMLDivElement>(null);
  const timeVal = useRef<HTMLSpanElement>(null);
  const score = useRef<HTMLDivElement>(null);
  const speed = useRef<HTMLSpanElement>(null);
  const boost = useRef<HTMLDivElement>(null);
  const boostFill = useRef<HTMLDivElement>(null);
  const mult = useRef<HTMLDivElement>(null);
  const chainFill = useRef<HTMLDivElement>(null);
  const pos = useRef<HTMLSpanElement>(null);
  const heat = useRef<HTMLSpanElement>(null);
  const count = useRef<HTMLDivElement>(null);
  const boostBtn = useRef<HTMLButtonElement>(null);
  const steerInd = useRef<HTMLDivElement>(null);
  const steerKnob = useRef<HTMLDivElement>(null);
  const cache = useRef({
    time: '',
    score: '',
    speed: '',
    boost: -1,
    mult: 0,
    chain: -1,
    pos: -1,
    heat: 0,
    count: -99,
    low: false,
    boosting: false,
    bump: -1,
    steer: false,
    sx: -1,
    sy: -1,
    kx: -1,
  });

  useImperativeHandle(
    ref,
    () => ({
      update(h, input) {
        const c = cache.current;

        const ts = h.time.toFixed(1);
        if (ts !== c.time && timeVal.current) {
          c.time = ts;
          timeVal.current.textContent = ts;
        }

        const ss = Math.floor(h.score).toLocaleString('en-US');
        if (ss !== c.score && score.current) {
          c.score = ss;
          score.current.textContent = ss;
        }

        const sp = String(Math.round(h.speed));
        if (sp !== c.speed && speed.current) {
          c.speed = sp;
          speed.current.textContent = sp;
        }

        const b = Math.round(h.boost);
        if (b !== c.boost && boostFill.current && boost.current) {
          c.boost = b;
          boostFill.current.style.transform = `scaleX(${b / 100})`;
          boost.current.classList.toggle('empty', b < 8);
        }

        if (h.mult !== c.mult && mult.current) {
          const up = h.mult > c.mult;
          c.mult = h.mult;
          mult.current.textContent = `×${h.mult}`;
          if (up) retrigger(mult.current, 'pop');
        }

        const ch = Math.round(h.chainT * 40);
        if (ch !== c.chain && chainFill.current) {
          c.chain = ch;
          chainFill.current.style.transform = `scaleX(${h.chainT})`;
        }

        if (h.pos !== c.pos && pos.current) {
          c.pos = h.pos;
          pos.current.textContent = String(h.pos);
        }

        if (h.heat !== c.heat && heat.current) {
          c.heat = h.heat;
          heat.current.textContent = `HEAT ${h.heat}`;
        }

        if (h.countdown !== c.count && count.current) {
          c.count = h.countdown;
          const el = count.current;
          el.textContent = h.countdown > 0 ? String(h.countdown) : 'GO!';
          el.classList.toggle('go', h.countdown === 0);
          retrigger(el, 'pop');
        }

        if (h.lowTime !== c.low && timeBox.current) {
          c.low = h.lowTime;
          timeBox.current.classList.toggle('low', h.lowTime);
        }

        if (h.boosting !== c.boosting) {
          c.boosting = h.boosting;
          boost.current?.classList.toggle('active', h.boosting);
          boostBtn.current?.classList.toggle('on', h.boosting);
        }

        if (h.bump !== c.bump && timeBox.current) {
          c.bump = h.bump;
          retrigger(timeBox.current, 'bump');
        }

        // Touch steering indicator.
        const s = input.steerActive;
        if (s !== c.steer && steerInd.current && steerKnob.current) {
          c.steer = s;
          steerInd.current.style.display = s ? 'block' : 'none';
          steerKnob.current.style.display = s ? 'block' : 'none';
        }
        if (s && steerInd.current && steerKnob.current) {
          const ox = Math.round(input.steerOriginX);
          const oy = Math.round(input.steerY);
          const kx = Math.round(input.steerX - input.steerOriginX);
          if (ox !== c.sx || oy !== c.sy) {
            c.sx = ox;
            c.sy = oy;
            steerInd.current.style.width = `${input.steerRange * 2}px`;
            steerInd.current.style.transform = `translate(${ox - input.steerRange}px, ${oy}px)`;
          }
          if (kx !== c.kx) {
            c.kx = kx;
            steerKnob.current.style.transform = `translate(${ox + kx}px, ${oy}px)`;
          }
        }
      },
    }),
    [],
  );

  return (
    <div className="hud">
      <div className="hud-top">
        <div className="hud-pos">
          <div className="hud-label">Position</div>
          <div className="hud-value">
            <span ref={pos}>12</span>
            <small>/12</small>
          </div>
          <div className="hud-heat">
            <span className="heat-pill" ref={heat}>
              HEAT 1
            </span>
          </div>
        </div>

        <div className="hud-time" ref={timeBox}>
          <div className="hud-label">Time</div>
          <div className="hud-value">
            <span ref={timeVal}>30.0</span>
            <small>s</small>
          </div>
        </div>

        <div className="hud-right">
          <div className="hud-score">
            <div className="hud-label">Score</div>
            <div className="hud-value" ref={score}>
              0
            </div>
            <div className="mult-row">
              <div className="chain">
                <div className="chain-fill" ref={chainFill} />
              </div>
              <div className="mult" ref={mult}>
                ×1
              </div>
            </div>
          </div>
          <button className="pause-btn" onClick={onPause} aria-label="Pause">
            <span />
          </button>
        </div>
      </div>

      <div className="hud-bottom">
        <div className="speed">
          <div className="hud-label">Speed</div>
          <div className="hud-value">
            <span ref={speed}>0</span>
            <small>KM/H</small>
          </div>
        </div>
        <div className="boost" ref={boost}>
          <div className="boost-head">
            <span className="hud-label">Boost</span>
          </div>
          <div className="boost-track">
            <div className="boost-fill" ref={boostFill} />
          </div>
        </div>
      </div>

      <div className="count" ref={count} />

      {touch && (
        <button
          className="boost-btn"
          ref={boostBtn}
          onPointerDown={(e) => {
            e.preventDefault();
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              /* best effort */
            }
            onBoost(true);
          }}
          onPointerUp={() => onBoost(false)}
          onPointerCancel={() => onBoost(false)}
        >
          BOOST
        </button>
      )}

      <div className="steer-ind" ref={steerInd} style={{ display: 'none' }} />
      <div className="steer-knob" ref={steerKnob} style={{ display: 'none' }} />

      <div className={`hint${hint ? '' : ' hidden'}`}>
        {touch ? 'DRAG ← → TO STEER  ·  2ND FINGER = BOOST' : '← → STEER  ·  SPACE BOOST  ·  P PAUSE'}
      </div>
    </div>
  );
});
