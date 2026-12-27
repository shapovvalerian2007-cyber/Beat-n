import { TrackItem } from '../types/game';

export const DEMO_TRACKS: TrackItem[] = [
  {
    id: 'demo-rock',
    title: 'Ночной Рифф',
    artist: 'FretBeat Studio',
    genre: 'Рок · 128 BPM',
    source: 'demo',
    demoId: 'rock',
    duration: 48,
    coverUrl: '/src/assets/images/cover_rock_1798381398122.jpg',
    accentColor: '#F59E0B',
  },
  {
    id: 'demo-synth',
    title: 'Импульс Сцены',
    artist: 'FretBeat Studio',
    genre: 'Синтвейв · 118 BPM',
    source: 'demo',
    demoId: 'synth',
    duration: 50,
    coverUrl: '/src/assets/images/cover_synth_1798381396877.jpg',
    accentColor: '#10B981',
  },
  {
    id: 'demo-groove',
    title: 'Виниловый Грув',
    artist: 'FretBeat Studio',
    genre: 'Фанк · 106 BPM',
    source: 'demo',
    demoId: 'groove',
    duration: 52,
    coverUrl: '/src/assets/images/cover_groove_1798381396907.jpg',
    accentColor: '#38BDF8',
  },
];

function createNoiseBuffer(ctx: BaseAudioContext, duration: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * duration);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return buf;
}

function scheduleKick(ctx: BaseAudioContext, dest: AudioNode, time: number, gainPeak = 0.72): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(145, time);
  osc.frequency.exponentialRampToValueAtTime(42, time + 0.14);

  gain.gain.setValueAtTime(gainPeak, time);
  gain.gain.exponentialRampToValueAtTime(0.001, time + 0.24);
  osc.connect(gain);
  gain.connect(dest);
  osc.start(time);
  osc.stop(time + 0.25);
}

function scheduleSnare(
  ctx: BaseAudioContext,
  dest: AudioNode,
  noise: AudioBuffer,
  time: number,
  gainPeak = 0.34
): void {
  const src = ctx.createBufferSource();
  src.buffer = noise;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(1850, time);
  filter.Q.setValueAtTime(0.9, time);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(gainPeak, time);
  gain.gain.exponentialRampToValueAtTime(0.001, time + 0.16);
  src.connect(filter);
  filter.connect(gain);
  gain.connect(dest);
  src.start(time);
  src.stop(time + 0.17);

  const body = ctx.createOscillator();
  const bg = ctx.createGain();
  body.type = 'triangle';
  body.frequency.setValueAtTime(210, time);
  body.frequency.exponentialRampToValueAtTime(110, time + 0.08);
  bg.gain.setValueAtTime(gainPeak * 0.65, time);
  bg.gain.exponentialRampToValueAtTime(0.001, time + 0.1);
  body.connect(bg);
  bg.connect(dest);
  body.start(time);
  body.stop(time + 0.11);
}

function scheduleHat(
  ctx: BaseAudioContext,
  dest: AudioNode,
  noise: AudioBuffer,
  time: number,
  open = false,
  gainPeak = 0.14
): void {
  const src = ctx.createBufferSource();
  src.buffer = noise;
  const filter = ctx.createBiquadFilter();
  filter.type = 'highpass';
  filter.frequency.setValueAtTime(7200, time);
  const gain = ctx.createGain();
  const dur = open ? 0.18 : 0.055;
  gain.gain.setValueAtTime(gainPeak, time);
  gain.gain.exponentialRampToValueAtTime(0.001, time + dur);
  src.connect(filter);
  filter.connect(gain);
  gain.connect(dest);
  src.start(time);
  src.stop(time + dur + 0.01);
}

function scheduleTone(
  ctx: BaseAudioContext,
  dest: AudioNode,
  time: number,
  dur: number,
  freq: number,
  type: OscillatorType,
  gainPeak: number,
  cutoff = 2400
): void {
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, time);

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(Math.min(8000, cutoff * 1.6), time);
  filter.frequency.exponentialRampToValueAtTime(Math.max(250, cutoff * 0.55), time + dur);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, time);
  gain.gain.linearRampToValueAtTime(gainPeak, time + 0.014);
  gain.gain.setValueAtTime(gainPeak * 0.78, time + Math.max(0.02, dur * 0.72));
  gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

  osc.connect(filter);
  filter.connect(gain);
  gain.connect(dest);
  osc.start(time);
  osc.stop(time + dur + 0.02);
}

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Renders one of the 3 built-in demo tracks offline into a real AudioBuffer.
 * Includes sustained melodies, punchy drums, bass, and dynamic sections so the
 * exact same beat/hold detection pipeline produces rich Guitar Hero-style charts.
 */
