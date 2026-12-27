import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, Volume2, VolumeX, X, Zap } from 'lucide-react';
import {
  AnalysisFrameData,
  analyzeAudioBuffer,
  buildChartFromAnalysis,
} from './audio/chartGenerator';
import { DEMO_TRACKS, renderDemoTrack } from './audio/demoTracks';
import { GameCanvas, HudSnapshot } from './components/GameCanvas';
import { ResultsScreen } from './components/ResultsScreen';
import { SettingsPanel } from './components/SettingsPanel';
import { TrackLibrary } from './components/TrackLibrary';
import { WaveformPreview } from './components/WaveformPreview';
import {
  BestRecord,
  BeatChart,
  DIFFICULTY_META,
  GamePhase,
  GameSettings,
  GameStats,
  HOLD_MODE_META,
  TrackItem,
  formatTime,
} from './types/game';
import {
  loadRecords,
  loadSettings,
  makeRecordKey,
  saveBestRecord,
  saveSettings,
} from './utils/storage';

const STAGE_BACKDROP = '/src/assets/images/stage_backdrop_1798381396251.jpg';

const INITIAL_HUD: HudSnapshot = {
  score: 0,
  combo: 0,
  multiplier: 1,
  accuracy: 100,
  currentTime: 0,
  duration: 1,
  overdriveEnergy: 0,
  overdriveActive: false,
  lastJudgement: null,
  judgementKey: 0,
};

function cleanFileTitle(name: string): string {
  return name.replace(/\.[^/.]+$/, '').replace(/[_]+/g, ' ').trim() || 'Загруженный трек';
}

