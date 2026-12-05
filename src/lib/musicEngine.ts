import { RegressionResult } from '../types/reliability';

export type MusicTrackId =
  | 'beethoven_pastorale'
  | 'beethoven_symphony9'
  | 'beethoven_symphony7'
  | 'cleanroom_ambient'
  | 'precision_telemetry'
  | 'density_sonification'
  | 'custom_audio';

export interface MusicTrackMeta {
  id: MusicTrackId;
  title: string;
  subtitle: string;
  defaultBpm: number;
  genre: string;
}

export const BUILTIN_TRACKS: MusicTrackMeta[] = [
  {
    id: 'beethoven_pastorale',
    title: 'Beethoven — Symphonie n° 6 « Pastorale »',
    subtitle: 'Andante doux (Scène au ruisseau) • Cordes légères & flûte apaisante',
    defaultBpm: 62,
    genre: 'Classique Doux',
  },
  {
    id: 'beethoven_symphony9',
    title: 'Beethoven — Symphonie n° 9 (Adagio Doux)',
    subtitle: 'Thème de la Joie • Piano feutré, violoncelle & cordes symphoniques',
    defaultBpm: 66,
    genre: 'Symphonie',
  },
  {
    id: 'beethoven_symphony7',
    title: 'Beethoven — Symphonie n° 7 (Allegretto)',
    subtitle: '2e mouvement contemplatif • Quatuor à cordes & harmonie douce',
    defaultBpm: 64,
    genre: 'Chambre',
  },
  {
    id: 'cleanroom_ambient',
    title: 'Cleanroom Focus',
    subtitle: 'Nappes ambient Fmaj9 & arpèges cristallins',
    defaultBpm: 72,
    genre: 'Ambient',
  },
  {
    id: 'precision_telemetry',
    title: 'Precision Telemetry',
    subtitle: 'Groove lo-fi Rhodes doux & basse chaude',
    defaultBpm: 86,
    genre: 'Lo-Fi Chill',
  },
  {
    id: 'density_sonification',
    title: 'Density Curve Melody',
    subtitle: 'Mélodie générative guidée par la courbe f(t)',
    defaultBpm: 88,
    genre: 'Génératif',
  },
];

// Helper: MIDI note number -> frequency in Hz
function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// Scale degrees in C Lydian / Major Pentatonic across 2 octaves
const CURVE_SCALE_MIDI = [60, 62, 64, 67, 69, 71, 72, 74, 76, 79, 81, 83, 84];

