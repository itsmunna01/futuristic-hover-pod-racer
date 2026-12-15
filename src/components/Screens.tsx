import { useEffect, useState } from 'react';
import type { RunResult } from '../game/Game';
import type { ScoreEntry } from '../game/storage';
import { formatInt } from '../game/util';
import { ScoreTable } from './ScoreTable';

interface TitleProps {
  scores: ScoreEntry[];
  touch: boolean;
  sound: boolean;
  music: boolean;
  onStart(): void;
  onToggleSound(): void;
  onToggleMusic(): void;
}

export function TitleScreen({ scores, touch, sound, music, onStart, onToggleSound, onToggleMusic }: TitleProps) {
  const best = scores.length > 0 ? scores[0].score : 0;
  return (
    <div className="overlay title">
      <div className="toggles">
        <button className={`toggle${sound ? ' on' : ''}`} onClick={onToggleSound}>
          SOUND {sound ? 'ON' : 'OFF'}
        </button>
        <button className={`toggle${music ? ' on' : ''}`} onClick={onToggleMusic}>
          MUSIC {music ? 'ON' : 'OFF'}
        </button>
      </div>

      <div className="title-wrap">
        <h1 className="logo">
          LUMEN
          <br />
          RUSH
        </h1>
        <p className="tagline">HOVER POD RACING LEAGUE</p>

        <div className="cta-glow">
          <button className="btn btn-primary" onClick={onStart}>
            Start Race
          </button>
        </div>

        {best > 0 && <div className="best-line">BEST {formatInt(best)}</div>}

        <div className="keys">
          {touch ? (
            <>
              <span>DRAG ← → TO STEER</span>
              <span>2ND FINGER = BOOST</span>
            </>
          ) : (
            <>
              <span>
                <kbd className="key">←</kbd>
                <kbd className="key">→</kbd> STEER
              </span>
              <span>
                <kbd className="key">SPACE</kbd> BOOST
              </span>
              <span>
                <kbd className="key">P</kbd> PAUSE
              </span>
            </>
          )}
        </div>

        <div className="scores-box">
          <div className="scores-title">TOP PILOTS</div>
          <ScoreTable scores={scores} max={5} />
        </div>
      </div>
    </div>
  );
}

interface PauseProps {
  touch: boolean;
  onResume(): void;
  onRestart(): void;
  onMenu(): void;
}

export function PauseScreen({ touch, onResume, onRestart, onMenu }: PauseProps) {
  return (
    <div className="overlay">
      <div className="panel narrow">
        <div className="panel-title">PAUSED</div>
        <div className="stack">
          <div className="cta-glow">
            <button className="btn btn-primary" onClick={onResume}>
              Resume
            </button>
          </div>
          <button className="btn" onClick={onRestart}>
            Restart
          </button>
          <button className="btn" onClick={onMenu}>
            Quit to Menu
          </button>
        </div>
        {!touch && <div className="shortcut">P / ESC RESUME · R RESTART</div>}
      </div>
    </div>
  );
}

interface OverProps {
  result: RunResult;
  scores: ScoreEntry[];
  index: number;
  name: string;
  touch: boolean;
  onName(name: string): void;
  onRestart(): void;
  onMenu(): void;
}

export function GameOverScreen({ result, scores, index, name, touch, onName, onRestart, onMenu }: OverProps) {
  const [shown, setShown] = useState(0);

  useEffect(() => {
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number): void => {
      const k = Math.min(1, (now - t0) / 900);
      setShown(Math.round(result.score * (1 - Math.pow(1 - k, 3))));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [result]);

  return (
    <div className="overlay">
      <div className="panel">
        <div className="over-head">TIME UP</div>
        <div className="over-score">{formatInt(shown)}</div>
        {index === 0 && <span className="record">NEW RECORD</span>}

        <div className="stats">
          <div className="stat">
            <b>{(result.dist / 1000).toFixed(2)} km</b>
            <span>DISTANCE</span>
          </div>
          <div className="stat">
            <b>{Math.round(result.topSpeed)}</b>
            <span>TOP KM/H</span>
          </div>
          <div className="stat">
            <b>{result.heat}</b>
            <span>HEAT</span>
          </div>
          <div className="stat">
            <b>{result.overtakes}</b>
            <span>OVERTAKES</span>
          </div>
          <div className="stat">
            <b>{result.nearMiss}</b>
            <span>NEAR MISSES</span>
          </div>
          <div className="stat">
            <b>×{result.bestMult}</b>
            <span>BEST CHAIN</span>
          </div>
        </div>

        {index >= 0 && (
          <label className="pilot-row">
            PILOT CALLSIGN
            <input
              className="pilot-input"
              value={name}
              maxLength={8}
              onChange={(e) => onName(e.target.value.toUpperCase())}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="characters"
              spellCheck={false}
            />
          </label>
        )}

        <div className="btn-row">
          <div className="cta-glow">
            <button className="btn btn-primary" onClick={onRestart}>
              Race Again
            </button>
          </div>
          <button className="btn" onClick={onMenu}>
            Menu
          </button>
        </div>
        {!touch && <div className="shortcut" style={{ textAlign: 'center' }}>SPACE / ENTER RESTART · ESC MENU</div>}

        <div className="scores-title" style={{ marginTop: '14px' }}>
          HIGH SCORES
        </div>
        <ScoreTable scores={scores} highlight={index} />
      </div>
    </div>
  );
}
