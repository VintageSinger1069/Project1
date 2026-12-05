import React, { useState, useEffect, useRef } from 'react';
import { RegressionResult, ComponentFailureUnit } from '../types/reliability';
import {
  ReliabilityMusicEngine,
  BUILTIN_TRACKS,
  MusicTrackId,
  SonificationTelemetry,
} from '../lib/musicEngine';
import {
  Music,
  Play,
  Pause,
  Volume2,
  VolumeX,
  SkipForward,
  SkipBack,
  Upload,
  Sliders,
  X,
  Sparkles,
  Waves,
} from 'lucide-react';

interface MusicPlayerProps {
  regressionResult: RegressionResult | null;
  unit: ComponentFailureUnit;
}

export const MusicPlayer: React.FC<MusicPlayerProps> = ({ regressionResult, unit }) => {
  const engineRef = useRef<ReliabilityMusicEngine | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const [isOpen, setIsOpen] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [activeTrackId, setActiveTrackId] = useState<MusicTrackId>('beethoven_pastorale');
  const [bpm, setBpm] = useState<number>(62);
  const [volume, setVolume] = useState<number>(55);
  const [muted, setMuted] = useState<boolean>(false);
  const [customFileName, setCustomFileName] = useState<string | null>(null);
  const [bars, setBars] = useState<number[]>(() => Array.from({ length: 20 }, () => 0.1));
  const [curveNote, setCurveNote] = useState<SonificationTelemetry | null>(null);

  // Initialize engine once
  useEffect(() => {
    const engine = new ReliabilityMusicEngine();
    engine.setTelemetryCallback((info) => setCurveNote(info));
    engineRef.current = engine;

    return () => {
      engine.destroy();
      engineRef.current = null;
    };
  }, []);

  // Keep density curve updated for Curve Melody mode
  useEffect(() => {
    engineRef.current?.updateCurveData(regressionResult);
  }, [regressionResult]);

  // Animate spectrum visualizer while playing
  useEffect(() => {
    if (!isPlaying) {
      setBars(Array.from({ length: 20 }, () => 0.1));
      return;
    }

    let rafId = 0;
    const tick = () => {
      if (engineRef.current) {
        setBars(engineRef.current.getFrequencyBars(20));
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying]);

  // Close popover on outside click
  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen]);

  const togglePlay = () => {
    const engine = engineRef.current;
    if (!engine) return;
    if (isPlaying) {
      engine.pause();
      setIsPlaying(false);
    } else {
      engine.play();
      setIsPlaying(true);
    }
  };

  const handleSelectTrack = (id: MusicTrackId) => {
    const engine = engineRef.current;
    if (!engine) return;
    setActiveTrackId(id);
    engine.setTrack(id);
    const meta = BUILTIN_TRACKS.find((t) => t.id === id);
    if (meta) {
      setBpm(meta.defaultBpm);
    }
    if (!isPlaying) {
      engine.play();
      setIsPlaying(true);
    }
  };

  const cycleTrack = (direction: 1 | -1) => {
    const list: MusicTrackId[] = customFileName
      ? [...BUILTIN_TRACKS.map((t) => t.id), 'custom_audio']
      : BUILTIN_TRACKS.map((t) => t.id);
    const idx = list.indexOf(activeTrackId);
    const nextIdx = (idx + direction + list.length) % list.length;
    handleSelectTrack(list[nextIdx]);
  };

  const handleVolumeChange = (val: number) => {
    setVolume(val);
    setMuted(val === 0);
    engineRef.current?.setMuted(val === 0);
    engineRef.current?.setVolume(val / 100);
  };

  const handleToggleMute = () => {
    const nextMuted = !muted;
    setMuted(nextMuted);
    engineRef.current?.setMuted(nextMuted);
  };

  const handleBpmChange = (val: number) => {
    setBpm(val);
    engineRef.current?.setBpm(val);
  };

  const handleUploadTrack = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !engineRef.current) return;
    const name = engineRef.current.loadCustomFile(file);
    setCustomFileName(name);
    setActiveTrackId('custom_audio');
    engineRef.current.setTrack('custom_audio');
    engineRef.current.play();
    setIsPlaying(true);
    e.target.value = '';
  };

  const activeTrackTitle =
    activeTrackId === 'custom_audio'
      ? customFileName || 'Custom Audio'
      : BUILTIN_TRACKS.find((t) => t.id === activeTrackId)?.title || 'Music';

  return (
    <div className="relative no-print" ref={popoverRef}>
      {/* Compact Header Music Bar */}
      <div className="flex items-center bg-slate-100 border border-slate-200 rounded-lg p-0.5 shadow-2xs">
        <button
          onClick={togglePlay}
          className={`flex items-center justify-center w-7 h-7 rounded-md transition ${
            isPlaying
              ? 'bg-indigo-600 text-white shadow-xs hover:bg-indigo-700'
              : 'bg-white text-slate-700 hover:bg-slate-50 border border-slate-200/80'
          }`}
          title={isPlaying ? 'Pause Music' : 'Play Focus Music'}
          aria-label={isPlaying ? 'Pause Music' : 'Play Focus Music'}
        >
          {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
        </button>

        <button
          onClick={() => setIsOpen((prev) => !prev)}
          className="flex items-center space-x-2 px-2.5 py-1 text-xs font-medium text-slate-700 hover:text-slate-950 transition"
          title="Open Music Studio & Track Selector"
        >
          {isPlaying ? (
            <div className="flex items-end space-x-0.5 h-3.5 w-4 justify-center" aria-hidden="true">
              {[2, 6, 10, 14].map((barIdx, i) => (
                <span
                  key={i}
                  className="w-0.5 bg-indigo-600 rounded-full transition-all duration-75"
                  style={{ height: `${Math.max(25, Math.round(bars[barIdx] * 100))}%` }}
                />
              ))}
            </div>
          ) : (
            <Music className="w-3.5 h-3.5 text-indigo-600" />
          )}
          <span className="max-w-[115px] truncate font-semibold">{activeTrackTitle}</span>
        </button>

        <button
          onClick={handleToggleMute}
          className="p-1.5 text-slate-500 hover:text-slate-800 rounded-md transition"
          title={muted ? 'Unmute' : 'Mute'}
          aria-label={muted ? 'Unmute' : 'Mute'}
        >
          {muted || volume === 0 ? (
            <VolumeX className="w-3.5 h-3.5 text-slate-400" />
          ) : (
            <Volume2 className="w-3.5 h-3.5" />
          )}
        </button>
      </div>

      {/* Expandable Music Studio Popover */}
      {isOpen && (
        <div className="absolute right-0 mt-2 w-[360px] sm:w-[390px] bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden z-50">
          {/* Studio Header */}
          <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between">
            <div className="flex items-center space-x-2.5">
              <div className="w-8 h-8 rounded-lg bg-indigo-500 flex items-center justify-center shadow-xs">
                <Waves className="w-4 h-4 text-white" />
              </div>
              <div>
                <h4 className="text-xs font-bold tracking-wide uppercase text-white">
                  Workbench Music Studio
                </h4>
                <p className="text-[11px] text-slate-400">
                  Focus Soundscapes &amp; Curve Sonification
                </p>
              </div>
            </div>
            <button
              onClick={() => setIsOpen(false)}
              className="p-1 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Live Spectrum Visualizer + Transport */}
          <div className="p-4 bg-slate-950 text-white space-y-3">
            {/* Equalizer Bars */}
            <div className="h-14 flex items-end justify-between gap-1 px-1">
              {bars.map((val, idx) => (
                <div
                  key={idx}
                  className={`flex-1 rounded-t-sm transition-all duration-75 ${
                    isPlaying
                      ? 'bg-gradient-to-t from-indigo-600 via-blue-500 to-cyan-300'
                      : 'bg-slate-800'
                  }`}
                  style={{ height: `${Math.max(10, Math.round(val * 100))}%` }}
                />
              ))}
            </div>

            {/* Active Track Readout */}
            <div className="flex items-center justify-between text-xs">
              <div className="min-w-0 pr-2">
                <div className="font-bold text-white truncate">{activeTrackTitle}</div>
                <div className="text-[11px] text-slate-400 truncate">
                  {activeTrackId === 'custom_audio'
                    ? 'Local audio file playback (looping)'
                    : BUILTIN_TRACKS.find((t) => t.id === activeTrackId)?.subtitle}
                </div>
              </div>
              {activeTrackId === 'density_sonification' && curveNote && isPlaying && (
                <div className="shrink-0 text-right font-mono text-[10px] bg-indigo-950/90 border border-indigo-700/60 px-2 py-1 rounded-md">
                  <span className="text-indigo-300 font-bold">{curveNote.noteLabel}</span>
                  <span className="text-slate-400 block">
                    t={Math.round(curveNote.timeValue)} {unit}
                  </span>
                </div>
              )}
            </div>

            {/* Transport Controls */}
            <div className="flex items-center justify-between pt-1">
              <div className="flex items-center space-x-2">
                <button
                  onClick={() => cycleTrack(-1)}
                  className="p-2 text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg transition"
                  title="Previous Track"
                >
                  <SkipBack className="w-4 h-4" />
                </button>
                <button
                  onClick={togglePlay}
                  className="flex items-center space-x-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold transition shadow-md"
                >
                  {isPlaying ? (
                    <>
                      <Pause className="w-3.5 h-3.5" />
                      <span>Pause</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5" />
                      <span>Play</span>
                    </>
                  )}
                </button>
                <button
                  onClick={() => cycleTrack(1)}
                  className="p-2 text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg transition"
                  title="Next Track"
                >
                  <SkipForward className="w-4 h-4" />
                </button>
              </div>

              {/* Volume Control */}
              <div className="flex items-center space-x-2 w-28">
                <button
                  onClick={handleToggleMute}
                  className="text-slate-400 hover:text-white transition"
                  title={muted ? 'Unmute' : 'Mute'}
                >
                  {muted || volume === 0 ? (
                    <VolumeX className="w-4 h-4" />
                  ) : (
                    <Volume2 className="w-4 h-4" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={muted ? 0 : volume}
                  onChange={(e) => handleVolumeChange(Number(e.target.value))}
                  className="w-full accent-indigo-500 cursor-pointer h-1.5"
                  aria-label="Music volume"
                />
              </div>
            </div>
          </div>

          {/* Track List */}
          <div className="p-3.5 space-y-2 max-h-[260px] overflow-y-auto bg-slate-50">
            <div className="flex items-center justify-between px-1">
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                Soundscapes &amp; Tracks
              </span>
              {activeTrackId !== 'custom_audio' && (
                <div className="flex items-center space-x-1.5 text-[11px] text-slate-600">
                  <Sliders className="w-3 h-3 text-indigo-600" />
                  <span className="font-mono font-semibold">{bpm} BPM</span>
                  <input
                    type="range"
                    min={50}
                    max={130}
                    value={bpm}
                    onChange={(e) => handleBpmChange(Number(e.target.value))}
                    className="w-16 accent-indigo-600 cursor-pointer h-1"
                    aria-label="Tempo BPM"
                  />
                </div>
              )}
            </div>

            {BUILTIN_TRACKS.map((track) => {
              const selected = activeTrackId === track.id;
              return (
                <button
                  key={track.id}
                  onClick={() => handleSelectTrack(track.id)}
                  className={`w-full text-left p-2.5 rounded-xl border transition flex items-center justify-between ${
                    selected
                      ? 'bg-indigo-50 border-indigo-300 shadow-2xs'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="min-w-0 pr-2">
                    <div className="flex items-center space-x-1.5">
                      {track.id === 'density_sonification' && (
                        <Sparkles className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                      )}
                      <span
                        className={`text-xs font-bold ${
                          selected ? 'text-indigo-950' : 'text-slate-800'
                        }`}
                      >
                        {track.title}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 truncate mt-0.5">{track.subtitle}</p>
                  </div>
                  <span
                    className={`shrink-0 text-[10px] font-mono px-2 py-0.5 rounded-md border ${
                      selected
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-slate-100 text-slate-600 border-slate-200'
                    }`}
                  >
                    {track.genre}
                  </span>
                </button>
              );
            })}

            {customFileName && (
              <button
                onClick={() => handleSelectTrack('custom_audio')}
                className={`w-full text-left p-2.5 rounded-xl border transition flex items-center justify-between ${
                  activeTrackId === 'custom_audio'
                    ? 'bg-indigo-50 border-indigo-300 shadow-2xs'
                    : 'bg-white border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="min-w-0 pr-2">
                  <div className="text-xs font-bold text-slate-900 truncate">{customFileName}</div>
                  <p className="text-[11px] text-slate-500">Uploaded Audio Track</p>
                </div>
                <span className="shrink-0 text-[10px] font-mono px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 border border-emerald-200">
                  Local File
                </span>
              </button>
            )}
          </div>

          {/* Custom Local Track Upload Footer */}
          <div className="px-4 py-2.5 border-t border-slate-200 bg-white flex items-center justify-between">
            <span className="text-[11px] text-slate-500">Want your own playlist?</span>
            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*"
              onChange={handleUploadTrack}
              className="hidden"
            />
            <button
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center space-x-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg border border-slate-300 hover:border-indigo-400 hover:bg-indigo-50/40 text-slate-700 transition"
            >
              <Upload className="w-3.5 h-3.5 text-indigo-600" />
              <span>Load MP3 / WAV</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
