import React from 'react';
import { ArrowLeft, RotateCcw, Trophy } from 'lucide-react';
import {
  BestRecord,
  DIFFICULTY_META,
  GameSettings,
  GameStats,
  HOLD_MODE_META,
  TrackItem,
} from '../types/game';

interface ResultsScreenProps {
  track: TrackItem;
  settings: GameSettings;
  stats: GameStats;
  bestRecord: BestRecord;
  isNewBest: boolean;
  onReplay: () => void;
  onBackToMenu: () => void;
}

const GRADE_COLORS: Record<GameStats['grade'], string> = {
  'S+': 'text-amber-300',
  S: 'text-amber-400',
  A: 'text-emerald-400',
  B: 'text-sky-400',
  C: 'text-slate-200',
  D: 'text-red-400',
};

export const ResultsScreen: React.FC<ResultsScreenProps> = ({
  track,
  settings,
  stats,
  bestRecord,
  isNewBest,
  onReplay,
  onBackToMenu,
}) => {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 rounded-2xl border border-slate-800/90 bg-[#0F131D]/95 p-6 sm:p-8 shadow-2xl">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-800 pb-6">
        <div className="min-w-0">
          <p className="text-xs text-slate-400">
            {DIFFICULTY_META[settings.difficulty].label}
            <span aria-hidden="true"> · </span>
            {settings.laneCount} полос
            <span aria-hidden="true"> · </span>
            Длинные ноты: {HOLD_MODE_META[settings.holdMode].label}
          </p>
          <h2 className="mt-1 font-display text-4xl font-bold tracking-wide text-slate-100 truncate">
            {track.title}
          </h2>
          <p className="text-sm text-slate-400">{track.artist}</p>
        </div>
        <div className="flex flex-col sm:items-end shrink-0">
          <span className="text-xs text-slate-400">Оценка</span>
          <span className={`font-display text-6xl font-bold leading-none ${GRADE_COLORS[stats.grade]}`}>
            {stats.grade}
          </span>
        </div>
      </div>

      {/* Primary Metrics */}
      <div className="grid grid-cols-3 gap-4 text-center sm:text-left">
        <div>
          <p className="text-xs text-slate-400">Счёт</p>
          <p className="mt-1 font-display text-4xl font-bold tabular-nums text-slate-100">
            {stats.score.toLocaleString('ru-RU')}
          </p>
          {isNewBest ? (
            <p className="mt-1 flex items-center justify-center sm:justify-start gap-1 text-xs font-medium text-amber-400">
              <Trophy className="h-3.5 w-3.5" />
              Новый рекорд
            </p>
          ) : (
            <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
              Рекорд: {bestRecord.score.toLocaleString('ru-RU')}
            </p>
          )}
        </div>
        <div>
          <p className="text-xs text-slate-400">Точность</p>
          <p className="mt-1 font-display text-4xl font-bold tabular-nums text-slate-100">
            {stats.accuracy.toFixed(1)}%
          </p>
          <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            {stats.totalNotes} нот всего
          </p>
        </div>
        <div>
          <p className="text-xs text-slate-400">Макс. комбо</p>
          <p className="mt-1 font-display text-4xl font-bold tabular-nums text-slate-100">
            {stats.maxCombo}
          </p>
          <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            Удержаний: {stats.holdsCompleted}/{stats.holdsTotal}
          </p>
        </div>
      </div>

      {/* Judgement Breakdown */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 border-t border-slate-800 pt-5">
        <div className="rounded-lg bg-[#090B10] px-3.5 py-3">
          <p className="text-xs text-amber-300 font-medium">Идеально</p>
          <p className="mt-0.5 font-mono text-xl font-semibold tabular-nums text-slate-100">
            {stats.perfect}
          </p>
        </div>
        <div className="rounded-lg bg-[#090B10] px-3.5 py-3">
          <p className="text-xs text-emerald-400 font-medium">Отлично</p>
          <p className="mt-0.5 font-mono text-xl font-semibold tabular-nums text-slate-100">
            {stats.great}
          </p>
        </div>
        <div className="rounded-lg bg-[#090B10] px-3.5 py-3">
          <p className="text-xs text-sky-400 font-medium">Хорошо</p>
          <p className="mt-0.5 font-mono text-xl font-semibold tabular-nums text-slate-100">
            {stats.good}
          </p>
        </div>
        <div className="rounded-lg bg-[#090B10] px-3.5 py-3">
          <p className="text-xs text-red-400 font-medium">Мимо</p>
          <p className="mt-0.5 font-mono text-xl font-semibold tabular-nums text-slate-100">
            {stats.miss}
          </p>
        </div>
      </div>

      {/* Actions */}
      <div className="flex flex-col sm:flex-row items-center justify-end gap-3 pt-2">
        <button
          type="button"
          onClick={onBackToMenu}
          className="w-full sm:w-auto flex items-center justify-center gap-2 rounded-lg border border-slate-700 px-5 py-2.5 text-sm font-medium text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap"
        >
          <ArrowLeft className="h-4 w-4" />
          К выбору трека
        </button>
        <button
          type="button"
          onClick={onReplay}
          className="w-full sm:w-auto flex items-center justify-center gap-2 rounded-lg bg-amber-500 px-6 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap"
        >
          <RotateCcw className="h-4 w-4" />
          Сыграть ещё
        </button>
      </div>
    </div>
  );
};
