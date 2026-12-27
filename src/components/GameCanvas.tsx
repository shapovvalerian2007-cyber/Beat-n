import React, { useEffect, useRef } from 'react';
import {
  BeatChart,
  ChartNote,
  DIFFICULTY_META,
  GameSettings,
  GameStats,
  JudgementType,
  LANE_PALETTES,
  computeGrade,
  formatKeyCode,
} from '../types/game';
import { sfx } from '../audio/sfx';

interface GameCanvasProps {
  audioBuffer: AudioBuffer;
  chart: BeatChart;
  settings: GameSettings;
  isPaused: boolean;
  onPauseToggle: () => void;
  onHudUpdate: (hud: HudSnapshot) => void;
  onFinish: (stats: GameStats) => void;
  overdriveTriggerRef: React.MutableRefObject<(() => void) | null>;
}

export interface HudSnapshot {
  score: number;
  combo: number;
  multiplier: number;
  accuracy: number;
  currentTime: number;
  duration: number;
  overdriveEnergy: number; // 0..100
  overdriveActive: boolean;
  lastJudgement: JudgementType | null;
  judgementKey: number;
}

type NoteState = 'pending' | 'holding' | 'hit' | 'missed' | 'hold_dropped' | 'hold_done';

interface RuntimeNote extends ChartNote {
  state: NoteState;
  holdTickAccum: number;
  releasedEarlyAt?: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
}

interface Shockwave {
  x: number;
  y: number;
  rx: number;
  maxRx: number;
  life: number;
  maxLife: number;
  color: string;
}

interface FloatingText {
  text: string;
  subtext?: string;
  color: string;
  life: number;
  maxLife: number;
  scale: number;
}

const JUDGEMENT_LABEL: Record<JudgementType, { text: string; color: string }> = {
  perfect: { text: 'ИДЕАЛЬНО', color: '#FCD34D' },
  great: { text: 'ОТЛИЧНО', color: '#34D399' },
  good: { text: 'ХОРОШО', color: '#38BDF8' },
  miss: { text: 'МИМО', color: '#F87171' },
};

const LEAD_IN_SEC = 1.65;

