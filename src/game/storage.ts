// Local high-score table and settings (localStorage, with safe fallbacks).

export interface ScoreEntry {
  name: string;
  score: number;
  dist: number; // metres
  heat: number;
  date: number;
}

export interface Settings {
  sound: boolean;
  music: boolean;
  name: string;
}

const SCORES_KEY = 'lumen-rush.scores.v1';
const SETTINGS_KEY = 'lumen-rush.settings.v1';
export const MAX_SCORES = 10;

export function loadScores(): ScoreEntry[] {
  try {
    const raw = localStorage.getItem(SCORES_KEY);
    if (!raw) return [];
    const arr: unknown = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((e): e is ScoreEntry => !!e && typeof e === 'object' && typeof (e as ScoreEntry).score === 'number')
      .map((e) => ({
        name: typeof e.name === 'string' && e.name ? e.name.slice(0, 8) : 'PILOT',
        score: Math.floor(e.score),
        dist: typeof e.dist === 'number' ? e.dist : 0,
        heat: typeof e.heat === 'number' ? e.heat : 1,
        date: typeof e.date === 'number' ? e.date : 0,
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_SCORES);
  } catch (err) {
    void err;
    return [];
  }
}

function persist(list: ScoreEntry[]): void {
  try {
    localStorage.setItem(SCORES_KEY, JSON.stringify(list));
  } catch {
    /* storage may be unavailable (private mode); scores then live in memory only */
  }
}

/** Insert a run. Returns the new table and the index of the run (−1 if it missed the table). */
export function addScore(entry: ScoreEntry): { list: ScoreEntry[]; index: number } {
  const list = loadScores();
  list.push(entry);
  list.sort((a, b) => b.score - a.score || b.date - a.date);
  const index = list.indexOf(entry);
  const trimmed = list.slice(0, MAX_SCORES);
  persist(trimmed);
  return { list: trimmed, index: index < MAX_SCORES ? index : -1 };
}

export function renameScore(index: number, name: string): ScoreEntry[] {
  const list = loadScores();
  if (list[index]) {
    list[index] = { ...list[index], name: name.slice(0, 8).toUpperCase() || 'PILOT' };
    persist(list);
  }
  return list;
}

export function loadSettings(): Settings {
  const defaults: Settings = { sound: true, music: true, name: 'PILOT' };
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return defaults;
    const s = JSON.parse(raw) as Partial<Settings>;
    return {
      sound: s.sound !== false,
      music: s.music !== false,
      name: typeof s.name === 'string' && s.name ? s.name.slice(0, 8).toUpperCase() : 'PILOT',
    };
  } catch {
    return defaults;
  }
}

export function saveSettings(s: Settings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    /* ignore */
  }
}
