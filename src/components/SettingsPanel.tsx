import React, { useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import {
  DEFAULT_KEY_BINDINGS,
  DIFFICULTY_META,
  Difficulty,
  GameSettings,
  HOLD_MODE_META,
  HoldMode,
  LANE_PALETTES,
  LaneCount,
  formatKeyCode,
} from '../types/game';

interface SettingsPanelProps {
  settings: GameSettings;
  onChange: (next: GameSettings) => void;
}

const DIFFICULTIES: Difficulty[] = ['easy', 'normal', 'hard', 'expert'];
const LANE_COUNTS: LaneCount[] = [3, 4, 5, 6];
const HOLD_MODES: HoldMode[] = ['off', 'low', 'medium', 'high'];

export const SettingsPanel: React.FC<SettingsPanelProps> = ({ settings, onChange }) => {
  const [rebindingLane, setRebindingLane] = useState<number | null>(null);

  useEffect(() => {
    if (rebindingLane === null) return;
    const handleKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') {
        setRebindingLane(null);
        return;
      }
      const nextLaneKeys = [...settings.keyBindings[settings.laneCount]];
      // Swap if already bound to another lane so bindings stay unique
      const existingIdx = nextLaneKeys.indexOf(e.code);
      if (existingIdx !== -1 && existingIdx !== rebindingLane) {
        nextLaneKeys[existingIdx] = nextLaneKeys[rebindingLane];
      }
      nextLaneKeys[rebindingLane] = e.code;
      onChange({
        ...settings,
        keyBindings: {
          ...settings.keyBindings,
          [settings.laneCount]: nextLaneKeys,
        },
      });
      setRebindingLane(null);
    };
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  }, [rebindingLane, settings, onChange]);

  const activePalette = LANE_PALETTES[settings.laneCount];
  const activeKeys = settings.keyBindings[settings.laneCount];

  return (
    <section id="settings" className="flex flex-col gap-6 rounded-xl border border-slate-800/80 bg-[#10141E]/85 p-5 sm:p-6">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="font-display text-2xl font-bold tracking-wide text-slate-100">
          Настройки уровня
        </h2>
        <span className="text-xs text-slate-400 whitespace-nowrap">
          Обновляется мгновенно
        </span>
      </div>

      {/* Difficulty */}
      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between">
          <label className="text-sm font-medium text-slate-200">Сложность</label>
          <span className="text-xs text-slate-400">{DIFFICULTY_META[settings.difficulty].description}</span>
        </div>
        <div className="grid grid-cols-4 gap-1 rounded-lg bg-[#090B10] p-1">
          {DIFFICULTIES.map((diff) => {
            const active = settings.difficulty === diff;
            return (
              <button
                key={diff}
                type="button"
                onClick={() => onChange({ ...settings, difficulty: diff })}
                className={`rounded-md px-2 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-amber-500 text-slate-950'
                    : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                }`}
              >
                {DIFFICULTY_META[diff].shortLabel}
              </button>
            );
          })}
        </div>
      </div>

      {/* Lane Count & Long Notes side-by-side */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
        <div className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between">
            <label className="text-sm font-medium text-slate-200">Количество полос</label>
            <span className="text-xs font-mono tabular-nums text-amber-400">
              {settings.laneCount}
            </span>
          </div>
          <div className="grid grid-cols-4 gap-1 rounded-lg bg-[#090B10] p-1">
            {LANE_COUNTS.map((count) => {
              const active = settings.laneCount === count;
              return (
                <button
                  key={count}
                  type="button"
                  onClick={() => {
                    setRebindingLane(null);
                    onChange({ ...settings, laneCount: count });
                  }}
                  className={`rounded-md py-2 text-xs font-semibold font-mono tabular-nums transition-colors ${
                    active
                      ? 'bg-slate-100 text-slate-950'
                      : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                  }`}
                >
                  {count}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between">
            <label className="text-sm font-medium text-slate-200">Длинные ноты</label>
            <span className="text-xs text-slate-400 truncate max-w-[140px]">
              {HOLD_MODE_META[settings.holdMode].hint}
            </span>
          </div>
          <div className="grid grid-cols-4 gap-1 rounded-lg bg-[#090B10] p-1">
            {HOLD_MODES.map((mode) => {
              const active = settings.holdMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  onClick={() => onChange({ ...settings, holdMode: mode })}
                  className={`rounded-md px-1.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-slate-100 text-slate-950'
                      : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'
                  }`}
                >
                  {HOLD_MODE_META[mode].label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Analysis Focus: Drums, Guitar, Vocals */}
      <div className="flex flex-col gap-3 pt-2 border-t border-slate-800/70">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-sm font-medium text-slate-200">Фокус анализа</span>
          <button
            type="button"
            onClick={() =>
              onChange({
                ...settings,
                stemWeights: { drums: 0.9, guitar: 0.95, vocals: 0.35 },
              })
            }
            className="text-xs text-slate-400 hover:text-amber-400 transition-colors whitespace-nowrap"
          >
            Рок-баланс
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <label className="flex flex-col gap-2">
            <span className="flex items-center justify-between text-xs text-slate-300">
              <span>Барабаны</span>
              <span className="font-mono tabular-nums text-emerald-400">
                {Math.round(settings.stemWeights.drums * 100)}%
              </span>
            </span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={settings.stemWeights.drums}
              onChange={(e) =>
                onChange({
                  ...settings,
                  stemWeights: { ...settings.stemWeights, drums: parseFloat(e.target.value) },
                })
              }
              className="studio-slider"
            />
          </label>

          <label className="flex flex-col gap-2">
            <span className="flex items-center justify-between text-xs text-slate-300">
              <span>Гитара</span>
              <span className="font-mono tabular-nums text-amber-400">
                {Math.round(settings.stemWeights.guitar * 100)}%
              </span>
            </span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={settings.stemWeights.guitar}
              onChange={(e) =>
                onChange({
                  ...settings,
                  stemWeights: { ...settings.stemWeights, guitar: parseFloat(e.target.value) },
                })
              }
              className="studio-slider"
            />
          </label>

          <label className="flex flex-col gap-2">
            <span className="flex items-center justify-between text-xs text-slate-300">
              <span>Вокал</span>
              <span className="font-mono tabular-nums text-sky-400">
                {Math.round(settings.stemWeights.vocals * 100)}%
              </span>
            </span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={settings.stemWeights.vocals}
              onChange={(e) =>
                onChange({
                  ...settings,
                  stemWeights: { ...settings.stemWeights, vocals: parseFloat(e.target.value) },
                })
              }
              className="studio-slider"
            />
          </label>
        </div>
      </div>

      {/* Keybindings for active lane count */}
      <div className="flex flex-col gap-2.5 pt-1 border-t border-slate-800/70">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium text-slate-200">
            Клавиши для {settings.laneCount} полос
          </span>
          <button
            type="button"
            onClick={() => {
              setRebindingLane(null);
              onChange({
                ...settings,
                keyBindings: {
                  ...settings.keyBindings,
                  [settings.laneCount]: [...DEFAULT_KEY_BINDINGS[settings.laneCount]],
                },
              });
            }}
            className="flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200 transition-colors"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Сбросить
          </button>
        </div>

        <div className="flex items-center gap-2">
          {activeKeys.map((code, idx) => {
            const pal = activePalette[idx];
            const waiting = rebindingLane === idx;
            return (
              <button
                key={idx}
                type="button"
                onClick={() => setRebindingLane(waiting ? null : idx)}
                className={`flex-1 flex flex-col items-center justify-center gap-1 rounded-lg border py-2.5 transition-colors ${
                  waiting
                    ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                    : 'border-slate-700/80 bg-[#090B10] hover:border-slate-500 text-slate-100'
                }`}
              >
                <span
                  className="h-1.5 w-6 rounded-full"
                  style={{ backgroundColor: pal.color }}
                  aria-hidden="true"
                />
                <span className="font-mono text-xs font-semibold whitespace-nowrap">
                  {waiting ? '...' : formatKeyCode(code)}
                </span>
              </button>
            );
          })}
        </div>
        <p className="text-[11px] text-slate-400">
          {rebindingLane !== null
            ? 'Нажмите новую клавишу (Esc — отмена).'
            : 'Нажмите на клавишу, чтобы переназначить. Также можно нажимать прямо по дорожке мышью или касанием. Shift / Enter — Овердрайв ×2.'}
        </p>
      </div>

      {/* Sliders: Speed, Offset, Volumes */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4 pt-1 border-t border-slate-800/70">
        <label className="flex flex-col gap-2">
          <span className="flex items-center justify-between text-xs text-slate-300">
            <span>Скорость дорожки</span>
            <span className="font-mono tabular-nums text-slate-100">
              {settings.scrollSpeed.toFixed(2)}×
            </span>
          </span>
          <input
            type="range"
            min={1.0}
            max={2.4}
            step={0.05}
            value={settings.scrollSpeed}
            onChange={(e) => onChange({ ...settings, scrollSpeed: parseFloat(e.target.value) })}
            className="studio-slider"
          />
        </label>

        <label className="flex flex-col gap-2">
          <span className="flex items-center justify-between text-xs text-slate-300">
            <span>Калибровка звука</span>
            <span className="font-mono tabular-nums text-slate-100">
              {settings.audioOffsetMs > 0 ? `+${settings.audioOffsetMs}` : settings.audioOffsetMs} мс
            </span>
          </span>
          <input
            type="range"
            min={-150}
            max={150}
            step={5}
            value={settings.audioOffsetMs}
            onChange={(e) => onChange({ ...settings, audioOffsetMs: parseInt(e.target.value, 10) })}
            className="studio-slider"
          />
        </label>

        <label className="flex flex-col gap-2">
          <span className="flex items-center justify-between text-xs text-slate-300">
            <span>Громкость музыки</span>
            <span className="font-mono tabular-nums text-slate-100">
              {Math.round(settings.musicVolume * 100)}%
            </span>
          </span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={settings.musicVolume}
            onChange={(e) => onChange({ ...settings, musicVolume: parseFloat(e.target.value) })}
            className="studio-slider"
          />
        </label>

        <label className="flex flex-col gap-2">
          <span className="flex items-center justify-between text-xs text-slate-300">
            <span>Эффекты попадания</span>
            <span className="font-mono tabular-nums text-slate-100">
              {Math.round(settings.sfxVolume * 100)}%
            </span>
          </span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={settings.sfxVolume}
            onChange={(e) => onChange({ ...settings, sfxVolume: parseFloat(e.target.value) })}
            className="studio-slider"
          />
        </label>
      </div>

      {/* Hints toggle */}
      <label className="flex items-center justify-between gap-3 pt-1 cursor-pointer select-none">
        <span className="text-xs text-slate-300">Показывать подсказки клавиш под нотами</span>
        <input
          type="checkbox"
          checked={settings.showHitHints}
          onChange={(e) => onChange({ ...settings, showHitHints: e.target.checked })}
          className="h-4 w-4 rounded border-slate-600 bg-slate-900 accent-amber-500"
        />
      </label>
    </section>
  );
};
