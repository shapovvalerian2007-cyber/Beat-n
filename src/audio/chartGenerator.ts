import {
  BeatChart,
  ChartNote,
  Difficulty,
  HoldMode,
  LaneCount,
  NoteSource,
  StemWeights,
} from '../types/game';
import { FastFFT } from './fft';

export interface AnalysisFrameData {
  duration: number;
  sampleRate: number;
  frameDt: number;
  centerOffsetSec: number; // exact time offset from frame start to FFT window center
  frameCount: number;
  waveform: number[];
  drumWave: number[]; // preview envelope (0..1)
  guitarWave: number[]; // preview envelope (0..1)
  vocalWave: number[]; // preview envelope (0..1)
  bpm: number;
  beatOffset: number;
  beats: number[];
  measures: number[];
  rms: Float32Array;
  // Separated instrument envelopes via HPSS + Mid/Side stereo analysis
  kickOnset: Float32Array;
  snareOnset: Float32Array;
  guitarOnset: Float32Array;
  vocalOnset: Float32Array;
  kickEnergy: Float32Array;
  snareEnergy: Float32Array;
  guitarEnergy: Float32Array;
  vocalEnergy: Float32Array;
  // Pitch contours (percentile-normalized 0..1)
  guitarPitch: Float32Array;
  vocalPitch: Float32Array;
}

interface DifficultyParams {
  minInterval: number; // minimum time between single-note taps
  drumThresh: number; // std multiplier for kick/snare peak picking
  guitarThresh: number; // std multiplier for guitar peak picking
  vocalThresh: number; // std multiplier for vocal peak picking
  floorDrum: number;
  floorGuitar: number;
  floorVocal: number;
  allowChords: boolean;
  chordMinStrength: number;
  maxNotesPerSec: number;
}

const DIFFICULTY_PARAMS: Record<Difficulty, DifficultyParams> = {
  easy: {
    minInterval: 0.34,
    drumThresh: 1.55,
    guitarThresh: 1.78,
    vocalThresh: 1.95,
    floorDrum: 0.22,
    floorGuitar: 0.22,
    floorVocal: 0.32,
    allowChords: false,
    chordMinStrength: 1.0,
    maxNotesPerSec: 2.5,
  },
  normal: {
    minInterval: 0.205,
    drumThresh: 1.18,
    guitarThresh: 1.32,
    vocalThresh: 1.55,
    floorDrum: 0.16,
    floorGuitar: 0.15,
    floorVocal: 0.24,
    allowChords: true,
    chordMinStrength: 0.72,
    maxNotesPerSec: 4.4,
  },
  hard: {
    minInterval: 0.14,
    drumThresh: 0.92,
    guitarThresh: 1.04,
    vocalThresh: 1.3,
    floorDrum: 0.12,
    floorGuitar: 0.11,
    floorVocal: 0.19,
    allowChords: true,
    chordMinStrength: 0.54,
    maxNotesPerSec: 6.5,
  },
  expert: {
    minInterval: 0.092,
    drumThresh: 0.74,
    guitarThresh: 0.82,
    vocalThresh: 1.12,
    floorDrum: 0.09,
    floorGuitar: 0.085,
    floorVocal: 0.16,
    allowChords: true,
    chordMinStrength: 0.44,
    maxNotesPerSec: 9.2,
  },
};

const HOLD_PARAMS: Record<
  HoldMode,
  { enabled: boolean; minDuration: number; maxDuration: number; sustainRatio: number; vocalBonus: number }
> = {
  off: { enabled: false, minDuration: 99, maxDuration: 0, sustainRatio: 1, vocalBonus: 0 },
  low: { enabled: true, minDuration: 0.5, maxDuration: 2.4, sustainRatio: 0.50, vocalBonus: 0.06 },
  medium: { enabled: true, minDuration: 0.34, maxDuration: 2.8, sustainRatio: 0.38, vocalBonus: 0.08 },
  high: { enabled: true, minDuration: 0.24, maxDuration: 3.2, sustainRatio: 0.28, vocalBonus: 0.1 },
};

// 32 perceptually spaced log-frequency bands (40 Hz .. 8800 Hz) for fast HPSS
const NUM_BANDS = 32;
const BAND_EDGES_HZ: number[] = (() => {
  const edges: number[] = [];
  const fMin = 40;
  const fMax = 8800;
  for (let i = 0; i <= NUM_BANDS; i++) {
    edges.push(fMin * Math.pow(fMax / fMin, i / NUM_BANDS));
  }
  return edges;
})();

function normalizeArray(arr: Float32Array): number {
  let max = 0;
  for (let i = 0; i < arr.length; i++) {
    if (arr[i] > max) max = arr[i];
  }
  if (max > 1e-6) {
    const inv = 1 / max;
    for (let i = 0; i < arr.length; i++) arr[i] *= inv;
  }
  return max;
}

/**
 * Percentile-normalizes a pitch contour (ignoring silent frames) so melodies
 * span the full fretboard naturally regardless of the song's key or tuning.
 */
