import { appConfig } from '../config/env.js';
import { verifyNumericGrounding } from '../engine/evidence.js';
import type { DeskState, SectorPulseItem, TopologyGraph } from '../../../shared/types.js';

interface OpenAiChatResponse {
  model?: string;
  choices?: Array<{
    message?: {
      content?: string | null;
    };
  }>;
}

export interface LlmSynthesisResult {
  narrative: string;
  modelUsed: string;
  grounded: boolean;
}

function buildCompactTelemetry(
  topology: TopologyGraph,
  desk: DeskState,
  sectors: SectorPulseItem[],
) {
  return {
    cycleCount: topology.cycleCount,
    poolCount: topology.poolCount,
    totalTradesAnalyzed: topology.totalTradesAnalyzed,
    uniqueWallets: topology.uniqueWallets,
    rotatingWallets: topology.rotatingWallets,
    totalRotatedUsd: Math.round(topology.totalRotatedUsd),
    capitalWaveCount: topology.capitalWaveCount,
    swarmClusterCount: topology.swarmClusterCount,
    topPools: [...topology.nodes]
      .sort((a, b) => Math.abs(b.netRotationUsd) - Math.abs(a.netRotationUsd))
      .slice(0, 10)
      .map((n) => ({
        symbol: n.symbol,
        dex: n.dex,
        role: n.role,
        priceUsd: n.priceUsd,
        reserveUsd: Math.round(n.reserveUsd),
        netRotationUsd: Math.round(n.netRotationUsd),
        priceChange1hPct: n.priceChange1hPct,
        mintAuthorityActive: n.mintAuthorityActive,
        freezeAuthorityActive: n.freezeAuthorityActive,
      })),
    topCorridors: topology.corridors.slice(0, 10).map((c) => ({
      corridor: `${c.sourceSymbol} -> ${c.targetSymbol}`,
      class: c.corridorClass,
      wallets: c.walletCount,
      directedHops: c.directedHopCount,
      totalRotatedUsd: Math.round(c.totalRotatedUsd),
      avgUsdPerWallet: c.avgUsdPerWallet,
      avgDeltaSec: c.avgDeltaSec,
      convictionScore: c.convictionScore,
    })),
    autonomousDesk: {
      openCount: desk.openCount,
      closedCount: desk.closedCount,
      avgPnlPct: desk.avgPnlPct,
      winRatePct: desk.winRatePct,
      recentPositions: desk.positions.slice(0, 5).map((p) => ({
        corridor: `${p.sourceSymbol} -> ${p.targetSymbol}`,
        status: p.status,
        pnlPct: p.pnlPct,
      })),
    },
    solanaSectors: sectors.slice(0, 6).map((s) => ({
      name: s.name,
      change24hPct: s.change24hPct,
      marketCapUsd: Math.round(s.marketCapUsd),
    })),
  };
}

class HaloclineLlmClient {
  isConfigured(): boolean {
    return appConfig.llmProvider !== 'none' && Boolean(appConfig.llmApiKey);
  }

  getModelLabel(): string | null {
    return this.isConfigured() ? `${appConfig.llmProvider}:${appConfig.llmModel}` : null;
  }

  private async callChatCompletions(
    model: string,
    query: string,
    telemetryJson: string,
  ): Promise<{ content: string; model: string; status: number } | null> {
    const endpoint = `${appConfig.llmBaseUrl}/chat/completions`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${appConfig.llmApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 380,
        messages: [
          {
            role: 'system',
            content:
              "You are Halocline's Solana on-chain capital rotation analyst. Answer the user's question concisely in 2-4 plain sentences, matching the language of the user's question (Turkish if Turkish, English if English). Use ONLY exact numbers found inside LIVE_TELEMETRY. Never invent tokens, wallet counts, prices, or percentages. Avoid markdown headings or bullet lists.",
          },
          {
            role: 'user',
            content: `QUESTION: ${query}\n\nLIVE_TELEMETRY:\n${telemetryJson}`,
          },
        ],
      }),
      signal: AbortSignal.timeout(14_000),
    });

    if (!res.ok) {
      return { content: '', model, status: res.status };
    }

    const payload = (await res.json()) as OpenAiChatResponse;
    const raw = (payload.choices?.[0]?.message?.content || '').trim();
    const cleaned = raw.replace(/\*\*/g, '').replace(/^#+\s*/gm, '').trim();
    return {
      content: cleaned,
      model: payload.model || model,
      status: res.status,
    };
  }

  async synthesizeGroundedBrief(params: {
    query: string;
    topology: TopologyGraph;
    desk: DeskState;
    sectors: SectorPulseItem[];
    allowedNumbers: number[];
  }): Promise<LlmSynthesisResult | null> {
    if (!this.isConfigured()) return null;
    if (appConfig.llmProvider !== 'opencode' && appConfig.llmProvider !== 'openai') {
      return null;
    }

    const telemetryJson = JSON.stringify(
      buildCompactTelemetry(params.topology, params.desk, params.sectors),
    );

    try {
      let attempt = await this.callChatCompletions(
        appConfig.llmModel,
        params.query,
        telemetryJson,
      );

      // Automatic fallback from paid slug to OpenCode free tier slug if gateway rejects model ID/billing
      if (
        attempt &&
        !attempt.content &&
        appConfig.llmProvider === 'opencode' &&
        appConfig.llmModel === 'deepseek-v4.1-flash' &&
        (attempt.status === 400 || attempt.status === 402 || attempt.status === 404)
      ) {
        attempt = await this.callChatCompletions(
          'deepseek-v4.1-flash-free',
          params.query,
          telemetryJson,
        );
      }

      if (!attempt || !attempt.content) return null;

      const grounding = verifyNumericGrounding(attempt.content, params.allowedNumbers, 5.0);
      return {
        narrative: attempt.content,
        modelUsed: attempt.model,
        grounded: grounding.verified,
      };
    } catch {
      return null;
    }
  }
}

export const llmClient = new HaloclineLlmClient();
