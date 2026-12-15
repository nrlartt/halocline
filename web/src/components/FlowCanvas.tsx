import { useEffect, useRef } from 'react';
import type { RotationCorridor, TopologyNode } from '@shared/types';
import { fmtPct, fmtPrice, fmtUsd } from '../lib/format';

export type CanvasLayoutMode = 'force' | 'lanes';
export type CanvasEdgeFilter = 'top24' | 'waves' | 'swarms' | 'directed';

interface SimNode {
  data: TopologyNode;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
}

interface FlowCanvasProps {
  nodes: TopologyNode[];
  corridors: RotationCorridor[];
  selectedPoolAddress: string | null;
  selectedCorridorId: string | null;
  layoutMode: CanvasLayoutMode;
  edgeFilter: CanvasEdgeFilter;
  animateFlow: boolean;
  zoomSignal: { action: 'in' | 'out' | 'fit'; nonce: number } | null;
  onSelectPool: (poolAddress: string | null) => void;
  onSelectCorridor: (corridorId: string | null) => void;
}

function roleColor(role: TopologyNode['role']): string {
  if (role === 'INFLOW_SINK') return '#00d4aa';
  if (role === 'OUTFLOW_SOURCE') return '#ff5a36';
  if (role === 'COHORT_HUB') return '#e5b85b';
  return '#6d7a89';
}

function quadBezier(p0: number, p1: number, p2: number, t: number): number {
  const u = 1 - t;
  return u * u * p0 + 2 * u * t * p1 + t * t * p2;
}

function filterVisibleCorridors(
  corridors: RotationCorridor[],
  edgeFilter: CanvasEdgeFilter,
  focusNode: string | null,
  selectedCorridorId: string | null,
): RotationCorridor[] {
  let base: RotationCorridor[];
  if (edgeFilter === 'waves') {
    base = corridors.filter((c) => c.corridorClass === 'CAPITAL_WAVE');
    if (base.length === 0) base = corridors.slice(0, 12);
  } else if (edgeFilter === 'swarms') {
    base = corridors.filter((c) => c.corridorClass === 'SWARM_CLUSTER');
    if (base.length === 0) base = corridors.slice(0, 12);
  } else if (edgeFilter === 'directed') {
    base = corridors.filter((c) => c.directedHopCount > 0).slice(0, 32);
  } else {
    base = corridors.slice(0, 24);
  }

  if (!focusNode && !selectedCorridorId) return base;

  const byId = new Map<string, RotationCorridor>();
  for (const c of base) byId.set(c.id, c);
  for (const c of corridors) {
    if (
      c.id === selectedCorridorId ||
      (focusNode && (c.sourcePool === focusNode || c.targetPool === focusNode))
    ) {
      byId.set(c.id, c);
    }
  }
  return Array.from(byId.values()).slice(0, 42);
}