function percentileNormalizePitch(pitch: Float32Array, energy: Float32Array): Float32Array {
  const active: number[] = [];
  const step = Math.max(1, Math.floor(pitch.length / 800));
  for (let i = 0; i < pitch.length; i += step) {
    if (energy[i] > 0.18 && pitch[i] > 0) active.push(pitch[i]);
  }
  const out = new Float32Array(pitch.length);
  if (active.length < 8) {
    out.fill(0.5);
    return out;
  }
  active.sort((a, b) => a - b);
  const pLo = active[Math.floor(active.length * 0.1)];
  const pHi = active[Math.floor(active.length * 0.9)];
  const span = Math.max(0.08, pHi - pLo);

  let smooth = 0.5;
  for (let i = 0; i < pitch.length; i++) {
    const raw = (pitch[i] - pLo) / span;
    const clamped = Math.max(0, Math.min(1, raw));
    if (energy[i] > 0.12) {
      smooth = smooth * 0.45 + clamped * 0.55;
    }
    out[i] = smooth;
  }
  return out;
}

/** Fast median helper for odd-length small buffers (<= 11) */
function medianOf(buf: Float32Array, len: number): number {
  // Simple insertion sort in-place on tiny scratch array
  for (let i = 1; i < len; i++) {
    const key = buf[i];
    let j = i - 1;
    while (j >= 0 && buf[j] > key) {
      buf[j + 1] = buf[j];
      j--;
    }
    buf[j + 1] = key;
  }
  return buf[len >> 1];
}

function downsampleToBins(arr: Float32Array, bins: number): number[] {
  const out = new Array<number>(bins).fill(0);
  const perBin = Math.max(1, arr.length / bins);
  let max = 0;
  for (let b = 0; b < bins; b++) {
    const s0 = Math.floor(b * perBin);
    const s1 = Math.min(arr.length, Math.max(s0 + 1, Math.floor((b + 1) * perBin)));
    let peak = 0;
    for (let i = s0; i < s1; i++) {
      if (arr[i] > peak) peak = arr[i];
    }
    out[b] = peak;
    if (peak > max) max = peak;
  }
  if (max > 1e-6) {
    for (let b = 0; b < bins; b++) out[b] /= max;
  }
  return out;
}

/**
 * Heavy offline DSP pass using:
 * 1. Mid/Side stereo separation (isolates center vocals vs wide guitars)
 * 2. 32-band log-frequency spectrogram with exact window-center timestamps
 * 3. Fast Median-Filter Harmonic-Percussive Source Separation (HPSS)
 * 4. Dedicated Kick, Snare, Guitar, and Vocal onset + sustain envelopes
 */
