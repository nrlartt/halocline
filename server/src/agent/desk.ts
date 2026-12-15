import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { coingeckoClient } from '../clients/coingecko.js';
import { jupiterClient } from '../clients/jupiter.js';
import { isValidSolanaAddress, solanaRpcClient } from '../clients/solana.js';
import { appConfig } from '../config/env.js';
import { computeAttestationHash } from '../engine/evidence.js';
import {
  buildCycleAgentLogs,
  buildRotationGraph,
  computeOhlcvSummary,
  evaluateDeskTriggers,
  round2,
  type AuthorityStatus,
} from '../engine/rotation.js';
import type {
  AgentLogEntry,
  DeskPolicy,
  DeskPosition,
  DeskState,
  DexTrade,
  EquityPoint,
  GuardQuoteResponse,
  PoolInspection,
  PoolSummary,
  SectorPulseResponse,
  TopologyGraph,
  WalletHop,
  WalletOnchainSnapshot,
} from '../../../shared/types.js';

class HaloclineAgent extends EventEmitter {
  private scanning = false;
  private paused = false;
  private cycleCount = 0;
  private scannedAt: string | null = null;
  private nextScanAt: string | null = null;
  private durationMs: number | null = null;
  private lastError: string | null = null;
  private timer: NodeJS.Timeout | null = null;

  private customPools = new Map<string, PoolSummary>();
  private authorityCache = new Map<string, AuthorityStatus>();

  private graph: TopologyGraph = {
    cycleCount: 0,
    scanning: false,
    paused: false,
    scannedAt: null,
    nextScanAt: null,
    durationMs: null,
    tierMode: coingeckoClient.getActiveTier(),
    poolCount: 0,
    totalTradesAnalyzed: 0,
    uniqueWallets: 0,
    rotatingWallets: 0,
    totalRotatedUsd: 0,
    capitalWaveCount: 0,
    swarmClusterCount: 0,
    lastError: null,
    nodes: [],
    corridors: [],
    cohorts: [],
    agentLog: [],
    evidenceIds: [],
  };
  private agentLogHistory: AgentLogEntry[] = [];

  private deskPolicy: DeskPolicy = {
    minDestLiquidityUsd: 25_000,
    minRotatingWallets: 2,
    minRotatedUsd: 1_500,
    maxJupiterSpreadBps: 250,
    requireRenouncedAuthorities: true,
    takeProfitPct: 12,
    stopLossPct: 8,
    intervalSec: coingeckoClient.isProOrAnalyst() ? 60 : Math.max(120, appConfig.patrolIntervalSec),
  };

  private deskPositions: DeskPosition[] = [];
  private equityHistory: EquityPoint[] = [];
  private deskLastEvaluatedAt: string | null = null;
  private stateFilePath = path.join(appConfig.rootDir, 'data', 'state.json');

  constructor() {
    super();
    this.loadPersistedState();
  }

  private loadPersistedState(): void {
    try {
      if (!fs.existsSync(this.stateFilePath)) return;
      const raw = JSON.parse(fs.readFileSync(this.stateFilePath, 'utf8')) as {
        deskPolicy?: Partial<DeskPolicy>;
        deskPositions?: DeskPosition[];
        equityHistory?: EquityPoint[];
        agentLogHistory?: AgentLogEntry[];
      };
      if (raw.deskPolicy && typeof raw.deskPolicy === 'object') {
        this.deskPolicy = { ...this.deskPolicy, ...raw.deskPolicy };
      }
      if (Array.isArray(raw.deskPositions)) {
        this.deskPositions = raw.deskPositions.slice(0, 30);
      }
      if (Array.isArray(raw.equityHistory)) {
        this.equityHistory = raw.equityHistory.slice(-120);
      }
      if (Array.isArray(raw.agentLogHistory)) {
        this.agentLogHistory = raw.agentLogHistory.slice(0, 40);
      }
    } catch {
      // Ignore corrupt or missing local state file
    }
  }

