import {
  BestRecord,
  DEFAULT_KEY_BINDINGS,
  DEFAULT_SETTINGS,
  Difficulty,
  GameSettings,
  HoldMode,
  LaneCount,
} from '../types/game';

const SETTINGS_KEY = 'fretbeat_settings_v1';
const RECORDS_KEY = 'fretbeat_records_v1';

export function loadSettings(): GameSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<GameSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      stemWeights: {
        ...DEFAULT_SETTINGS.stemWeights,
        ...(parsed.stemWeights ?? {}),
      },
      keyBindings: {
        ...DEFAULT_KEY_BINDINGS,
        ...(parsed.keyBindings ?? {}),
      },
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: GameSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}

export function makeRecordKey(
  trackId: string,
  difficulty: Difficulty,
  laneCount: LaneCount,
  holdMode: HoldMode
): string {
  return `${trackId}::${difficulty}::${laneCount}::${holdMode}`;
}

export function loadRecords(): Record<string, BestRecord> {
  try {
    const raw = localStorage.getItem(RECORDS_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, BestRecord>;
  } catch {
    return {};
  }
}

export function saveBestRecord(key: string, candidate: BestRecord): { isNewBest: boolean; best: BestRecord } {
  const records = loadRecords();
  const prev = records[key];
  const isNewBest = !prev || candidate.score > prev.score;
  if (isNewBest) {
    records[key] = candidate;
    try {
      localStorage.setItem(RECORDS_KEY, JSON.stringify(records));
    } catch {
      // ignore storage errors
    }
    return { isNewBest: true, best: candidate };
  }
  return { isNewBest: false, best: prev };
}
