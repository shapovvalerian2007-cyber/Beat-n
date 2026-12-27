import React, { useEffect, useRef } from 'react';
import { BeatChart, LaneCount } from '../types/game';

interface WaveformPreviewProps {
  chart: BeatChart;
  laneCount: LaneCount;
}

export const WaveformPreview: React.FC<WaveformPreviewProps> = ({ chart, laneCount }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = Math.max(1, Math.floor(height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.clearRect(0, 0, width, height);

    const midY = height * 0.56;

    // Subtle measure ticks
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.lineWidth = 1;
    for (const m of chart.measures) {
      const x = (m / Math.max(0.01, chart.duration)) * width;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }

    // Center baseline
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(width, midY);
    ctx.stroke();

    // Waveform amplitude bars
    const bins = chart.waveform.length;
    const barW = Math.max(1.5, width / bins - 1);
    for (let i = 0; i < bins; i++) {
      const amp = chart.waveform[i];
      const x = (i / bins) * width;
      const h = Math.max(2, amp * (height * 0.52));
      ctx.fillStyle = `rgba(148, 163, 184, ${0.18 + amp * 0.26})`;
      ctx.fillRect(x, midY - h / 2, barW, h);
    }

    // Overlay detected notes & long hold tails colored by source instrument
    const noteTop = 8;
    const noteZoneH = height * 0.34;
    for (const n of chart.notes) {
      const x = (n.time / Math.max(0.01, chart.duration)) * width;
      const y = noteTop + (n.lane / Math.max(1, laneCount - 1)) * (noteZoneH - 4);
      const color =
        n.source === 'kick' || n.source === 'snare'
          ? '#10B981'
          : n.source === 'guitar'
          ? '#F59E0B'
          : '#38BDF8';

      if (n.duration > 0) {
        const w = Math.max(3, (n.duration / Math.max(0.01, chart.duration)) * width);
        ctx.fillStyle = color;
        ctx.globalAlpha = 0.78;
        ctx.fillRect(x, y, w, 3);
        ctx.globalAlpha = 1;
      } else {
        ctx.fillStyle = color;
        ctx.fillRect(x - 1, y, 2.4, 3);
      }
    }
  }, [chart, laneCount]);

  return (
    <canvas
      ref={canvasRef}
      className="h-24 w-full block rounded-lg bg-[#090B10]/80"
      aria-label="Предпросмотр карты ритма и волновой формы трека"
    />
  );
};
