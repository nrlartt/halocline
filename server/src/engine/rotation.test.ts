import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCycleAgentLogs,
  buildRotationGraph,
  computeOhlcvSummary,
  evaluateDeskTriggers,
} from './rotation.js';
import { answerGroundedQuery } from './brief.js';
import { computeAttestationHash, verifyNumericGrounding } from './evidence.js';
import type { DeskPolicy, DeskState, DexTrade, OhlcvCandle, PoolSummary, TopologyGraph } from '../../../shared/types.js';

function makePool(address: string, symbol: string, overrides: Partial<PoolSummary> = {}): PoolSummary {
  return {
    address,
    name: `${symbol} / SOL`,
    dex: 'raydium',
    baseTokenMint: `Mint_${symbol}`,
    baseTokenSymbol: symbol,
    baseTokenName: `${symbol} Token`,
    quoteTokenMint: 'So11111111111111111111111111111111111111112',
    quoteTokenSymbol: 'SOL',
    priceUsd: 1.2,
    fdvUsd: 12_000_000,
    marketCapUsd: 12_000_000,
    reserveUsd: 180_000,
    volume24hUsd: 420_000,
    volume1hUsd: 45_000,
    priceChange5mPct: 1.2,
    priceChange1hPct: 6.4,
    priceChange6hPct: 12.1,
    priceChange24hPct: 18.5,
    buys1h: 120,
    sells1h: 65,
    buys24h: 1100,
    sells24h: 820,
    uniqueBuyers24h: 410,
    uniqueSellers24h: 320,
    poolCreatedAt: '2026-12-01T00:00:00Z',
    gtScore: 84,
    evidenceId: `cg-${symbol}`,
    ...overrides,
  };
}

function makeTrade(
  wallet: string,
  kind: 'buy' | 'sell',
  volumeUsd: number,
  minutesAgo: number,
  txHash: string,
): DexTrade {
  return {
    txHash,
    blockNumber: 300_000_000,
    timestamp: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
    kind,
    traderAddress: wallet,
    fromTokenAmount: volumeUsd,
    toTokenAmount: volumeUsd,
    priceUsd: 1.2,
    volumeUsd,
    isAnomalous: false,
  };
}

describe('Cross-Pool Capital Rotation Graph Engine', () => {
  it('extracts directed wallet hops (sell Pool A -> buy Pool B) and ranks corridors & cohorts', () => {
    const poolA = makePool('PoolAAA', 'ALPHA', { priceChange1hPct: -4.2 });
    const poolB = makePool('PoolBBB', 'BETA', { priceChange1hPct: 19.5 });

    const tradesByPool = new Map<string, DexTrade[]>([
      [
        'PoolAAA',
        [
          makeTrade('Wallet1', 'sell', 4200, 12, 'txA1'),
          makeTrade('Wallet2', 'sell', 2800, 9, 'txA2'),
          makeTrade('SoloWallet', 'buy', 500, 5, 'txA3'),
        ],
      ],
      [
        'PoolBBB',
        [
          makeTrade('Wallet1', 'buy', 4000, 6, 'txB1'),
          makeTrade('Wallet2', 'buy', 3100, 4, 'txB2'),
        ],
      ],
    ]);

    const graph = buildRotationGraph({
      pools: [poolA, poolB],
      tradesByPool,
      tradesEvidenceByPool: new Map([
        ['PoolAAA', 'cg-0010'],
        ['PoolBBB', 'cg-0011'],
      ]),
      authorityByMint: new Map([
        ['Mint_ALPHA', { mintAuthorityActive: false, freezeAuthorityActive: false }],
        ['Mint_BETA', { mintAuthorityActive: false, freezeAuthorityActive: false }],
      ]),
    });

    assert.equal(graph.rotatingWallets, 2);
    assert.equal(graph.corridors.length, 1);

    const c = graph.corridors[0];
    assert.equal(c.sourceSymbol, 'ALPHA');
    assert.equal(c.targetSymbol, 'BETA');
    assert.equal(c.walletCount, 2);
    assert.equal(c.directedHopCount, 2);
    // Wallet1 rotated min(4200,4000)=4000, Wallet2 rotated min(2800,3100)=2800 -> 6800
    assert.equal(c.totalRotatedUsd, 6800);

    const nodeA = graph.nodes.find((n) => n.symbol === 'ALPHA')!;
    const nodeB = graph.nodes.find((n) => n.symbol === 'BETA')!;
    assert.equal(nodeA.role, 'OUTFLOW_SOURCE');
    assert.equal(nodeB.role, 'INFLOW_SINK');
    assert.equal(graph.cohorts[0].wallet, 'Wallet1');
  });
});

