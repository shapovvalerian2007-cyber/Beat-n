export type Difficulty = 'easy' | 'normal' | 'hard' | 'expert';
export type LaneCount = 3 | 4 | 5 | 6;
export type HoldMode = 'off' | 'low' | 'medium' | 'high';
export type GamePhase = 'MENU' | 'ANALYZING' | 'PLAYING' | 'PAUSED' | 'RESULTS';
export type JudgementType = 'perfect' | 'great' | 'good' | 'miss';

export type NoteSource = 'kick' | 'snare' | 'guitar' | 'vocal';

export interface ChartNote {
  id: number;
  time: number; // seconds
  lane: number; // 0 .. laneCount - 1
  duration: number; // 0 for tap note, > 0 for long hold note (seconds)
  strength: number; // normalized onset strength 0..1
  band: number; // dominant frequency band index
  source: NoteSource; // musical source that triggered this note
  chordId?: number;
}

export interface BeatChart {
  bpm: number;
  beatOffset: number; // seconds
  beats: number[]; // beat timestamps (seconds)
  measures: number[]; // downbeat timestamps (seconds)
  notes: ChartNote[];
  waveform: number[]; // normalized 0..1 peaks for preview
  duration: number;
  holdCount: number;
  chordCount: number;
  peakDensity: number; // notes per second max
  avgDensity: number; // notes per second avg
  drumCount: number;
  guitarCount: number;
  vocalCount: number;
}

export interface TrackItem {
  id: string;
  title: string;
  artist: string;
  source: 'demo' | 'upload';
  genre?: string;
  duration: number;
  coverUrl?: string;
  demoId?: 'rock' | 'synth' | 'groove';
  fileName?: string;
  fileSize?: number;
  accentColor: string;
}

export type KeyBindingMap = Record<LaneCount, string[]>;

export interface StemWeights {
  drums: number; // 0..1
  guitar: number; // 0..1
  vocals: number; // 0..1
}

export interface GameSettings {
  difficulty: Difficulty;
  laneCount: LaneCount;
  holdMode: HoldMode;
  stemWeights: StemWeights;
  scrollSpeed: number; // 1.0 .. 2.5
  audioOffsetMs: number; // -150 .. 150
  musicVolume: number; // 0 .. 1
  sfxVolume: number; // 0 .. 1
  showHitHints: boolean;
  keyBindings: KeyBindingMap;
}

export interface GameStats {
  score: number;
  combo: number;
  maxCombo: number;
  perfect: number;
  great: number;
  good: number;
  miss: number;
  holdsCompleted: number;
  holdsTotal: number;
  accuracy: number; // 0..100
  grade: 'S+' | 'S' | 'A' | 'B' | 'C' | 'D';
  totalNotes: number;
  overdriveUses: number;
}

export interface BestRecord {
  score: number;
  accuracy: number;
  maxCombo: number;
  grade: GameStats['grade'];
  playedAt: number;
}

export interface LaneVisualConfig {
  color: string;
  glow: string;
  highlight: string;
  shape: 'circle' | 'diamond' | 'bar' | 'hex';
}

export const LANE_PALETTES: Record<LaneCount, LaneVisualConfig[]> = {
  3: [
    { color: '#10B981', glow: 'rgba(16, 185, 129, 0.55)', highlight: '#A7F3D0', shape: 'circle' },
    { color: '#F59E0B', glow: 'rgba(245, 158, 11, 0.6)', highlight: '#FDE68A', shape: 'bar' },
    { color: '#EF4444', glow: 'rgba(239, 68, 68, 0.55)', highlight: '#FECACA', shape: 'circle' },
  ],
  4: [
    { color: '#10B981', glow: 'rgba(16, 185, 129, 0.55)', highlight: '#A7F3D0', shape: 'circle' },
    { color: '#EF4444', glow: 'rgba(239, 68, 68, 0.55)', highlight: '#FECACA', shape: 'diamond' },
    { color: '#F59E0B', glow: 'rgba(245, 158, 11, 0.6)', highlight: '#FDE68A', shape: 'diamond' },
    { color: '#38BDF8', glow: 'rgba(56, 189, 248, 0.55)', highlight: '#BAE6FD', shape: 'circle' },
  ],
  5: [
    { color: '#10B981', glow: 'rgba(16, 185, 129, 0.55)', highlight: '#A7F3D0', shape: 'circle' },
    { color: '#EF4444', glow: 'rgba(239, 68, 68, 0.55)', highlight: '#FECACA', shape: 'diamond' },
    { color: '#F59E0B', glow: 'rgba(245, 158, 11, 0.6)', highlight: '#FDE68A', shape: 'bar' },
    { color: '#38BDF8', glow: 'rgba(56, 189, 248, 0.55)', highlight: '#BAE6FD', shape: 'diamond' },
    { color: '#F97316', glow: 'rgba(249, 115, 22, 0.55)', highlight: '#FED7AA', shape: 'circle' },
  ],
  6: [
    { color: '#10B981', glow: 'rgba(16, 185, 129, 0.55)', highlight: '#A7F3D0', shape: 'circle' },
    { color: '#EF4444', glow: 'rgba(239, 68, 68, 0.55)', highlight: '#FECACA', shape: 'diamond' },
    { color: '#F59E0B', glow: 'rgba(245, 158, 11, 0.6)', highlight: '#FDE68A', shape: 'bar' },
    { color: '#38BDF8', glow: 'rgba(56, 189, 248, 0.55)', highlight: '#BAE6FD', shape: 'bar' },
    { color: '#A78BFA', glow: 'rgba(167, 139, 250, 0.55)', highlight: '#DDD6FE', shape: 'diamond' },
    { color: '#F97316', glow: 'rgba(249, 115, 22, 0.55)', highlight: '#FED7AA', shape: 'circle' },
  ],
};

