import { useEffect, useRef, useState } from 'react';
import type { OhlcvCandle } from '@shared/types';
import { fmtPrice, fmtUsd } from '../lib/format';

interface CandlestickChartProps {
  candles: OhlcvCandle[];
  height?: number;
}

export function CandlestickChart({ candles, height = 185 }: CandlestickChartProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container || candles.length === 0) return;

    const dpr = window.devicePixelRatio || 1;
    const width = container.clientWidth || 340;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    ctx.fillStyle = '#07090b';
    ctx.fillRect(0, 0, width, height);

    const padL = 6;
    const padR = 64;
    const padT = 10;
    const padB = 14;
    const priceH = Math.floor((height - padT - padB) * 0.78);
    const volTop = padT + priceH + 6;
    const volH = height - padB - volTop;
    const plotW = width - padL - padR;

    let minP = Infinity;
    let maxP = -Infinity;
    let maxV = 0;
    for (const c of candles) {
      if (c.low < minP) minP = c.low;
      if (c.high > maxP) maxP = c.high;
      if (c.volumeUsd > maxV) maxV = c.volumeUsd;
    }
    if (!Number.isFinite(minP) || !Number.isFinite(maxP)) return;
    if (minP === maxP) {
      minP *= 0.99;
      maxP *= 1.01;
    }
    const rangeP = maxP - minP;
    const yForPrice = (p: number) => padT + ((maxP - p) / rangeP) * priceH;

    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    ctx.lineWidth = 1;
    ctx.font = '10px "IBM Plex Mono", monospace';
    ctx.fillStyle = '#5e6a78';
    ctx.textAlign = 'left';

    for (let i = 0; i <= 3; i += 1) {
      const y = padT + (priceH * i) / 3;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(width - padR, y);
      ctx.stroke();

      const priceVal = maxP - (rangeP * i) / 3;
      ctx.fillText(fmtPrice(priceVal), width - padR + 5, y + 3);
    }

    const step = plotW / Math.max(1, candles.length);
    const bodyW = Math.max(2, Math.min(8, step * 0.62));

    candles.forEach((c, idx) => {
      const xCenter = padL + idx * step + step / 2;
      const isUp = c.close >= c.open;
      const color = isUp ? '#00d4aa' : '#ff5a36';

      if (maxV > 0 && c.volumeUsd > 0) {
        const vh = (c.volumeUsd / maxV) * volH;
        ctx.fillStyle = isUp ? 'rgba(0, 212, 170, 0.25)' : 'rgba(255, 90, 54, 0.25)';
        ctx.fillRect(xCenter - bodyW / 2, volTop + volH - vh, bodyW, vh);
      }

      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(xCenter, yForPrice(c.high));
      ctx.lineTo(xCenter, yForPrice(c.low));
      ctx.stroke();

      const yO = yForPrice(c.open);
      const yC = yForPrice(c.close);
      const top = Math.min(yO, yC);
      const h = Math.max(1.5, Math.abs(yO - yC));
      ctx.fillStyle = color;
      ctx.fillRect(xCenter - bodyW / 2, top, bodyW, h);
    });

    if (hoverIdx !== null && candles[hoverIdx]) {
      const xCenter = padL + hoverIdx * step + step / 2;
      ctx.strokeStyle = 'rgba(237, 242, 247, 0.32)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(xCenter, padT);
      ctx.lineTo(xCenter, height - padB);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }, [candles, height, hoverIdx]);

  if (candles.length === 0) {
    return (
      <div
        className="mono"
        style={{
          height,
          display: 'grid',
          placeItems: 'center',
          color: 'var(--ink-3)',
          background: 'var(--bg-void)',
          borderRadius: 6,
          border: '1px solid var(--line-hair)',
          fontSize: 11,
        }}
      >
        No OHLCV candles available
      </div>
    );
  }

  const active = hoverIdx !== null ? candles[hoverIdx] : candles[candles.length - 1];

  return (
    <div ref={containerRef} style={{ width: '100%' }}>
      <div
        className="mono"
        style={{
          display: 'flex',
          gap: 10,
          flexWrap: 'wrap',
          fontSize: 10.5,
          color: 'var(--ink-2)',
          marginBottom: 4,
        }}
      >
        <span>O:{fmtPrice(active.open)}</span>
        <span>H:{fmtPrice(active.high)}</span>
        <span>L:{fmtPrice(active.low)}</span>
        <span>C:{fmtPrice(active.close)}</span>
        <span>V:{fmtUsd(active.volumeUsd, true)}</span>
      </div>
      <canvas
        ref={canvasRef}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const x = e.clientX - rect.left - 6;
          const plotW = rect.width - 70;
          if (x < 0 || x > plotW) {
            setHoverIdx(null);
            return;
          }
          setHoverIdx(
            Math.min(candles.length - 1, Math.max(0, Math.floor((x / plotW) * candles.length))),
          );
        }}
        onMouseLeave={() => setHoverIdx(null)}
        style={{
          display: 'block',
          borderRadius: 6,
          border: '1px solid var(--line-hair)',
          cursor: 'crosshair',
        }}
      />
    </div>
  );
}