  private savePersistedState(): void {
    try {
      const dir = path.dirname(this.stateFilePath);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        this.stateFilePath,
        JSON.stringify(
          {
            deskPolicy: this.deskPolicy,
            deskPositions: this.deskPositions,
            equityHistory: this.equityHistory,
            agentLogHistory: this.agentLogHistory,
          },
          null,
          2,
        ),
      );
    } catch {
      // Non-fatal persistence error
    }
  }

  start(): void {
    if (this.timer) return;
    void this.runScanCycle();
    this.scheduleNext();
  }

  stop(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private scheduleNext(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.paused) {
      this.nextScanAt = null;
      return;
    }
    const sec = coingeckoClient.isProOrAnalyst()
      ? Math.max(45, this.deskPolicy.intervalSec)
      : Math.max(120, this.deskPolicy.intervalSec);
    this.nextScanAt = new Date(Date.now() + sec * 1000).toISOString();
    this.timer = setTimeout(() => {
      void this.runScanCycle().finally(() => this.scheduleNext());
    }, sec * 1000);
  }

  setPaused(paused: boolean): TopologyGraph {
    this.paused = paused;
    if (paused) {
      if (this.timer) {
        clearTimeout(this.timer);
        this.timer = null;
      }
      this.nextScanAt = null;
    } else {
      this.scheduleNext();
    }
    this.graph = { ...this.graph, paused: this.paused, nextScanAt: this.nextScanAt };
    this.emit('update', this.graph);
    return this.graph;
  }

  getTopology(): TopologyGraph {
    return this.graph;
  }

  getDeskState(): DeskState {
    const openCount = this.deskPositions.filter((p) => p.status === 'OPEN').length;
    const closed = this.deskPositions.filter((p) => p.status !== 'OPEN');
    const avgPnlPct =
      this.deskPositions.length > 0
        ? round2(
            this.deskPositions.reduce((s, p) => s + p.pnlPct, 0) /
              this.deskPositions.length,
          )
        : 0;
    const wins = closed.filter((p) => p.pnlPct > 0).length;
    const winRatePct = closed.length > 0 ? round2((wins / closed.length) * 100) : 0;

    return {
      policy: { ...this.deskPolicy },
      positions: this.deskPositions,
      equityHistory: this.equityHistory,
      openCount,
      closedCount: closed.length,
      avgPnlPct,
      winRatePct,
      lastEvaluatedAt: this.deskLastEvaluatedAt,
    };
  }

  resetDesk(): DeskState {
    this.deskPositions = [];
    this.equityHistory = [];
    this.deskLastEvaluatedAt = new Date().toISOString();
    this.savePersistedState();
    return this.getDeskState();
  }

  async getSectorPulse(): Promise<SectorPulseResponse> {
    const res = await coingeckoClient.getSolanaSectorPulse();
    return {
      updatedAt: new Date().toISOString(),
      sectors: res.sectors,
      evidenceId: res.evidenceId,
    };
  }

  updateDeskPolicy(partial: Partial<DeskPolicy>): DeskState {
    if (typeof partial.minDestLiquidityUsd === 'number' && partial.minDestLiquidityUsd >= 0) {
      this.deskPolicy.minDestLiquidityUsd = partial.minDestLiquidityUsd;
    }
    if (typeof partial.minRotatingWallets === 'number' && partial.minRotatingWallets >= 1) {
      this.deskPolicy.minRotatingWallets = Math.round(partial.minRotatingWallets);
    }
    if (typeof partial.minRotatedUsd === 'number' && partial.minRotatedUsd >= 0) {
      this.deskPolicy.minRotatedUsd = partial.minRotatedUsd;
    }
    if (typeof partial.takeProfitPct === 'number' && partial.takeProfitPct > 0) {
      this.deskPolicy.takeProfitPct = partial.takeProfitPct;
    }
    if (typeof partial.stopLossPct === 'number' && partial.stopLossPct > 0) {
      this.deskPolicy.stopLossPct = partial.stopLossPct;
    }
    if (typeof partial.requireRenouncedAuthorities === 'boolean') {
      this.deskPolicy.requireRenouncedAuthorities = partial.requireRenouncedAuthorities;
    }

    this.deskPositions = evaluateDeskTriggers({
      nodes: this.graph.nodes,
      corridors: this.graph.corridors,
      positions: this.deskPositions,
      policy: this.deskPolicy,
    });
    this.deskLastEvaluatedAt = new Date().toISOString();
    return this.getDeskState();
  }

  async injectMint(mintRaw: string): Promise<TopologyGraph> {
    const mint = mintRaw.trim();
    if (!isValidSolanaAddress(mint)) {
      throw new Error(`Invalid Solana mint address: ${mint}`);
    }
    const res = await coingeckoClient.getTokenWithPools(mint);
    const best = [...res.pools].sort((a, b) => b.reserveUsd - a.reserveUsd)[0];
    if (!best) {
      throw new Error(`No Solana liquidity pools found for mint ${mint}`);
    }
    if (!best.baseTokenMint) best.baseTokenMint = mint;
    if (best.baseTokenSymbol === 'TOKEN') best.baseTokenSymbol = res.token.symbol;
    this.customPools.set(best.address, best);
    return this.runScanCycle();
  }

  async runScanCycle(): Promise<TopologyGraph> {
    if (this.scanning) return this.graph;
    this.scanning = true;
    this.graph = { ...this.graph, scanning: true };
    this.emit('update', this.graph);

    const started = performance.now();

    try {
      const isPro = coingeckoClient.isProOrAnalyst();
      const targetPoolCount = isPro ? 16 : 8;

      const trendingRes = await coingeckoClient.getTrendingPools(1);
      const poolCandidates: PoolSummary[] = [...trendingRes.pools];

      if (isPro) {
        const [megaRes, newRes] = await Promise.all([
          coingeckoClient.getMegafilterPools(25_000).catch(() => null),
          coingeckoClient.getNewPools(1).catch(() => null),
        ]);
        if (megaRes) poolCandidates.push(...megaRes.pools);
        if (newRes) poolCandidates.push(...newRes.pools);
      }

      const selected = new Map<string, PoolSummary>();
      for (const custom of this.customPools.values()) {
        selected.set(custom.address, custom);
      }
      for (const p of poolCandidates) {
        if (!p.address || !p.baseTokenMint) continue;
        if (!selected.has(p.address)) {
          selected.set(p.address, p);
        }
        if (selected.size >= targetPoolCount) break;
      }

      const poolList = Array.from(selected.values());
      const tradesByPool = new Map<string, DexTrade[]>();
      const tradesEvidenceByPool = new Map<string, string>();
      const evidenceIds = new Set<string>([trendingRes.evidenceId]);

      // Fetch recent swap tape with polite pacing to stay well under public RPM limits
      const batchSize = isPro ? 6 : 3;
      for (let i = 0; i < poolList.length; i += batchSize) {
        const slice = poolList.slice(i, i + batchSize);
        await Promise.all(
          slice.map(async (p) => {
            try {
              const tr = await coingeckoClient.getPoolTrades(p.address, p.name);
              tradesByPool.set(p.address, tr.trades);
              tradesEvidenceByPool.set(p.address, tr.evidenceId);
              evidenceIds.add(tr.evidenceId);
            } catch {
              tradesByPool.set(p.address, []);
            }
          }),
        );
        if (!isPro && i + batchSize < poolList.length) {
          await new Promise((r) => setTimeout(r, 350));
        }
      }

      // Batched Solana Mainnet RPC verification across all pool mints in 1 JSON-RPC call
      const mintsToCheck = Array.from(
        new Set(poolList.map((p) => p.baseTokenMint).filter((m) => m && !this.authorityCache.has(m))),
      );
      let batchRpcEvidenceId: string | null = null;
      if (mintsToCheck.length > 0) {
        const batchRes = await solanaRpcClient.getBatchMintSecurity(mintsToCheck);
        batchRpcEvidenceId = batchRes.evidenceId;
        if (batchRes.evidenceId) evidenceIds.add(batchRes.evidenceId);
        for (const [mint, st] of batchRes.results.entries()) {
          this.authorityCache.set(mint, {
            mintAuthorityActive: st.mintAuthorityActive,
            freezeAuthorityActive: st.freezeAuthorityActive,
          });
        }
      }

      const finalized = buildRotationGraph({
        pools: poolList,
        tradesByPool,
        tradesEvidenceByPool,
        authorityByMint: this.authorityCache,
      });

      this.cycleCount += 1;
      this.scannedAt = new Date().toISOString();
      this.durationMs = Math.round(performance.now() - started);
      this.lastError = null;

      const prevPositions = [...this.deskPositions];
      this.deskPositions = evaluateDeskTriggers({
        nodes: finalized.nodes,
        corridors: finalized.corridors,
        positions: this.deskPositions,
        policy: this.deskPolicy,
      });
      this.deskLastEvaluatedAt = this.scannedAt;

      const openCountNow = this.deskPositions.filter((p) => p.status === 'OPEN').length;
      const closedCountNow = this.deskPositions.length - openCountNow;
      const cumulativePnlPct =
        this.deskPositions.length > 0
          ? round2(
              this.deskPositions.reduce((s, p) => s + p.pnlPct, 0) /
                this.deskPositions.length,
            )
          : 0;
      this.equityHistory = [
        ...this.equityHistory,
        {
          cycle: this.cycleCount,
          timestamp: this.scannedAt,
          cumulativePnlPct,
          openCount: openCountNow,
          closedCount: closedCountNow,
          totalRotatedUsd: finalized.totalRotatedUsd,
        },
      ].slice(-120);

      const cycleLogs = buildCycleAgentLogs({
        cycle: this.cycleCount,
        nodes: finalized.nodes,
        corridors: finalized.corridors,
        prevPositions,
        nextPositions: this.deskPositions,
        batchRpcEvidenceId,
      });
      this.agentLogHistory = [...cycleLogs, ...this.agentLogHistory].slice(0, 40);

      this.graph = {
        cycleCount: this.cycleCount,
        scanning: false,
        paused: this.paused,
        scannedAt: this.scannedAt,
        nextScanAt: this.nextScanAt,
        durationMs: this.durationMs,
        tierMode: coingeckoClient.getActiveTier(),
        poolCount: finalized.nodes.length,
        totalTradesAnalyzed: finalized.totalTradesAnalyzed,
        uniqueWallets: finalized.uniqueWallets,
        rotatingWallets: finalized.rotatingWallets,
        totalRotatedUsd: finalized.totalRotatedUsd,
        capitalWaveCount: finalized.capitalWaveCount,
        swarmClusterCount: finalized.swarmClusterCount,
        lastError: null,
        nodes: finalized.nodes,
        corridors: finalized.corridors,
        cohorts: finalized.cohorts,
        agentLog: this.agentLogHistory,
        evidenceIds: Array.from(evidenceIds),
      };
      this.savePersistedState();
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      this.graph = {
        ...this.graph,
        scanning: false,
        lastError: this.lastError,
      };
    } finally {
      this.scanning = false;
      this.emit('update', this.graph);
    }

    return this.graph;
  }

  async inspectPool(
    poolOrMintRaw: string,
    timeframe: '15m' | '1h' | '4h' | '1d' = '1h',
  ): Promise<PoolInspection> {
    const query = poolOrMintRaw.trim();
    let node = this.graph.nodes.find(
      (n) => n.poolAddress === query || n.tokenMint === query,
    );

    if (!node) {
      if (!isValidSolanaAddress(query)) {
        throw new Error(`Invalid Solana address: ${query}`);
      }
      const res = await coingeckoClient.getTokenWithPools(query);
      const best = [...res.pools].sort((a, b) => b.reserveUsd - a.reserveUsd)[0];
      if (!best) {
        throw new Error(`No Solana pool found for ${query}`);
      }
      node = {
        poolAddress: best.address,
        tokenMint: best.baseTokenMint || query,
        symbol: res.token.symbol || best.baseTokenSymbol,
        name: res.token.name || best.baseTokenName,
        dex: best.dex,
        priceUsd: best.priceUsd || res.token.priceUsd,
        reserveUsd: round2(best.reserveUsd),
        volume24hUsd: round2(best.volume24hUsd),
        volume1hUsd: round2(best.volume1hUsd),
        priceChange1hPct: round2(best.priceChange1hPct),
        priceChange24hPct: round2(best.priceChange24hPct),
        buys1h: best.buys1h,
        sells1h: best.sells1h,
        tradeCount: 0,
        uniqueTraders: 0,
        inflowUsd: 0,
        outflowUsd: 0,
        netRotationUsd: 0,
        role: 'NEUTRAL',
        mintAuthorityActive: null,
        freezeAuthorityActive: null,
        evidenceId: res.evidenceId,
        tradesEvidenceId: null,
      };
    }

    const [ohlcvRes, tradesRes, tokenInfoRes, mintSecRes, topHoldersRes, holdersChartRes] =
      await Promise.all([
        coingeckoClient.getPoolOhlcv(node.poolAddress, timeframe, 72, node.symbol).catch(() => null),
        coingeckoClient.getPoolTrades(node.poolAddress, node.name).catch(() => null),
        coingeckoClient.getTokenInfo(node.tokenMint).catch(() => null),
        solanaRpcClient.getMintSecurity(node.tokenMint),
        coingeckoClient.getTokenTopHolders(node.tokenMint),
        coingeckoClient.getTokenHoldersChart(node.tokenMint),
      ]);

    const quoteSizeUsd = 1000;
    const [globalPriceRes, jupiterRes] = await Promise.all([
      coingeckoClient.getGlobalPriceUsd(tokenInfoRes?.coingeckoCoinId || null, node.tokenMint),
      jupiterClient.getImpliedTokenPriceUsd(node.tokenMint, mintSecRes.decimals, quoteSizeUsd),
    ]);

    const ohlcv = ohlcvRes?.candles || [];
    const { periodReturnPct, maxDrawdownPct } = computeOhlcvSummary(ohlcv);

    const jupiterSpreadBps =
      node.priceUsd > 0 && jupiterRes.impliedPriceUsd
        ? Math.round(((jupiterRes.impliedPriceUsd - node.priceUsd) / node.priceUsd) * 10_000)
        : null;

    const evidenceIds = Array.from(
      new Set(
        [
          node.evidenceId,
          node.tradesEvidenceId,
          ohlcvRes?.evidenceId,
          tradesRes?.evidenceId,
          tokenInfoRes?.evidenceId,
          mintSecRes.evidenceId,
          topHoldersRes.evidenceId,
          holdersChartRes.evidenceId,
          globalPriceRes.evidenceId,
          jupiterRes.evidenceId,
        ].filter((x): x is string => Boolean(x)),
      ),
    );

    const inboundCorridors = this.graph.corridors.filter(
      (c) => c.targetPool === node!.poolAddress,
    );
    const outboundCorridors = this.graph.corridors.filter(
      (c) => c.sourcePool === node!.poolAddress,
    );

    const attestationHash = computeAttestationHash({
      poolAddress: node.poolAddress,
      tokenMint: node.tokenMint,
      priceUsd: node.priceUsd,
      reserveUsd: node.reserveUsd,
      mintAuthority: mintSecRes.mintAuthority,
      freezeAuthority: mintSecRes.freezeAuthority,
      jupiterSpreadBps,
      evidenceIds,
    });

    const enrichedNode = {
      ...node,
      mintAuthorityActive:
        mintSecRes.tokenStandard === 'UNKNOWN' ? null : Boolean(mintSecRes.mintAuthority),
      freezeAuthorityActive:
        mintSecRes.tokenStandard === 'UNKNOWN' ? null : Boolean(mintSecRes.freezeAuthority),
    };

    return {
      node: enrichedNode,
      ohlcvTimeframe: timeframe,
      ohlcv,
      periodReturnPct,
      maxDrawdownPct,
      recentTrades: (tradesRes?.trades || []).slice(0, 30),
      tokenStandard: mintSecRes.tokenStandard,
      mintAuthority: mintSecRes.mintAuthority,
      freezeAuthority: mintSecRes.freezeAuthority,
      extensions: mintSecRes.extensions,
      top10HolderPct: tokenInfoRes?.top10HolderPct ?? null,
      holderCount: tokenInfoRes?.holderCount ?? null,
      topHolders: topHoldersRes.holders,
      holderDelta24h: holdersChartRes.holderDelta24h,
      holderGrowth24hPct: holdersChartRes.holderGrowth24hPct,
      globalPriceUsd: globalPriceRes.priceUsd,
      jupiterPriceUsd: jupiterRes.impliedPriceUsd,
      jupiterSpreadBps,
      jupiterPriceImpactPct: jupiterRes.priceImpactPct,
      jupiterQuoteSizeUsd: quoteSizeUsd,
      jupiterRouteDexes: jupiterRes.routeDexes,
      inboundCorridors,
      outboundCorridors,
      attestationHash,
      evidenceIds,
    };
  }

  async evaluateGuardQuote(mintRaw: string, tradeSizeUsd = 1000): Promise<GuardQuoteResponse> {
    const mint = mintRaw.trim();
    if (!isValidSolanaAddress(mint)) {
      throw new Error(`Invalid Solana mint address: ${mint}`);
    }
    const size = Math.max(10, Math.min(250_000, Number(tradeSizeUsd) || 1000));
    const node = this.graph.nodes.find((n) => n.tokenMint === mint || n.poolAddress === mint);

    const [tokenOverview, mintSec] = await Promise.all([
      node
        ? Promise.resolve({
            symbol: node.symbol,
            priceUsd: node.priceUsd,
            evidenceId: node.evidenceId,
            mint,
          })
        : coingeckoClient.getTokenWithPools(mint).then((r) => ({
            symbol: r.token.symbol,
            priceUsd: r.pools[0]?.priceUsd || r.token.priceUsd,
            evidenceId: r.evidenceId,
            mint: r.token.address || mint,
          })),
      solanaRpcClient.getMintSecurity(node?.tokenMint || mint),
    ]);

    const jup = await jupiterClient.getImpliedTokenPriceUsd(
      tokenOverview.mint,
      mintSec.decimals,
      size,
    );

    const cgPrice = tokenOverview.priceUsd > 0 ? tokenOverview.priceUsd : null;
    const spreadBps =
      cgPrice && jup.impliedPriceUsd
        ? Math.round(((jup.impliedPriceUsd - cgPrice) / cgPrice) * 10_000)
        : null;

    const mintAuthActive =
      mintSec.tokenStandard === 'UNKNOWN' ? null : Boolean(mintSec.mintAuthority);
    const freezeAuthActive =
      mintSec.tokenStandard === 'UNKNOWN' ? null : Boolean(mintSec.freezeAuthority);

    const reasons: string[] = [];
    let verdict: GuardQuoteResponse['verdict'] = 'CLEAR';

    if (mintAuthActive) {
      verdict = 'BLOCK';
      reasons.push('Active Solana mint authority can inflate supply');
    }
    if (freezeAuthActive) {
      verdict = 'BLOCK';
      reasons.push('Active Solana freeze authority can lock accounts');
    }
    if (mintSec.extensions.hasPermanentDelegate) {
      verdict = 'BLOCK';
      reasons.push('Token-2022 permanent delegate extension active');
    }
    if (jup.priceImpactPct !== null && jup.priceImpactPct > 5) {
      verdict = 'BLOCK';
      reasons.push(`Jupiter impact ${jup.priceImpactPct.toFixed(2)}% exceeds 5% cap`);
    } else if (jup.priceImpactPct !== null && jup.priceImpactPct > 1.5 && verdict !== 'BLOCK') {
      verdict = 'CAUTION';
      reasons.push(`Elevated Jupiter price impact (${jup.priceImpactPct.toFixed(2)}%)`);
    }

    if (spreadBps !== null && Math.abs(spreadBps) > 400) {
      verdict = 'BLOCK';
      reasons.push(`Oracle spread ${spreadBps} bps exceeds 400 bps gate`);
    } else if (spreadBps !== null && Math.abs(spreadBps) > 150 && verdict !== 'BLOCK') {
      verdict = 'CAUTION';
      reasons.push(`Spread divergence ${spreadBps} bps vs CoinGecko pool price`);
    }

    if ((mintSec.extensions.transferFeeBps ?? 0) > 0 && verdict !== 'BLOCK') {
      verdict = 'CAUTION';
      reasons.push(`Token-2022 transfer fee: ${mintSec.extensions.transferFeeBps} bps`);
    }

    if (reasons.length === 0) {
      reasons.push('Authorities renounced; Jupiter route aligns with CoinGecko reference price');
    }

    const evidenceIds = Array.from(
      new Set(
        [tokenOverview.evidenceId, mintSec.evidenceId, jup.evidenceId].filter(
          (x): x is string => Boolean(x),
        ),
      ),
    );

    return {
      mint: tokenOverview.mint,
      symbol: tokenOverview.symbol,
      tradeSizeUsd: size,
      verdict,
      coingeckoPriceUsd: cgPrice,
      jupiterPriceUsd: jup.impliedPriceUsd,
      spreadBps,
      priceImpactPct: jup.priceImpactPct,
      routeDexes: jup.routeDexes,
      mintAuthorityActive: mintAuthActive,
      freezeAuthorityActive: freezeAuthActive,
      transferFeeBps: mintSec.extensions.transferFeeBps,
      hasPermanentDelegate: mintSec.extensions.hasPermanentDelegate,
      reasons,
      evidenceIds,
    };
  }

  async inspectWallet(addressRaw: string): Promise<WalletOnchainSnapshot> {
    const address = addressRaw.trim();
    if (!isValidSolanaAddress(address)) {
      throw new Error(`Invalid Solana wallet address: ${address}`);
    }

    const [rpcHoldings, solPrice] = await Promise.all([
      solanaRpcClient.getWalletHoldings(address),
      coingeckoClient.getSolPriceUsd().catch(() => ({ priceUsd: 0, evidenceId: '' })),
    ]);

    const splMints = rpcHoldings.tokens.slice(0, 25).map((t) => t.mint);
    const multiRes =
      splMints.length > 0
        ? await coingeckoClient
            .getMultiTokens(splMints)
            .catch(() => ({ tokens: new Map(), evidenceIds: [] as string[] }))
        : { tokens: new Map(), evidenceIds: [] as string[] };

    let splValueUsd = 0;
    const valuedHoldings: Array<{
      mint: string;
      symbol: string;
      balanceUi: number;
      valueUsd: number;
    }> = [];

    for (const tok of rpcHoldings.tokens) {
      const m = multiRes.tokens.get(tok.mint);
      const val = m && m.priceUsd > 0 ? round2(tok.balanceUi * m.priceUsd) : 0;
      splValueUsd += val;
      if (val > 0.01) {
        valuedHoldings.push({
          mint: tok.mint,
          symbol: m?.symbol || tok.mint.slice(0, 6),
          balanceUi: round2(tok.balanceUi * 1000) / 1000,
          valueUsd: val,
        });
      }
    }

    valuedHoldings.sort((a, b) => b.valueUsd - a.valueUsd);
    const solValueUsd = round2(rpcHoldings.solBalance * solPrice.priceUsd);
    const splRounded = round2(splValueUsd);

    const observedHops: WalletHop[] = [];
    const poolSet = new Set<string>();

    for (const c of this.graph.corridors) {
      for (const h of c.sampleHops) {
        if (h.wallet === address) {
          observedHops.push(h);
          poolSet.add(h.sourceSymbol);
          poolSet.add(h.targetSymbol);
        }
      }
    }

    const evidenceIds = Array.from(
      new Set([
        ...rpcHoldings.evidenceIds,
        ...(solPrice.evidenceId ? [solPrice.evidenceId] : []),
        ...multiRes.evidenceIds,
      ]),
    );

    return {
      address,
      solBalance: round2(rpcHoldings.solBalance * 10_000) / 10_000,
      solValueUsd,
      splValueUsd: splRounded,
      totalValueUsd: round2(solValueUsd + splRounded),
      splTokenCount: rpcHoldings.tokens.length,
      topHoldings: valuedHoldings.slice(0, 5),
      observedPools: Array.from(poolSet),
      observedHops,
      evidenceIds,
    };
  }
}

export const haloclineAgent = new HaloclineAgent();
