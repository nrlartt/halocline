import { useEffect, useRef } from 'react';
import type { EquityPoint } from '@shared/types';

interface EquityChartProps {
  points: EquityPoint[];
  height?: number;
}

export function EquityChart({ points, height = 104 }: EquityChartProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container || points.length === 0) return;

    const dpr = window.devicePixelRatio || 1;
    const width = container.clientWidth || 360;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    ctx.fillStyle = '#07090b';
    ctx.fillRect(0, 0, width, height);

    const padL = 8;
    const padR = 46;
    const padT = 12;
    const padB = 14;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;

    let minY = -2;
    let maxY = 2;
    let maxVol = 1;
    for (const p of points) {
      if (p.cumulativePnlPct < minY) minY = p.cumulativePnlPct;
      if (p.cumulativePnlPct > maxY) maxY = p.cumulativePnlPct;
      if (p.totalRotatedUsd > maxVol) maxVol = p.totalRotatedUsd;
    }
    const span = Math.max(2, maxY - minY);
    const yFor = (val: number) => padT + ((maxY - val) / span) * plotH;

    // Zero baseline
    const yZero = yFor(0);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(padL, yZero);
    ctx.lineTo(width - padR, yZero);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.font = '9.5px "IBM Plex Mono", monospace';
    ctx.fillStyle = '#5e6a78';
    ctx.textAlign = 'left';
    ctx.fillText(`${maxY.toFixed(1)}%`, width - padR + 4, padT + 4);
    ctx.fillText('0.0%', width - padR + 4, yZero + 3);
    ctx.fillText(`${minY.toFixed(1)}%`, width - padR + 4, height - padB);

    const stepX = points.length > 1 ? plotW / (points.length - 1) : plotW;

    // Subtle rotated volume bars in background
    const barW = Math.max(2, Math.min(10, (plotW / Math.max(1, points.length)) * 0.55));
    points.forEach((p, idx) => {
      const x = points.length === 1 ? padL + plotW / 2 : padL + idx * stepX;
      const bh = (p.totalRotatedUsd / maxVol) * (plotH * 0.32);
      ctx.fillStyle = 'rgba(229, 184, 91, 0.14)';
      ctx.fillRect(x - barW / 2, height - padB - bh, barW, bh);
    });

    if (points.length === 1) {
      const x = padL + plotW / 2;
      const y = yFor(points[0].cumulativePnlPct);
      ctx.fillStyle = points[0].cumulativePnlPct >= 0 ? '#00d4aa' : '#ff5a36';
      ctx.beginPath();
      ctx.arc(x, y, 3.5, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    const latest = points[points.length - 1].cumulativePnlPct;
    const strokeCol = latest >= 0 ? '#00d4aa' : '#ff5a36';

    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    points.forEach((p, idx) => {
      const x = padL + idx * stepX;
      const y = yFor(p.cumulativePnlPct);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Area fill toward zero line
    ctx.lineTo(padL + (points.length - 1) * stepX, yZero);
    ctx.lineTo(padL, yZero);
    ctx.closePath();
    ctx.fillStyle = latest >= 0 ? 'rgba(0, 212, 170, 0.12)' : 'rgba(255, 90, 54, 0.12)';
    ctx.fill();
  }, [points, height]);

  return (
    <div ref={containerRef} style={{ width: '100%' }}>
      <canvas
        ref={canvasRef}
        style={{
          display: 'block',
          borderRadius: 5,
          border: '1px solid var(--line-hair)',
        }}
      />
    </div>
  );
}