export default function App() {
  const [phase, setPhase] = useState<GamePhase>('MENU');
  const [settings, setSettings] = useState<GameSettings>(() => loadSettings());
  const [records, setRecords] = useState<Record<string, BestRecord>>(() => loadRecords());
  const [tracks, setTracks] = useState<TrackItem[]>(DEMO_TRACKS);
  const [selectedTrackId, setSelectedTrackId] = useState<string>(DEMO_TRACKS[0].id);

  // Audio cache per track ID so switching settings or replaying is instant
  const audioCacheRef = useRef<Map<string, { buffer: AudioBuffer; analysis: AnalysisFrameData }>>(
    new Map()
  );
  const [activeAnalysis, setActiveAnalysis] = useState<AnalysisFrameData | null>(null);
  const [activeBuffer, setActiveBuffer] = useState<AudioBuffer | null>(null);

  const [analysisPct, setAnalysisPct] = useState(0);
  const [analysisStage, setAnalysisStage] = useState('');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [loadingTrackId, setLoadingTrackId] = useState<string | null>(null);

  // Gameplay HUD & results
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [gameRunKey, setGameRunKey] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [lastStats, setLastStats] = useState<GameStats | null>(null);
  const [lastBest, setLastBest] = useState<{ best: BestRecord; isNewBest: boolean } | null>(null);
  const overdriveTriggerRef = useRef<(() => void) | null>(null);
  const previousVolumeRef = useRef(settings.musicVolume || 0.85);
  const selectedTrackIdRef = useRef(selectedTrackId);
  const uploadAbortRef = useRef(0);

  selectedTrackIdRef.current = selectedTrackId;

  const selectedTrack = useMemo(
    () => tracks.find((t) => t.id === selectedTrackId) ?? tracks[0],
    [tracks, selectedTrackId]
  );

  const isSelectedTrackLoading = loadingTrackId === selectedTrack.id;

  // Persist settings
  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  // Synchronously rebuild chart whenever analysis or level settings change (<12ms)
  const activeChart: BeatChart | null = useMemo(() => {
    if (!activeAnalysis) return null;
    return buildChartFromAnalysis(
      activeAnalysis,
      settings.difficulty,
      settings.laneCount,
      settings.holdMode,
      settings.stemWeights
    );
  }, [activeAnalysis, settings.difficulty, settings.laneCount, settings.holdMode, settings.stemWeights]);

  // Pre-load & analyze selected demo track when it changes
  const ensureTrackPrepared = useCallback(
    async (track: TrackItem, showModalProgress: boolean) => {
      const cached = audioCacheRef.current.get(track.id);
      if (cached) {
        if (selectedTrackIdRef.current === track.id) {
          setActiveBuffer(cached.buffer);
          setActiveAnalysis(cached.analysis);
        }
        return cached;
      }

      if (track.source !== 'demo' || !track.demoId) return null;

      setLoadingTrackId(track.id);
      if (showModalProgress) {
        setPhase('ANALYZING');
        setAnalysisPct(5);
        setAnalysisStage('Синтез демо-композиции');
      }

      try {
        const buffer = await renderDemoTrack(track.demoId);
        const analysis = await analyzeAudioBuffer(buffer, (pct, label) => {
          if (showModalProgress) {
            setAnalysisPct(pct);
            setAnalysisStage(label);
          }
        });
        const entry = { buffer, analysis };
        audioCacheRef.current.set(track.id, entry);
        // CRITICAL: Never overwrite active state if user switched/uploaded another track!
        if (selectedTrackIdRef.current === track.id) {
          setActiveBuffer(buffer);
          setActiveAnalysis(analysis);
        }
        return entry;
      } catch {
        if (selectedTrackIdRef.current === track.id) {
          setUploadError('Не удалось подготовить демо-трек. Попробуйте другой трек или загрузите свой файл.');
        }
        if (showModalProgress) setPhase('MENU');
        return null;
      } finally {
        setLoadingTrackId((prev) => (prev === track.id ? null : prev));
      }
    },
    []
  );

  useEffect(() => {
    const cached = audioCacheRef.current.get(selectedTrack.id);
    if (cached) {
      setActiveBuffer(cached.buffer);
      setActiveAnalysis(cached.analysis);
      return;
    }
    if (selectedTrack.source === 'demo') {
      void ensureTrackPrepared(selectedTrack, false);
    } else {
      setActiveBuffer(null);
      setActiveAnalysis(null);
    }
  }, [selectedTrack, ensureTrackPrepared]);

  // Handle user uploading their own MP3 / WAV / OGG / M4A / FLAC
  const handleUploadFile = useCallback(async (file: File) => {
    setUploadError(null);
    if (file.size > 80 * 1024 * 1024) {
      setUploadError('Файл слишком большой (максимум 80 МБ).');
      return;
    }

    const runId = ++uploadAbortRef.current;
    setPhase('ANALYZING');
    setAnalysisPct(4);
    setAnalysisStage('Чтение и декодирование аудиофайла');

    const decodeCtx = new AudioContext();
    let buffer: AudioBuffer;
    try {
      const arrayBuf = await file.arrayBuffer();
      if (uploadAbortRef.current !== runId) return;
      buffer = await decodeCtx.decodeAudioData(arrayBuf);
    } catch {
      if (uploadAbortRef.current === runId) {
        setUploadError('Не удалось декодировать файл. Проверьте формат (MP3, WAV, OGG, M4A, FLAC) и целостность файла.');
        setPhase('MENU');
      }
      if (decodeCtx.state !== 'closed') void decodeCtx.close();
      return;
    } finally {
      if (decodeCtx.state !== 'closed') {
        void decodeCtx.close();
      }
    }

    if (uploadAbortRef.current !== runId) return;

    if (!buffer || buffer.duration < 3) {
      setUploadError('Аудиофайл слишком короткий — выберите трек длиннее 3 секунд.');
      setPhase('MENU');
      return;
    }

    try {
      const analysis = await analyzeAudioBuffer(buffer, (pct, label) => {
        if (uploadAbortRef.current === runId) {
          setAnalysisPct(pct);
          setAnalysisStage(label);
        }
      });

      if (uploadAbortRef.current !== runId) return;

      const id = `upload-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const newTrack: TrackItem = {
        id,
        title: cleanFileTitle(file.name),
        artist: `${Math.round(analysis.bpm)} BPM`,
        source: 'upload',
        duration: buffer.duration,
        fileName: file.name,
        fileSize: file.size,
        accentColor: '#F59E0B',
      };

      // Update ref & cache BEFORE setting state so race conditions can't revert it
      audioCacheRef.current.set(id, { buffer, analysis });
      selectedTrackIdRef.current = id;
      setTracks((prev) => [newTrack, ...prev]);
      setSelectedTrackId(id);
      setActiveBuffer(buffer);
      setActiveAnalysis(analysis);
      setLoadingTrackId(null);
      setPhase('MENU');
    } catch {
      if (uploadAbortRef.current === runId) {
        setUploadError('Ошибка во время анализа частот трека. Попробуйте другой файл или переконвертируйте в MP3/WAV.');
        setPhase('MENU');
      }
    }
  }, []);

  const handleCancelAnalysis = useCallback(() => {
    uploadAbortRef.current++;
    setPhase('MENU');
  }, []);

  const handleRemoveTrack = useCallback(
    (trackId: string) => {
      audioCacheRef.current.delete(trackId);
      setTracks((prev) => {
        const next = prev.filter((t) => t.id !== trackId);
        if (selectedTrackId === trackId && next.length > 0) {
          setSelectedTrackId(next[0].id);
        }
        return next;
      });
    },
    [selectedTrackId]
  );

  const startGame = useCallback(async () => {
    setUploadError(null);
    let ready = audioCacheRef.current.get(selectedTrack.id) ?? null;
    if (!ready) {
      if (selectedTrack.source === 'demo') {
        ready = await ensureTrackPrepared(selectedTrack, true);
        if (!ready) return;
      } else {
        setUploadError('Данные загруженного трека не найдены. Загрузите файл повторно.');
        return;
      }
    }

    const chartToPlay = buildChartFromAnalysis(
      ready.analysis,
      settings.difficulty,
      settings.laneCount,
      settings.holdMode,
      settings.stemWeights
    );

    if (chartToPlay.notes.length === 0) {
      setUploadError(
        'Для выбранного баланса инструментов не найдено нот. Увеличьте «Барабаны» или «Гитара» в настройках или выберите более высокую сложность.'
      );
      return;
    }

    setActiveBuffer(ready.buffer);
    setActiveAnalysis(ready.analysis);
    setHud({ ...INITIAL_HUD, duration: ready.analysis.duration });
    setIsPaused(false);
    setLastStats(null);
    setGameRunKey((k) => k + 1);
    setPhase('PLAYING');
  }, [selectedTrack, ensureTrackPrepared, settings.difficulty, settings.laneCount, settings.holdMode, settings.stemWeights]);

  const handlePauseToggle = useCallback(() => {
    setIsPaused((prev) => {
      const next = !prev;
      setPhase(next ? 'PAUSED' : 'PLAYING');
      return next;
    });
  }, []);

  const handleRestart = useCallback(() => {
    setIsPaused(false);
    setHud({ ...INITIAL_HUD, duration: activeAnalysis?.duration ?? 1 });
    setGameRunKey((k) => k + 1);
    setPhase('PLAYING');
  }, [activeAnalysis]);

  const handleBackToMenu = useCallback(() => {
    setIsPaused(false);
    setPhase('MENU');
  }, []);

  const handleHudUpdate = useCallback((snapshot: HudSnapshot) => {
    setHud(snapshot);
  }, []);

  const handleFinish = useCallback(
    (stats: GameStats) => {
      setIsPaused(false);
      setLastStats(stats);
      const recKey = makeRecordKey(
        selectedTrack.id,
        settings.difficulty,
        settings.laneCount,
        settings.holdMode
      );
      const saved = saveBestRecord(recKey, {
        score: stats.score,
        accuracy: stats.accuracy,
        maxCombo: stats.maxCombo,
        grade: stats.grade,
        playedAt: Date.now(),
      });
      setLastBest(saved);
      setRecords(loadRecords());
      setPhase('RESULTS');
    },
    [selectedTrack.id, settings.difficulty, settings.laneCount, settings.holdMode]
  );

  const getRecordKey = useCallback(
    (trackId: string) =>
      makeRecordKey(trackId, settings.difficulty, settings.laneCount, settings.holdMode),
    [settings.difficulty, settings.laneCount, settings.holdMode]
  );

  // Quick restart shortcut while paused or on results
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((phase === 'PAUSED' || phase === 'RESULTS') && e.code === 'KeyR') {
        e.preventDefault();
        handleRestart();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, handleRestart]);

  const toggleMute = () => {
    if (settings.musicVolume > 0) {
      previousVolumeRef.current = settings.musicVolume;
      setSettings((s) => ({ ...s, musicVolume: 0 }));
    } else {
      setSettings((s) => ({ ...s, musicVolume: previousVolumeRef.current || 0.85 }));
    }
  };

  const progressPct =
    hud.duration > 0 ? Math.max(0, Math.min(100, (hud.currentTime / hud.duration) * 100)) : 0;

  return (
    <div className="relative min-h-screen w-full overflow-x-hidden bg-[#090B10] text-slate-100 flex flex-col">
      {/* Atmospheric Concert Stage Backdrop */}
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
        <img
          src={STAGE_BACKDROP}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          className={`h-full w-full object-cover object-center transition-opacity duration-500 ${
            phase === 'PLAYING' || phase === 'PAUSED' ? 'opacity-45' : 'opacity-28'
          }`}
        />
        <div
          className={`absolute inset-0 ${
            phase === 'PLAYING' || phase === 'PAUSED'
              ? 'bg-gradient-to-b from-[#090B10]/80 via-[#090B10]/55 to-[#090B10]/90'
              : 'bg-gradient-to-b from-[#090B10]/85 via-[#090B10]/78 to-[#090B10]/96'
          }`}
        />
      </div>

      {/* ─────────────── MENU STATE ─────────────── */}
      {phase === 'MENU' && (
        <div className="relative z-10 flex min-h-screen flex-col">
          {/* 3-Zone Top Bar Contract */}
          <header className="sticky top-0 z-20 border-b border-slate-800/70 bg-[#090B10]/85 backdrop-blur-md">
            <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-5 py-4 sm:px-8">
              <a
                href="#top"
                className="font-display text-2xl font-bold tracking-wide text-slate-100 whitespace-nowrap shrink-0"
              >
                FretBeat
              </a>

              <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-400">
                <a
                  href="#tracks"
                  className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
                >
                  Песни
                </a>
                <a
                  href="#settings"
                  className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
                >
                  Настройки
                </a>
                <a
                  href="#preview"
                  className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
                >
                  Карта ритма
                </a>
                <a
                  href="#guide"
                  className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
                >
                  Управление
                </a>
              </nav>

              <button
                type="button"
                onClick={() => void startGame()}
                className="flex items-center gap-2 rounded-lg bg-amber-500 px-5 py-2 text-sm font-semibold text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap shrink-0"
              >
                <Play className="h-4 w-4 fill-current" />
                {isSelectedTrackLoading ? 'Подготовка...' : 'Играть'}
              </button>
            </div>
          </header>

          <main id="top" className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-10 px-5 py-8 sm:px-8 sm:py-10">
            {/* Concise Studio Hero */}
            <section className="flex flex-col md:flex-row md:items-end justify-between gap-6 border-b border-slate-800/70 pb-8">
              <div className="max-w-2xl">
                <h1 className="font-display text-4xl sm:text-6xl font-bold tracking-tight text-slate-100 leading-[1.02] [text-wrap:balance]">
                  Твоя музыка. Твоя дорожка.
                </h1>
                <p className="mt-3 text-base text-slate-300 leading-relaxed max-w-xl">
                  Загрузите любую песню — алгоритм проанализирует частоты, определит BPM, расставит аккорды и длинные ноты удержания под выбранное число полос.
                </p>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => void startGame()}
                  className="flex items-center gap-2.5 rounded-xl bg-amber-500 px-7 py-3.5 text-base font-semibold text-slate-950 hover:bg-amber-400 transition-colors whitespace-nowrap"
                >
                  <Play className="h-5 w-5 fill-current" />
                  {isSelectedTrackLoading ? 'Подготовка...' : 'Запустить трек'}
                </button>
              </div>
            </section>

            {uploadError && (
              <div
                role="alert"
                className="flex items-center justify-between gap-4 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-3 text-sm text-red-200"
              >
                <span>{uploadError}</span>
                <button
                  type="button"
                  onClick={() => setUploadError(null)}
                  aria-label="Скрыть сообщение"
                  className="shrink-0 rounded p-1 text-red-300 hover:bg-red-500/20"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* Primary Two-Column Studio Workspace */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              {/* Left Column: Track Library & Live Chart Preview */}
              <div className="lg:col-span-6 flex flex-col gap-8">
                <TrackLibrary
                  tracks={tracks}
                  selectedTrackId={selectedTrack.id}
                  records={records}
                  getRecordKey={getRecordKey}
                  onSelectTrack={setSelectedTrackId}
                  onUploadFile={(f) => void handleUploadFile(f)}
                  onRemoveTrack={handleRemoveTrack}
                  errorMessage={uploadError}
                />

                {/* Real-time Generated Chart Preview */}
                <section
                  id="preview"
                  className="flex flex-col gap-3 rounded-xl border border-slate-800/80 bg-[#10141E]/85 p-5"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="font-display text-xl font-bold tracking-wide text-slate-100">
                      Карта ритма: {selectedTrack.title}
                    </h3>
                    {activeChart ? (
                      <span className="text-xs font-mono tabular-nums text-slate-400">
                        {Math.round(activeChart.bpm)} BPM · {formatTime(activeChart.duration)}
                      </span>
                    ) : (
                      <span className="text-xs text-slate-400">Анализ трека...</span>
                    )}
                  </div>

                  {activeChart ? (
                    <>
                      <WaveformPreview chart={activeChart} laneCount={settings.laneCount} />
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 text-left">
                        <div>
                          <p className="text-[11px] text-slate-400">Всего нот</p>
                          <p className="font-mono text-base font-semibold tabular-nums text-slate-100">
                            {activeChart.notes.length}
                          </p>
                        </div>
                        <div>
                          <p className="text-[11px] text-slate-400">Длинных нот</p>
                          <p className="font-mono text-base font-semibold tabular-nums text-amber-400">
                            {activeChart.holdCount}
                          </p>
                        </div>
                        <div>
                          <p className="text-[11px] text-slate-400">Аккордов</p>
                          <p className="font-mono text-base font-semibold tabular-nums text-slate-100">
                            {activeChart.chordCount}
                          </p>
                        </div>
                        <div>
                          <p className="text-[11px] text-slate-400">Плотность</p>
                          <p className="font-mono text-base font-semibold tabular-nums text-slate-100">
                            {activeChart.avgDensity.toFixed(1)}/с
                          </p>
                        </div>
                      </div>
                      <p className="pt-1 border-t border-slate-800/70 text-xs text-slate-400 font-mono tabular-nums">
                        <span className="text-emerald-400">Барабаны: {activeChart.drumCount}</span>
                        <span aria-hidden="true"> · </span>
                        <span className="text-amber-400">Гитара: {activeChart.guitarCount}</span>
                        <span aria-hidden="true"> · </span>
                        <span className="text-sky-400">Вокал: {activeChart.vocalCount}</span>
                      </p>
                    </>
                  ) : (
                    <div className="flex h-24 items-center justify-center rounded-lg bg-[#090B10]/80 text-xs text-slate-400">
                      Подготовка спектрального анализа...
                    </div>
                  )}
                </section>
              </div>

              {/* Right Column: Settings Deck */}
              <div className="lg:col-span-6">
                <SettingsPanel settings={settings} onChange={setSettings} />
              </div>
            </div>

            {/* Concise Controls Reference */}
            <section
              id="guide"
              className="grid grid-cols-1 md:grid-cols-3 gap-6 border-t border-slate-800/70 pt-8 text-sm"
            >
              <div>
                <h3 className="font-semibold text-slate-100">Точные нажатия</h3>
                <p className="mt-1.5 text-slate-400 leading-relaxed">
                  Нажимайте клавиши дорожек или касайтесь экрана в момент пересечения нижней линии. Двойные ноты соединены белой перемычкой.
                </p>
              </div>
              <div>
                <h3 className="font-semibold text-slate-100">Длинные ноты (удержание)</h3>
                <p className="mt-1.5 text-slate-400 leading-relaxed">
                  Светящийся хвост означает протяжный звук: зажмите и удерживайте клавишу до конца ленты, чтобы получать дополнительные очки и энергию.
                </p>
              </div>
              <div>
                <h3 className="font-semibold text-slate-100">Овердрайв ×2</h3>
                <p className="mt-1.5 text-slate-400 leading-relaxed">
                  Серии попаданий заполняют шкалу энергии. От 50% нажмите <span className="font-mono text-slate-200">Shift</span> или <span className="font-mono text-slate-200">Enter</span>, чтобы удвоить множитель.
                </p>
              </div>
            </section>
          </main>

          <footer className="border-t border-slate-800/60 py-5 text-center text-xs text-slate-500">
            FretBeat · Аудиоанализ и сохранение рекордов выполняются локально в вашем браузере
          </footer>
        </div>
      )}

      {/* ─────────────── ANALYZING STATE ─────────────── */}
      {phase === 'ANALYZING' && (
        <div className="relative z-20 flex min-h-screen items-center justify-center p-6">
          <div className="flex w-full max-w-md flex-col gap-5 rounded-2xl border border-slate-800 bg-[#0F131D]/95 p-7 text-center shadow-2xl">
            <h2 className="font-display text-3xl font-bold tracking-wide text-slate-100">
              Анализ композиции
            </h2>
            <p className="text-sm text-slate-400">{analysisStage || 'Обработка спектра...'}</p>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full bg-amber-500 transition-[width] duration-150"
                style={{ width: `${Math.min(100, Math.max(4, analysisPct))}%` }}
              />
            </div>
            <div className="flex items-center justify-between pt-1">
              <p className="font-mono text-sm tabular-nums text-amber-400">{analysisPct}%</p>
              <button
                type="button"
                onClick={handleCancelAnalysis}
                className="text-xs text-slate-400 hover:text-slate-100 transition-colors"
              >
                Отмена
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─────────────── PLAYING / PAUSED STATE ─────────────── */}
      {(phase === 'PLAYING' || phase === 'PAUSED') && activeBuffer && activeChart && (
        <div className="relative z-10 h-screen w-full overflow-hidden select-none">
          {/* Thin top progress hairline */}
          <div className="absolute top-0 left-0 right-0 z-30 h-1 bg-slate-800/80">
            <div
              className="h-full bg-amber-500 transition-[width] duration-100"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          {/* Unobtrusive Top HUD */}
          <div className="pointer-events-none absolute top-0 left-0 right-0 z-20 flex items-start justify-between gap-4 px-5 pt-4 sm:px-8">
            {/* Left: Track info & Score */}
            <div className="flex flex-col gap-0.5 min-w-0">
              <span className="text-xs text-slate-400 truncate max-w-[180px] sm:max-w-xs">
                {selectedTrack.title} · {DIFFICULTY_META[settings.difficulty].shortLabel} ·{' '}
                {settings.laneCount} п.
              </span>
              <span className="font-display text-4xl sm:text-5xl font-bold leading-none tabular-nums text-slate-100">
                {hud.score.toLocaleString('ru-RU')}
              </span>
              <span className="font-mono text-xs tabular-nums text-slate-400">
                {hud.accuracy.toFixed(1)}% · {formatTime(hud.currentTime)} /{' '}
                {formatTime(hud.duration)}
              </span>
            </div>

            {/* Center: Combo & Multiplier */}
            <div className="flex flex-col items-center">
              <div className="flex items-baseline gap-2">
                <span
                  className={`font-display text-4xl sm:text-5xl font-bold leading-none tabular-nums ${
                    hud.overdriveActive ? 'text-amber-300' : 'text-slate-100'
                  }`}
                >
                  {hud.combo}
                </span>
                <span
                  className={`font-display text-2xl font-bold leading-none tabular-nums ${
                    hud.overdriveActive ? 'text-amber-400' : 'text-slate-400'
                  }`}
                >
                  ×{hud.multiplier}
                </span>
              </div>
              <span className="text-[11px] text-slate-400">комбо</span>
            </div>

            {/* Right: Overdrive gauge + Pause/Mute controls */}
            <div className="pointer-events-auto flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => overdriveTriggerRef.current?.()}
                disabled={!hud.overdriveActive && hud.overdriveEnergy < 50}
                title="Овердрайв ×2 (Shift / Enter)"
                className={`hidden sm:flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                  hud.overdriveActive
                    ? 'border-amber-400 bg-amber-500/25 text-amber-200'
                    : hud.overdriveEnergy >= 50
                    ? 'border-amber-500/70 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                    : 'border-slate-800 bg-[#0F131D]/80 text-slate-500 cursor-default'
                }`}
              >
                <Zap className="h-3.5 w-3.5" />
                <div className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full bg-amber-400 transition-[width] duration-100"
                    style={{ width: `${Math.min(100, hud.overdriveEnergy)}%` }}
                  />
                </div>
                <span className="font-mono tabular-nums w-8 text-right">
                  {Math.round(hud.overdriveEnergy)}%
                </span>
              </button>

              <button
                type="button"
                onClick={toggleMute}
                aria-label={settings.musicVolume > 0 ? 'Выключить звук' : 'Включить звук'}
                className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-800 bg-[#0F131D]/85 text-slate-300 hover:text-white transition-colors"
              >
                {settings.musicVolume > 0 ? (
                  <Volume2 className="h-4 w-4" />
                ) : (
                  <VolumeX className="h-4 w-4" />
                )}
              </button>

              <button
                type="button"
                onClick={handlePauseToggle}
                aria-label="Пауза"
                className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-800 bg-[#0F131D]/85 text-slate-200 hover:border-amber-500/60 hover:text-white transition-colors"
              >
                <Pause className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Full-Viewport 3D Highway Canvas */}
          <GameCanvas
            key={gameRunKey}
            audioBuffer={activeBuffer}
            chart={activeChart}
            settings={settings}
            isPaused={isPaused}
            onPauseToggle={handlePauseToggle}
            onHudUpdate={handleHudUpdate}
            onFinish={handleFinish}
            overdriveTriggerRef={overdriveTriggerRef}
          />

          {/* Pause Modal */}
          {phase === 'PAUSED' && (
            <div className="absolute inset-0 z-40 flex items-center justify-center bg-[#090B10]/70 backdrop-blur-sm p-6">
              <div className="flex w-full max-w-sm flex-col gap-5 rounded-2xl border border-slate-800 bg-[#10141E] p-6 shadow-2xl">
                <div className="flex items-start justify-between">
                  <div>
                    <h2 className="font-display text-3xl font-bold text-slate-100">Пауза</h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {selectedTrack.title} · {HOLD_MODE_META[settings.holdMode].label} удержания
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handlePauseToggle}
                    aria-label="Закрыть паузу"
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <div className="flex flex-col gap-2.5">
                  <button
                    type="button"
                    onClick={handlePauseToggle}
                    className="flex w-full items-center justify-center gap-2 rounded-lg bg-amber-500 py-3 text-sm font-semibold text-slate-950 hover:bg-amber-400 transition-colors"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    Продолжить
                  </button>
                  <button
                    type="button"
                    onClick={handleRestart}
                    className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700 py-2.5 text-sm font-medium text-slate-200 hover:bg-slate-800 transition-colors"
                  >
                    <RotateCcw className="h-4 w-4" />
                    Сыграть заново (R)
                  </button>
                  <button
                    type="button"
                    onClick={handleBackToMenu}
                    className="w-full rounded-lg py-2.5 text-sm font-medium text-slate-400 hover:text-slate-100 transition-colors"
                  >
                    Выйти к выбору трека
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ─────────────── RESULTS STATE ─────────────── */}
      {phase === 'RESULTS' && lastStats && lastBest && (
        <div className="relative z-20 flex min-h-screen items-center justify-center px-5 py-10">
          <ResultsScreen
            track={selectedTrack}
            settings={settings}
            stats={lastStats}
            bestRecord={lastBest.best}
            isNewBest={lastBest.isNewBest}
            onReplay={handleRestart}
            onBackToMenu={handleBackToMenu}
          />
        </div>
      )}
    </div>
  );
}