describe('Autonomous Desk Triggers & OHLCV Metrics', () => {
  it('computes OHLCV period return and max drawdown accurately', () => {
    const candles: OhlcvCandle[] = [
      { timestamp: 1000, open: 10, high: 12, low: 9, close: 11, volumeUsd: 10_000 },
      { timestamp: 2000, open: 11, high: 20, low: 10, close: 15, volumeUsd: 25_000 },
      { timestamp: 3000, open: 15, high: 16, low: 10, close: 12, volumeUsd: 18_000 },
    ];
    const summary = computeOhlcvSummary(candles);
    assert.equal(summary.periodReturnPct, 20);
    assert.equal(summary.maxDrawdownPct, 50); // peak 20 -> low 10
  });

  it('opens verified positions on qualifying corridors and closes on take-profit', () => {
    const poolA = makePool('PoolAAA', 'ALPHA');
    const poolB = makePool('PoolBBB', 'BETA', { priceUsd: 2.0, reserveUsd: 120_000 });

    const graph = buildRotationGraph({
      pools: [poolA, poolB],
      tradesByPool: new Map([
        ['PoolAAA', [makeTrade('W1', 'sell', 5000, 10, 's1'), makeTrade('W2', 'sell', 4000, 8, 's2')]],
        ['PoolBBB', [makeTrade('W1', 'buy', 5000, 5, 'b1'), makeTrade('W2', 'buy', 4000, 3, 'b2')]],
      ]),
      tradesEvidenceByPool: new Map(),
      authorityByMint: new Map([
        ['Mint_BETA', { mintAuthorityActive: false, freezeAuthorityActive: false }],
      ]),
    });

    const policy: DeskPolicy = {
      minDestLiquidityUsd: 25_000,
      minRotatingWallets: 2,
      minRotatedUsd: 2500,
      maxJupiterSpreadBps: 250,
      requireRenouncedAuthorities: true,
      takeProfitPct: 12,
      stopLossPct: 8,
      intervalSec: 150,
    };

    const opened = evaluateDeskTriggers({
      nodes: graph.nodes,
      corridors: graph.corridors,
      positions: [],
      policy,
    });
    assert.equal(opened.length, 1);
    assert.equal(opened[0].status, 'OPEN');
    assert.equal(opened[0].targetSymbol, 'BETA');

    // Simulate BETA rising +15% -> triggers CLOSED_TP
    const pumpedNodes = graph.nodes.map((n) =>
      n.symbol === 'BETA' ? { ...n, priceUsd: 2.3 } : n,
    );
    const closed = evaluateDeskTriggers({
      nodes: pumpedNodes,
      corridors: graph.corridors,
      positions: opened,
      policy,
    });
    assert.equal(closed[0].status, 'CLOSED_TP');
    assert.equal(closed[0].pnlPct, 15);
  });

  it('verifies SHA-256 canonical digest and numeric grounding checker', () => {
    const d1 = computeAttestationHash({ z: 1, a: [2, 3] });
    const d2 = computeAttestationHash({ a: [2, 3], z: 1 });
    assert.equal(d1, d2);

    const pass = verifyNumericGrounding('Rotated $6,800 [cg-0001] across 2 wallets.', [6800, 2]);
    assert.equal(pass.verified, true);
    const fail = verifyNumericGrounding('Rotated $6,800 with 999% return.', [6800]);
    assert.equal(fail.verified, false);
  });

  it('distinguishes CAPITAL_WAVE vs SWARM_CLUSTER and builds grounded agent logs', () => {
    const pSrc = makePool('PSrc', 'SRC');
    const pWave = makePool('PWave', 'WAVE');
    const pSwarm = makePool('PSwarm', 'SWARM');

    const srcTrades: DexTrade[] = [
      makeTrade('Whale1', 'sell', 3500, 10, 'w1s'),
      makeTrade('Whale2', 'sell', 3200, 9, 'w2s'),
      ...Array.from({ length: 10 }, (_, idx) => makeTrade(`Bot${idx}`, 'sell', 15, 8, `b${idx}s`)),
    ];
    const waveTrades: DexTrade[] = [
      makeTrade('Whale1', 'buy', 3400, 4, 'w1b'),
      makeTrade('Whale2', 'buy', 3100, 3, 'w2b'),
    ];
    const swarmTrades: DexTrade[] = Array.from({ length: 10 }, (_, idx) =>
      makeTrade(`Bot${idx}`, 'buy', 14, 2, `b${idx}b`),
    );

    const g = buildRotationGraph({
      pools: [pSrc, pWave, pSwarm],
      tradesByPool: new Map([
        ['PSrc', srcTrades],
        ['PWave', waveTrades],
        ['PSwarm', swarmTrades],
      ]),
      tradesEvidenceByPool: new Map([
        ['PSrc', 'cg-0001'],
        ['PWave', 'cg-0002'],
        ['PSwarm', 'cg-0003'],
      ]),
      authorityByMint: new Map([
        ['Mint_WAVE', { mintAuthorityActive: false, freezeAuthorityActive: false }],
        ['Mint_SWARM', { mintAuthorityActive: true, freezeAuthorityActive: false }],
      ]),
    });

    assert.equal(g.capitalWaveCount, 1);
    assert.equal(g.swarmClusterCount, 1);
    assert.equal(g.corridors[0].corridorClass, 'CAPITAL_WAVE');
    assert.equal(g.corridors[1].corridorClass, 'SWARM_CLUSTER');

    const logs = buildCycleAgentLogs({
      cycle: 1,
      nodes: g.nodes,
      corridors: g.corridors,
      prevPositions: [],
      nextPositions: [],
      batchRpcEvidenceId: 'sol-0009',
    });
    assert.ok(logs.some((l) => l.level === 'signal'));
    assert.ok(logs.some((l) => l.level === 'swarm'));
    assert.ok(logs.some((l) => l.level === 'rpc'));

    const topo: TopologyGraph = {
      cycleCount: 1,
      scanning: false,
      paused: false,
      scannedAt: new Date().toISOString(),
      nextScanAt: null,
      durationMs: 120,
      tierMode: 'pro',
      poolCount: g.nodes.length,
      totalTradesAnalyzed: g.totalTradesAnalyzed,
      uniqueWallets: g.uniqueWallets,
      rotatingWallets: g.rotatingWallets,
      totalRotatedUsd: g.totalRotatedUsd,
      capitalWaveCount: g.capitalWaveCount,
      swarmClusterCount: g.swarmClusterCount,
      lastError: null,
      nodes: g.nodes,
      corridors: g.corridors,
      cohorts: g.cohorts,
      agentLog: logs,
      evidenceIds: ['cg-0001', 'cg-0002', 'cg-0003'],
    };

    const deskState: DeskState = {
      policy: {
        minDestLiquidityUsd: 25_000,
        minRotatingWallets: 2,
        minRotatedUsd: 1500,
        maxJupiterSpreadBps: 250,
        requireRenouncedAuthorities: true,
        takeProfitPct: 12,
        stopLossPct: 8,
        intervalSec: 60,
      },
      positions: [],
      equityHistory: [],
      openCount: 0,
      closedCount: 0,
      avgPnlPct: 0,
      winRatePct: 0,
      lastEvaluatedAt: null,
    };

    const qWave = answerGroundedQuery('Strongest whale capital waves', topo, deskState);
    assert.equal(qWave.intent, 'capital_waves');
    assert.equal(qWave.groundingVerified, true);
    assert.ok(qWave.claims.length >= 1);

    const qAuth = answerGroundedQuery('Which pools have mutable mint authority?', topo, deskState);
    assert.equal(qAuth.intent, 'authority_audit');
    assert.equal(qAuth.groundingVerified, true);
    assert.ok(qAuth.claims.some((c) => c.severity === 'critical'));

    const qSwarm = answerGroundedQuery('Flagged sniper swarms', topo, deskState);
    assert.equal(qSwarm.intent, 'swarm_audit');
    assert.equal(qSwarm.groundingVerified, true);
  });
});
