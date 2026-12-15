import { computeAttestationHash } from './evidence.js';
import type {
  AgentLogEntry,
  CorridorClass,
  DeskPolicy,
  DeskPosition,
  DexTrade,
  NodeRole,
  OhlcvCandle,
  PoolSummary,
  RotationCorridor,
  TopologyNode,
  WalletCohort,
  WalletHop,
} from '../../../shared/types.js';

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function round2(val: number): number {
  return Number(val.toFixed(2));
}

interface WalletPoolActivity {
  poolAddress: string;
  symbol: string;
  buyCount: number;
  sellCount: number;
  buyVolumeUsd: number;
  sellVolumeUsd: number;
  bestBuyTx: { txHash: string; volumeUsd: number; tsMs: number } | null;
  bestSellTx: { txHash: string; volumeUsd: number; tsMs: number } | null;
  latestTxHash: string;
  latestTimestamp: string;
  latestTsMs: number;
}

export interface AuthorityStatus {
  mintAuthorityActive: boolean | null;
  freezeAuthorityActive: boolean | null;
}

export function buildRotationGraph(params: {
  pools: PoolSummary[];
  tradesByPool: Map<string, DexTrade[]>;
  tradesEvidenceByPool: Map<string, string>;
  authorityByMint: Map<string, AuthorityStatus>;
}): {
  nodes: TopologyNode[];
  corridors: RotationCorridor[];
  cohorts: WalletCohort[];
  totalTradesAnalyzed: number;
  uniqueWallets: number;
  rotatingWallets: number;
  totalRotatedUsd: number;
  capitalWaveCount: number;
  swarmClusterCount: number;
} {
  const { pools, tradesByPool, tradesEvidenceByPool, authorityByMint } = params;

  const poolByAddress = new Map<string, PoolSummary>();
  for (const p of pools) {
    if (!poolByAddress.has(p.address)) poolByAddress.set(p.address, p);
  }

  // Track wallet activity across every pool
  const walletActivity = new Map<string, Map<string, WalletPoolActivity>>();
  const uniqueWalletSet = new Set<string>();
  const uniqueTradersByPool = new Map<string, Set<string>>();
  let totalTradesAnalyzed = 0;

  for (const pool of poolByAddress.values()) {
    const trades = tradesByPool.get(pool.address) || [];
    const poolTraders = new Set<string>();

    for (const t of trades) {
      totalTradesAnalyzed += 1;
      const addr = (t.traderAddress || '').trim();
      if (!addr || addr === 'unknown') continue;

      uniqueWalletSet.add(addr);
      poolTraders.add(addr);

      let byPool = walletActivity.get(addr);
      if (!byPool) {
        byPool = new Map();
        walletActivity.set(addr, byPool);
      }

      let act = byPool.get(pool.address);
      if (!act) {
        act = {
          poolAddress: pool.address,
          symbol: pool.baseTokenSymbol,
          buyCount: 0,
          sellCount: 0,
          buyVolumeUsd: 0,
          sellVolumeUsd: 0,
          bestBuyTx: null,
          bestSellTx: null,
          latestTxHash: t.txHash,
          latestTimestamp: t.timestamp,
          latestTsMs: Date.parse(t.timestamp) || 0,
        };
        byPool.set(pool.address, act);
      }

      const tsMs = Date.parse(t.timestamp) || 0;
      if (tsMs >= act.latestTsMs) {
        act.latestTsMs = tsMs;
        act.latestTimestamp = t.timestamp;
        act.latestTxHash = t.txHash;
      }

      if (t.kind === 'buy') {
        act.buyCount += 1;
        act.buyVolumeUsd += t.volumeUsd;
        if (!act.bestBuyTx || t.volumeUsd > act.bestBuyTx.volumeUsd) {
          act.bestBuyTx = { txHash: t.txHash, volumeUsd: t.volumeUsd, tsMs };
        }
      } else {
        act.sellCount += 1;
        act.sellVolumeUsd += t.volumeUsd;
        if (!act.bestSellTx || t.volumeUsd > act.bestSellTx.volumeUsd) {
          act.bestSellTx = { txHash: t.txHash, volumeUsd: t.volumeUsd, tsMs };
        }
      }
    }

    uniqueTradersByPool.set(pool.address, poolTraders);
  }

  // Extract cross-pool wallet hops and build cohort summaries
  const corridorMap = new Map<
    string,
    {
      sourcePool: string;
      targetPool: string;
      wallets: Set<string>;
      directedHopCount: number;
      totalRotatedUsd: number;
      deltaSumSec: number;
      hops: WalletHop[];
    }
  >();

  const cohorts: WalletCohort[] = [];
  let rotatingWallets = 0;

  for (const [wallet, poolMap] of walletActivity.entries()) {
    if (poolMap.size < 2) continue;
    rotatingWallets += 1;

    const entries = Array.from(poolMap.values());
    let totalVol = 0;
    let buyVol = 0;
    let sellVol = 0;
    let directedHopsForWallet = 0;
    let latestTsMs = 0;
    let latestTxHash = entries[0].latestTxHash;
    let latestTimestamp = entries[0].latestTimestamp;

    for (const e of entries) {
      totalVol += e.buyVolumeUsd + e.sellVolumeUsd;
      buyVol += e.buyVolumeUsd;
      sellVol += e.sellVolumeUsd;
      if (e.latestTsMs >= latestTsMs) {
        latestTsMs = e.latestTsMs;
        latestTxHash = e.latestTxHash;
        latestTimestamp = e.latestTimestamp;
      }
    }

    // Pairwise cross-pool hops
    for (let i = 0; i < entries.length; i += 1) {
      for (let j = i + 1; j < entries.length; j += 1) {
        const a = entries[i];
        const b = entries[j];
        const poolA = poolByAddress.get(a.poolAddress);
        const poolB = poolByAddress.get(b.poolAddress);
        if (!poolA || !poolB) continue;

        const addHop = (
          src: WalletPoolActivity,
          dst: WalletPoolActivity,
          directionType: 'DIRECTED_HOP' | 'CO_ACTIVE',
          rotatedUsd: number,
          sellTxHash: string,
          buyTxHash: string,
          sellVolUsd: number,
          buyVolUsd: number,
          deltaSec: number,
        ) => {
          const key = `${src.poolAddress}->${dst.poolAddress}`;
          let agg = corridorMap.get(key);
          if (!agg) {
            agg = {
              sourcePool: src.poolAddress,
              targetPool: dst.poolAddress,
              wallets: new Set<string>(),
              directedHopCount: 0,
              totalRotatedUsd: 0,
              deltaSumSec: 0,
              hops: [],
            };
            corridorMap.set(key, agg);
          }

          agg.wallets.add(wallet);
          if (directionType === 'DIRECTED_HOP') {
            agg.directedHopCount += 1;
            directedHopsForWallet += 1;
          }
          agg.totalRotatedUsd += rotatedUsd;
          agg.deltaSumSec += deltaSec;
          agg.hops.push({
            wallet,
            sourcePool: src.poolAddress,
            sourceSymbol: src.symbol,
            targetPool: dst.poolAddress,
            targetSymbol: dst.symbol,
            sellTxHash,
            buyTxHash,
            sellVolumeUsd: round2(sellVolUsd),
            buyVolumeUsd: round2(buyVolUsd),
            rotatedUsd: round2(rotatedUsd),
            deltaSec: Math.round(deltaSec),
            directionType,
          });
        };

        const aToB = a.bestSellTx && b.bestBuyTx;
        const bToA = b.bestSellTx && a.bestBuyTx;

        if (aToB && (!bToA || a.sellVolumeUsd >= b.sellVolumeUsd)) {
          const rotated = Math.min(a.sellVolumeUsd, b.buyVolumeUsd);
          const delta = Math.abs(b.bestBuyTx!.tsMs - a.bestSellTx!.tsMs) / 1000;
          addHop(
            a,
            b,
            'DIRECTED_HOP',
            rotated,
            a.bestSellTx!.txHash,
            b.bestBuyTx!.txHash,
            a.sellVolumeUsd,
            b.buyVolumeUsd,
            delta,
          );
        } else if (bToA) {
          const rotated = Math.min(b.sellVolumeUsd, a.buyVolumeUsd);
          const delta = Math.abs(a.bestBuyTx!.tsMs - b.bestSellTx!.tsMs) / 1000;
          addHop(
            b,
            a,
            'DIRECTED_HOP',
            rotated,
            b.bestSellTx!.txHash,
            a.bestBuyTx!.txHash,
            b.sellVolumeUsd,
            a.buyVolumeUsd,
            delta,
          );
        } else {
          // Both pools share the same wallet side (co-active cohort allocation): orient toward higher 1h momentum
          const [src, dst] =
            poolB.priceChange1hPct >= poolA.priceChange1hPct ? [a, b] : [b, a];
          const srcVol = src.buyVolumeUsd + src.sellVolumeUsd;
          const dstVol = dst.buyVolumeUsd + dst.sellVolumeUsd;
          const coWeight = Math.min(srcVol, dstVol) * 0.5;
          const delta = Math.abs(dst.latestTsMs - src.latestTsMs) / 1000;
          addHop(
            src,
            dst,
            'CO_ACTIVE',
            coWeight,
            src.latestTxHash,
            dst.latestTxHash,
            srcVol,
            dstVol,
            delta,
          );
        }
      }
    }

    cohorts.push({
      wallet,
      poolCount: entries.length,
      pools: entries.map((e) => e.poolAddress),
      symbols: Array.from(new Set(entries.map((e) => e.symbol))),
      totalVolumeUsd: round2(totalVol),
      buyVolumeUsd: round2(buyVol),
      sellVolumeUsd: round2(sellVol),
      directedHops: directedHopsForWallet,
      latestTxHash,
      latestTimestamp,
    });
  }

  cohorts.sort((a, b) => {
    if (b.poolCount !== a.poolCount) return b.poolCount - a.poolCount;
    if (b.directedHops !== a.directedHops) return b.directedHops - a.directedHops;
    return b.totalVolumeUsd - a.totalVolumeUsd;
  });

  // Finalize corridors
  const inflowByPool = new Map<string, number>();
  const outflowByPool = new Map<string, number>();
  const degreeByPool = new Map<string, number>();

  const corridors: RotationCorridor[] = [];
  let totalRotatedUsd = 0;
  let capitalWaveCount = 0;
  let swarmClusterCount = 0;

  for (const [id, agg] of corridorMap.entries()) {
    const srcPool = poolByAddress.get(agg.sourcePool);
    const dstPool = poolByAddress.get(agg.targetPool);
    if (!srcPool || !dstPool) continue;

    const walletCount = agg.wallets.size;
    const rotated = round2(agg.totalRotatedUsd);
    const avgUsdPerWallet = walletCount > 0 ? round2(rotated / walletCount) : 0;
    totalRotatedUsd += rotated;

    let corridorClass: CorridorClass = 'ROTATION';
    if (rotated >= 2000 && avgUsdPerWallet >= 120) {
      corridorClass = 'CAPITAL_WAVE';
      capitalWaveCount += 1;
    } else if (walletCount >= 8 && avgUsdPerWallet < 75) {
      corridorClass = 'SWARM_CLUSTER';
      swarmClusterCount += 1;
    }

    inflowByPool.set(dstPool.address, (inflowByPool.get(dstPool.address) || 0) + rotated);
    outflowByPool.set(srcPool.address, (outflowByPool.get(srcPool.address) || 0) + rotated);
    degreeByPool.set(dstPool.address, (degreeByPool.get(dstPool.address) || 0) + 1);
    degreeByPool.set(srcPool.address, (degreeByPool.get(srcPool.address) || 0) + 1);

    // Deterministic conviction score (0-100)
    const walletScore = Math.min(35, walletCount * 8);
    const directedRatio = agg.hops.length > 0 ? agg.directedHopCount / agg.hops.length : 0;
    const directedScore = Math.round(directedRatio * 20);
    const volumeScore = Math.min(30, Math.round(Math.log10(Math.max(10, rotated)) * 5.2));
    const liqBonus = dstPool.reserveUsd >= 50_000 ? 15 : dstPool.reserveUsd >= 15_000 ? 8 : 0;
    const convictionScore = clamp(walletScore + directedScore + volumeScore + liqBonus, 8, 99);

    const evidenceIds = Array.from(
      new Set(
        [
          srcPool.evidenceId,
          dstPool.evidenceId,
          tradesEvidenceByPool.get(srcPool.address),
          tradesEvidenceByPool.get(dstPool.address),
        ].filter((x): x is string => Boolean(x)),
      ),
    );

    const sortedHops = [...agg.hops].sort((a, b) => b.rotatedUsd - a.rotatedUsd);

    corridors.push({
      id,
      sourcePool: srcPool.address,
      targetPool: dstPool.address,
      sourceSymbol: srcPool.baseTokenSymbol,
      targetSymbol: dstPool.baseTokenSymbol,
      sourceMint: srcPool.baseTokenMint,
      targetMint: dstPool.baseTokenMint,
      walletCount,
      directedHopCount: agg.directedHopCount,
      totalRotatedUsd: rotated,
      avgUsdPerWallet,
      corridorClass,
      avgDeltaSec: agg.hops.length > 0 ? Math.round(agg.deltaSumSec / agg.hops.length) : 0,
      convictionScore,
      sampleHops: sortedHops.slice(0, 12),
      evidenceIds,
    });
  }

  const classPriority = (cls: CorridorClass) =>
    cls === 'CAPITAL_WAVE' ? 2 : cls === 'ROTATION' ? 1 : 0;

  corridors.sort((a, b) => {
    const cp = classPriority(b.corridorClass) - classPriority(a.corridorClass);
    if (cp !== 0) return cp;
    if (b.totalRotatedUsd !== a.totalRotatedUsd) return b.totalRotatedUsd - a.totalRotatedUsd;
    return b.walletCount - a.walletCount;
  });

  // Finalize nodes with flow classification
  const nodes: TopologyNode[] = Array.from(poolByAddress.values()).map((p) => {
    const inflowUsd = round2(inflowByPool.get(p.address) || 0);
    const outflowUsd = round2(outflowByPool.get(p.address) || 0);
    const netRotationUsd = round2(inflowUsd - outflowUsd);
    const degree = degreeByPool.get(p.address) || 0;
    const auth = authorityByMint.get(p.baseTokenMint);

    let role: NodeRole = 'NEUTRAL';
    if (netRotationUsd > 100 && inflowUsd >= outflowUsd * 1.15) {
      role = 'INFLOW_SINK';
    } else if (netRotationUsd < -100 && outflowUsd >= inflowUsd * 1.15) {
      role = 'OUTFLOW_SOURCE';
    } else if (degree >= 3) {
      role = 'COHORT_HUB';
    }

    return {
      poolAddress: p.address,
      tokenMint: p.baseTokenMint,
      symbol: p.baseTokenSymbol,
      name: p.baseTokenName,
      dex: p.dex,
      priceUsd: p.priceUsd,
      reserveUsd: round2(p.reserveUsd),
      volume24hUsd: round2(p.volume24hUsd),
      volume1hUsd: round2(p.volume1hUsd),
      priceChange1hPct: round2(p.priceChange1hPct),
      priceChange24hPct: round2(p.priceChange24hPct),
      buys1h: p.buys1h,
      sells1h: p.sells1h,
      tradeCount: (tradesByPool.get(p.address) || []).length,
      uniqueTraders: uniqueTradersByPool.get(p.address)?.size || 0,
      inflowUsd,
      outflowUsd,
      netRotationUsd,
      role,
      mintAuthorityActive: auth?.mintAuthorityActive ?? null,
      freezeAuthorityActive: auth?.freezeAuthorityActive ?? null,
      evidenceId: p.evidenceId,
      tradesEvidenceId: tradesEvidenceByPool.get(p.address) || null,
    };
  });

  return {
    nodes,
    corridors,
    cohorts: cohorts.slice(0, 60),
    totalTradesAnalyzed,
    uniqueWallets: uniqueWalletSet.size,
    rotatingWallets,
    totalRotatedUsd: round2(totalRotatedUsd),
    capitalWaveCount,
    swarmClusterCount,
  };
}