export const GameCanvas: React.FC<GameCanvasProps> = ({
  audioBuffer,
  chart,
  settings,
  isPaused,
  onPauseToggle,
  onHudUpdate,
  onFinish,
  overdriveTriggerRef,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pausedRef = useRef(isPaused);
  const settingsRef = useRef(settings);

  pausedRef.current = isPaused;
  settingsRef.current = settings;

  // Keep references to audio graph for live pause/resume/volume adjustments
  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const sourceRef = useRef<AudioBufferSourceNode | null>(null);
  const songClockRef = useRef<{
    audioStartCtxTime: number;
    finished: boolean;
  }>({
    audioStartCtxTime: 0,
    finished: false,
  });

  // React to music volume changes live
  useEffect(() => {
    if (gainNodeRef.current && audioCtxRef.current) {
      gainNodeRef.current.gain.setTargetAtTime(settings.musicVolume, audioCtxRef.current.currentTime, 0.03);
    }
  }, [settings.musicVolume]);

  // Handle pause/resume cleanly without drift
  useEffect(() => {
    const ctx = audioCtxRef.current;
    if (!ctx) return;
    if (isPaused) {
      if (ctx.state === 'running') {
        void ctx.suspend();
      }
    } else if (ctx.state === 'suspended') {
      void ctx.resume();
    }
  }, [isPaused]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) return;

    const laneCount = settings.laneCount;
    const palette = LANE_PALETTES[laneCount];
    const diffMeta = DIFFICULTY_META[settings.difficulty];
    const keyBindings = settings.keyBindings[laneCount];

    // Runtime notes clone
    const runtimeNotes: RuntimeNote[] = chart.notes.map((n) => ({
      ...n,
      state: 'pending',
      holdTickAccum: 0,
    }));

    // Pre-compute chord partner map for visual connector bars
    const chordGroups = new Map<number, RuntimeNote[]>();
    for (const rn of runtimeNotes) {
      if (rn.chordId !== undefined) {
        const list = chordGroups.get(rn.chordId);
        if (list) list.push(rn);
        else chordGroups.set(rn.chordId, [rn]);
      }
    }

    const totalHolds = runtimeNotes.filter((n) => n.duration > 0).length;

    // Gameplay counters
    let score = 0;
    let combo = 0;
    let maxCombo = 0;
    let perfect = 0;
    let great = 0;
    let good = 0;
    let miss = 0;
    let holdsCompleted = 0;
    let overdriveEnergy = 0; // 0..100
    let overdriveActive = false;
    let overdriveUses = 0;
    let lastJudgement: JudgementType | null = null;
    let judgementKey = 0;
    let hitShake = 0;
    let overdriveFlash = 0;

    // Visual effects pools
    const particles: Particle[] = [];
    const shockwaves: Shockwave[] = [];
    let floatingText: FloatingText | null = null;

    // Lane pressed states (supports keyboard + multi-touch pointer overlap)
    const keyHeld = new Array<boolean>(laneCount).fill(false);
    const pointerHeld = new Map<number, number>(); // pointerId -> lane
    const laneFlash = new Array<number>(laneCount).fill(0);
    const lanePressAnim = new Array<number>(laneCount).fill(0);

    const isLaneDown = (lane: number): boolean => {
      if (keyHeld[lane]) return true;
      for (const l of pointerHeld.values()) {
        if (l === lane) return true;
      }
      return false;
    };

    const getBaseMultiplier = (): number => {
      if (combo >= 30) return 4;
      if (combo >= 20) return 3;
      if (combo >= 10) return 2;
      return 1;
    };

    const getEffectiveMultiplier = (): number => getBaseMultiplier() * (overdriveActive ? 2 : 1);

    const computeAccuracy = (): number => {
      const judged = perfect + great + good + miss;
      if (judged === 0) return 100;
      return ((perfect * 1.0 + great * 0.72 + good * 0.42) / judged) * 100;
    };

    const emitHud = (songTime: number) => {
      onHudUpdate({
        score: Math.round(score),
        combo,
        multiplier: getEffectiveMultiplier(),
        accuracy: computeAccuracy(),
        currentTime: Math.max(0, Math.min(chart.duration, songTime)),
        duration: chart.duration,
        overdriveEnergy,
        overdriveActive,
        lastJudgement,
        judgementKey,
      });
    };

    const activateOverdrive = () => {
      if (pausedRef.current || overdriveActive || overdriveEnergy < 50) return;
      overdriveActive = true;
      overdriveUses++;
      overdriveFlash = 1.0;
      sfx.playOverdrive(settingsRef.current.sfxVolume);
      floatingText = {
        text: 'ОВЕРДРАЙВ ×2',
        color: '#FBBF24',
        life: 0,
        maxLife: 0.95,
        scale: 1.25,
      };
    };

    overdriveTriggerRef.current = activateOverdrive;

    // Geometry helper computed on draw from current canvas CSS dimensions
    let width = canvas.clientWidth;
    let height = canvas.clientHeight;
    let dpr = Math.min(2, window.devicePixelRatio || 1);

    const getGeometry = () => {
      const horizonY = height * 0.14;
      const hitY = height * 0.84;
      const bottomY = height;
      const highwayBottomW = Math.min(width * 0.84, Math.max(300, laneCount * 96 + 44));
      const highwayTopW = highwayBottomW * 0.255;
      const centerX = width * 0.5;
      return { horizonY, hitY, bottomY, highwayBottomW, highwayTopW, centerX };
    };

    // Perspective projection mapping linear depth p in [0..1.18] (0 = horizon, 1 = hitLine)
    // Using a slight inverse-z curve makes notes speed up optically like real 3D.
    const projectY = (p: number, horizonY: number, hitY: number): number => {
      const clamped = Math.max(-0.08, p);
      // Convert visual fraction p (0=horizon, 1=hitline) to 3D perspective ratio
      const depth = 1 - clamped; // 1 = far, 0 = at hit line
      const perspScale = 1 / (1 + Math.max(-0.45, depth) * 2.55);
      const scaleFar = 1 / (1 + 2.55);
      const norm = (perspScale - scaleFar) / (1 - scaleFar);
      return horizonY + norm * (hitY - horizonY);
    };

    const getHighwayWidthAtY = (y: number, horizonY: number, hitY: number, topW: number, botW: number): number => {
      const t = (y - horizonY) / Math.max(1, hitY - horizonY);
      return topW + t * (botW - topW);
    };

    const spawnBurst = (lane: number, color: string, count: number, power = 1) => {
      const g = getGeometry();
      const hw = g.highwayBottomW;
      const laneW = hw / laneCount;
      const x = g.centerX - hw / 2 + (lane + 0.5) * laneW;
      const y = g.hitY;

      shockwaves.push({
        x,
        y,
        rx: laneW * 0.22,
        maxRx: laneW * (0.72 + power * 0.3),
        life: 0,
        maxLife: 0.26,
        color,
      });

      for (let i = 0; i < count; i++) {
        const ang = -Math.PI + Math.random() * Math.PI;
        const speed = (110 + Math.random() * 240) * power;
        particles.push({
          x: x + (Math.random() - 0.5) * laneW * 0.32,
          y: y + (Math.random() - 0.5) * 8,
          vx: Math.cos(ang) * speed,
          vy: Math.sin(ang) * speed - 65,
          life: 0,
          maxLife: 0.28 + Math.random() * 0.24,
          size: 2.2 + Math.random() * 3.4,
          color: i % 3 === 0 ? '#FFFFFF' : color,
        });
      }
    };

    const spawnHoldSparks = (lane: number, color: string) => {
      const g = getGeometry();
      const laneW = g.highwayBottomW / laneCount;
      const x = g.centerX - g.highwayBottomW / 2 + (lane + 0.5) * laneW;
      const y = g.hitY;
      for (let i = 0; i < 2; i++) {
        particles.push({
          x: x + (Math.random() - 0.5) * laneW * 0.26,
          y,
          vx: (Math.random() - 0.5) * 140,
          vy: -(95 + Math.random() * 145),
          life: 0,
          maxLife: 0.22 + Math.random() * 0.16,
          size: 2 + Math.random() * 2.5,
          color: Math.random() > 0.4 ? color : '#FEF3C7',
        });
      }
    };

    const registerJudgement = (j: JudgementType, lane: number, noteTime?: number, isHold = false) => {
      lastJudgement = j;
      judgementKey++;
      const label = JUDGEMENT_LABEL[j];
      const earlyLate =
        noteTime !== undefined && j !== 'perfect' && j !== 'miss'
          ? getSongTime() < noteTime
            ? 'РАНО'
            : 'ПОЗДНО'
          : undefined;

      floatingText = {
        text: label.text,
        subtext: earlyLate,
        color: label.color,
        life: 0,
        maxLife: 0.58,
        scale: j === 'perfect' ? 1.15 : j === 'miss' ? 0.96 : 1.04,
      };

      if (j === 'miss') {
        miss++;
        combo = 0;
        hitShake = 4.5;
        sfx.playMiss(settingsRef.current.sfxVolume);
        return;
      }

      combo++;
      if (combo > maxCombo) maxCombo = combo;
      const mult = getEffectiveMultiplier();

      if (j === 'perfect') {
        perfect++;
        score += 300 * mult;
        if (!overdriveActive) overdriveEnergy = Math.min(100, overdriveEnergy + (isHold ? 3.2 : 2.6));
        laneFlash[lane] = 1.0;
        spawnBurst(lane, palette[lane].highlight, 14, 1.15);
        sfx.playHit('perfect', settingsRef.current.sfxVolume);
      } else if (j === 'great') {
        great++;
        score += 180 * mult;
        if (!overdriveActive) overdriveEnergy = Math.min(100, overdriveEnergy + 1.8);
        laneFlash[lane] = 0.82;
        spawnBurst(lane, palette[lane].color, 10, 0.92);
        sfx.playHit('great', settingsRef.current.sfxVolume);
      } else {
        good++;
        score += 90 * mult;
        if (!overdriveActive) overdriveEnergy = Math.min(100, overdriveEnergy + 1.0);
        laneFlash[lane] = 0.6;
        spawnBurst(lane, palette[lane].color, 7, 0.72);
        sfx.playHit('good', settingsRef.current.sfxVolume);
      }
    };

    // Audio setup
    const audioCtx = new AudioContext();
    audioCtxRef.current = audioCtx;
    sfx.attachContext(audioCtx);

    const gainNode = audioCtx.createGain();
    gainNode.gain.value = settings.musicVolume;
    gainNodeRef.current = gainNode;

    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 128;
    analyser.smoothingTimeConstant = 0.78;
    const fftData = new Uint8Array(analyser.frequencyBinCount);

    gainNode.connect(analyser);
    analyser.connect(audioCtx.destination);

    // Hardware-scheduled playback eliminates countdown-to-audio transition jitter
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }
    const startWhen = audioCtx.currentTime + LEAD_IN_SEC;
    const src = audioCtx.createBufferSource();
    src.buffer = audioBuffer;
    src.connect(gainNode);
    src.start(startWhen);
    sourceRef.current = src;
    songClockRef.current = {
      audioStartCtxTime: startWhen,
      finished: false,
    };

    const getSongTime = (): number => {
      const offsetSec = settingsRef.current.audioOffsetMs / 1000;
      return audioCtx.currentTime - songClockRef.current.audioStartCtxTime - offsetSec;
    };

    // Lane hit handler (called on keydown or pointerdown)
    const handleLaneDown = (lane: number) => {
      if (pausedRef.current) return;
      lanePressAnim[lane] = 1.0;

      const t = getSongTime();
      const winGood = diffMeta.windowGood;

      // Find closest pending note in this lane within hit window
      let best: RuntimeNote | null = null;
      let bestDelta = Infinity;
      for (const n of runtimeNotes) {
        if (n.lane !== lane || n.state !== 'pending') continue;
        const delta = Math.abs(n.time - t);
        if (delta <= winGood && delta < bestDelta) {
          bestDelta = delta;
          best = n;
        }
        if (n.time > t + winGood) break;
      }

      if (!best) {
        // Subtle tactile flash on empty tap (no harsh penalty unless user wants strict mode)
        laneFlash[lane] = Math.max(laneFlash[lane], 0.22);
        return;
      }

      const judgement: JudgementType =
        bestDelta <= diffMeta.windowPerfect
          ? 'perfect'
          : bestDelta <= diffMeta.windowGreat
          ? 'great'
          : 'good';

      if (best.duration > 0) {
        best.state = 'holding';
        best.holdTickAccum = 0;
      } else {
        best.state = 'hit';
      }
      registerJudgement(judgement, lane, best.time, best.duration > 0);
    };

    // Keyboard bindings
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape' || e.code === 'KeyP') {
        e.preventDefault();
        onPauseToggle();
        return;
      }
      if (e.repeat) return;

      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'Enter') {
        e.preventDefault();
        activateOverdrive();
        return;
      }

      const lane = keyBindings.indexOf(e.code);
      if (lane !== -1) {
        e.preventDefault();
        keyHeld[lane] = true;
        handleLaneDown(lane);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const lane = keyBindings.indexOf(e.code);
      if (lane !== -1) {
        keyHeld[lane] = false;
      }
    };

    const onBlur = () => {
      keyHeld.fill(false);
      pointerHeld.clear();
    };

    // Pointer / touch support directly on the highway lanes
    const pickLaneFromPointer = (clientX: number, clientY: number): number => {
      const rect = canvas.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      if (y < rect.height * 0.35) return -1;
      const g = getGeometry();
      const left = g.centerX - g.highwayBottomW / 2;
      const laneW = g.highwayBottomW / laneCount;
      const lane = Math.floor((x - left) / laneW);
      if (lane < 0 || lane >= laneCount) return -1;
      return lane;
    };

    const onPointerDown = (e: PointerEvent) => {
      if (pausedRef.current) return;
      const lane = pickLaneFromPointer(e.clientX, e.clientY);
      if (lane === -1) return;
      canvas.setPointerCapture?.(e.pointerId);
      pointerHeld.set(e.pointerId, lane);
      handleLaneDown(lane);
    };

    const onPointerUp = (e: PointerEvent) => {
      pointerHeld.delete(e.pointerId);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', onPointerUp);

    // Resize observer
    const handleResize = () => {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    handleResize();
    const ro = new ResizeObserver(handleResize);
    ro.observe(canvas);

    let hudEmitTimer = 0;
    let sparkTimer = 0;
    let rafId = 0;
    let prevPerf = performance.now();

    const finishGame = () => {
      if (songClockRef.current.finished) return;
      songClockRef.current.finished = true;
      const acc = computeAccuracy();
      const stats: GameStats = {
        score: Math.round(score),
        combo,
        maxCombo,
        perfect,
        great,
        good,
        miss,
        holdsCompleted,
        holdsTotal: totalHolds,
        accuracy: acc,
        grade: computeGrade(acc),
        totalNotes: runtimeNotes.length,
        overdriveUses,
      };
      onFinish(stats);
    };

    const render = (nowPerf: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (nowPerf - prevPerf) / 1000));
      prevPerf = nowPerf;

      const songTime = getSongTime();
      const lookAhead = Math.max(0.75, 2.25 / settingsRef.current.scrollSpeed);

      // Update game logic while active
      if (!pausedRef.current && !songClockRef.current.finished) {
        // Drain overdrive energy when active
        if (overdriveActive) {
          overdriveEnergy -= dt * 11.5;
          if (overdriveEnergy <= 0) {
            overdriveEnergy = 0;
            overdriveActive = false;
          }
        }

        const winGood = diffMeta.windowGood;
        sparkTimer += dt;
        const emitHoldSpark = sparkTimer >= 0.04;
        if (emitHoldSpark) sparkTimer = 0;

        for (const n of runtimeNotes) {
          if (n.state === 'pending' && songTime - n.time > winGood) {
            n.state = 'missed';
            registerJudgement('miss', n.lane);
          } else if (n.state === 'holding') {
            const holdEnd = n.time + n.duration;
            const held = isLaneDown(n.lane);

            if (held) {
              n.releasedEarlyAt = undefined;
              // Continuous sustain scoring ticks
              n.holdTickAccum += dt;
              if (n.holdTickAccum >= 0.055) {
                n.holdTickAccum -= 0.055;
                score += 24 * getEffectiveMultiplier();
                if (!overdriveActive) {
                  overdriveEnergy = Math.min(100, overdriveEnergy + 0.38);
                }
              }
              laneFlash[n.lane] = Math.max(laneFlash[n.lane], 0.68);
              if (emitHoldSpark) {
                spawnHoldSparks(n.lane, palette[n.lane].color);
              }
            } else {
              // Brief grace window (95ms) before dropping a hold
              if (n.releasedEarlyAt === undefined) {
                n.releasedEarlyAt = songTime;
              } else if (songTime - n.releasedEarlyAt > 0.095 && songTime < holdEnd - 0.1) {
                n.state = 'hold_dropped';
              }
            }

            if (songTime >= holdEnd - 0.025 && n.state === 'holding') {
              n.state = 'hold_done';
              holdsCompleted++;
              score += 120 * getEffectiveMultiplier();
              spawnBurst(n.lane, palette[n.lane].highlight, 12, 1.0);
              sfx.playHoldComplete(settingsRef.current.sfxVolume);
            }
          }
        }

        // Check song completion
        if (songTime >= chart.duration + 0.45) {
          finishGame();
        }
      }

      // Decay visual animations
      for (let i = 0; i < laneCount; i++) {
        laneFlash[i] = Math.max(0, laneFlash[i] - dt * 3.8);
        lanePressAnim[i] = isLaneDown(i)
          ? Math.min(1, lanePressAnim[i] + dt * 16)
          : Math.max(0, lanePressAnim[i] - dt * 10);
      }
      hitShake = Math.max(0, hitShake - dt * 22);
      overdriveFlash = Math.max(0, overdriveFlash - dt * 2.2);

      // Update particles
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.life += dt;
        if (p.life >= p.maxLife) {
          particles.splice(i, 1);
          continue;
        }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += 420 * dt;
      }

      // Update shockwaves
      for (let i = shockwaves.length - 1; i >= 0; i--) {
        const sw = shockwaves[i];
        sw.life += dt;
        if (sw.life >= sw.maxLife) {
          shockwaves.splice(i, 1);
          continue;
        }
        sw.rx = sw.maxRx * (sw.life / sw.maxLife);
      }

      if (floatingText) {
        floatingText.life += dt;
        if (floatingText.life >= floatingText.maxLife) floatingText = null;
      }

      // Read live audio FFT for reactive equalizer
      analyser.getByteFrequencyData(fftData);
      let bassEnergy = 0;
      for (let i = 0; i < 6; i++) bassEnergy += fftData[i];
      bassEnergy = bassEnergy / (6 * 255);

      // ────────────────────── DRAWING ──────────────────────
      ctx2d.clearRect(0, 0, width, height);

      const g = getGeometry();
      const shakeX = hitShake > 0 ? (Math.random() - 0.5) * hitShake * 2 : 0;
      const shakeY = hitShake > 0 ? (Math.random() - 0.5) * hitShake * 1.4 : 0;

      ctx2d.save();
      ctx2d.translate(shakeX, shakeY);

      // Subtle overdrive golden atmosphere wash
      if (overdriveActive || overdriveFlash > 0) {
        const glowAmt = (overdriveActive ? 0.16 : 0) + overdriveFlash * 0.22;
        const rad = ctx2d.createRadialGradient(
          g.centerX,
          g.horizonY + (g.hitY - g.horizonY) * 0.55,
          40,
          g.centerX,
          g.hitY,
          g.highwayBottomW * 1.15
        );
        rad.addColorStop(0, `rgba(245, 158, 11, ${glowAmt})`);
        rad.addColorStop(1, 'rgba(245, 158, 11, 0)');
        ctx2d.fillStyle = rad;
        ctx2d.fillRect(0, 0, width, height);
      }

      // Subtle side audio-reactive equalizer bars (Beat MP3 2.0 signature ambiance)
      const eqBars = 18;
      const sideW = Math.max(0, g.centerX - g.highwayBottomW * 0.58);
      if (sideW > 36) {
        for (let b = 0; b < eqBars; b++) {
          const bin = Math.min(fftData.length - 1, Math.floor((b / eqBars) * (fftData.length * 0.72)));
          const val = fftData[bin] / 255;
          const barH = 4 + val * (height * 0.24);
          const yFrac = b / eqBars;
          const yCenter = g.horizonY + 30 + yFrac * (g.hitY - g.horizonY - 20);
          const xOffset = 18 + yFrac * 24;
          const alpha = 0.08 + val * 0.28;
          ctx2d.fillStyle = overdriveActive
            ? `rgba(251, 191, 36, ${alpha})`
            : `rgba(148, 163, 184, ${alpha})`;
          const wBar = Math.min(sideW * 0.7, 16 + barH * 0.55);
          // Left wing
          ctx2d.fillRect(g.centerX - g.highwayTopW * 0.65 - xOffset - wBar, yCenter - 3, wBar, 5);
          // Right wing
          ctx2d.fillRect(g.centerX + g.highwayTopW * 0.65 + xOffset, yCenter - 3, wBar, 5);
        }
      }

      // Highway trapezoid dimensions at bottom & horizon
      const botLeft = g.centerX - g.highwayBottomW / 2;
      const botRight = g.centerX + g.highwayBottomW / 2;
      const topLeft = g.centerX - g.highwayTopW / 2;
      const topRight = g.centerX + g.highwayTopW / 2;

      const bottomW = getHighwayWidthAtY(g.bottomY, g.horizonY, g.hitY, g.highwayTopW, g.highwayBottomW);
      const footLeft = g.centerX - bottomW / 2;
      const footRight = g.centerX + bottomW / 2;

      // Highway surface fill
      ctx2d.beginPath();
      ctx2d.moveTo(topLeft, g.horizonY);
      ctx2d.lineTo(topRight, g.horizonY);
      ctx2d.lineTo(footRight, g.bottomY);
      ctx2d.lineTo(footLeft, g.bottomY);
      ctx2d.closePath();

      const surfGrad = ctx2d.createLinearGradient(0, g.horizonY, 0, g.bottomY);
      surfGrad.addColorStop(0, 'rgba(9, 11, 16, 0.72)');
      surfGrad.addColorStop(0.18, 'rgba(13, 16, 24, 0.91)');
      surfGrad.addColorStop(0.84, 'rgba(11, 14, 21, 0.96)');
      surfGrad.addColorStop(1, 'rgba(7, 9, 13, 0.99)');
      ctx2d.fillStyle = surfGrad;
      ctx2d.fill();

      // Per-lane pressed column illumination
      for (let i = 0; i < laneCount; i++) {
        const downAmt = Math.max(laneFlash[i], lanePressAnim[i] * 0.35);
        if (downAmt <= 0.01) continue;
        const lTop = topLeft + (i / laneCount) * g.highwayTopW;
        const rTop = topLeft + ((i + 1) / laneCount) * g.highwayTopW;
        const lBot = footLeft + (i / laneCount) * bottomW;
        const rBot = footLeft + ((i + 1) / laneCount) * bottomW;

        ctx2d.beginPath();
        ctx2d.moveTo(lTop, g.horizonY);
        ctx2d.lineTo(rTop, g.horizonY);
        ctx2d.lineTo(rBot, g.bottomY);
        ctx2d.lineTo(lBot, g.bottomY);
        ctx2d.closePath();

        const colGrad = ctx2d.createLinearGradient(0, g.horizonY, 0, g.hitY);
        colGrad.addColorStop(0, 'rgba(0,0,0,0)');
        colGrad.addColorStop(0.55, hexToRgba(palette[i].color, downAmt * 0.14));
        colGrad.addColorStop(1, hexToRgba(palette[i].color, downAmt * 0.34));
        ctx2d.fillStyle = colGrad;
        ctx2d.fill();
      }

      // Metallic highway rails (bass-reactive shimmer)
      const railGlow = overdriveActive
        ? `rgba(251, 191, 36, ${0.55 + bassEnergy * 0.45})`
        : `rgba(226, 232, 240, ${0.28 + bassEnergy * 0.35})`;
      ctx2d.lineWidth = 4;
      ctx2d.strokeStyle = railGlow;
      ctx2d.beginPath();
      ctx2d.moveTo(topLeft, g.horizonY);
      ctx2d.lineTo(footLeft, g.bottomY);
      ctx2d.moveTo(topRight, g.horizonY);
      ctx2d.lineTo(footRight, g.bottomY);
      ctx2d.stroke();

      // Inner lane divider strings
      for (let i = 1; i < laneCount; i++) {
        const x1 = topLeft + (i / laneCount) * g.highwayTopW;
        const x2 = footLeft + (i / laneCount) * bottomW;
        ctx2d.lineWidth = 1.25;
        ctx2d.strokeStyle = 'rgba(148, 163, 184, 0.18)';
        ctx2d.beginPath();
        ctx2d.moveTo(x1, g.horizonY);
        ctx2d.lineTo(x2, g.bottomY);
        ctx2d.stroke();
      }

      // Beat & measure grid lines scrolling in sync with audio
      for (const mTime of chart.measures) {
        const timeDiff = mTime - songTime;
        if (timeDiff > lookAhead) break;
        if (timeDiff < -0.25) continue;
        const p = 1 - timeDiff / lookAhead;
        if (p < 0) continue;
        const y = projectY(p, g.horizonY, g.hitY);
        if (y > g.bottomY) continue;
        const hw = getHighwayWidthAtY(y, g.horizonY, g.hitY, g.highwayTopW, g.highwayBottomW);
        ctx2d.strokeStyle = `rgba(226, 232, 240, ${Math.min(0.45, p * 0.42)})`;
        ctx2d.lineWidth = 1 + p * 1.4;
        ctx2d.beginPath();
        ctx2d.moveTo(g.centerX - hw / 2, y);
        ctx2d.lineTo(g.centerX + hw / 2, y);
        ctx2d.stroke();
      }

      for (const bTime of chart.beats) {
        const timeDiff = bTime - songTime;
        if (timeDiff > lookAhead) break;
        if (timeDiff < -0.18) continue;
        const p = 1 - timeDiff / lookAhead;
        if (p < 0) continue;
        const y = projectY(p, g.horizonY, g.hitY);
        if (y > g.bottomY) continue;
        const hw = getHighwayWidthAtY(y, g.horizonY, g.hitY, g.highwayTopW, g.highwayBottomW);
        ctx2d.strokeStyle = `rgba(148, 163, 184, ${Math.min(0.18, p * 0.16)})`;
        ctx2d.lineWidth = 0.9;
        ctx2d.beginPath();
        ctx2d.moveTo(g.centerX - hw / 2, y);
        ctx2d.lineTo(g.centerX + hw / 2, y);
        ctx2d.stroke();
      }

      // Hit line metallic bar
      ctx2d.lineWidth = 3;
      ctx2d.strokeStyle = overdriveActive ? 'rgba(251, 191, 36, 0.7)' : 'rgba(241, 245, 249, 0.35)';
      ctx2d.beginPath();
      ctx2d.moveTo(botLeft, g.hitY);
      ctx2d.lineTo(botRight, g.hitY);
      ctx2d.stroke();

      // Recessed tactile receptors
      const hitLaneW = g.highwayBottomW / laneCount;
      for (let i = 0; i < laneCount; i++) {
        const cx = botLeft + (i + 0.5) * hitLaneW;
        const cy = g.hitY + lanePressAnim[i] * 3.5;
        const rx = hitLaneW * 0.37;
        const ry = rx * 0.42;
        const pal = palette[i];

        // Outer metallic ring
        ctx2d.beginPath();
        ctx2d.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
        ctx2d.fillStyle = lanePressAnim[i] > 0.2 ? hexToRgba(pal.color, 0.32) : 'rgba(15, 23, 42, 0.85)';
        ctx2d.fill();
        ctx2d.lineWidth = lanePressAnim[i] > 0.2 ? 3.2 : 2.2;
        ctx2d.strokeStyle = laneFlash[i] > 0.25 ? '#FFFFFF' : pal.color;
        ctx2d.stroke();

        // Inner flash glow
        if (laneFlash[i] > 0.05) {
          ctx2d.beginPath();
          ctx2d.ellipse(cx, cy, rx * 0.82, ry * 0.82, 0, 0, Math.PI * 2);
          ctx2d.fillStyle = hexToRgba(pal.highlight, laneFlash[i] * 0.55);
          ctx2d.fill();
        }

        // Keycap hint below receptor
        if (settingsRef.current.showHitHints) {
          ctx2d.font = '600 13px "JetBrains Mono", monospace';
          ctx2d.textAlign = 'center';
          ctx2d.textBaseline = 'middle';
          ctx2d.fillStyle = lanePressAnim[i] > 0.2 ? '#FFFFFF' : 'rgba(226, 232, 240, 0.72)';
          ctx2d.fillText(formatKeyCode(keyBindings[i]), cx, g.hitY + ry + 18);
        }
      }

      // ─────────── LONG HOLD NOTE TAILS (drawn behind note heads) ───────────
      for (const n of runtimeNotes) {
        if (n.duration <= 0) continue;
        if (n.state === 'hold_done') continue;

        const tailTime = n.time + n.duration;
        if (n.time - songTime > lookAhead + 0.05) break;
        if (tailTime < songTime - 0.12) continue;

        const startVisualTime = n.state === 'holding' ? Math.max(n.time, songTime) : n.time;
        const pStart = Math.min(1.12, 1 - (startVisualTime - songTime) / lookAhead);
        const pEnd = Math.max(0, 1 - (tailTime - songTime) / lookAhead);
        if (pStart <= pEnd) continue;

        const yStart = projectY(pStart, g.horizonY, g.hitY);
        const yEnd = projectY(pEnd, g.horizonY, g.hitY);
        const hwStart = getHighwayWidthAtY(yStart, g.horizonY, g.hitY, g.highwayTopW, g.highwayBottomW);
        const hwEnd = getHighwayWidthAtY(yEnd, g.horizonY, g.hitY, g.highwayTopW, g.highwayBottomW);

        const cxStart = g.centerX - hwStart / 2 + ((n.lane + 0.5) / laneCount) * hwStart;
        const cxEnd = g.centerX - hwEnd / 2 + ((n.lane + 0.5) / laneCount) * hwEnd;

        const isActive = n.state === 'holding';
        const isDead = n.state === 'missed' || n.state === 'hold_dropped';
        const tailHalfStart = (hwStart / laneCount) * (isActive ? 0.19 : 0.13);
        const tailHalfEnd = (hwEnd / laneCount) * (isActive ? 0.19 : 0.13);

        const pal = palette[n.lane];
        const pulse = isActive ? 0.8 + 0.2 * Math.sin(nowPerf * 0.025) : 1;

        ctx2d.beginPath();
        ctx2d.moveTo(cxEnd - tailHalfEnd, yEnd);
        ctx2d.lineTo(cxEnd + tailHalfEnd, yEnd);
        ctx2d.lineTo(cxStart + tailHalfStart, yStart);
        ctx2d.lineTo(cxStart - tailHalfStart, yStart);
        ctx2d.closePath();

        if (isDead) {
          ctx2d.fillStyle = 'rgba(100, 116, 139, 0.26)';
          ctx2d.fill();
        } else {
          const tailGrad = ctx2d.createLinearGradient(0, yEnd, 0, yStart);
          tailGrad.addColorStop(0, hexToRgba(pal.color, isActive ? 0.72 * pulse : 0.42));
          tailGrad.addColorStop(1, hexToRgba(isActive ? pal.highlight : pal.color, isActive ? 0.96 : 0.78));
          ctx2d.fillStyle = tailGrad;
          ctx2d.fill();

          // Bright inner core ribbon
          const coreHalfStart = tailHalfStart * 0.42;
          const coreHalfEnd = tailHalfEnd * 0.42;
          ctx2d.beginPath();
          ctx2d.moveTo(cxEnd - coreHalfEnd, yEnd);
          ctx2d.lineTo(cxEnd + coreHalfEnd, yEnd);
          ctx2d.lineTo(cxStart + coreHalfStart, yStart);
          ctx2d.lineTo(cxStart - coreHalfStart, yStart);
          ctx2d.closePath();
          ctx2d.fillStyle = hexToRgba('#FFFFFF', isActive ? 0.86 : 0.45);
          ctx2d.fill();

          // Rounded tail cap
          ctx2d.beginPath();
          ctx2d.ellipse(cxEnd, yEnd, tailHalfEnd * 1.15, Math.max(2, tailHalfEnd * 0.45), 0, 0, Math.PI * 2);
          ctx2d.fillStyle = isActive ? '#FFFFFF' : pal.highlight;
          ctx2d.fill();
        }
      }

      // ─────────── CHORD CONNECTOR BARS ───────────
      for (const group of chordGroups.values()) {
        if (group.length < 2) continue;
        const a = group[0];
        const b = group[1];
        if (a.state !== 'pending' && b.state !== 'pending') continue;
        const timeDiff = a.time - songTime;
        if (timeDiff > lookAhead || timeDiff < -diffMeta.windowGood) continue;
        const p = 1 - timeDiff / lookAhead;
        if (p < 0.02) continue;
        const y = projectY(p, g.horizonY, g.hitY);
        const hw = getHighwayWidthAtY(y, g.horizonY, g.hitY, g.highwayTopW, g.highwayBottomW);
        const x1 = g.centerX - hw / 2 + ((a.lane + 0.5) / laneCount) * hw;
        const x2 = g.centerX - hw / 2 + ((b.lane + 0.5) / laneCount) * hw;
        ctx2d.strokeStyle = `rgba(255, 255, 255, ${Math.min(0.7, p * 0.72)})`;
        ctx2d.lineWidth = Math.max(1.5, 4.2 * p);
        ctx2d.beginPath();
        ctx2d.moveTo(x1, y);
        ctx2d.lineTo(x2, y);
        ctx2d.stroke();
      }

      // ─────────── FRET NOTES (tap & hold heads) ───────────
      for (const n of runtimeNotes) {
        if (n.state === 'hit' || n.state === 'hold_done') continue;
        if (n.state === 'holding') {
          // Draw glowing held jewel right inside the receptor pad
          const cx = botLeft + (n.lane + 0.5) * hitLaneW;
          const cy = g.hitY;
          const rx = hitLaneW * 0.34;
          const ry = rx * 0.42;
          const pal = palette[n.lane];
          ctx2d.beginPath();
          ctx2d.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
          ctx2d.fillStyle = pal.highlight;
          ctx2d.fill();
          ctx2d.lineWidth = 2.5;
          ctx2d.strokeStyle = '#FFFFFF';
          ctx2d.stroke();
          continue;
        }
        if (n.state === 'hold_dropped') continue;

        const timeDiff = n.time - songTime;
        if (timeDiff > lookAhead) break;
        if (timeDiff < -diffMeta.windowGood - 0.08) continue;

        const p = 1 - timeDiff / lookAhead;
        if (p < 0) continue;

        const y = projectY(p, g.horizonY, g.hitY);
        if (y > g.bottomY + 12) continue;

        const hw = getHighwayWidthAtY(y, g.horizonY, g.hitY, g.highwayTopW, g.highwayBottomW);
        const laneW = hw / laneCount;
        const cx = g.centerX - hw / 2 + (n.lane + 0.5) * laneW;
        const rx = laneW * 0.37;
        const ry = rx * 0.42;
        const pal = palette[n.lane];
        const missed = n.state === 'missed';

        // Soft underside depth skirt for 3D jewel height
        const skirtH = Math.max(2, ry * 0.52);
        ctx2d.beginPath();
        ctx2d.ellipse(cx, y + skirtH, rx, ry, 0, 0, Math.PI * 2);
        ctx2d.fillStyle = missed ? 'rgba(51, 65, 85, 0.5)' : 'rgba(9, 11, 16, 0.9)';
        ctx2d.fill();

        // Outer metallic bezel
        ctx2d.beginPath();
        ctx2d.ellipse(cx, y, rx, ry, 0, 0, Math.PI * 2);
        ctx2d.fillStyle = missed ? '#475569' : overdriveActive ? '#FBBF24' : pal.color;
        ctx2d.fill();
        ctx2d.lineWidth = Math.max(1.2, 2.4 * p);
        ctx2d.strokeStyle = missed ? '#64748B' : '#FFFFFF';
        ctx2d.stroke();

        // Inner glossy disc
        const innerRx = rx * 0.66;
        const innerRy = ry * 0.62;
        ctx2d.beginPath();
        ctx2d.ellipse(cx, y - skirtH * 0.14, innerRx, innerRy, 0, 0, Math.PI * 2);
        ctx2d.fillStyle = missed ? '#334155' : overdriveActive ? '#FEF3C7' : pal.highlight;
        ctx2d.fill();

        // Shape-coded inner mark for color-blind & peripheral clarity
        if (!missed && rx > 11) {
          ctx2d.fillStyle = '#0F172A';
          if (pal.shape === 'diamond') {
            ctx2d.beginPath();
            ctx2d.moveTo(cx, y - innerRy * 0.72);
            ctx2d.lineTo(cx + innerRx * 0.52, y);
            ctx2d.lineTo(cx, y + innerRy * 0.62);
            ctx2d.lineTo(cx - innerRx * 0.52, y);
            ctx2d.closePath();
            ctx2d.fill();
          } else if (pal.shape === 'bar') {
            ctx2d.fillRect(cx - innerRx * 0.55, y - innerRy * 0.34, innerRx * 1.1, innerRy * 0.62);
          } else {
            ctx2d.beginPath();
            ctx2d.ellipse(cx, y - skirtH * 0.1, innerRx * 0.42, innerRy * 0.42, 0, 0, Math.PI * 2);
            ctx2d.fill();
          }
        }
      }

      // ─────────── SHOCKWAVES & PARTICLES ───────────
      for (const sw of shockwaves) {
        const a = 1 - sw.life / sw.maxLife;
        ctx2d.beginPath();
        ctx2d.ellipse(sw.x, sw.y, sw.rx, sw.rx * 0.42, 0, 0, Math.PI * 2);
        ctx2d.strokeStyle = hexToRgba(sw.color, a * 0.85);
        ctx2d.lineWidth = 2.5 * a;
        ctx2d.stroke();
      }

      for (const p of particles) {
        const a = 1 - p.life / p.maxLife;
        ctx2d.globalAlpha = a;
        ctx2d.fillStyle = p.color;
        ctx2d.beginPath();
        ctx2d.arc(p.x, p.y, p.size * a, 0, Math.PI * 2);
        ctx2d.fill();
      }
      ctx2d.globalAlpha = 1;

      // ─────────── HORIZON FADE CAP ───────────
      const capGrad = ctx2d.createLinearGradient(0, g.horizonY - 2, 0, g.horizonY + 52);
      capGrad.addColorStop(0, 'rgba(9, 11, 16, 0.96)');
      capGrad.addColorStop(1, 'rgba(9, 11, 16, 0)');
      ctx2d.fillStyle = capGrad;
      ctx2d.fillRect(topLeft - 24, g.horizonY - 4, g.highwayTopW + 48, 56);

      // ─────────── COUNTDOWN PRE-ROLL ───────────
      if (songTime < 0) {
        const secLeft = Math.ceil(-songTime);
        ctx2d.save();
        ctx2d.font = '700 68px "Barlow Condensed", sans-serif';
        ctx2d.textAlign = 'center';
        ctx2d.textBaseline = 'middle';
        ctx2d.fillStyle = 'rgba(255, 255, 255, 0.92)';
        ctx2d.fillText(secLeft > 0 ? String(secLeft) : 'ИГРАЙ', g.centerX, g.horizonY + (g.hitY - g.horizonY) * 0.48);
        ctx2d.restore();
      }

      // ─────────── FLOATING JUDGEMENT & COMBO ───────────
      if (floatingText) {
        const progress = floatingText.life / floatingText.maxLife;
        const alpha = progress < 0.15 ? progress / 0.15 : 1 - (progress - 0.15) / 0.85;
        const lift = progress * 24;
        const scale = floatingText.scale * (progress < 0.14 ? 0.82 + (progress / 0.14) * 0.25 : 1.07 - progress * 0.12);

        ctx2d.save();
        ctx2d.translate(g.centerX, g.hitY - height * 0.19 - lift);
        ctx2d.scale(scale, scale);
        ctx2d.globalAlpha = Math.max(0, alpha);
        ctx2d.font = '700 40px "Barlow Condensed", sans-serif';
        ctx2d.textAlign = 'center';
        ctx2d.textBaseline = 'middle';
        ctx2d.lineWidth = 4;
        ctx2d.strokeStyle = 'rgba(9, 11, 16, 0.85)';
        ctx2d.strokeText(floatingText.text, 0, 0);
        ctx2d.fillStyle = floatingText.color;
        ctx2d.fillText(floatingText.text, 0, 0);

        if (floatingText.subtext) {
          ctx2d.font = '600 12px "Plus Jakarta Sans", sans-serif';
          ctx2d.fillStyle = 'rgba(241, 245, 249, 0.85)';
          ctx2d.fillText(floatingText.subtext, 0, 26);
        }
        ctx2d.restore();
      }

      ctx2d.restore();

      // Throttle React HUD updates to ~20Hz
      hudEmitTimer += dt;
      if (hudEmitTimer >= 0.05) {
        hudEmitTimer = 0;
        emitHud(songTime);
      }

      rafId = requestAnimationFrame(render);
    };

    emitHud(-LEAD_IN_SEC);
    rafId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerUp);
      overdriveTriggerRef.current = null;

      try {
        sourceRef.current?.stop();
        sourceRef.current?.disconnect();
      } catch {
        // ignore if already stopped
      }
      sourceRef.current = null;
      if (audioCtx.state !== 'closed') {
        void audioCtx.close();
      }
      audioCtxRef.current = null;
    };
  }, [audioBuffer, chart, settings.difficulty, settings.laneCount, settings.keyBindings, onFinish, onHudUpdate, onPauseToggle, overdriveTriggerRef]);

  return (
    <canvas
      ref={canvasRef}
      className="h-full w-full touch-none select-none block"
      aria-label="Игровая дорожка FretBeat"
    />
  );
};

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.substring(0, 2), 16) || 255;
  const g = parseInt(clean.substring(2, 4), 16) || 255;
  const b = parseInt(clean.substring(4, 6), 16) || 255;
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
}
