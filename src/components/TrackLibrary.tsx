import React, { useRef, useState } from 'react';
import { Music, Trash2, Upload } from 'lucide-react';
import { BestRecord, TrackItem, formatTime } from '../types/game';

interface TrackLibraryProps {
  tracks: TrackItem[];
  selectedTrackId: string;
  records: Record<string, BestRecord>;
  getRecordKey: (trackId: string) => string;
  onSelectTrack: (trackId: string) => void;
  onUploadFile: (file: File) => void;
  onRemoveTrack: (trackId: string) => void;
  errorMessage: string | null;
}

export const TrackLibrary: React.FC<TrackLibraryProps> = ({
  tracks,
  selectedTrackId,
  records,
  getRecordKey,
  onSelectTrack,
  onUploadFile,
  onRemoveTrack,
  errorMessage,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    onUploadFile(file);
  };

  return (
    <section id="tracks" className="flex flex-col gap-5">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="font-display text-2xl font-bold tracking-wide text-slate-100">
          Выбор песни
        </h2>
        <span className="text-xs text-slate-400 whitespace-nowrap">
          MP3 · WAV · OGG · M4A · FLAC
        </span>
      </div>

      {/* Upload Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          handleFiles(e.dataTransfer.files);
        }}
        onClick={() => inputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        className={`group flex flex-col sm:flex-row items-center justify-between gap-4 rounded-xl border border-dashed px-5 py-4 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-500 ${
          isDragging
            ? 'border-amber-400 bg-amber-500/10'
            : 'border-slate-700/80 bg-[#121620]/80 hover:border-amber-500/60 hover:bg-[#161B28]'
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept="audio/*,.mp3,.wav,.ogg,.m4a,.flac,.aac"
          className="hidden"
          onChange={(e) => {
            handleFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400 transition-transform duration-150 group-hover:scale-105">
            <Upload className="h-5 w-5" />
          </div>
          <div className="min-w-0 text-left">
            <p className="text-sm font-semibold text-slate-100 truncate">
              Загрузить свой аудиофайл
            </p>
            <p className="text-xs text-slate-400 truncate">
              Перетащите трек сюда или нажмите — обработка прямо в браузере
            </p>
          </div>
        </div>
        <span className="shrink-0 whitespace-nowrap rounded-lg bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 group-hover:bg-amber-500 group-hover:text-slate-950 transition-colors">
          Выбрать файл
        </span>
      </div>

      {errorMessage && (
        <p className="text-xs text-red-400 bg-red-500/10 border border-red-500/25 rounded-lg px-3.5 py-2.5">
          {errorMessage}
        </p>
      )}

      {/* Track List */}
      <div className="flex flex-col divide-y divide-slate-800/80 rounded-xl border border-slate-800/80 bg-[#10141E]/85 overflow-hidden">
        {tracks.map((track) => {
          const isSelected = track.id === selectedTrackId;
          const record = records[getRecordKey(track.id)];
          return (
            <div
              key={track.id}
              onClick={() => onSelectTrack(track.id)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectTrack(track.id);
                }
              }}
              className={`flex items-center gap-4 px-4 py-3 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-500 focus-visible:-outline-offset-2 ${
                isSelected
                  ? 'bg-amber-500/10'
                  : 'hover:bg-slate-800/45'
              }`}
            >
              {/* Cover thumbnail with fallback */}
              <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-slate-800 flex items-center justify-center">
                {track.coverUrl ? (
                  <img
                    src={track.coverUrl}
                    alt={track.title}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                  />
                ) : (
                  <Music className="h-5 w-5 text-amber-400" />
                )}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 min-w-0">
                  <p
                    className={`text-sm font-semibold truncate ${
                      isSelected ? 'text-amber-300' : 'text-slate-100'
                    }`}
                  >
                    {track.title}
                  </p>
                </div>
                <p className="mt-0.5 text-xs text-slate-400 truncate">
                  {track.artist}
                  <span aria-hidden="true"> · </span>
                  {track.source === 'upload' ? 'Свой трек' : track.genre}
                  <span aria-hidden="true"> · </span>
                  <span className="font-mono tabular-nums">{formatTime(track.duration)}</span>
                </p>
              </div>

              {/* Clean unboxed personal best readout */}
              <div className="shrink-0 text-right hidden sm:block">
                {record ? (
                  <div className="flex flex-col items-end">
                    <span className="font-mono text-xs font-semibold tabular-nums text-slate-200">
                      {record.score.toLocaleString('ru-RU')}
                    </span>
                    <span className="text-[11px] text-slate-400 font-mono tabular-nums">
                      {record.grade} · {record.accuracy.toFixed(0)}%
                    </span>
                  </div>
                ) : (
                  <span className="text-[11px] text-slate-500 whitespace-nowrap">
                    {isSelected ? 'Выбрано' : 'Нет рекорда'}
                  </span>
                )}
              </div>

              {track.source === 'upload' && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemoveTrack(track.id);
                  }}
                  aria-label={`Удалить трек ${track.title}`}
                  className="shrink-0 rounded-lg p-2 text-slate-400 hover:bg-red-500/15 hover:text-red-300 transition-colors"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
};