export function computeOhlcvSummary(candles: OhlcvCandle[]): {
  periodReturnPct: number;
  maxDrawdownPct: number;
} {
  if (candles.length < 2) return { periodReturnPct: 0, maxDrawdownPct: 0 };
  const first = candles[0];
  const last = candles[candles.length - 1];
  const periodReturnPct =
    first.open > 0 ? round2(((last.close - first.open) / first.open) * 100) : 0;

  let peak = candles[0].high;
  let maxDd = 0;
  for (const c of candles) {
    if (c.high > peak) peak = c.high;
    if (peak > 0) {
      const dd = ((peak - c.low) / peak) * 100;
      if (dd > maxDd) maxDd = dd;
    }
  }
  return {
    periodReturnPct,
    maxDrawdownPct: round2(clamp(maxDd, 0, 100)),
  };
}

export function evaluateDeskTriggers(params: {
  nodes: TopologyNode[];
  corridors: RotationCorridor[];
  positions: DeskPosition[];
  policy: DeskPolicy;
}): DeskPosition[] {
  const { nodes, corridors, positions, policy } = params;
  const nodeByPool = new Map<string, TopologyNode>();
  for (const n of nodes) nodeByPool.set(n.poolAddress, n);

  const nowIso = new Date().toISOString();
  const updated: DeskPosition[] = positions.map((pos) => {
    if (pos.status !== 'OPEN') return pos;
    const liveNode = nodeByPool.get(pos.targetPool);
    if (!liveNode || liveNode.priceUsd <= 0 || pos.entryPriceUsd <= 0) return pos;

    const pnlPct = round2(((liveNode.priceUsd - pos.entryPriceUsd) / pos.entryPriceUsd) * 100);
    let nextStatus: DeskPosition['status'] = 'OPEN';
    let closedAt: string | null = null;

    if (pnlPct >= policy.takeProfitPct) {
      nextStatus = 'CLOSED_TP';
      closedAt = nowIso;
    } else if (pnlPct <= -policy.stopLossPct) {
      nextStatus = 'CLOSED_SL';
      closedAt = nowIso;
    } else if (
      liveNode.role === 'OUTFLOW_SOURCE' &&
      liveNode.outflowUsd > liveNode.inflowUsd * 2.2 &&
      liveNode.outflowUsd > 2500
    ) {
      nextStatus = 'CLOSED_REVERSAL';
      closedAt = nowIso;
    }

    return {
      ...pos,
      markPriceUsd: liveNode.priceUsd,
      pnlPct,
      status: nextStatus,
      closedAt,
      markEvidenceId: liveNode.evidenceId,
    };
  });

  const openPools = new Set(
    updated.filter((p) => p.status === 'OPEN').map((p) => p.targetPool),
  );
  const justClosedPools = new Set(
    updated.filter((p) => p.closedAt === nowIso).map((p) => p.targetPool),
  );
  let openCount = openPools.size;

  for (const c of corridors) {
    if (openCount >= 6) break;
    if (openPools.has(c.targetPool) || justClosedPools.has(c.targetPool)) continue;

    const dest = nodeByPool.get(c.targetPool);
    if (!dest || dest.priceUsd <= 0) continue;
    if (dest.reserveUsd < policy.minDestLiquidityUsd) continue;
    if (c.walletCount < policy.minRotatingWallets) continue;
    if (c.totalRotatedUsd < policy.minRotatedUsd) continue;
    if (
      policy.requireRenouncedAuthorities &&
      (dest.mintAuthorityActive === true || dest.freezeAuthorityActive === true)
    ) {
      continue;
    }

    const digest = computeAttestationHash({
      corridorId: c.id,
      targetMint: c.targetMint,
      entryPriceUsd: dest.priceUsd,
      walletCount: c.walletCount,
      totalRotatedUsd: c.totalRotatedUsd,
      openedAt: nowIso,
    });

    updated.unshift({
      id: `desk-${c.targetSymbol}-${Date.now().toString(36).slice(-4)}`,
      openedAt: nowIso,
      closedAt: null,
      status: 'OPEN',
      corridorId: c.id,
      sourceSymbol: c.sourceSymbol,
      targetSymbol: c.targetSymbol,
      targetMint: c.targetMint,
      targetPool: c.targetPool,
      entryPriceUsd: dest.priceUsd,
      markPriceUsd: dest.priceUsd,
      pnlPct: 0,
      rotatingWalletsAtEntry: c.walletCount,
      rotatedUsdAtEntry: c.totalRotatedUsd,
      destLiquidityUsd: dest.reserveUsd,
      jupiterSpreadBps: null,
      attestationHash: digest,
      entryEvidenceId: dest.evidenceId,
      markEvidenceId: dest.evidenceId,
    });

    openPools.add(c.targetPool);
    openCount += 1;
  }

  return updated.slice(0, 30);
}