export async function renderDemoTrack(demoId: 'rock' | 'synth' | 'groove'): Promise<AudioBuffer> {
  const sampleRate = 44100;
  const duration = demoId === 'rock' ? 48 : demoId === 'synth' ? 50 : 52;
  const offline = new OfflineAudioContext(2, sampleRate * duration, sampleRate);
  const master = offline.createGain();
  master.gain.value = 0.78;

  const comp = offline.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.ratio.value = 4;
  master.connect(comp);
  comp.connect(offline.destination);

  const noise = createNoiseBuffer(offline, 0.25);

  if (demoId === 'rock') {
    const bpm = 128;
    const beat = 60 / bpm;
    const prog = [40, 40, 43, 45, 40, 40, 47, 45]; // E2, G2, A2, B2
    const startOffset = 0.45;
    const totalBeats = Math.floor((duration - 1.2) / beat);

    for (let b = 0; b < totalBeats; b++) {
      const t = startOffset + b * beat;
      const bar = Math.floor(b / 4);
      const step = b % 4;
      const root = prog[bar % prog.length];
      const chorus = bar >= 4 && bar % 8 >= 4;

      // Drums
      if (step === 0 || step === 2) scheduleKick(offline, master, t, chorus ? 0.8 : 0.65);
      if (step === 1 || step === 3) scheduleSnare(offline, master, noise, t, chorus ? 0.42 : 0.3);
      if (chorus && step === 2) scheduleKick(offline, master, t + beat * 0.5, 0.55);

      scheduleHat(offline, master, noise, t, false, 0.12);
      scheduleHat(offline, master, noise, t + beat * 0.5, step === 3 && chorus, 0.1);

      // Driving rock bass (8th notes)
      const bassMult = chorus ? 0.28 : 0.22;
      scheduleTone(offline, master, t, beat * 0.44, midiToHz(root - 12), 'sawtooth', bassMult, 520);
      scheduleTone(offline, master, t + beat * 0.5, beat * 0.4, midiToHz(root - 12), 'sawtooth', bassMult * 0.8, 460);

      // Power chord crunch on downbeats
      if (step === 0 || (chorus && step === 2)) {
        const chordDur = chorus ? beat * 1.4 : beat * 1.8;
        scheduleTone(offline, master, t, chordDur, midiToHz(root), 'sawtooth', 0.11, 1400);
        scheduleTone(offline, master, t, chordDur, midiToHz(root + 7), 'sawtooth', 0.1, 1600);
        scheduleTone(offline, master, t, chordDur, midiToHz(root + 12), 'square', 0.06, 1200);
      }

      // Lead guitar melody with long sustained notes
      if (step === 0) {
        const phraseStart = bar % 4;
        const phraseGroups: number[][][] = [
          [[0, 1.45, 64], [2, 0.45, 67], [2.5, 0.45, 69], [3, 0.9, 67]],
          [[0, 0.55, 64], [0.75, 0.45, 67], [1.5, 1.45, 71], [3, 0.8, 69]],
          [[0, 1.65, 67], [2, 0.5, 69], [2.5, 1.35, 71]],
          [[0, 0.85, 69], [1, 0.85, 67], [2, 1.8, 64]],
        ];
        for (const [bt, len, midi] of phraseGroups[phraseStart]) {
          const nt = t + bt * beat;
          if (nt < duration - 0.8) {
            const leadGain = chorus ? 0.17 : 0.13;
            scheduleTone(offline, master, nt, len * beat, midiToHz(midi + (chorus ? 12 : 0)), 'sawtooth', leadGain, 2600);
            scheduleTone(offline, master, nt, len * beat, midiToHz(midi + (chorus ? 12 : 0)) * 1.004, 'triangle', leadGain * 0.55, 2200);
          }
        }
      }
    }
  } else if (demoId === 'synth') {
    const bpm = 118;
    const beat = 60 / bpm;
    const roots = [45, 41, 48, 43]; // Am, F, C, G
    const startOffset = 0.45;
    const totalBeats = Math.floor((duration - 1.2) / beat);

    for (let b = 0; b < totalBeats; b++) {
      const t = startOffset + b * beat;
      const bar = Math.floor(b / 4);
      const step = b % 4;
      const root = roots[bar % roots.length];
      const lift = bar >= 4;

      // Four-on-the-floor kick
      scheduleKick(offline, master, t, 0.72);
      if (step === 1 || step === 3) scheduleSnare(offline, master, noise, t, lift ? 0.34 : 0.24);
      scheduleHat(offline, master, noise, t + beat * 0.5, lift && step === 3, 0.13);

      // Pulsing synth bass (16th-feel 8ths)
      scheduleTone(offline, master, t, beat * 0.42, midiToHz(root - 12), 'sawtooth', 0.24, 620);
      scheduleTone(offline, master, t + beat * 0.5, beat * 0.42, midiToHz(root), 'sawtooth', 0.18, 720);

      // Warm sustained pad chords
      if (step === 0) {
        const chordIntervals = bar % 4 === 0 ? [0, 3, 7] : [0, 4, 7];
        for (const intv of chordIntervals) {
          scheduleTone(offline, master, t, beat * 3.85, midiToHz(root + 12 + intv), 'triangle', 0.065, 1100);
        }

        // Expressive long-note synth lead
        const melodyBars: number[][][] = [
          [[0, 1.8, 72], [2, 0.9, 71], [3, 0.9, 69]],
          [[0, 2.2, 65], [2.5, 0.6, 69], [3.2, 0.7, 72]],
          [[0, 1.5, 76], [2, 1.8, 74]],
          [[0, 1.0, 71], [1.5, 1.0, 69], [3, 0.9, 67]],
        ];
        for (const [bt, len, midi] of melodyBars[bar % 4]) {
          const nt = t + bt * beat;
          if (nt < duration - 0.8) {
            scheduleTone(offline, master, nt, len * beat, midiToHz(midi), 'sawtooth', lift ? 0.14 : 0.11, 2400);
          }
        }
      }

      // Sparkling arpeggio during lift
      if (lift) {
        const arp = [0, 7, 12, 15];
        for (let k = 0; k < 2; k++) {
          const note = root + 12 + arp[(b * 2 + k) % arp.length];
          scheduleTone(offline, master, t + k * beat * 0.5, beat * 0.28, midiToHz(note), 'square', 0.055, 2900);
        }
      }
    }
  } else {
    // Funk groove 106 BPM
    const bpm = 106;
    const beat = 60 / bpm;
    const roots = [43, 43, 48, 45]; // G, G, C, A
    const startOffset = 0.45;
    const totalBeats = Math.floor((duration - 1.2) / beat);

    for (let b = 0; b < totalBeats; b++) {
      const t = startOffset + b * beat;
      const bar = Math.floor(b / 4);
      const step = b % 4;
      const root = roots[bar % roots.length];
      const full = bar >= 2;

      // Syncopated funk drums
      if (step === 0) scheduleKick(offline, master, t, 0.72);
      if (step === 2) {
        scheduleKick(offline, master, t + beat * 0.25, 0.55);
        scheduleKick(offline, master, t + beat * 0.75, 0.48);
      }
      if (step === 1 || step === 3) scheduleSnare(offline, master, noise, t, 0.34);
      scheduleHat(offline, master, noise, t, false, 0.11);
      scheduleHat(offline, master, noise, t + beat * 0.5, step === 1, 0.11);
      if (full) scheduleHat(offline, master, noise, t + beat * 0.75, false, 0.07);

      // Bouncy bassline
      if (step === 0) {
        scheduleTone(offline, master, t, beat * 0.65, midiToHz(root - 12), 'triangle', 0.34, 650);
        scheduleTone(offline, master, t + beat * 0.75, beat * 0.22, midiToHz(root - 5), 'triangle', 0.25, 700);
      } else if (step === 2) {
        scheduleTone(offline, master, t, beat * 0.55, midiToHz(root), 'triangle', 0.28, 720);
        scheduleTone(offline, master, t + beat * 0.5, beat * 0.35, midiToHz(root - 2), 'triangle', 0.25, 650);
      }

      // Warm electric piano stabs & held chords
      if (step === 0) {
        const chordBars: Array<Array<[number, number, number[]]>> = [
          [[0, 1.4, [62, 67, 70]], [2.5, 0.45, [62, 65, 69]]],
          [[0, 0.55, [62, 67, 70]], [1.5, 1.9, [65, 69, 72]]],
          [[0, 1.6, [64, 67, 72]], [2, 1.5, [62, 67, 71]]],
          [[0, 1.2, [64, 69, 72]], [2, 1.8, [62, 67, 70]]],
        ];
        for (const [bt, len, notesArr] of chordBars[bar % 4]) {
          const nt = t + bt * beat;
          if (nt < duration - 0.8) {
            for (const midi of notesArr) {
              scheduleTone(offline, master, nt, len * beat, midiToHz(midi), 'triangle', 0.095, 1850);
            }
          }
        }
      }
    }
  }

  return await offline.startRendering();
}