export function FlowCanvas({
  nodes,
  corridors,
  selectedPoolAddress,
  selectedCorridorId,
  layoutMode,
  edgeFilter,
  animateFlow,
  zoomSignal,
  onSelectPool,
  onSelectCorridor,
}: FlowCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const simNodesRef = useRef<Map<string, SimNode>>(new Map());
  const cameraRef = useRef({
    x: 0,
    y: 0,
    zoom: 1,
    initialized: false,
    flyTargetX: null as number | null,
    flyTargetY: null as number | null,
  });
  const hoverRef = useRef<{
    nodeAddr: string | null;
    corridorId: string | null;
    mouseX: number;
    mouseY: number;
  }>({
    nodeAddr: null,
    corridorId: null,
    mouseX: 0,
    mouseY: 0,
  });
  const dragRef = useRef<{
    kind: 'pan' | 'node' | null;
    nodeAddr: string | null;
    startX: number;
    startY: number;
    moved: boolean;
  }>({ kind: null, nodeAddr: null, startX: 0, startY: 0, moved: false });

  const latestPropsRef = useRef({
    nodes,
    corridors,
    selectedPoolAddress,
    selectedCorridorId,
    layoutMode,
    edgeFilter,
    animateFlow,
    onSelectPool,
    onSelectCorridor,
  });
  latestPropsRef.current = {
    nodes,
    corridors,
    selectedPoolAddress,
    selectedCorridorId,
    layoutMode,
    edgeFilter,
    animateFlow,
    onSelectPool,
    onSelectCorridor,
  };

  useEffect(() => {
    const map = simNodesRef.current;
    const container = containerRef.current;
    const w = container?.clientWidth || 1200;
    const h = container?.clientHeight || 720;

    if (!cameraRef.current.initialized) {
      cameraRef.current = {
        x: w / 2,
        y: h / 2,
        zoom: 1,
        initialized: true,
        flyTargetX: null,
        flyTargetY: null,
      };
    }

    const nextAddresses = new Set(nodes.map((n) => n.poolAddress));
    for (const k of Array.from(map.keys())) {
      if (!nextAddresses.has(k)) map.delete(k);
    }

    const total = Math.max(1, nodes.length);
    nodes.forEach((n, idx) => {
      const radius = Math.max(
        18,
        Math.min(34, 14 + Math.log10(Math.max(1000, n.reserveUsd)) * 2.9),
      );
      const existing = map.get(n.poolAddress);
      if (existing) {
        existing.data = n;
        existing.radius = radius;
      } else {
        const angle = (idx / total) * Math.PI * 2 - Math.PI / 2;
        const spread = Math.min(w, h) * 0.3;
        map.set(n.poolAddress, {
          data: n,
          x: Math.cos(angle) * spread + (Math.random() - 0.5) * 24,
          y: Math.sin(angle) * spread + (Math.random() - 0.5) * 24,
          vx: 0,
          vy: 0,
          radius,
        });
      }
    });
  }, [nodes]);

  // Smoothly fly camera to center on selected pool or corridor
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const w = container.clientWidth || 1200;
    const h = container.clientHeight || 720;
    const cam = cameraRef.current;
    const simMap = simNodesRef.current;

    if (selectedPoolAddress) {
      const node = simMap.get(selectedPoolAddress);
      if (node) {
        cam.flyTargetX = w / 2 - 140 - node.x * cam.zoom;
        cam.flyTargetY = h / 2 - node.y * cam.zoom;
      }
    } else if (selectedCorridorId) {
      const corr = latestPropsRef.current.corridors.find((c) => c.id === selectedCorridorId);
      if (corr) {
        const src = simMap.get(corr.sourcePool);
        const dst = simMap.get(corr.targetPool);
        if (src && dst) {
          const midX = (src.x + dst.x) / 2;
          const midY = (src.y + dst.y) / 2;
          cam.flyTargetX = w / 2 - 120 - midX * cam.zoom;
          cam.flyTargetY = h / 2 - midY * cam.zoom;
        }
      }
    }
  }, [selectedPoolAddress, selectedCorridorId]);

  useEffect(() => {
    if (!zoomSignal) return;
    const cam = cameraRef.current;
    const container = containerRef.current;
    cam.flyTargetX = null;
    cam.flyTargetY = null;
    if (zoomSignal.action === 'in') {
      cam.zoom = Math.min(2.4, cam.zoom * 1.22);
    } else if (zoomSignal.action === 'out') {
      cam.zoom = Math.max(0.42, cam.zoom / 1.22);
    } else if (zoomSignal.action === 'fit' && container) {
      cam.x = container.clientWidth / 2;
      cam.y = container.clientHeight / 2;
      cam.zoom = 1;
    }
  }, [zoomSignal]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    let rafId = 0;
    let width = container.clientWidth || 1200;
    let height = container.clientHeight || 720;

    const resize = () => {
      width = container.clientWidth || 1200;
      height = container.clientHeight || 720;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      if (!cameraRef.current.initialized) {
        cameraRef.current = {
          x: width / 2,
          y: height / 2,
          zoom: 1,
          initialized: true,
          flyTargetX: null,
          flyTargetY: null,
        };
      }
    };
    resize();

    const ro = new ResizeObserver(resize);
    ro.observe(container);

    const stepAndDraw = (nowMs: number) => {
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        rafId = requestAnimationFrame(stepAndDraw);
        return;
      }

      const dpr = window.devicePixelRatio || 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const {
        corridors: allCorridors,
        selectedPoolAddress: selPool,
        selectedCorridorId: selCorr,
        layoutMode: mode,
        edgeFilter: eFilter,
        animateFlow: isAnimated,
      } = latestPropsRef.current;

      const hoverNode = hoverRef.current.nodeAddr;
      const hoverCorr = hoverRef.current.corridorId;
      const focusNode = hoverNode || selPool;
      const focusCorr = hoverCorr || selCorr;

      const visibleCorridors = filterVisibleCorridors(allCorridors, eFilter, focusNode, selCorr);
      const simMap = simNodesRef.current;
      const simList = Array.from(simMap.values());

      // 1. Position relaxation: Force graph vs 3-column Flow Lanes
      if (mode === 'lanes') {
        const sources = simList
          .filter((n) => n.data.role === 'OUTFLOW_SOURCE')
          .sort((a, b) => a.data.netRotationUsd - b.data.netRotationUsd);
        const hubs = simList
          .filter((n) => n.data.role === 'COHORT_HUB' || n.data.role === 'NEUTRAL')
          .sort((a, b) => b.data.reserveUsd - a.data.reserveUsd);
        const sinks = simList
          .filter((n) => n.data.role === 'INFLOW_SINK')
          .sort((a, b) => b.data.netRotationUsd - a.data.netRotationUsd);

        const placeLane = (arr: SimNode[], targetX: number) => {
          const gap = Math.min(96, Math.max(72, (height - 220) / Math.max(1, arr.length)));
          const startY = -((arr.length - 1) * gap) / 2 + 18;
          arr.forEach((node, idx) => {
            if (dragRef.current.kind === 'node' && dragRef.current.nodeAddr === node.data.poolAddress) {
              return;
            }
            const ty = startY + idx * gap;
            node.x += (targetX - node.x) * 0.14;
            node.y += (ty - node.y) * 0.14;
            node.vx = 0;
            node.vy = 0;
          });
        };

        const laneSpread = Math.min(330, Math.max(210, width * 0.22));
        const laneCenterX = width > 1150 ? 115 : 0;
        placeLane(sources, laneCenterX - laneSpread);
        placeLane(hubs, laneCenterX);
        placeLane(sinks, laneCenterX + laneSpread);
      } else {
        const nCount = simList.length;
        const centerOffsetX = width > 1150 ? 95 : 0;
        const minX = width > 1150 ? -width * 0.24 : -width * 0.42;
        const maxX = width * 0.43;
        const minY = -height * 0.32;
        const maxY = height * 0.35;

        for (let i = 0; i < nCount; i += 1) {
          const a = simList[i];
          a.vx += (centerOffsetX - a.x) * 0.0024;
          a.vy += -a.y * 0.0024;

          for (let j = i + 1; j < nCount; j += 1) {
            const b = simList[j];
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const distSq = Math.max(500, dx * dx + dy * dy);
            const dist = Math.sqrt(distSq);
            const minSep = a.radius + b.radius + 110;
            const repel = 10000 / distSq + (dist < minSep ? (minSep - dist) * 0.085 : 0);
            const fx = (dx / dist) * repel;
            const fy = (dy / dist) * repel;
            a.vx -= fx;
            a.vy -= fy;
            b.vx += fx;
            b.vy += fy;
          }
        }

        for (const c of visibleCorridors) {
          const src = simMap.get(c.sourcePool);
          const dst = simMap.get(c.targetPool);
          if (!src || !dst) continue;
          const dx = dst.x - src.x;
          const dy = dst.y - src.y;
          const dist = Math.max(1, Math.hypot(dx, dy));
          const targetDist = 235;
          const force = (dist - targetDist) * 0.0028;
          const fx = (dx / dist) * force;
          const fy = (dy / dist) * force;
          src.vx += fx;
          src.vy += fy;
          dst.vx -= fx;
          dst.vy -= fy;
        }

        for (const node of simList) {
          if (dragRef.current.kind === 'node' && dragRef.current.nodeAddr === node.data.poolAddress) {
            node.vx = 0;
            node.vy = 0;
            continue;
          }
          if (node.x < minX) node.vx += (minX - node.x) * 0.06;
          if (node.x > maxX) node.vx += (maxX - node.x) * 0.06;
          if (node.y < minY) node.vy += (minY - node.y) * 0.08;
          if (node.y > maxY) node.vy += (maxY - node.y) * 0.08;

          node.vx *= 0.84;
          node.vy *= 0.84;
          node.x += node.vx;
          node.y += node.vy;
        }
      }

      // 2. Background & coordinate grid
      ctx.fillStyle = '#07090b';
      ctx.fillRect(0, 0, width, height);

      const cam = cameraRef.current;
      if (cam.flyTargetX !== null && cam.flyTargetY !== null) {
        const dxCam = cam.flyTargetX - cam.x;
        const dyCam = cam.flyTargetY - cam.y;
        cam.x += dxCam * 0.14;
        cam.y += dyCam * 0.14;
        if (Math.hypot(dxCam, dyCam) < 0.8) {
          cam.x = cam.flyTargetX;
          cam.y = cam.flyTargetY;
          cam.flyTargetX = null;
          cam.flyTargetY = null;
        }
      }

      const grad = ctx.createRadialGradient(
        width * 0.5,
        height * 0.5,
        40,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.65,
      );
      grad.addColorStop(0, 'rgba(0, 212, 170, 0.035)');
      grad.addColorStop(1, 'rgba(7, 9, 11, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);

      const gridStep = 44 * cam.zoom;
      if (gridStep >= 18) {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.03)';
        ctx.lineWidth = 1;
        const offX = ((cam.x % gridStep) + gridStep) % gridStep;
        const offY = ((cam.y % gridStep) + gridStep) % gridStep;
        ctx.beginPath();
        for (let x = offX; x < width; x += gridStep) {
          ctx.moveTo(x, 0);
          ctx.lineTo(x, height);
        }
        for (let y = offY; y < height; y += gridStep) {
          ctx.moveTo(0, y);
          ctx.lineTo(width, y);
        }
        ctx.stroke();
      }

      ctx.save();
      ctx.translate(cam.x, cam.y);
      ctx.scale(cam.zoom, cam.zoom);

      // Lane column headers when in Flow Lanes mode
      if (mode === 'lanes') {
        const laneSpread = Math.min(330, Math.max(210, width * 0.22));
        const laneCenterX = width > 1150 ? 115 : 0;
        const minNodeY = simList.reduce((m, n) => Math.min(m, n.y - n.radius), -180);
        const topY = Math.min(-height * 0.4, minNodeY - 24);
        ctx.font = '600 10.5px "IBM Plex Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(255, 90, 54, 0.85)';
        ctx.fillText('OUTFLOW SOURCES', laneCenterX - laneSpread, topY);
        ctx.fillStyle = 'rgba(229, 184, 91, 0.85)';
        ctx.fillText('COHORT HUBS', laneCenterX, topY);
        ctx.fillStyle = 'rgba(0, 212, 170, 0.85)';
        ctx.fillText('INFLOW SINKS', laneCenterX + laneSpread, topY);
      }

      const maxRotated = visibleCorridors.reduce((m, c) => Math.max(m, c.totalRotatedUsd), 100);

      // 3. Draw curved directed corridors + arrowheads
      for (const c of visibleCorridors) {
        const src = simMap.get(c.sourcePool);
        const dst = simMap.get(c.targetPool);
        if (!src || !dst) continue;

        const isSelected = selCorr === c.id;
        const isHovered = hoverCorr === c.id;
        const touchesFocusNode =
          focusNode && (c.sourcePool === focusNode || c.targetPool === focusNode);
        const dimmed =
          (focusCorr && focusCorr !== c.id) || (focusNode && !touchesFocusNode && !isSelected);

        const dx = dst.x - src.x;
        const dy = dst.y - src.y;
        const dist = Math.max(1, Math.hypot(dx, dy));
        const nx = -dy / dist;
        const ny = dx / dist;
        const curveOffset = Math.min(62, Math.max(20, dist * 0.17));
        const cxCtrl = (src.x + dst.x) / 2 + nx * curveOffset;
        const cyCtrl = (src.y + dst.y) / 2 + ny * curveOffset;

        const normWeight = Math.min(1, c.totalRotatedUsd / maxRotated);
        const isWave = c.corridorClass === 'CAPITAL_WAVE';
        const isSwarm = c.corridorClass === 'SWARM_CLUSTER';

        const lineW =
          (isWave ? 2.1 : 1.1) + normWeight * 3.0 + (isSelected || isHovered ? 1.5 : 0);
        const baseAlpha = dimmed ? 0.1 : isSelected || isHovered ? 0.96 : isWave ? 0.78 : 0.48;

        if (isSwarm) {
          ctx.strokeStyle = `rgba(229, 184, 91, ${baseAlpha})`;
          ctx.setLineDash([4, 4]);
        } else {
          const arcGrad = ctx.createLinearGradient(src.x, src.y, dst.x, dst.y);
          arcGrad.addColorStop(0, `rgba(255, 90, 54, ${baseAlpha})`);
          arcGrad.addColorStop(1, `rgba(0, 212, 170, ${baseAlpha})`);
          ctx.strokeStyle = arcGrad;
          if (c.directedHopCount === 0) ctx.setLineDash([5, 4]);
        }

        ctx.lineWidth = lineW;
        ctx.beginPath();
        ctx.moveTo(src.x, src.y);
        ctx.quadraticCurveTo(cxCtrl, cyCtrl, dst.x, dst.y);
        ctx.stroke();
        ctx.setLineDash([]);

        // Directional arrowhead near destination boundary
        if (!dimmed) {
          const tArrow = Math.max(0.55, 1 - (dst.radius + 9) / dist);
          const ax = quadBezier(src.x, cxCtrl, dst.x, tArrow);
          const ay = quadBezier(src.y, cyCtrl, dst.y, tArrow);
          const tx = 2 * (1 - tArrow) * (cxCtrl - src.x) + 2 * tArrow * (dst.x - cxCtrl);
          const ty = 2 * (1 - tArrow) * (cyCtrl - src.y) + 2 * tArrow * (dst.y - cyCtrl);
          const ang = Math.atan2(ty, tx);
          const aLen = isSelected || isWave ? 8 : 6;

          ctx.fillStyle = isSwarm
            ? `rgba(229, 184, 91, ${baseAlpha})`
            : `rgba(0, 212, 170, ${baseAlpha})`;
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(ax - aLen * Math.cos(ang - 0.45), ay - aLen * Math.sin(ang - 0.45));
          ctx.lineTo(ax - aLen * Math.cos(ang + 0.45), ay - aLen * Math.sin(ang + 0.45));
          ctx.closePath();
          ctx.fill();
        }

        // Animated flow particles from Source -> Destination
        if (isAnimated && !dimmed) {
          const particleCount = isSelected || isHovered ? 4 : isWave ? 3 : 1;
          const speed = 0.00028 + normWeight * 0.00024;
          for (let p = 0; p < particleCount; p += 1) {
            const t = ((nowMs * speed + p / particleCount) % 1 + 1) % 1;
            const px = quadBezier(src.x, cxCtrl, dst.x, t);
            const py = quadBezier(src.y, cyCtrl, dst.y, t);
            ctx.fillStyle = isSwarm ? '#e5b85b' : '#00d4aa';
            ctx.beginPath();
            ctx.arc(px, py, isSelected ? 3.2 : 2.3, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // Midpoint flow badge on selected, hovered, or top 4 arcs
        if (isSelected || isHovered || (visibleCorridors.indexOf(c) < 4 && !dimmed)) {
          const mx = quadBezier(src.x, cxCtrl, dst.x, 0.5);
          const my = quadBezier(src.y, cyCtrl, dst.y, 0.5);
          const prefix = isWave ? '⚡ ' : isSwarm ? '◈ ' : '';
          const label = `${prefix}${c.walletCount}w · ${fmtUsd(c.totalRotatedUsd, true)}`;
          ctx.font = '500 10px "IBM Plex Mono", monospace';
          const tw = ctx.measureText(label).width + 12;
          ctx.fillStyle = isSelected ? 'rgba(0, 212, 170, 0.24)' : 'rgba(11, 15, 20, 0.9)';
          ctx.strokeStyle = isSelected
            ? '#00d4aa'
            : isSwarm
              ? 'rgba(229, 184, 91, 0.45)'
              : 'rgba(255,255,255,0.16)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.roundRect(mx - tw / 2, my - 9, tw, 18, 4);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = isSelected ? '#00d4aa' : isSwarm ? '#e5b85b' : '#edf2f7';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, mx, my);
        }
      }

      // 4. Draw Pool Nodes
      for (const node of simList) {
        const d = node.data;
        const col = roleColor(d.role);
        const isSel = selPool === d.poolAddress;
        const isHov = hoverNode === d.poolAddress;

        const relatedToFocusCorr =
          focusCorr &&
          visibleCorridors.some(
            (c) =>
              c.id === focusCorr &&
              (c.sourcePool === d.poolAddress || c.targetPool === d.poolAddress),
          );
        const relatedToFocusNode =
          focusNode &&
          (focusNode === d.poolAddress ||
            visibleCorridors.some(
              (c) =>
                (c.sourcePool === focusNode && c.targetPool === d.poolAddress) ||
                (c.targetPool === focusNode && c.sourcePool === d.poolAddress),
            ));

        const dimmed = Boolean(
          (focusCorr && !relatedToFocusCorr) || (!focusCorr && focusNode && !relatedToFocusNode),
        );

        ctx.globalAlpha = dimmed ? 0.24 : 1;

        if (d.role !== 'NEUTRAL' || isSel || isHov) {
          ctx.fillStyle =
            d.role === 'INFLOW_SINK'
              ? 'rgba(0, 212, 170, 0.14)'
              : d.role === 'OUTFLOW_SOURCE'
                ? 'rgba(255, 90, 54, 0.14)'
                : 'rgba(229, 184, 91, 0.14)';
          ctx.beginPath();
          ctx.arc(node.x, node.y, node.radius + (isSel ? 10 : 6), 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.fillStyle = '#0c1015';
        ctx.strokeStyle = isSel ? '#edf2f7' : col;
        ctx.lineWidth = isSel ? 2.6 : 1.8;
        ctx.beginPath();
        ctx.arc(node.x, node.y, node.radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Active mint/freeze authority indicator dot
        if (d.mintAuthorityActive === true || d.freezeAuthorityActive === true) {
          ctx.fillStyle = '#ff5a36';
          ctx.beginPath();
          ctx.arc(node.x + node.radius * 0.72, node.y - node.radius * 0.72, 4, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.fillStyle = '#edf2f7';
        ctx.font = '700 11px "Space Grotesk", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(d.symbol.slice(0, 8), node.x, node.y - 3);

        ctx.fillStyle = d.priceChange1hPct >= 0 ? '#00d4aa' : '#ff5a36';
        ctx.font = '500 9.5px "IBM Plex Mono", monospace';
        ctx.fillText(fmtPct(d.priceChange1hPct), node.x, node.y + 9);

        ctx.fillStyle = '#98a4b3';
        ctx.font = '400 10px "IBM Plex Mono", monospace';
        ctx.fillText(
          `${fmtPrice(d.priceUsd)} · ${fmtUsd(d.reserveUsd, true)}`,
          node.x,
          node.y + node.radius + 13,
        );

        ctx.globalAlpha = 1;
      }

      ctx.restore();

      // 5. Crisp screen-space hover HUD tooltip
      if (hoverNode || hoverCorr) {
        const mx = Math.min(width - 240, Math.max(16, hoverRef.current.mouseX + 16));
        const my = Math.min(height - 90, Math.max(16, hoverRef.current.mouseY + 14));

        let line1 = '';
        let line2 = '';
        if (hoverNode) {
          const n = simMap.get(hoverNode)?.data;
          if (n) {
            const auth =
              n.mintAuthorityActive === null
                ? 'RPC Pending'
                : n.mintAuthorityActive || n.freezeAuthorityActive
                  ? 'Mutable Auth'
                  : 'Auth Renounced';
            line1 = `${n.symbol} (${n.dex}) · ${n.role.replace('_', ' ')}`;
            line2 = `Net ${n.netRotationUsd >= 0 ? '+' : ''}${fmtUsd(n.netRotationUsd, true)} · Liq ${fmtUsd(n.reserveUsd, true)} · ${auth}`;
          }
        } else if (hoverCorr) {
          const c = visibleCorridors.find((x) => x.id === hoverCorr);
          if (c) {
            line1 = `${c.sourceSymbol} -> ${c.targetSymbol} · ${c.corridorClass.replace('_', ' ')}`;
            line2 = `${c.walletCount}w · ${fmtUsd(c.totalRotatedUsd)} ($${c.avgUsdPerWallet}/w) · Δ${c.avgDeltaSec}s`;
          }
        }

        if (line1) {
          ctx.font = '600 11px "Space Grotesk", sans-serif';
          const w1 = ctx.measureText(line1).width;
          ctx.font = '400 10.5px "IBM Plex Mono", monospace';
          const w2 = ctx.measureText(line2).width;
          const bw = Math.max(w1, w2) + 20;

          ctx.fillStyle = 'rgba(11, 15, 20, 0.94)';
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.roundRect(mx, my, bw, 44, 6);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = '#edf2f7';
          ctx.font = '600 11px "Space Grotesk", sans-serif';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          ctx.fillText(line1, mx + 10, my + 8);

          ctx.fillStyle = '#98a4b3';
          ctx.font = '400 10.5px "IBM Plex Mono", monospace';
          ctx.fillText(line2, mx + 10, my + 24);
        }
      }

      rafId = requestAnimationFrame(stepAndDraw);
    };

    rafId = requestAnimationFrame(stepAndDraw);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, []);

  const toWorld = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0, sx: 0, sy: 0 };
    const rect = canvas.getBoundingClientRect();
    const cam = cameraRef.current;
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    return {
      x: (sx - cam.x) / cam.zoom,
      y: (sy - cam.y) / cam.zoom,
      sx,
      sy,
    };
  };

  const hitTestNode = (wx: number, wy: number): SimNode | null => {
    for (const node of simNodesRef.current.values()) {
      if (Math.hypot(wx - node.x, wy - node.y) <= node.radius + 6) {
        return node;
      }
    }
    return null;
  };

  const hitTestCorridor = (wx: number, wy: number): RotationCorridor | null => {
    const simMap = simNodesRef.current;
    const active = filterVisibleCorridors(
      latestPropsRef.current.corridors,
      latestPropsRef.current.edgeFilter,
      hoverRef.current.nodeAddr || latestPropsRef.current.selectedPoolAddress,
      latestPropsRef.current.selectedCorridorId,
    );
    let best: RotationCorridor | null = null;
    let bestDist = 14;
    for (const c of active) {
      const src = simMap.get(c.sourcePool);
      const dst = simMap.get(c.targetPool);
      if (!src || !dst) continue;
      const dx = dst.x - src.x;
      const dy = dst.y - src.y;
      const dist = Math.max(1, Math.hypot(dx, dy));
      const nx = -dy / dist;
      const ny = dx / dist;
      const curveOffset = Math.min(62, Math.max(20, dist * 0.17));
      const cxCtrl = (src.x + dst.x) / 2 + nx * curveOffset;
      const cyCtrl = (src.y + dst.y) / 2 + ny * curveOffset;

      for (let t = 0.15; t <= 0.85; t += 0.08) {
        const px = quadBezier(src.x, cxCtrl, dst.x, t);
        const py = quadBezier(src.y, cyCtrl, dst.y, t);
        const d = Math.hypot(wx - px, wy - py);
        if (d < bestDist) {
          bestDist = d;
          best = c;
        }
      }
    }
    return best;
  };

  return (
    <div ref={containerRef} style={{ position: 'absolute', inset: 0 }}>
      <canvas
        ref={canvasRef}
        style={{ display: 'block', cursor: 'grab' }}
        onWheel={(e) => {
          e.preventDefault();
          const canvas = canvasRef.current;
          if (!canvas) return;
          const rect = canvas.getBoundingClientRect();
          const mx = e.clientX - rect.left;
          const my = e.clientY - rect.top;
          const cam = cameraRef.current;
      if (cam.flyTargetX !== null && cam.flyTargetY !== null) {
        const dxCam = cam.flyTargetX - cam.x;
        const dyCam = cam.flyTargetY - cam.y;
        cam.x += dxCam * 0.14;
        cam.y += dyCam * 0.14;
        if (Math.hypot(dxCam, dyCam) < 0.8) {
          cam.x = cam.flyTargetX;
          cam.y = cam.flyTargetY;
          cam.flyTargetX = null;
          cam.flyTargetY = null;
        }
      }
          const factor = e.deltaY < 0 ? 1.12 : 0.89;
          const nextZoom = Math.max(0.42, Math.min(2.4, cam.zoom * factor));
          cam.x = mx - ((mx - cam.x) / cam.zoom) * nextZoom;
          cam.y = my - ((my - cam.y) / cam.zoom) * nextZoom;
          cam.zoom = nextZoom;
        }}
        onMouseDown={(e) => {
          const w = toWorld(e.clientX, e.clientY);
          const hitNode = hitTestNode(w.x, w.y);
          if (hitNode) {
            dragRef.current = {
              kind: 'node',
              nodeAddr: hitNode.data.poolAddress,
              startX: e.clientX,
              startY: e.clientY,
              moved: false,
            };
            return;
          }
          dragRef.current = {
            kind: 'pan',
            nodeAddr: null,
            startX: e.clientX,
            startY: e.clientY,
            moved: false,
          };
        }}
        onMouseMove={(e) => {
          const drag = dragRef.current;
          if (drag.kind === 'pan') {
            const dx = e.clientX - drag.startX;
            const dy = e.clientY - drag.startY;
            if (Math.hypot(dx, dy) > 3) drag.moved = true;
            cameraRef.current.x += dx;
            cameraRef.current.y += dy;
            drag.startX = e.clientX;
            drag.startY = e.clientY;
            return;
          }
          if (drag.kind === 'node' && drag.nodeAddr) {
            if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 3) {
              drag.moved = true;
            }
            const node = simNodesRef.current.get(drag.nodeAddr);
            if (node) {
              const w = toWorld(e.clientX, e.clientY);
              node.x = w.x;
              node.y = w.y;
            }
            return;
          }

          const w = toWorld(e.clientX, e.clientY);
          const hn = hitTestNode(w.x, w.y);
          if (hn) {
            hoverRef.current = {
              nodeAddr: hn.data.poolAddress,
              corridorId: null,
              mouseX: w.sx,
              mouseY: w.sy,
            };
            e.currentTarget.style.cursor = 'pointer';
            return;
          }
          const hc = hitTestCorridor(w.x, w.y);
          hoverRef.current = {
            nodeAddr: null,
            corridorId: hc?.id || null,
            mouseX: w.sx,
            mouseY: w.sy,
          };
          e.currentTarget.style.cursor = hc ? 'pointer' : 'grab';
        }}
        onMouseUp={(e) => {
          const drag = dragRef.current;
          const wasMoved = drag.moved;
          dragRef.current = { kind: null, nodeAddr: null, startX: 0, startY: 0, moved: false };
          if (wasMoved) return;

          const w = toWorld(e.clientX, e.clientY);
          const hn = hitTestNode(w.x, w.y);
          if (hn) {
            latestPropsRef.current.onSelectCorridor(null);
            latestPropsRef.current.onSelectPool(hn.data.poolAddress);
            return;
          }
          const hc = hitTestCorridor(w.x, w.y);
          if (hc) {
            latestPropsRef.current.onSelectPool(null);
            latestPropsRef.current.onSelectCorridor(hc.id);
            return;
          }
          latestPropsRef.current.onSelectPool(null);
          latestPropsRef.current.onSelectCorridor(null);
        }}
        onMouseLeave={() => {
          dragRef.current = { kind: null, nodeAddr: null, startX: 0, startY: 0, moved: false };
          hoverRef.current = { nodeAddr: null, corridorId: null, mouseX: 0, mouseY: 0 };
        }}
      />
    </div>
  );
}