export async function analyzeAudioBuffer(
  audioBuffer: AudioBuffer,
  onProgress?: (pct: number, label: string) => void
): Promise<AnalysisFrameData> {
  onProgress?.(6, 'Разделение стереоканалов (Mid / Side)');
  const length = audioBuffer.length;
  const sampleRate = audioBuffer.sampleRate;
  const isStereo = audioBuffer.numberOfChannels >= 2;

  const left = audioBuffer.getChannelData(0);
  const right = isStereo ? audioBuffer.getChannelData(1) : left;

  const mid = new Float32Array(length);
  const side = isStereo ? new Float32Array(length) : new Float32Array(1);
  if (isStereo) {
    for (let i = 0; i < length; i++) {
      mid[i] = 0.5 * (left[i] + right[i]);
      side[i] = 0.5 * (left[i] - right[i]);
    }
  } else {
    mid.set(left);
  }

  const duration = Math.max(0.1, audioBuffer.duration);
  // Crisp ~23ms window at 44.1kHz with ~11.6ms hop for razor-sharp drum/pick timing
  const fftSize = sampleRate >= 44100 && length >= 2048 ? 1024 : 512;
  const hopSize = fftSize >> 1;
  const frameCount = Math.max(1, Math.floor(Math.max(0, length - fftSize) / hopSize) + 1);
  const frameDt = hopSize / Math.max(1, sampleRate);
  const centerOffsetSec = (fftSize * 0.5) / Math.max(1, sampleRate);

  const fft = new FastFFT(fftSize);
  const halfBins = fftSize >> 1;
  const hzPerBin = sampleRate / fftSize;

  const magsMid = new Float32Array(halfBins);
  const magsSide = new Float32Array(halfBins);

  // Precompute FFT bin ranges for our 32 perceptual bands
  const bandLo: number[] = new Array(NUM_BANDS);
  const bandHi: number[] = new Array(NUM_BANDS);
  const bandCenterHz: number[] = new Array(NUM_BANDS);
  const bandLogPos: number[] = new Array(NUM_BANDS);
  for (let b = 0; b < NUM_BANDS; b++) {
    const f0 = BAND_EDGES_HZ[b];
    const f1 = BAND_EDGES_HZ[b + 1];
    bandLo[b] = Math.max(1, Math.floor(f0 / hzPerBin));
    bandHi[b] = Math.min(halfBins - 1, Math.max(bandLo[b], Math.ceil(f1 / hzPerBin)));
    bandCenterHz[b] = Math.sqrt(f0 * f1);
    bandLogPos[b] = b / (NUM_BANDS - 1);
  }

  // Flat spectrogram arrays [frame * NUM_BANDS + band]
  const specTotal = new Float32Array(frameCount * NUM_BANDS);
  const specMid = new Float32Array(frameCount * NUM_BANDS);
  const specSide = new Float32Array(frameCount * NUM_BANDS);
  const rms = new Float32Array(frameCount);

  const chunkFrames = Math.max(256, Math.floor(frameCount / 10));

  for (let f = 0; f < frameCount; f++) {
    const offset = f * hopSize;
    const end = Math.min(length, offset + fftSize);
    let sumSq = 0;
    for (let i = offset; i < end; i++) {
      const m = mid[i];
      sumSq += m * m;
      if (isStereo) {
        const s = side[i];
        sumSq += s * s;
      }
    }
    rms[f] = Math.sqrt(sumSq / Math.max(1, end - offset));

    fft.computeMagnitudes(mid, offset, magsMid);
    if (isStereo) {
      fft.computeMagnitudes(side, offset, magsSide);
    }

    const row = f * NUM_BANDS;
    for (let b = 0; b < NUM_BANDS; b++) {
      const lo = bandLo[b];
      const hi = bandHi[b];
      let em = 0;
      let es = 0;
      for (let i = lo; i <= hi; i++) {
        em += magsMid[i] * magsMid[i];
        if (isStereo) es += magsSide[i] * magsSide[i];
      }
      const cnt = Math.max(1, hi - lo + 1);
      // Power-law perceptual compression (gentle gamma = 0.52) keeps quiet guitar riffs audible
      const mVal = Math.pow(em / cnt, 0.28);
      const sVal = isStereo ? Math.pow(es / cnt, 0.28) : 0;
      specMid[row + b] = mVal;
      specSide[row + b] = sVal;
      specTotal[row + b] = Math.sqrt(mVal * mVal + sVal * sVal);
    }

    if (f % chunkFrames === 0) {
      const pct = 10 + Math.round((f / frameCount) * 42);
      onProgress?.(pct, 'Построение 32-полосной спектрограммы');
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  onProgress?.(56, 'Разделение ударных и гармоник (HPSS)');
  await new Promise((r) => setTimeout(r, 0));

  // Soft Wiener-Mask HPSS on the 32-band spectrogram
  // Horizontal median along time (~9 frames ≈ 105ms) → Harmonic (guitar, vocals, bass notes)
  // Vertical median along frequency (7 bands) → Percussive (kick, snare, stick transients)
  const hMask = new Float32Array(frameCount * NUM_BANDS);
  const pMask = new Float32Array(frameCount * NUM_BANDS);
  const timeHalf = 4; // 9-frame window
  const freqHalf = 3; // 7-band window
  const scratch = new Float32Array(11);

  for (let f = 0; f < frameCount; f++) {
    const row = f * NUM_BANDS;
    const t0 = Math.max(0, f - timeHalf);
    const t1 = Math.min(frameCount - 1, f + timeHalf);

    for (let b = 0; b < NUM_BANDS; b++) {
      // Horizontal (time) median → harmonic estimate
      let lenH = 0;
      for (let t = t0; t <= t1; t++) {
        scratch[lenH++] = specTotal[t * NUM_BANDS + b];
      }
      const H = medianOf(scratch, lenH);

      // Vertical (freq) median → percussive estimate
      const b0 = Math.max(0, b - freqHalf);
      const b1 = Math.min(NUM_BANDS - 1, b + freqHalf);
      let lenP = 0;
      for (let k = b0; k <= b1; k++) {
        scratch[lenP++] = specTotal[row + k];
      }
      const P = medianOf(scratch, lenP);

      const h2 = H * H;
      const p2 = P * P;
      const denom = h2 + p2 + 1e-8;
      hMask[row + b] = h2 / denom;
      pMask[row + b] = p2 / denom;
    }

    if (f % chunkFrames === 0) {
      const pct = 56 + Math.round((f / frameCount) * 20);
      onProgress?.(pct, 'Выделение барабанов, гитары и вокала');
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  // Extract 4 dedicated stem envelopes + harmonic pitch contours
  const kickEnergy = new Float32Array(frameCount);
  const snareEnergy = new Float32Array(frameCount);
  const guitarEnergy = new Float32Array(frameCount);
  const vocalEnergy = new Float32Array(frameCount);

  const kickOnset = new Float32Array(frameCount);
  const snareOnset = new Float32Array(frameCount);
  const guitarOnset = new Float32Array(frameCount);
  const vocalOnset = new Float32Array(frameCount);

  const guitarPitchRaw = new Float32Array(frameCount);
  const vocalPitchRaw = new Float32Array(frameCount);

  const prevKickBands = new Float32Array(NUM_BANDS);
  const prevSnareBands = new Float32Array(NUM_BANDS);
  const prevGuitarBands = new Float32Array(NUM_BANDS);
  const prevVocalBands = new Float32Array(NUM_BANDS);

  for (let f = 0; f < frameCount; f++) {
    const row = f * NUM_BANDS;
    let kE = 0, kF = 0;
    let sBodyE = 0, sSnapE = 0, sBodyF = 0, sSnapF = 0;
    let gE = 0, gF = 0, gPNum = 0, gPDen = 0;
    let vE = 0, vF = 0, vPNum = 0, vPDen = 0;

    for (let b = 0; b < NUM_BANDS; b++) {
      const hz = bandCenterHz[b];
      const idx = row + b;
      const tot = specTotal[idx];
      const midV = specMid[idx];
      const sideV = specSide[idx];
      const hm = hMask[idx];
      const pm = pMask[idx];

      // 1. KICK DRUM (40–135 Hz, strongly percussive + centered)
      if (hz >= 40 && hz <= 135) {
        const val = (isStereo ? midV * 0.78 + tot * 0.22 : tot) * (0.35 + 0.65 * pm);
        kE += val;
        const d = val - prevKickBands[b];
        if (d > 0) kF += d;
        prevKickBands[b] = val;
      }

      // 2. SNARE DRUM (body 160–420 Hz + wire crack 1400–4500 Hz, percussive mask)
      if ((hz >= 160 && hz <= 420) || (hz >= 1400 && hz <= 4500)) {
        const val = (isStereo ? midV * 0.7 + tot * 0.3 : tot) * pm;
        if (hz <= 420) {
          sBodyE += val;
          const d = val - prevSnareBands[b];
          if (d > 0) sBodyF += d;
        } else {
          sSnapE += val;
          const d = val - prevSnareBands[b];
          if (d > 0) sSnapF += d;
        }
        prevSnareBands[b] = val;
      }

      // 3. GUITAR (harmonic 95–3400 Hz, favors wide stereo side energy + pick presence)
      if (hz >= 95 && hz <= 3400) {
        // Double-tracked/panned guitars live heavily in Side; mono tracks use harmonic Mid
        const stereoWeight = isStereo ? sideV * 1.35 + midV * 0.58 : tot;
        const pickBoost = hz >= 700 && hz <= 2800 ? 1.2 : hz >= 180 && hz < 700 ? 1.05 : 0.8;
        const val = stereoWeight * (0.28 + 0.72 * hm) * pickBoost;
        gE += val;
        const d = val - prevGuitarBands[b];
        if (d > 0) gF += d;
        prevGuitarBands[b] = val;

        // Weighted pitch centroid for Fretboard mapping (focus on fundamental-to-upper harmonic 110–2200 Hz)
        if (hz >= 110 && hz <= 2200) {
          const w = val * val;
          gPNum += bandLogPos[b] * w;
          gPDen += w;
        }
      }

      // 4. VOCALS (centered Mid dominance in formant region 300–2800 Hz, harmonic mask)
      if (hz >= 300 && hz <= 2800) {
        const centerDominance = isStereo ? midV / (midV + sideV + 1e-4) : 0.65;
        // Favor frames clearly centered rather than wide stereo guitars/pads
        const centerGate = Math.max(0, (centerDominance - 0.36) * 1.65);
        const formantWeight = hz >= 550 && hz <= 2100 ? 1.25 : 0.82;
        const val = midV * hm * centerGate * formantWeight;
        vE += val;
        const d = val - prevVocalBands[b];
        if (d > 0) vF += d;
        prevVocalBands[b] = val;

        if (val > 0) {
          const w = val * val;
          vPNum += bandLogPos[b] * w;
          vPDen += w;
        }
      }
    }

    kickEnergy[f] = kE;
    // Snare requires BOTH body AND wire snap (geometric mean) so pure hi-hat ticks don't trigger snares!
    snareEnergy[f] = Math.sqrt(sBodyE * sSnapE + 1e-6);
    guitarEnergy[f] = gE;
    vocalEnergy[f] = vE;

    kickOnset[f] = kF;
    // Real snare hit = simultaneous body + crack attack
    snareOnset[f] = sBodyF * 0.45 + sSnapF * 0.25 + Math.sqrt(sBodyF * sSnapF) * 0.9;
    guitarOnset[f] = gF;
    vocalOnset[f] = vF;

    guitarPitchRaw[f] = gPDen > 1e-6 ? gPNum / gPDen : 0.5;
    vocalPitchRaw[f] = vPDen > 1e-6 ? vPNum / vPDen : 0.5;
  }

  onProgress?.(82, 'Расчёт темпа (BPM) и сетки долей');
  await new Promise((r) => setTimeout(r, 0));

  normalizeArray(rms);
  normalizeArray(kickEnergy);
  normalizeArray(snareEnergy);
  normalizeArray(guitarEnergy);
  normalizeArray(vocalEnergy);
  normalizeArray(kickOnset);
  normalizeArray(snareOnset);
  normalizeArray(guitarOnset);
  normalizeArray(vocalOnset);

  // Lightly smooth pitch contours with percentile scaling for full-fretboard musical flow
  const guitarPitch = percentileNormalizePitch(guitarPitchRaw, guitarEnergy);
  const vocalPitch = percentileNormalizePitch(vocalPitchRaw, vocalEnergy);

  // Estimate BPM primarily from Kick + Snare + strong Guitar attacks (much cleaner than raw broadband flux!)
  const bpmEnv = new Float32Array(frameCount);
  for (let f = 0; f < frameCount; f++) {
    bpmEnv[f] = kickOnset[f] * 0.48 + snareOnset[f] * 0.34 + guitarOnset[f] * 0.18;
  }
  normalizeArray(bpmEnv);

  const minLag = Math.max(2, Math.floor(60 / (186 * frameDt)));
  const maxLag = Math.min(frameCount - 2, Math.ceil(60 / (76 * frameDt)));
  const maxAnalyzeFrames = Math.min(frameCount, Math.floor(95 / frameDt));
  const startF = frameCount > maxAnalyzeFrames ? Math.floor((frameCount - maxAnalyzeFrames) * 0.3) : 0;
  const endF = startF + maxAnalyzeFrames;

  let bestLag = Math.round(60 / (122 * frameDt));
  let bestScore = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    const limit = endF - lag;
    for (let i = startF; i < limit; i++) {
      sum += bpmEnv[i] * bpmEnv[i + lag];
    }
    const candBpm = 60 / (lag * frameDt);
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(candBpm / 122) / 0.56, 2));
    const score = (sum / Math.max(1, limit - startF)) * (0.72 + 0.28 * prior);
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }

  let bpm = 60 / Math.max(1e-4, bestLag * frameDt);
  if (!Number.isFinite(bpm) || bpm <= 0) {
    bpm = 120;
  } else {
    while (bpm < 80) bpm *= 2;
    while (bpm > 178) bpm /= 2;
    bpm = Math.round(bpm * 10) / 10;
  }

  const beatPeriod = 60 / bpm;
  const phaseSteps = Math.max(12, Math.min(64, Math.round(beatPeriod / frameDt)));
  let bestPhase = centerOffsetSec;
  let bestPhaseEnergy = -1;
  for (let p = 0; p < phaseSteps; p++) {
    const phaseSec = (p / phaseSteps) * beatPeriod;
    let energy = 0;
    let hits = 0;
    for (let t = phaseSec; t < duration; t += beatPeriod) {
      const idx = Math.round((t - centerOffsetSec) / frameDt);
      if (idx >= 0 && idx < frameCount) {
        energy += kickOnset[idx] * 1.2 + snareOnset[idx] + guitarOnset[idx] * 0.4;
        hits++;
      }
    }
    if (hits > 0 && energy / hits > bestPhaseEnergy) {
      bestPhaseEnergy = energy / hits;
      bestPhase = phaseSec;
    }
  }

  const beats: number[] = [];
  const measures: number[] = [];
  let beatIdx = 0;
  for (let t = bestPhase; t < duration; t += beatPeriod) {
    beats.push(t);
    if (beatIdx % 4 === 0) measures.push(t);
    beatIdx++;
  }

  // Downsample preview waveforms
  const waveBins = 240;
  const waveform = downsampleToBins(rms, waveBins);
  const drumWave = new Array<number>(waveBins).fill(0);
  const guitarWave = downsampleToBins(guitarEnergy, waveBins);
  const vocalWave = downsampleToBins(vocalEnergy, waveBins);
  const drumCombined = new Float32Array(frameCount);
  for (let i = 0; i < frameCount; i++) {
    drumCombined[i] = Math.max(kickOnset[i], snareOnset[i]);
  }
  const dTmp = downsampleToBins(drumCombined, waveBins);
  for (let b = 0; b < waveBins; b++) drumWave[b] = dTmp[b];

  onProgress?.(100, 'Карта инструментов готова');

  return {
    duration,
    sampleRate,
    frameDt,
    centerOffsetSec,
    frameCount,
    waveform,
    drumWave,
    guitarWave,
    vocalWave,
    bpm,
    beatOffset: bestPhase,
    beats,
    measures,
    rms,
    kickOnset,
    snareOnset,
    guitarOnset,
    vocalOnset,
    kickEnergy,
    snareEnergy,
    guitarEnergy,
    vocalEnergy,
    guitarPitch,
    vocalPitch,
  };
}

interface StemPeak {
  frame: number;
  time: number; // exact acoustic transient time (center of FFT window)
  source: NoteSource;
  strength: number; // weighted & normalized 0..1+
  rawStrength: number;
  pitch: number; // 0..1
}

/**
 * Picks clean transient peaks from one isolated instrument envelope using adaptive local thresholding
 * and steps slightly backward onto the steepest rise when needed so hits align tightly with ear perception.
 */
function pickStemPeaks(
  env: Float32Array,
  rms: Float32Array,
  pitchArr: Float32Array | null,
  source: NoteSource,
  weight: number,
  threshMult: number,
  floor: number,
  minStemGapSec: number,
  frameDt: number,
  centerOffsetSec: number,
  duration: number
): StemPeak[] {
  if (weight <= 0.03) return [];
  const n = env.length;
  const halfWin = Math.max(10, Math.round(0.45 / frameDt));
  const prefix = new Float64Array(n + 1);
  const prefixSq = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    const v = env[i];
    prefix[i + 1] = prefix[i] + v;
    prefixSq[i + 1] = prefixSq[i] + v * v;
  }

  const minGapFrames = Math.max(3, Math.round(minStemGapSec / frameDt));
  const leadIn = 0.5;
  const tailOut = Math.max(leadIn, duration - 0.45);
  const peaks: StemPeak[] = [];

  for (let f = 2; f < n - 2; f++) {
    const time = f * frameDt + centerOffsetSec;
    if (time < leadIn || time > tailOut) continue;
    if (rms[f] < 0.03) continue;

    const val = env[f];
    if (val < floor) continue;

    // Local maximum check
    if (val < env[f - 1] || val < env[f + 1] || val < env[f - 2] || val < env[f + 2]) {
      continue;
    }

    const l = Math.max(0, f - halfWin);
    const r = Math.min(n - 1, f + halfWin);
    const cnt = r - l + 1;
    const mean = (prefix[r + 1] - prefix[l]) / cnt;
    const meanSq = (prefixSq[r + 1] - prefixSq[l]) / cnt;
    const std = Math.sqrt(Math.max(0, meanSq - mean * mean));

    const adaptThresh = Math.max(floor, mean + std * threshMult);
    if (val < adaptThresh) continue;

    // Snap precisely to the acoustic transient onset (never push late!)
    let peakFrame = f;
    if (f > 1 && env[f - 1] >= val * 0.78 && (env[f - 1] - env[f - 2]) > (val - env[f - 1]) * 1.15) {
      peakFrame = f - 1;
    }

    const rawStrength = Math.min(1.2, val / Math.max(0.05, adaptThresh + 0.25));
    const weighted = rawStrength * weight;
    const peakTime = peakFrame * frameDt + centerOffsetSec;

    const prev = peaks[peaks.length - 1];
    if (!prev || peakFrame - prev.frame >= minGapFrames) {
      peaks.push({
        frame: peakFrame,
        time: peakTime,
        source,
        strength: weighted,
        rawStrength,
        pitch: pitchArr ? pitchArr[Math.min(n - 1, peakFrame + 2)] : 0.5,
      });
    } else if (rawStrength > prev.rawStrength * 1.08) {
      peaks[peaks.length - 1] = {
        frame: peakFrame,
        time: peakTime,
        source,
        strength: weighted,
        rawStrength,
        pitch: pitchArr ? pitchArr[Math.min(n - 1, peakFrame + 2)] : 0.5,
      };
    }
  }

  return peaks;
}