export const DEFAULT_KEY_BINDINGS: KeyBindingMap = {
  3: ['KeyA', 'KeyS', 'KeyD'],
  4: ['KeyD', 'KeyF', 'KeyJ', 'KeyK'],
  5: ['KeyD', 'KeyF', 'Space', 'KeyJ', 'KeyK'],
  6: ['KeyS', 'KeyD', 'KeyF', 'KeyJ', 'KeyK', 'KeyL'],
};

export const DEFAULT_SETTINGS: GameSettings = {
  difficulty: 'normal',
  laneCount: 4,
  holdMode: 'medium',
  stemWeights: {
    drums: 0.9,
    guitar: 0.95,
    vocals: 0.35,
  },
  scrollSpeed: 1.45,
  audioOffsetMs: 0,
  musicVolume: 0.85,
  sfxVolume: 0.45,
  showHitHints: true,
  keyBindings: DEFAULT_KEY_BINDINGS,
};

export const DIFFICULTY_META: Record<
  Difficulty,
  { label: string; shortLabel: string; description: string; windowPerfect: number; windowGreat: number; windowGood: number }
> = {
  easy: {
    label: 'Лёгкая',
    shortLabel: 'Лёгкая',
    description: 'Редкие ноты, акцент на основной бит, широкое окно попадания',
    windowPerfect: 0.068,
    windowGreat: 0.125,
    windowGood: 0.175,
  },
  normal: {
    label: 'Средняя',
    shortLabel: 'Средняя',
    description: 'Сбалансированный ритм по сильным долям и мелодии',
    windowPerfect: 0.056,
    windowGreat: 0.105,
    windowGood: 0.15,
  },
  hard: {
    label: 'Сложная',
    shortLabel: 'Сложная',
    description: 'Высокая плотность, синкопы и парные аккорды',
    windowPerfect: 0.046,
    windowGreat: 0.09,
    windowGood: 0.132,
  },
  expert: {
    label: 'Эксперт',
    shortLabel: 'Эксперт',
    description: 'Максимальная детализация партий, быстрые серии и аккорды',
    windowPerfect: 0.038,
    windowGreat: 0.075,
    windowGood: 0.112,
  },
};

export const HOLD_MODE_META: Record<HoldMode, { label: string; hint: string }> = {
  off: { label: 'Выкл', hint: 'Только короткие нажатия' },
  low: { label: 'Мало', hint: 'Лишь самые долгие акценты' },
  medium: { label: 'Средне', hint: 'Баланс нажатий и удержаний' },
  high: { label: 'Много', hint: 'Частые протяжные ноты' },
};

export function formatKeyCode(code: string): string {
  if (code === 'Space') return '␣';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code === 'ArrowLeft') return '←';
  if (code === 'ArrowRight') return '→';
  if (code === 'ArrowUp') return '↑';
  if (code === 'ArrowDown') return '↓';
  if (code === 'Semicolon') return ';';
  if (code === 'Quote') return "'";
  if (code === 'Comma') return ',';
  if (code === 'Period') return '.';
  if (code === 'Slash') return '/';
  return code.slice(0, 3).toUpperCase();
}

export function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem.toString().padStart(2, '0')}`;
}

export function computeGrade(accuracy: number): GameStats['grade'] {
  if (accuracy >= 98) return 'S+';
  if (accuracy >= 93) return 'S';
  if (accuracy >= 85) return 'A';
  if (accuracy >= 75) return 'B';
  if (accuracy >= 62) return 'C';
  return 'D';
}
