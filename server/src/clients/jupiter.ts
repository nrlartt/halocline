import { evidenceLedger } from '../engine/evidence.js';
import { WSOL_MINT } from './solana.js';

export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

interface JupiterQuoteResponse {
  inputMint: string;
  outputMint: string;
  inAmount: string;
  outAmount: string;
  priceImpactPct?: string;
  routePlan?: Array<{
    swapInfo?: {
      label?: string;
    };
  }>;
}

export interface JupiterImpliedQuote {
  impliedPriceUsd: number | null;
  priceImpactPct: number | null;
  routeDexes: string[];
  evidenceId: string | null;
}

class JupiterClient {
  async getImpliedTokenPriceUsd(
    mint: string,
    tokenDecimals: number | null,
    usdcSwapSizeUsd = 100,
  ): Promise<JupiterImpliedQuote> {
    if (mint === USDC_MINT) {
      return { impliedPriceUsd: 1, priceImpactPct: 0, routeDexes: ['USDC'], evidenceId: null };
    }
    if (tokenDecimals === null || tokenDecimals < 0 || tokenDecimals > 18) {
      return { impliedPriceUsd: null, priceImpactPct: null, routeDexes: [], evidenceId: null };
    }

    const inAmountRaw = Math.max(1_000_000, Math.round(usdcSwapSizeUsd * 1_000_000));
    const path = `/swap/v1/quote?inputMint=${USDC_MINT}&outputMint=${encodeURIComponent(mint)}&amount=${inAmountRaw}&slippageBps=100`;
    const url = `https://lite-api.jup.ag${path}`;
    const start = performance.now();

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 9000);
      let res: Response;
      try {
        res = await fetch(url, {
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }

      const latencyMs = performance.now() - start;
      if (!res.ok) {
        return { impliedPriceUsd: null, priceImpactPct: null, routeDexes: [], evidenceId: null };
      }

      const json = (await res.json()) as JupiterQuoteResponse;
      const outRaw = Number(json.outAmount);
      if (!Number.isFinite(outRaw) || outRaw <= 0) {
        return { impliedPriceUsd: null, priceImpactPct: null, routeDexes: [], evidenceId: null };
      }

      const outUi = outRaw / Math.pow(10, tokenDecimals);
      const impliedPriceUsd = outUi > 0 ? usdcSwapSizeUsd / outUi : null;
      const priceImpactPct =
        json.priceImpactPct !== undefined ? Number(json.priceImpactPct) * 100 : null;
      const routeDexes = Array.from(
        new Set(
          (json.routePlan || [])
            .map((leg) => leg.swapInfo?.label)
            .filter((l): l is string => Boolean(l)),
        ),
      );

      const record = evidenceLedger.record({
        source: 'jupiter',
        endpoint: `jupiter:${path}`,
        method: 'GET',
        status: res.status,
        latencyMs,
        cacheHit: false,
        summary: `Jupiter $${usdcSwapSizeUsd} USDC -> ${mint} swap quote`,
        payload: {
          inAmount: json.inAmount,
          outAmount: json.outAmount,
          priceImpactPct: json.priceImpactPct,
          routeDexes,
          impliedPriceUsd,
        },
      });

      return {
        impliedPriceUsd:
          impliedPriceUsd !== null && Number.isFinite(impliedPriceUsd) ? impliedPriceUsd : null,
        priceImpactPct:
          priceImpactPct !== null && Number.isFinite(priceImpactPct) ? priceImpactPct : null,
        routeDexes,
        evidenceId: record.id,
      };
    } catch {
      return { impliedPriceUsd: null, priceImpactPct: null, routeDexes: [], evidenceId: null };
    }
  }

  async getSolQuoteUsdCheck(mint: string, decimals: number | null): Promise<JupiterImpliedQuote> {
    if (mint === WSOL_MINT) {
      return this.getImpliedTokenPriceUsd(WSOL_MINT, 9, 100);
    }
    return this.getImpliedTokenPriceUsd(mint, decimals, 100);
  }
}

export const jupiterClient = new JupiterClient();
