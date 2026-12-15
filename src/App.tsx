import { useEffect, useRef, useState } from 'react';
import { Hud, type HudApi } from './components/Hud';
import { GameOverScreen, PauseScreen, TitleScreen } from './components/Screens';
import { Game, type Banner, type RunResult, type Screen } from './game/Game';
import { addScore, loadScores, loadSettings, renameScore, saveSettings, type ScoreEntry, type Settings } from './game/storage';

function isCoarse(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
}

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gameRef = useRef<Game | null>(null);
  const hudRef = useRef<HudApi | null>(null);

  const [screen, setScreen] = useState<Screen>('title');
  const [paused, setPaused] = useState(false);
  const [banner, setBanner] = useState<Banner | null>(null);
  const [result, setResult] = useState<RunResult | null>(null);
  const [scores, setScores] = useState<ScoreEntry[]>(() => loadScores());
  const [runIndex, setRunIndex] = useState(-1);
  const [settings, setSettings] = useState<Settings>(() => loadSettings());
  const [touch, setTouch] = useState(isCoarse);
  const [hint, setHint] = useState(false);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const game = new Game(canvas, {
      onScreen: setScreen,
      onBanner: setBanner,
      onGameOver: (r) => {
        const { list, index } = addScore({ name: settingsRef.current.name, score: r.score, dist: r.dist, heat: r.heat, date: Date.now() });
        setScores(list);
        setRunIndex(index);
        setResult(r);
      },
      onFrame: (h) => hudRef.current?.update(h, game.input),
      onPause: setPaused,
      onToggleSound: () => {
        setSettings((s) => {
          const next = { ...s, sound: !s.sound };
          game.audio.setSound(next.sound);
          saveSettings(next);
          return next;
        });
      },
      onTouch: () => setTouch(true),
    });
    gameRef.current = game;
    game.audio.setSound(settingsRef.current.sound);
    game.audio.setMusic(settingsRef.current.music);
    // `?debug` exposes the game instance for automated testing.
    if (new URLSearchParams(window.location.search).has('debug')) {
      (window as unknown as { __game?: Game }).__game = game;
    }

    // Make sure the display font is ready before it is used on the canvas.
    if (document.fonts?.load) void document.fonts.load('900 20px Orbitron').catch(() => undefined);

    return () => {
      game.destroy();
      gameRef.current = null;
    };
  }, []);

  // Banners play a CSS animation and then clear themselves.
  useEffect(() => {
    if (!banner) return;
    const id = window.setTimeout(() => setBanner(null), 2000);
    return () => window.clearTimeout(id);
  }, [banner]);

  // Control hint: visible during the countdown and the first seconds of the race.
  useEffect(() => {
    if (screen === 'countdown') {
      setHint(true);
      return;
    }
    if (screen === 'race') {
      const id = window.setTimeout(() => setHint(false), 7000);
      return () => window.clearTimeout(id);
    }
    setHint(false);
  }, [screen]);

  const updateSettings = (patch: Partial<Settings>): void => {
    setSettings((s) => {
      const next = { ...s, ...patch };
      saveSettings(next);
      return next;
    });
  };

  const toggleSound = (): void => {
    const on = !settings.sound;
    gameRef.current?.audio.setSound(on);
    updateSettings({ sound: on });
  };

  const toggleMusic = (): void => {
    const on = !settings.music;
    gameRef.current?.audio.setMusic(on);
    updateSettings({ music: on });
  };

  const handleName = (name: string): void => {
    updateSettings({ name });
    if (runIndex >= 0) setScores(renameScore(runIndex, name));
  };

  const inRace = screen === 'countdown' || screen === 'race';
  const danger = screen === 'race' && !paused && (gameRef.current?.hud.lowTime ?? false);

  return (
    <div className="game-root">
      <canvas ref={canvasRef} className="game-canvas" />
      <div className="vignette" />
      {danger && <div className="vignette-danger" />}

      {(inRace || paused) && (
        <Hud
          ref={hudRef}
          touch={touch}
          hint={hint}
          onPause={() => gameRef.current?.setPaused(true)}
          onBoost={(on) => gameRef.current?.input.setButtonBoost(on)}
        />
      )}

      {banner && screen !== 'title' && (
        <div key={banner.id} className={`banner banner-${banner.kind}`}>
          <div className="banner-title">{banner.title}</div>
          {banner.sub && <div className="banner-sub">{banner.sub}</div>}
        </div>
      )}

      {screen === 'title' && (
        <TitleScreen
          scores={scores}
          touch={touch}
          sound={settings.sound}
          music={settings.music}
          onStart={() => gameRef.current?.startRace()}
          onToggleSound={toggleSound}
          onToggleMusic={toggleMusic}
        />
      )}

      {paused && (
        <PauseScreen
          touch={touch}
          onResume={() => gameRef.current?.setPaused(false)}
          onRestart={() => gameRef.current?.startRace()}
          onMenu={() => gameRef.current?.toTitle()}
        />
      )}

      {screen === 'gameover' && result && (
        <GameOverScreen
          result={result}
          scores={scores}
          index={runIndex}
          name={settings.name}
          touch={touch}
          onName={handleName}
          onRestart={() => gameRef.current?.startRace()}
          onMenu={() => gameRef.current?.toTitle()}
        />
      )}
    </div>
  );
}