/**
 * Generates a playable BeatChart directly from the separated Drums / Guitar / Vocals stems.
 * Runs synchronously in <12ms so changing Difficulty, Lanes, Long Notes, or Stem Focus
 * updates the waveform preview instantaneously!
 */
export function buildChartFromAnalysis(
  analysis: AnalysisFrameData,
  difficulty: Difficulty,
  laneCount: LaneCount,
  holdMode: HoldMode,
  stemWeights: StemWeights
): BeatChart {
  const params = DIFFICULTY_PARAMS[difficulty];
  const holdCfg = HOLD_PARAMS[holdMode];
  const { frameCount, frameDt, centerOffsetSec, duration, bpm, beatOffset, beats, measures, waveform } =
    analysis;
  const beatPeriod = 60 / bpm;

  // Normalize weights softly (keep zero at zero so user can mute any stem!)
  const wDrum = Math.max(0, Math.min(1, stemWeights.drums));
  const wGuitar = Math.max(0, Math.min(1, stemWeights.guitar));
  const wVocal = Math.max(0, Math.min(1, stemWeights.vocals));

  // Slightly relax thresholds for louder stems and tighten for quiet stems (so vocals stay subtle)
  const kickPeaks = pickStemPeaks(
    analysis.kickOnset,
    analysis.rms,
    null,
    'kick',
    wDrum,
    params.drumThresh,
    params.floorDrum,
    Math.max(0.11, params.minInterval * 0.9),
    frameDt,
    centerOffsetSec,
    duration
  );

  const snarePeaks = pickStemPeaks(
    analysis.snareOnset,
    analysis.rms,
    null,
    'snare',
    wDrum * 1.04,
    params.drumThresh + 0.08,
    params.floorDrum * 1.05,
    Math.max(0.13, params.minInterval * 0.95),
    frameDt,
    centerOffsetSec,
    duration
  );

  const guitarPeaks = pickStemPeaks(
    analysis.guitarOnset,
    analysis.rms,
    analysis.guitarPitch,
    'guitar',
    wGuitar,
    params.guitarThresh,
    params.floorGuitar,
    Math.max(0.1, params.minInterval * 0.85),
    frameDt,
    centerOffsetSec,
    duration
  );

  // Vocals intentionally have a gentler contribution & higher gap so they accent phrasing
  const vocalPeaks = pickStemPeaks(
    analysis.vocalOnset,
    analysis.rms,
    analysis.vocalPitch,
    'vocal',
    wVocal * 0.92,
    params.vocalThresh + (1 - wVocal) * 0.45,
    params.floorVocal,
    Math.max(0.24, params.minInterval * 1.35),
    frameDt,
    centerOffsetSec,
    duration
  );

  // Combine & sort strictly by exact acoustic transient timestamp
  const allPeaks: StemPeak[] = [...kickPeaks, ...snarePeaks, ...guitarPeaks, ...vocalPeaks].sort(
    (a, b) => a.time - b.time || b.strength - a.strength
  );

  // Group peaks that hit within 42ms of each other into musical simultaneous events
  const groups: StemPeak[][] = [];
  for (const p of allPeaks) {
    const lastGroup = groups[groups.length - 1];
    if (lastGroup && p.time - lastGroup[0].time <= 0.042) {
      lastGroup.push(p);
    } else {
      groups.push([p]);
    }
  }

  // Assign lanes musically per instrument source
  const pickLaneForPeak = (
    p: StemPeak,
    prevLane: number,
    kickAlt: number,
    snareAlt: number,
    avoidLane: number = -1
  ): number => {
    let lane = 0;
    if (p.source === 'kick') {
      // Kicks anchor the low/left side of the fretboard
      if (laneCount === 3) lane = 0;
      else if (laneCount === 4) lane = kickAlt % 4 === 3 ? 1 : 0;
      else lane = kickAlt % 3 === 2 ? 1 : 0;
    } else if (p.source === 'snare') {
      // Snares punch right in the center-accent slot
      if (laneCount === 3) lane = 1;
      else if (laneCount === 4) lane = snareAlt % 2 === 0 ? 1 : 2;
      else if (laneCount === 5) lane = snareAlt % 3 === 2 ? 2 : 1;
      else lane = snareAlt % 2 === 0 ? 2 : 3;
    } else if (p.source === 'guitar') {
      // Guitar glides across ALL lanes guided directly by harmonic pitch contour!
      lane = Math.min(laneCount - 1, Math.max(0, Math.round(p.pitch * (laneCount - 1))));
    } else {
      // Vocals sit smoothly across the middle-to-upper melodic lanes
      const minL = laneCount >= 4 ? 1 : 0;
      const span = Math.max(1, laneCount - 1 - minL);
      lane = Math.min(laneCount - 1, Math.max(minL, minL + Math.round(p.pitch * span)));
    }

    if (lane === avoidLane) {
      if (lane + 2 < laneCount) lane += 2;
      else if (lane - 2 >= 0) lane -= 2;
      else lane = lane < laneCount - 1 ? lane + 1 : Math.max(0, lane - 1);
    }

    // Gentle readability smoothing for rapid melodic leaps on Easy
    if (difficulty === 'easy' && avoidLane === -1 && Math.abs(lane - prevLane) > 2) {
      lane = prevLane + Math.sign(lane - prevLane) * 2;
    }

    return lane;
  };

  const notes: ChartNote[] = [];
  let noteId = 1;
  let chordId = 1;
  let prevLane = Math.floor(laneCount / 2);
  let lastAddedTime = -99;
  let kickAlt = 0;
  let snareAlt = 0;
  let sameLaneStreak = 0;

  for (const grp of groups) {
    // Sort simultaneous instrument hits by weighted strength
    grp.sort((a, b) => b.strength - a.strength);
    const primary = grp[0];
    const eventTime = primary.time;

    // Enforce comfortable spacing & max density
    const minSpacing = Math.max(params.minInterval, 1 / params.maxNotesPerSec);
    if (eventTime - lastAddedTime < minSpacing) {
      // Replace previous note only if this hit is a significantly stronger kick/snare/guitar accent
      const prevNote = notes[notes.length - 1];
      if (
        prevNote &&
        primary.strength > prevNote.strength * 1.28 &&
        eventTime - prevNote.time < minSpacing * 0.55 &&
        prevNote.chordId === undefined
      ) {
        notes.pop();
      } else {
        continue;
      }
    }

    let lane = pickLaneForPeak(primary, prevLane, kickAlt, snareAlt);

    // Avoid monotone repetition on fast guitar/drum streaks while honoring intentional kick grooves
    if (eventTime - lastAddedTime < beatPeriod * 0.65 && lane === prevLane) {
      sameLaneStreak++;
      const maxRepeat = primary.source === 'kick' ? 2 : 1;
      if (sameLaneStreak >= maxRepeat && primary.source !== 'kick') {
        const dir = prevLane >= laneCount - 1 ? -1 : prevLane <= 0 ? 1 : kickAlt % 2 === 0 ? 1 : -1;
        lane = Math.max(0, Math.min(laneCount - 1, prevLane + dir));
        sameLaneStreak = 0;
      }
    } else {
      sameLaneStreak = 0;
    }

    if (primary.source === 'kick') kickAlt++;
    if (primary.source === 'snare') snareAlt++;

    const noteBand =
      primary.source === 'kick' ? 0 : primary.source === 'snare' ? 2 : primary.source === 'guitar' ? 3 : 4;

    const primaryNote: ChartNote = {
      id: noteId++,
      time: eventTime,
      lane,
      duration: 0,
      strength: Math.min(1, primary.strength),
      band: noteBand,
      source: primary.source,
    };

    // Check if a SECOND distinct instrument hit simultaneously → TRUE MUSICAL CHORD!
    const secondary = grp.find(
      (cand, idx) => idx > 0 && cand.source !== primary.source && cand.strength >= params.chordMinStrength * 0.72
    );

    if (
      params.allowChords &&
      laneCount >= 4 &&
      secondary &&
      eventTime - lastAddedTime >= Math.max(0.22, beatPeriod * 0.42)
    ) {
      const secondLane = pickLaneForPeak(secondary, prevLane, kickAlt, snareAlt, lane);
      if (secondLane !== lane) {
        const cid = chordId++;
        primaryNote.chordId = cid;
        notes.push(primaryNote);
        notes.push({
          id: noteId++,
          time: eventTime,
          lane: secondLane,
          duration: 0,
          strength: Math.min(1, secondary.strength),
          band: secondary.source === 'kick' ? 0 : secondary.source === 'snare' ? 2 : secondary.source === 'guitar' ? 3 : 4,
          source: secondary.source,
          chordId: cid,
        });
      } else {
        notes.push(primaryNote);
      }
    } else {
      notes.push(primaryNote);
    }

    prevLane = lane;
    lastAddedTime = eventTime;
  }

  notes.sort((a, b) => a.time - b.time || a.lane - b.lane);

  // Instrument-accurate Long Hold Note Detection:
  // Guitar riffs & vocal phrases sustain cleanly on their harmonic envelopes!
  // Short drum hits (kick/snare) stay crisp taps so rhythm never feels muddy.
  if (holdCfg.enabled && notes.length > 0) {
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      // Drums only trigger holds on 'high' when an actual sustained guitar chord rings underneath
      const isDrum = n.source === 'kick' || n.source === 'snare';
      if (isDrum && holdMode !== 'high') continue;

      const startFrame = Math.min(frameCount - 1, Math.max(0, Math.round((n.time - centerOffsetSec) / frameDt)));
      const energyArr =
        n.source === 'vocal'
          ? analysis.vocalEnergy
          : n.source === 'guitar'
          ? analysis.guitarEnergy
          : analysis.guitarEnergy; // high mode checks ringing guitar sustain under strong beat

      const refEnergy = energyArr[startFrame];
      // Skip weak harmonic frames
      if (refEnergy < (isDrum ? 0.42 : 0.22)) continue;

      let nextSameLane = duration - 0.35;
      let nextAny = duration - 0.35;
      for (let j = i + 1; j < notes.length; j++) {
        if (notes[j].time > n.time + 0.025) {
          if (notes[j].time < nextAny) nextAny = notes[j].time;
          if (notes[j].lane === n.lane) {
            nextSameLane = notes[j].time;
            break;
          }
        }
      }

      const maxAllowedByLane = nextSameLane - n.time - Math.max(0.14, beatPeriod * 0.24);
      const maxAllowed =
        difficulty === 'easy'
          ? Math.min(maxAllowedByLane, nextAny - n.time - 0.14)
          : maxAllowedByLane;

      if (maxAllowed < holdCfg.minDuration) continue;

      const maxCheckFrames = Math.min(
        frameCount - 1 - startFrame,
        Math.floor(Math.min(maxAllowed, holdCfg.maxDuration) / frameDt)
      );

      // Vocals naturally hold slightly softer than picked guitar chords
      const ratio = n.source === 'vocal' ? Math.max(0.24, holdCfg.sustainRatio - holdCfg.vocalBonus) : holdCfg.sustainRatio;
      const threshold = Math.max(0.16, refEnergy * ratio);
      const attackSkip = Math.min(maxCheckFrames, Math.round(0.065 / frameDt));
      const maxGrace = Math.round(0.085 / frameDt);

      let sustainFrames = 0;
      let grace = 0;
      for (let k = attackSkip; k <= maxCheckFrames; k++) {
        const f = startFrame + k;
        if (energyArr[f] >= threshold && analysis.rms[f] >= 0.11) {
          sustainFrames = k;
          grace = 0;
        } else {
          grace++;
          if (grace > maxGrace) break;
        }
      }

      const dur = Math.min(sustainFrames * frameDt, maxAllowed, holdCfg.maxDuration);
      if (dur >= holdCfg.minDuration) {
        n.duration = dur;
        if (n.chordId !== undefined) {
          for (let j = i + 1; j < notes.length; j++) {
            if (notes[j].chordId === n.chordId && notes[j].time === n.time) {
              // Keep chord partner hold length only if it's harmonic too
              if (notes[j].source === 'guitar' || notes[j].source === 'vocal') {
                notes[j].duration = Math.min(dur, maxAllowedByLane);
              }
            }
          }
        }
      }
    }
  }

  let holdCount = 0;
  let drumCount = 0;
  let guitarCount = 0;
  let vocalCount = 0;
  const chordSet = new Set<number>();
  let peakDensity = 0;
  let winStart = 0;

  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    if (n.duration > 0) holdCount++;
    if (n.chordId !== undefined) chordSet.add(n.chordId);
    if (n.source === 'kick' || n.source === 'snare') drumCount++;
    else if (n.source === 'guitar') guitarCount++;
    else vocalCount++;
    while (n.time - notes[winStart].time > 1.0) winStart++;
    const d = i - winStart + 1;
    if (d > peakDensity) peakDensity = d;
  }

  const avgDensity = duration > 0 ? notes.length / duration : 0;

  return {
    bpm,
    beatOffset,
    beats,
    measures,
    notes,
    waveform,
    duration,
    holdCount,
    chordCount: chordSet.size,
    peakDensity,
    avgDensity,
    drumCount,
    guitarCount,
    vocalCount,
  };
}