export interface SonificationTelemetry {
  noteLabel: string;
  stepIndex: number;
  totalSteps: number;
  timeValue: number;
  densityValue: number;
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
function midiToName(midi: number): string {
  const octave = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES[midi % 12]}${octave}`;
}

export class ReliabilityMusicEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private dryGain: GainNode | null = null;
  private delayNode: DelayNode | null = null;
  private delayFeedback: GainNode | null = null;
  private delayFilter: BiquadFilterNode | null = null;
  private analyser: AnalyserNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Custom HTML audio element support
  private customAudioEl: HTMLAudioElement | null = null;
  private customSourceNode: MediaElementAudioSourceNode | null = null;
  private customObjectUrl: string | null = null;

  // Scheduler state
  private isPlaying = false;
  private trackId: MusicTrackId = 'beethoven_pastorale';
  private bpm = 62;
  private volume = 0.55;
  private muted = false;
  private step = 0;
  private nextNoteTime = 0;
  private timerId: number | null = null;
  private curveNotes: { midi: number; t: number; pdf: number }[] = [];
  private onTelemetry?: (info: SonificationTelemetry | null) => void;

  public setTelemetryCallback(cb?: (info: SonificationTelemetry | null) => void) {
    this.onTelemetry = cb;
  }

  public updateCurveData(result: RegressionResult | null) {
    if (!result || !result.curvePoints || result.curvePoints.length === 0) {
      this.curveNotes = [
        { midi: 60, t: 0, pdf: 0 },
        { midi: 64, t: 1, pdf: 0 },
        { midi: 67, t: 2, pdf: 0 },
        { midi: 71, t: 3, pdf: 0 },
      ];
      return;
    }

    const pts = result.curvePoints;
    const sampleCount = 32;
    const maxPdf = Math.max(...pts.map((p) => Math.max(0, p.pdf)), 1e-12);
    const minPdf = Math.min(...pts.map((p) => Math.max(0, p.pdf)));
    const span = Math.max(maxPdf - minPdf, 1e-12);

    const sampled: { midi: number; t: number; pdf: number }[] = [];
    for (let i = 0; i < sampleCount; i++) {
      const idx = Math.min(pts.length - 1, Math.floor((i / (sampleCount - 1)) * (pts.length - 1)));
      const p = pts[idx];
      const norm = Math.min(1, Math.max(0, (Math.max(0, p.pdf) - minPdf) / span));
      const scaleIdx = Math.round(norm * (CURVE_SCALE_MIDI.length - 1));
      sampled.push({
        midi: CURVE_SCALE_MIDI[scaleIdx],
        t: p.t,
        pdf: p.pdf,
      });
    }
    this.curveNotes = sampled;
  }

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.value = -18;
      compressor.knee.value = 20;
      compressor.ratio.value = 3.5;
      compressor.attack.value = 0.015;
      compressor.release.value = 0.3;

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 64;
      this.analyser.smoothingTimeConstant = 0.84;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : this.volume;

      this.dryGain = this.ctx.createGain();
      this.dryGain.gain.value = 0.84;

      // Concert-hall ambient tail
      this.delayNode = this.ctx.createDelay(1.0);
      this.delayNode.delayTime.value = 0.42;
      this.delayFeedback = this.ctx.createGain();
      this.delayFeedback.gain.value = 0.36;
      this.delayFilter = this.ctx.createBiquadFilter();
      this.delayFilter.type = 'lowpass';
      this.delayFilter.frequency.value = 1400;

      const delayReturn = this.ctx.createGain();
      delayReturn.gain.value = 0.34;

      this.dryGain.connect(this.masterGain);
      this.dryGain.connect(this.delayNode);
      this.delayNode.connect(this.delayFilter);
      this.delayFilter.connect(this.delayFeedback);
      this.delayFeedback.connect(this.delayNode);
      this.delayFilter.connect(delayReturn);
      delayReturn.connect(this.masterGain);

      this.masterGain.connect(compressor);
      compressor.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);

      const bufSize = this.ctx.sampleRate * 0.5;
      this.noiseBuffer = this.ctx.createBuffer(1, bufSize, this.ctx.sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < bufSize; i++) {
        data[i] = Math.random() * 2 - 1;
      }
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public setTrack(trackId: MusicTrackId) {
    const wasPlaying = this.isPlaying;
    if (wasPlaying) {
      this.pause();
    }
    this.trackId = trackId;
    const meta = BUILTIN_TRACKS.find((t) => t.id === trackId);
    if (meta) {
      this.bpm = meta.defaultBpm;
    }
    this.step = 0;
    if (trackId !== 'density_sonification') {
      this.onTelemetry?.(null);
    }
    if (wasPlaying) {
      this.play();
    }
  }

  public setBpm(bpm: number) {
    this.bpm = Math.max(50, Math.min(130, bpm));
  }

  public setVolume(vol: number) {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        this.muted ? 0 : this.volume,
        this.ctx.currentTime,
        0.03
      );
    }
  }

  public setMuted(muted: boolean) {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        this.muted ? 0 : this.volume,
        this.ctx.currentTime,
        0.03
      );
    }
  }

  public loadCustomFile(file: File): string {
    const ctx = this.ensureContext();
    if (this.customObjectUrl) {
      URL.revokeObjectURL(this.customObjectUrl);
    }
    this.customObjectUrl = URL.createObjectURL(file);

    if (!this.customAudioEl) {
      this.customAudioEl = new Audio();
      this.customAudioEl.loop = true;
      this.customAudioEl.crossOrigin = 'anonymous';
    }
    this.customAudioEl.src = this.customObjectUrl;

    if (!this.customSourceNode && this.masterGain) {
      this.customSourceNode = ctx.createMediaElementSource(this.customAudioEl);
      this.customSourceNode.connect(this.masterGain);
    }
    return file.name;
  }

  public getCustomAudioElement(): HTMLAudioElement | null {
    return this.customAudioEl;
  }

  public play() {
    const ctx = this.ensureContext();
    if (this.isPlaying) return;
    this.isPlaying = true;

    if (this.trackId === 'custom_audio') {
      if (this.customAudioEl) {
        void this.customAudioEl.play();
      }
      return;
    }

    if (this.customAudioEl && !this.customAudioEl.paused) {
      this.customAudioEl.pause();
    }

    this.nextNoteTime = ctx.currentTime + 0.05;
    this.timerId = window.setInterval(() => this.scheduler(), 25);
  }

  public pause() {
    this.isPlaying = false;
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    if (this.customAudioEl && !this.customAudioEl.paused) {
      this.customAudioEl.pause();
    }
  }

  public getFrequencyBars(barCount = 20): number[] {
    if (!this.analyser || !this.isPlaying) {
      return Array.from({ length: barCount }, () => 0.08);
    }
    const bufferLength = this.analyser.frequencyBinCount;
    const dataArray = new Uint8Array(bufferLength);
    this.analyser.getByteFrequencyData(dataArray);

    const result: number[] = [];
    for (let i = 0; i < barCount; i++) {
      const binIdx = Math.min(bufferLength - 1, Math.floor((i / barCount) * (bufferLength * 0.75)));
      const normalized = dataArray[binIdx] / 255;
      result.push(Math.max(0.08, normalized));
    }
    return result;
  }

  private scheduler() {
    if (!this.ctx || !this.isPlaying) return;
    const lookahead = 0.12;
    const eighth = 60 / this.bpm / 2;

    while (this.nextNoteTime < this.ctx.currentTime + lookahead) {
      this.scheduleStep(this.step, this.nextNoteTime);
      this.nextNoteTime += eighth;
      this.step = (this.step + 1) % 64;
    }
  }

  private scheduleStep(step: number, time: number) {
    if (!this.ctx || !this.dryGain) return;

    if (this.trackId === 'beethoven_pastorale') {
      this.playPastoraleStep(step, time);
    } else if (this.trackId === 'beethoven_symphony9') {
      this.playSymphony9Step(step, time);
    } else if (this.trackId === 'beethoven_symphony7') {
      this.playSymphony7Step(step, time);
    } else if (this.trackId === 'cleanroom_ambient') {
      this.playCleanroomStep(step, time);
    } else if (this.trackId === 'precision_telemetry') {
      this.playPrecisionTelemetryStep(step, time);
    } else if (this.trackId === 'density_sonification') {
      this.playDensitySonificationStep(step, time);
    }
  }

  // --- Beethoven Symphony No. 6 "Pastorale" (Gentle Andante in F Major) ---
  private playPastoraleStep(step: number, time: number) {
    const beatDur = 60 / this.bpm;
    // Gentle 8-bar progression in F Major: F - C7 - F - Bb - F - Gm7 - C7 - F
    const chords = [
      [53, 57, 60, 65], // F
      [52, 55, 58, 64], // C7/E
      [53, 57, 60, 65], // F
      [50, 58, 62, 65], // Bb/D
      [53, 57, 60, 65], // F
      [55, 58, 62, 65], // Gm7
      [48, 55, 58, 64], // C7
      [53, 57, 60, 65], // F
    ];
    const celloRoots = [41, 40, 41, 46, 41, 43, 36, 41];

    const bar = Math.floor(step / 8) % 8;
    const sub = step % 8;
    const chord = chords[bar];

    // Murmuring brook string-pizzicato / felt accompaniment (8th notes)
    const pattern = [0, 1, 2, 1, 3, 2, 1, 2];
    const accMidi = chord[pattern[sub]];
    this.triggerFeltPiano(midiToFreq(accMidi), time, beatDur * 1.15, 0.065);

    // Warm sustained cello & viola pad on each bar
    if (sub === 0) {
      this.triggerStrings(midiToFreq(celloRoots[bar]), time, beatDur * 3.8, 0.095);
      this.triggerStrings(midiToFreq(chord[1]), time, beatDur * 3.6, 0.055);
      this.triggerStrings(midiToFreq(chord[2]), time, beatDur * 3.6, 0.045);
    }

    // Singing lyrical woodwind / violin melody (64-step 8-bar cantabile phrase)
    const melody: (number | null)[] = [
      // Bar 0 (F)
      69, null, 70, 72, null, 69, 65, null,
      // Bar 1 (C7)
      67, null, 69, 70, null, 67, 64, null,
      // Bar 2 (F)
      69, null, 72, 74, null, 72, 69, null,
      // Bar 3 (Bb)
      70, null, 74, 77, null, 74, 70, null,
      // Bar 4 (F)
      72, null, 69, 70, 69, 67, 65, null,
      // Bar 5 (Gm7)
      67, null, 70, 74, null, 72, 70, null,
      // Bar 6 (C7)
      69, 67, 65, 67, null, 64, 67, null,
      // Bar 7 (F)
      65, null, null, null, 69, null, null, null,
    ];

    const mel = melody[step % 64];
    if (mel !== null) {
      this.triggerWoodwind(midiToFreq(mel), time, beatDur * 1.35, 0.095);
    }
  }

  // --- Beethoven Symphony No. 9 (Gentle Adagio Ode to Joy Arrangement) ---
  private playSymphony9Step(step: number, time: number) {
    const beatDur = 60 / this.bpm;
    // 16-beat (4-bar in 4/4 -> 64 8th-notes = 8 bars) serene C Major choral strings harmony
    const chords = [
      [48, 55, 60, 64], // C
      [55, 59, 62, 67], // G
      [48, 55, 60, 64], // C
      [55, 59, 62, 67], // G -> C
      [48, 55, 60, 64], // C
      [53, 57, 60, 65], // F
      [50, 57, 60, 65], // Dm7
      [55, 59, 62, 67], // G7 -> C
    ];
    const bass = [36, 43, 36, 43, 36, 41, 38, 43];
    const bar = Math.floor(step / 8) % 8;
    const sub = step % 8;
    const chord = chords[bar];

    // Warm legato string ensemble per half-bar
    if (sub === 0 || sub === 4) {
      this.triggerStrings(midiToFreq(bass[bar]), time, beatDur * 2.1, 0.09);
      chord.slice(1).forEach((m) => this.triggerStrings(midiToFreq(m), time, beatDur * 2.0, 0.05));
    }

    // Soft felt-piano broken accompaniment
    if (sub % 2 === 0) {
      const note = chord[(sub / 2) % chord.length];
      this.triggerFeltPiano(midiToFreq(note), time, beatDur * 1.2, 0.055);
    }

    // Ode to Joy gentle melody (in C Major, 8 bars = 64 eighth notes)
    const melody: (number | null)[] = [
      // E E F G
      76, null, 76, null, 77, null, 79, null,
      // G F E D
      79, null, 77, null, 76, null, 74, null,
      // C C D E
      72, null, 72, null, 74, null, 76, null,
      // E. D D-
      76, null, null, 74, 74, null, null, null,
      // E E F G
      76, null, 76, null, 77, null, 79, null,
      // G F E D
      79, null, 77, null, 76, null, 74, null,
      // C C D E
      72, null, 72, null, 74, null, 76, null,
      // D. C C-
      74, null, null, 72, 72, null, null, null,
    ];

    const mel = melody[step % 64];
    if (mel !== null) {
      // Soft blended felt piano + flute voice
      this.triggerFeltPiano(midiToFreq(mel), time, beatDur * 1.5, 0.085);
      this.triggerWoodwind(midiToFreq(mel), time, beatDur * 1.3, 0.065);
    }
  }

  // --- Beethoven Symphony No. 7 (2nd Mvt Allegretto — Soft String Quartet) ---
  private playSymphony7Step(step: number, time: number) {
    const beatDur = 60 / this.bpm;
    // Iconic rhythmic motif in A minor: quarter, eighth-eighth, quarter, quarter (in 8th steps: 0, 2, 3, 4, 6)
    const chords = [
      [45, 52, 57, 60], // Am
      [45, 52, 57, 60], // Am
      [40, 52, 56, 59], // E7
      [45, 52, 57, 60], // Am
      [48, 55, 60, 64], // C
      [43, 55, 59, 62], // G
      [41, 53, 57, 60], // F
      [40, 52, 56, 59], // E
    ];
    const bar = Math.floor(step / 8) % 8;
    const sub = step % 8;
    const chord = chords[bar];

    // Gentle string chordal pulse on Beethoven's Allegretto rhythm
    if (sub === 0 || sub === 2 || sub === 3 || sub === 4 || sub === 6) {
      const accent = sub === 0 ? 0.065 : 0.045;
      chord.forEach((m) => this.triggerStrings(midiToFreq(m), time, beatDur * 0.85, accent));
    }

    // Soaring lyrical upper melody
    const melody: (number | null)[] = [
      // E - E E - E - E
      64, null, 64, 64, 64, null, 64, null,
      // F - E D - C -
      65, null, 64, null, 62, null, 60, null,
      // B - B B - B - B
      59, null, 59, 59, 59, null, 59, null,
      // C - B A - - -
      60, null, 59, null, 57, null, null, null,
      // G - G G - G - G
      67, null, 67, 67, 67, null, 67, null,
      // A - G F - E -
      69, null, 67, null, 65, null, 64, null,
      // F - E D - C -
      65, null, 64, null, 62, null, 60, null,
      // B - - - E - - -
      59, null, null, null, 64, null, null, null,
    ];
    const mel = melody[step % 64];
    if (mel !== null) {
      this.triggerWoodwind(midiToFreq(mel + 12), time, beatDur * 0.95, 0.075);
    }
  }

  // --- Cleanroom Focus (Fmaj9 -> Em7 -> Dm9 -> Cmaj9) ---
  private playCleanroomStep(step: number, time: number) {
    const chords = [
      [53, 60, 64, 67, 69],
      [52, 59, 62, 67, 71],
      [50, 57, 60, 64, 69],
      [48, 55, 59, 64, 67],
    ];
    const chordIdx = Math.floor(step / 16) % 4;
    const chord = chords[chordIdx];

    if (step % 16 === 0) {
      chord.forEach((m) => this.triggerStrings(midiToFreq(m), time, 3.2, 0.06));
    }

    if (step % 2 === 0) {
      const arpPattern = [1, 3, 2, 4, 3, 1, 4, 2];
      const note = chord[arpPattern[(step / 2) % arpPattern.length]];
      this.triggerFeltPiano(midiToFreq(note + 12), time, 1.1, 0.08);
    }
  }

  // --- Precision Telemetry (Lo-fi chill Rhodes groove) ---
  private playPrecisionTelemetryStep(step: number, time: number) {
    const chords = [
      [57, 60, 64, 67, 71],
      [53, 57, 60, 64, 69],
      [48, 55, 59, 62, 64],
      [55, 59, 62, 65, 69],
    ];
    const bassNotes = [45, 41, 36, 43];
    const chordIdx = Math.floor(step / 16) % 4;
    const chord = chords[chordIdx];
    const sub = step % 16;

    if (sub === 0 || sub === 6) {
      chord.slice(1).forEach((m) => this.triggerRhodes(midiToFreq(m), time, 0.9, 0.085));
    }
    if (sub === 0 || sub === 10) {
      this.triggerSubBass(midiToFreq(bassNotes[chordIdx]), time, 0.7, 0.22);
      this.triggerSoftKick(time, 0.18);
    }
    if (sub === 4 || sub === 12) {
      this.triggerSoftBrush(time, 0.055);
    }
  }

  // --- Density Curve Sonification ---
  private playDensitySonificationStep(step: number, time: number) {
    const chords = [
      [48, 55, 59, 64],
      [53, 57, 60, 64],
      [57, 60, 64, 67],
      [55, 59, 62, 67],
    ];
    const bar = Math.floor(step / 16) % 4;
    if (step % 16 === 0) {
      chords[bar].forEach((m) => this.triggerStrings(midiToFreq(m), time, 3.0, 0.065));
    }

    if (step % 2 === 0 && this.curveNotes.length > 0) {
      const idx = Math.floor(step / 2) % this.curveNotes.length;
      const point = this.curveNotes[idx];
      this.triggerFeltPiano(midiToFreq(point.midi), time, 0.95, 0.11);

      const delayMs = Math.max(0, (time - (this.ctx?.currentTime ?? 0)) * 1000);
      window.setTimeout(() => {
        if (this.isPlaying && this.trackId === 'density_sonification') {
          this.onTelemetry?.({
            noteLabel: midiToName(point.midi),
            stepIndex: idx + 1,
            totalSteps: this.curveNotes.length,
            timeValue: point.t,
            densityValue: point.pdf,
          });
        }
      }, delayMs);
    }
  }

  // --- Orchestral & Acoustic Instrument Voices ---

  // Warm orchestral strings with gentle LFO vibrato & soft low-pass bow envelope
  private triggerStrings(freq: number, time: number, duration: number, peakGain: number) {
    if (!this.ctx || !this.dryGain) return;
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc2.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, time);
    osc2.frequency.setValueAtTime(freq * 1.0025, time);

    // Subtle vibrato LFO
    const lfo = this.ctx.createOscillator();
    const lfoGain = this.ctx.createGain();
    lfo.frequency.value = 4.6;
    lfoGain.gain.value = freq * 0.003;
    lfo.connect(lfoGain);
    lfoGain.connect(osc1.frequency);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(620, time);
    filter.frequency.linearRampToValueAtTime(1050, time + duration * 0.4);
    filter.frequency.linearRampToValueAtTime(520, time + duration);

    const env = this.ctx.createGain();
    const attack = Math.min(0.32, duration * 0.35);
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(peakGain, time + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, time + duration);

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(env);
    env.connect(this.dryGain);

    lfo.start(time);
    osc1.start(time);
    osc2.start(time);
    lfo.stop(time + duration + 0.05);
    osc1.stop(time + duration + 0.05);
    osc2.stop(time + duration + 0.05);
  }

  // Cantabile flute / soft clarinet voice for expressive Beethoven melodies
  private triggerWoodwind(freq: number, time: number, duration: number, peakGain: number) {
    if (!this.ctx || !this.dryGain) return;
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    osc1.type = 'sine';
    osc2.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, time);
    osc2.frequency.setValueAtTime(freq * 2, time); // subtle airy 2nd harmonic

    const lfo = this.ctx.createOscillator();
    const lfoGain = this.ctx.createGain();
    lfo.frequency.value = 5.1;
    lfoGain.gain.value = freq * 0.004;
    lfo.connect(lfoGain);
    lfoGain.connect(osc1.frequency);

    const h2Gain = this.ctx.createGain();
    h2Gain.gain.value = 0.14;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1450;

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(peakGain, time + 0.11);
    env.gain.setValueAtTime(peakGain * 0.85, time + duration * 0.72);
    env.gain.exponentialRampToValueAtTime(0.0001, time + duration);

    osc1.connect(filter);
    osc2.connect(h2Gain);
    h2Gain.connect(filter);
    filter.connect(env);
    env.connect(this.dryGain);

    lfo.start(time);
    osc1.start(time);
    osc2.start(time);
    lfo.stop(time + duration + 0.05);
    osc1.stop(time + duration + 0.05);
    osc2.stop(time + duration + 0.05);
  }

  // Soft Romantic felt-piano / harp-like voice
  private triggerFeltPiano(freq: number, time: number, duration: number, peakGain: number) {
    if (!this.ctx || !this.dryGain) return;
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    osc1.type = 'triangle';
    osc2.type = 'sine';
    osc1.frequency.setValueAtTime(freq, time);
    osc2.frequency.setValueAtTime(freq, time);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1150, time);
    filter.frequency.exponentialRampToValueAtTime(420, time + duration);

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(peakGain, time + 0.022);
    env.gain.exponentialRampToValueAtTime(0.0001, time + duration);

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(env);
    env.connect(this.dryGain);

    osc1.start(time);
    osc2.start(time);
    osc1.stop(time + duration + 0.05);
    osc2.stop(time + duration + 0.05);
  }

  private triggerRhodes(freq: number, time: number, duration: number, peakGain: number) {
    if (!this.ctx || !this.dryGain) return;
    const carrier = this.ctx.createOscillator();
    const mod = this.ctx.createOscillator();
    const modGain = this.ctx.createGain();

    carrier.type = 'sine';
    carrier.frequency.setValueAtTime(freq, time);
    mod.type = 'sine';
    mod.frequency.setValueAtTime(freq * 2, time);
    modGain.gain.setValueAtTime(freq * 0.55, time);
    modGain.gain.exponentialRampToValueAtTime(1, time + 0.16);

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(peakGain, time + 0.015);
    env.gain.exponentialRampToValueAtTime(0.0001, time + duration);

    mod.connect(modGain);
    modGain.connect(carrier.frequency);
    carrier.connect(env);
    env.connect(this.dryGain);

    carrier.start(time);
    mod.start(time);
    carrier.stop(time + duration + 0.05);
    mod.stop(time + duration + 0.05);
  }

  private triggerSubBass(freq: number, time: number, duration: number, peakGain: number) {
    if (!this.ctx || !this.dryGain) return;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, time);

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(peakGain, time + 0.02);
    env.gain.exponentialRampToValueAtTime(0.0001, time + duration);

    osc.connect(env);
    env.connect(this.dryGain);
    osc.start(time);
    osc.stop(time + duration + 0.04);
  }

  private triggerSoftKick(time: number, peakGain: number) {
    if (!this.ctx || !this.dryGain) return;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(110, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.14);

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(peakGain, time);
    env.gain.exponentialRampToValueAtTime(0.0001, time + 0.18);

    osc.connect(env);
    env.connect(this.dryGain);
    osc.start(time);
    osc.stop(time + 0.2);
  }

  private triggerSoftBrush(time: number, peakGain: number) {
    if (!this.ctx || !this.dryGain || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1700;
    filter.Q.value = 1.2;

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(peakGain, time);
    env.gain.exponentialRampToValueAtTime(0.0001, time + 0.11);

    src.connect(filter);
    filter.connect(env);
    env.connect(this.dryGain);
    src.start(time);
    src.stop(time + 0.12);
  }

  public destroy() {
    this.pause();
    if (this.customObjectUrl) {
      URL.revokeObjectURL(this.customObjectUrl);
      this.customObjectUrl = null;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