export function buildCycleAgentLogs(params: {
  cycle: number;
  nodes: TopologyNode[];
  corridors: RotationCorridor[];
  prevPositions: DeskPosition[];
  nextPositions: DeskPosition[];
  batchRpcEvidenceId: string | null;
}): AgentLogEntry[] {
  const { cycle, nodes, corridors, prevPositions, nextPositions, batchRpcEvidenceId } = params;
  const nowIso = new Date().toISOString();
  const entries: AgentLogEntry[] = [];

  const topWave = corridors.find((c) => c.corridorClass === 'CAPITAL_WAVE') || corridors[0];
  if (topWave) {
    entries.push({
      id: `log-c${cycle}-wave`,
      timestamp: nowIso,
      cycle,
      level: 'signal',
      headline: `${topWave.sourceSymbol} -> ${topWave.targetSymbol}: $${Math.round(topWave.totalRotatedUsd).toLocaleString('en-US')} rotated (${topWave.walletCount}w)`,
      detail: `Classified ${topWave.corridorClass.replace('_', ' ')} ($${topWave.avgUsdPerWallet}/wallet, avg hop ${topWave.avgDeltaSec}s).`,
      corridorId: topWave.id,
      evidenceIds: topWave.evidenceIds.slice(0, 2),
    });
  }

  const topSwarm = corridors.find((c) => c.corridorClass === 'SWARM_CLUSTER');
  if (topSwarm) {
    entries.push({
      id: `log-c${cycle}-swarm`,
      timestamp: nowIso,
      cycle,
      level: 'swarm',
      headline: `Swarm detected: ${topSwarm.walletCount} wallets synchronized ${topSwarm.sourceSymbol} -> ${topSwarm.targetSymbol}`,
      detail: `Micro-ticket cohort averaging $${topSwarm.avgUsdPerWallet}/wallet across ${topSwarm.directedHopCount} directed hops.`,
      corridorId: topSwarm.id,
      evidenceIds: topSwarm.evidenceIds.slice(0, 2),
    });
  }

  const prevIds = new Set(prevPositions.map((p) => p.id));
  const newlyOpened = nextPositions.filter((p) => !prevIds.has(p.id));
  for (const pos of newlyOpened.slice(0, 2)) {
    entries.push({
      id: `log-c${cycle}-open-${pos.targetSymbol}`,
      timestamp: nowIso,
      cycle,
      level: 'desk',
      headline: `Desk OPENED ${pos.sourceSymbol} -> ${pos.targetSymbol} @ $${pos.entryPriceUsd.toPrecision(4)}`,
      detail: `Passed liquidity ($${Math.round(pos.destLiquidityUsd).toLocaleString('en-US')}) & authority gates (${pos.rotatingWalletsAtEntry}w).`,
      targetPool: pos.targetPool,
      corridorId: pos.corridorId,
      evidenceIds: [pos.entryEvidenceId],
    });
  }

  const prevOpen = new Set(prevPositions.filter((p) => p.status === 'OPEN').map((p) => p.id));
  const newlyClosed = nextPositions.filter((p) => prevOpen.has(p.id) && p.status !== 'OPEN');
  for (const pos of newlyClosed.slice(0, 2)) {
    entries.push({
      id: `log-c${cycle}-close-${pos.targetSymbol}`,
      timestamp: nowIso,
      cycle,
      level: 'desk',
      headline: `Desk ${pos.status} on ${pos.targetSymbol} (${pos.pnlPct >= 0 ? '+' : ''}${pos.pnlPct}%)`,
      detail: `Marked from $${pos.entryPriceUsd.toPrecision(4)} to $${pos.markPriceUsd.toPrecision(4)}.`,
      targetPool: pos.targetPool,
      evidenceIds: [pos.markEvidenceId],
    });
  }

  if (batchRpcEvidenceId) {
    const activeAuthCount = nodes.filter(
      (n) => n.mintAuthorityActive === true || n.freezeAuthorityActive === true,
    ).length;
    entries.push({
      id: `log-c${cycle}-rpc`,
      timestamp: nowIso,
      cycle,
      level: 'rpc',
      headline: `Solana RPC verified ${nodes.length} mints (${activeAuthCount} mutable)`,
      detail: `Single batched getMultipleAccounts audit completed across active topology.`,
      evidenceIds: [batchRpcEvidenceId],
    });
  }

  return entries;
}
