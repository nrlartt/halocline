import { llmClient } from '../clients/llm.js';
import { verifyNumericGrounding } from './evidence.js';
import type {
  AgentBriefClaim,
  AgentQueryResponse,
  DeskState,
  SectorPulseItem,
  TopologyGraph,
} from '../../../shared/types.js';

function fmtUsd(n: number): string {
  if (Math.abs(n) >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (Math.abs(n) >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (Math.abs(n) >= 1_000) return `$${Math.round(n).toLocaleString('en-US')}`;
  return `$${n.toFixed(2)}`;
}

function collectAllowedNumbers(
  topology: TopologyGraph,
  desk: DeskState,
  sectors: SectorPulseItem[],
): number[] {
  const allowedNumbers: number[] = [
    topology.cycleCount,
    topology.poolCount,
    topology.totalTradesAnalyzed,
    topology.uniqueWallets,
    topology.rotatingWallets,
    topology.totalRotatedUsd,
    topology.capitalWaveCount,
    topology.swarmClusterCount,
    topology.corridors.length,
    desk.openCount,
    desk.closedCount,
    desk.avgPnlPct,
    desk.winRatePct,
  ];

  for (const n of topology.nodes) {
    allowedNumbers.push(
      n.priceUsd,
      n.reserveUsd,
      n.reserveUsd / 1e3,
      n.reserveUsd / 1e6,
      n.volume24hUsd,
      n.priceChange1hPct,
      n.inflowUsd,
      n.outflowUsd,
      n.netRotationUsd,
    );
  }
  for (const c of topology.corridors) {
    allowedNumbers.push(
      c.walletCount,
      c.directedHopCount,
      c.totalRotatedUsd,
      c.totalRotatedUsd / 1e3,
      c.avgUsdPerWallet,
      c.avgDeltaSec,
      c.convictionScore,
    );
  }
  for (const p of desk.positions) {
    allowedNumbers.push(
      p.entryPriceUsd,
      p.markPriceUsd,
      p.pnlPct,
      p.rotatingWalletsAtEntry,
      p.rotatedUsdAtEntry,
      p.destLiquidityUsd,
    );
  }
  for (const s of sectors) {
    allowedNumbers.push(
      s.marketCapUsd,
      s.marketCapUsd / 1e6,
      s.marketCapUsd / 1e9,
      s.change24hPct,
      s.volume24hUsd,
      s.volume24hUsd / 1e6,
      s.volume24hUsd / 1e9,
    );
  }
  return allowedNumbers;
}

export function answerGroundedQuery(
  queryRaw: string,
  topology: TopologyGraph,
  desk: DeskState,
  sectors: SectorPulseItem[] = [],
): AgentQueryResponse {
  const query = queryRaw.trim() || 'Summarize current Solana capital rotation';
  const qLower = query.toLowerCase();
  const claims: AgentBriefClaim[] = [];
  const allowedNumbers = collectAllowedNumbers(topology, desk, sectors);

  // Check if query targets a specific token symbol or mint in the active topology
  const matchedNode = topology.nodes.find(
    (n) =>
      n.tokenMint.toLowerCase() === qLower ||
      qLower.split(/\s+/).some((tok) => tok.replace(/^\$/, '') === n.symbol.toLowerCase()),
  );

  let intent = 'overview';
  let summary = '';

  if (matchedNode) {
    intent = 'token_lookup';
    const inbound = topology.corridors.filter((c) => c.targetPool === matchedNode.poolAddress);
    const outbound = topology.corridors.filter((c) => c.sourcePool === matchedNode.poolAddress);
    const authText =
      matchedNode.mintAuthorityActive === null
        ? 'authority check pending'
        : matchedNode.mintAuthorityActive || matchedNode.freezeAuthorityActive
          ? 'active mutable authority detected'
          : 'mint and freeze authorities renounced';

    summary = `${matchedNode.symbol} holds ${fmtUsd(matchedNode.reserveUsd)} liquidity on ${matchedNode.dex} with net rotation ${matchedNode.netRotationUsd >= 0 ? '+' : ''}${fmtUsd(matchedNode.netRotationUsd)} (${matchedNode.role}).`;

    claims.push({
      severity: matchedNode.netRotationUsd >= 0 ? 'signal' : 'warn',
      headline: `${matchedNode.symbol}: ${inbound.length} inbound / ${outbound.length} outbound corridors`,
      detail: `Inflow ${fmtUsd(matchedNode.inflowUsd)} vs outflow ${fmtUsd(matchedNode.outflowUsd)}; ${authText}.`,
      poolAddress: matchedNode.poolAddress,
      evidenceIds: [matchedNode.evidenceId, ...(matchedNode.tradesEvidenceId ? [matchedNode.tradesEvidenceId] : [])],
    });

    for (const c of [...inbound, ...outbound].slice(0, 3)) {
      claims.push({
        severity: c.corridorClass === 'CAPITAL_WAVE' ? 'signal' : 'info',
        headline: `${c.sourceSymbol} -> ${c.targetSymbol}: ${fmtUsd(c.totalRotatedUsd)} (${c.walletCount} wallets)`,
        detail: `Avg $${c.avgUsdPerWallet} per wallet across ${c.directedHopCount} directed hops (avg delta ${c.avgDeltaSec}s).`,
        corridorId: c.id,
        evidenceIds: c.evidenceIds.slice(0, 2),
      });
    }
  } else if (/\b(swarm|bot|bots|sniper|wash|cluster)\b/.test(qLower)) {
    intent = 'swarm_audit';
    const swarms = topology.corridors.filter((c) => c.corridorClass === 'SWARM_CLUSTER');
    summary = `Detected ${swarms.length} synchronized micro-ticket swarm cluster(s) across ${topology.poolCount} monitored Solana pools.`;

    for (const s of swarms.slice(0, 4)) {
      claims.push({
        severity: 'warn',
        headline: `${s.sourceSymbol} -> ${s.targetSymbol}: ${s.walletCount} wallets ($${s.avgUsdPerWallet}/wallet)`,
        detail: `Rotated ${fmtUsd(s.totalRotatedUsd)} total across ${s.directedHopCount} directed hops in avg ${s.avgDeltaSec}s.`,
        corridorId: s.id,
        evidenceIds: s.evidenceIds.slice(0, 2),
      });
    }
    if (swarms.length === 0) {
      claims.push({
        severity: 'info',
        headline: 'No micro-ticket swarm clusters active in current sample',
        detail: `All ${topology.corridors.length} corridors exceed micro-ticket swarm thresholds.`,
        evidenceIds: topology.evidenceIds.slice(0, 2),
      });
    }
  } else if (/\b(auth|mint|freeze|safe|risk|security|mutable|rug)\b/.test(qLower)) {
    intent = 'authority_audit';
    const mutable = topology.nodes.filter(
      (n) => n.mintAuthorityActive === true || n.freezeAuthorityActive === true,
    );
    const renounced = topology.nodes.filter(
      (n) => n.mintAuthorityActive === false && n.freezeAuthorityActive === false,
    );
    summary = `Solana RPC audited ${topology.poolCount} pools: ${renounced.length} fully renounced, ${mutable.length} with active mutable mint or freeze authority.`;

    for (const n of mutable.slice(0, 4)) {
      claims.push({
        severity: 'critical',
        headline: `${n.symbol} carries active ${n.mintAuthorityActive ? 'mint' : 'freeze'} authority`,
        detail: `Liquidity is ${fmtUsd(n.reserveUsd)} on ${n.dex} with net rotation ${fmtUsd(n.netRotationUsd)}.`,
        poolAddress: n.poolAddress,
        evidenceIds: [n.evidenceId],
      });
    }
    for (const n of renounced.slice(0, 3)) {
      claims.push({
        severity: 'signal',
        headline: `${n.symbol} authorities renounced (${fmtUsd(n.reserveUsd)} liquidity)`,
        detail: `Net rotation ${n.netRotationUsd >= 0 ? '+' : ''}${fmtUsd(n.netRotationUsd)} across ${n.uniqueTraders} unique traders.`,
        poolAddress: n.poolAddress,
        evidenceIds: [n.evidenceId],
      });
    }
  } else if (/\b(desk|pnl|position|positions|trade|trades|win|equity)\b/.test(qLower)) {
    intent = 'desk_audit';
    summary = `Autonomous Desk tracks ${desk.openCount} open and ${desk.closedCount} closed positions with ${desk.avgPnlPct}% average PnL and ${desk.winRatePct}% win rate.`;
    for (const p of desk.positions.slice(0, 5)) {
      claims.push({
        severity: p.pnlPct >= 0 ? 'signal' : 'warn',
        headline: `${p.sourceSymbol} -> ${p.targetSymbol} [${p.status}]: ${p.pnlPct >= 0 ? '+' : ''}${p.pnlPct}%`,
        detail: `Entry ${p.entryPriceUsd.toPrecision(4)} -> Mark ${p.markPriceUsd.toPrecision(4)} across ${p.rotatingWalletsAtEntry} rotating wallets (${fmtUsd(p.rotatedUsdAtEntry)}).`,
        corridorId: p.corridorId,
        poolAddress: p.targetPool,
        evidenceIds: [p.entryEvidenceId, p.markEvidenceId],
      });
    }
  } else if (/\b(wave|waves|whale|whales|inflow|strongest|top|best)\b/.test(qLower)) {
    intent = 'capital_waves';
    const waves = topology.corridors.filter((c) => c.corridorClass === 'CAPITAL_WAVE');
    const leadList = waves.length > 0 ? waves : topology.corridors;
    const sinks = [...topology.nodes]
      .filter((n) => n.netRotationUsd > 0)
      .sort((a, b) => b.netRotationUsd - a.netRotationUsd);

    summary = `Identified ${waves.length} high-conviction Capital Wave(s) and ${sinks.length} net Inflow Sink(s) totaling ${fmtUsd(topology.totalRotatedUsd)} across ${topology.rotatingWallets} rotating wallets.`;

    for (const c of leadList.slice(0, 3)) {
      claims.push({
        severity: 'signal',
        headline: `${c.sourceSymbol} -> ${c.targetSymbol}: ${fmtUsd(c.totalRotatedUsd)} (${c.walletCount} wallets)`,
        detail: `Avg $${c.avgUsdPerWallet}/wallet, conviction ${c.convictionScore} across ${c.directedHopCount} directed hops.`,
        corridorId: c.id,
        evidenceIds: c.evidenceIds.slice(0, 2),
      });
    }
    if (sinks[0]) {
      claims.push({
        severity: 'info',
        headline: `Top Inflow Sink: ${sinks[0].symbol} (+${fmtUsd(sinks[0].netRotationUsd)} net)`,
        detail: `Pool holds ${fmtUsd(sinks[0].reserveUsd)} liquidity on ${sinks[0].dex}.`,
        poolAddress: sinks[0].poolAddress,
        evidenceIds: [sinks[0].evidenceId],
      });
    }
  } else if (/\b(sector|sectors|category|categories|rwa|macro|narrative|depin)\b/.test(qLower)) {
    intent = 'sector_pulse';
    const topSector = sectors[0];
    summary =
      sectors.length > 0
        ? `Tracking ${sectors.length} CoinGecko ecosystem & RWA sectors; leader ${topSector.name} moved ${topSector.change24hPct >= 0 ? '+' : ''}${topSector.change24hPct}% (24h).`
        : `CoinGecko category pulse currently warming; ${topology.poolCount} live Solana pools indexed.`;
    for (const sec of sectors.slice(0, 4)) {
      claims.push({
        severity: sec.change24hPct >= 0 ? 'signal' : 'warn',
        headline: `${sec.name}: ${sec.change24hPct >= 0 ? '+' : ''}${sec.change24hPct}% (24h)`,
        detail: `Sector market cap ${fmtUsd(sec.marketCapUsd)} · 24h volume ${fmtUsd(sec.volume24hUsd)}.`,
        evidenceIds: [sec.evidenceId],
      });
    }
  } else {
    intent = 'overview';
    const topCorridor = topology.corridors[0];
    const topSink = [...topology.nodes].sort((a, b) => b.netRotationUsd - a.netRotationUsd)[0];
    summary = `Cycle #${topology.cycleCount} scanned ${topology.poolCount} Solana pools (${topology.totalTradesAnalyzed} swaps, ${topology.rotatingWallets} rotating wallets, ${fmtUsd(topology.totalRotatedUsd)} rotated).`;

    if (topCorridor) {
      claims.push({
        severity: 'signal',
        headline: `Lead corridor: ${topCorridor.sourceSymbol} -> ${topCorridor.targetSymbol} (${fmtUsd(topCorridor.totalRotatedUsd)})`,
        detail: `${topCorridor.walletCount} wallets averaging $${topCorridor.avgUsdPerWallet}/wallet (${topCorridor.corridorClass.replace('_', ' ')}).`,
        corridorId: topCorridor.id,
        evidenceIds: topCorridor.evidenceIds.slice(0, 2),
      });
    }
    if (topSink) {
      claims.push({
        severity: 'info',
        headline: `Lead net inflow: ${topSink.symbol} (+${fmtUsd(topSink.netRotationUsd)})`,
        detail: `Pool reserve ${fmtUsd(topSink.reserveUsd)} on ${topSink.dex}.`,
        poolAddress: topSink.poolAddress,
        evidenceIds: [topSink.evidenceId],
      });
    }
    claims.push({
      severity: 'info',
      headline: `Autonomous Desk: ${desk.openCount} open / ${desk.closedCount} closed (${desk.avgPnlPct}% avg PnL)`,
      detail: `Win rate ${desk.winRatePct}% across tracked corridors.`,
      evidenceIds: desk.positions[0] ? [desk.positions[0].markEvidenceId] : [],
    });
  }

  const fullText = [summary, ...claims.map((c) => `${c.headline} ${c.detail}`)].join(' ');
  const check = verifyNumericGrounding(fullText, allowedNumbers, 5.0);
  const evidenceIds = Array.from(new Set(claims.flatMap((c) => c.evidenceIds)));

  return {
    query,
    answeredAt: new Date().toISOString(),
    intent,
    groundingVerified: check.verified,
    checkedNumberCount: check.checkedNumbers.length,
    summary,
    claims,
    evidenceIds,
  };
}

export async function answerGroundedQueryWithLlm(
  queryRaw: string,
  topology: TopologyGraph,
  desk: DeskState,
  sectors: SectorPulseItem[] = [],
): Promise<AgentQueryResponse> {
  const base = answerGroundedQuery(queryRaw, topology, desk, sectors);
  if (!llmClient.isConfigured()) {
    return base;
  }

  const allowedNumbers = collectAllowedNumbers(topology, desk, sectors);
  const synthesis = await llmClient.synthesizeGroundedBrief({
    query: base.query,
    topology,
    desk,
    sectors,
    allowedNumbers,
  });

  if (!synthesis) {
    return base;
  }

  return {
    ...base,
    narrative: synthesis.narrative,
    narrativeGrounded: synthesis.grounded,
    modelUsed: synthesis.modelUsed,
  };
}

