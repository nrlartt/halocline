import { appConfig } from '../config/env.js';
import { evidenceLedger } from '../engine/evidence.js';
import type { DexTrade, OhlcvCandle, PoolSummary, SectorPulseItem } from '../../../shared/types.js';

interface CacheItem<T> {
  value: T;
  evidenceId: string;
  expiresAt: number;
}

export type ActiveCoinGeckoTier = 'pro' | 'analyst' | 'demo' | 'public';

interface RawTokenAttributes {
  address?: string;
  name?: string;
  symbol?: string;
  decimals?: number;
  image_url?: string;
  price_usd?: string | number | null;
  fdv_usd?: string | number | null;
  market_cap_usd?: string | number | null;
  total_reserve_in_usd?: string | number | null;
  volume_usd?: { h24?: string | number | null } | null;
  coingecko_coin_id?: string | null;
}

interface RawPoolAttributes {
  address?: string;
  name?: string;
  base_token_price_usd?: string | number | null;
  fdv_usd?: string | number | null;
  market_cap_usd?: string | number | null;
  reserve_in_usd?: string | number | null;
  volume_usd?: {
    h24?: string | number | null;
    h1?: string | number | null;
    m5?: string | number | null;
  } | null;
  price_change_percentage?: {
    m5?: string | number | null;
    h1?: string | number | null;
    h6?: string | number | null;
    h24?: string | number | null;
  } | null;
  transactions?: {
    h1?: { buys?: number; sells?: number; buyers?: number; sellers?: number } | null;
    h24?: { buys?: number; sells?: number; buyers?: number; sellers?: number } | null;
  } | null;
  pool_created_at?: string | null;
  gt_score?: number | null;
}

interface RawIncludedItem {
  id: string;
  type: string;
  attributes?: Record<string, unknown>;
}

interface RawPoolResource {
  id: string;
  type: string;
  attributes?: RawPoolAttributes;
  relationships?: {
    base_token?: { data?: { id?: string } };
    quote_token?: { data?: { id?: string } };
    dex?: { data?: { id?: string } };
  };
}

function numOrZero(val: unknown): number {
  if (val === null || val === undefined || val === '') return 0;
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

function numOrNull(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function stripSolanaPrefix(id: string | undefined): string {
  if (!id) return '';
  return id.startsWith('solana_') ? id.slice('solana_'.length) : id;
}

export class CoinGeckoClient {
  private cache = new Map<string, CacheItem<unknown>>();
  private inflight = new Map<string, Promise<{ data: unknown; evidenceId: string }>>();
  private resolvedTier: ActiveCoinGeckoTier;
  private lastSolPrice: { priceUsd: number; evidenceId: string } | null = null;

  constructor() {
    if (!appConfig.coingeckoApiKey) {
      this.resolvedTier = 'public';
    } else if (appConfig.coingeckoTier === 'demo') {
      this.resolvedTier = 'demo';
    } else if (appConfig.coingeckoTier === 'analyst') {
      this.resolvedTier = 'analyst';
    } else if (appConfig.coingeckoTier === 'pro') {
      this.resolvedTier = 'pro';
    } else if (appConfig.coingeckoTier === 'public') {
      this.resolvedTier = 'public';
    } else {
      // Auto mode: start with analyst/pro endpoint if key exists; downgrade gracefully if key is demo
      this.resolvedTier = 'pro';
    }
  }

  getActiveTier(): ActiveCoinGeckoTier {
    return this.resolvedTier;
  }

  isProOrAnalyst(): boolean {
    return this.resolvedTier === 'pro' || this.resolvedTier === 'analyst';
  }

  private buildRequestTarget(
    kind: 'onchain' | 'core',
    pathWithQuery: string,
  ): { url: string; headers: Record<string, string>; label: string } {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': 'Halocline-Agent/1.0',
    };

    const key = appConfig.coingeckoApiKey;

    if (kind === 'onchain') {
      if (key && (this.resolvedTier === 'pro' || this.resolvedTier === 'analyst')) {
        headers['x-cg-pro-api-key'] = key;
        return {
          url: `https://pro-api.coingecko.com/api/v3/onchain${pathWithQuery}`,
          headers,
          label: `coingecko-pro:/api/v3/onchain${pathWithQuery}`,
        };
      }
      if (key && this.resolvedTier === 'demo') {
        headers['x-cg-demo-api-key'] = key;
        return {
          url: `https://api.coingecko.com/api/v3/onchain${pathWithQuery}`,
          headers,
          label: `coingecko-demo:/api/v3/onchain${pathWithQuery}`,
        };
      }
      return {
        url: `https://api.geckoterminal.com/api/v2${pathWithQuery}`,
        headers,
        label: `geckoterminal-public:/api/v2${pathWithQuery}`,
      };
    }

    // Core endpoints (/simple/price, /coins/...)
    if (key && (this.resolvedTier === 'pro' || this.resolvedTier === 'analyst')) {
      headers['x-cg-pro-api-key'] = key;
      return {
        url: `https://pro-api.coingecko.com/api/v3${pathWithQuery}`,
        headers,
        label: `coingecko-pro:/api/v3${pathWithQuery}`,
      };
    }
    if (key && this.resolvedTier === 'demo') {
      headers['x-cg-demo-api-key'] = key;
      return {
        url: `https://api.coingecko.com/api/v3${pathWithQuery}`,
        headers,
        label: `coingecko-demo:/api/v3${pathWithQuery}`,
      };
    }
    return {
      url: `https://api.coingecko.com/api/v3${pathWithQuery}`,
      headers,
      label: `coingecko-public:/api/v3${pathWithQuery}`,
    };
  }

  private async requestJson<T>(
    kind: 'onchain' | 'core',
    pathWithQuery: string,
    ttlMs: number,
    summary: string,
  ): Promise<{ data: T; evidenceId: string }> {
    const cacheKey = `${kind}:${this.resolvedTier}:${pathWithQuery}`;
    const now = Date.now();
    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return { data: cached.value as T, evidenceId: cached.evidenceId };
    }

    const existing = this.inflight.get(cacheKey);
    if (existing) {
      return existing as Promise<{ data: T; evidenceId: string }>;
    }

    const work = (async () => {
      let attempt = 0;
      const maxAttempts = 3;

      while (attempt < maxAttempts) {
        attempt += 1;
        const target = this.buildRequestTarget(kind, pathWithQuery);
        const start = performance.now();

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 14000);

        let res: Response;
        try {
          res = await fetch(target.url, {
            method: 'GET',
            headers: target.headers,
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timer);
        }

        const latencyMs = performance.now() - start;

        // Auto-detect Demo key if Pro endpoint rejects a demo key
        if (
          (res.status === 400 || res.status === 401) &&
          appConfig.coingeckoTier === 'auto' &&
          this.resolvedTier === 'pro'
        ) {
          const text = await res.text();
          if (text.includes('10010') || text.includes('10011') || text.toLowerCase().includes('demo')) {
            this.resolvedTier = 'demo';
            continue;
          }
          throw new Error(`CoinGecko ${res.status} on ${target.label}: ${text.slice(0, 240)}`);
        }

        if (res.status === 429 && attempt < maxAttempts) {
          const retryHeader = Number(res.headers.get('retry-after') || 0);
          const waitMs = retryHeader > 0 ? Math.min(5000, retryHeader * 1000) : 1600 * attempt;
          await new Promise((r) => setTimeout(r, waitMs));
          continue;
        }

        if (!res.ok) {
          const errBody = await res.text();
          evidenceLedger.record({
            source: 'coingecko',
            endpoint: target.label,
            method: 'GET',
            status: res.status,
            latencyMs,
            cacheHit: false,
            summary: `HTTP ${res.status} ${summary}`,
            payload: { error: errBody.slice(0, 500) },
          });
          throw new Error(`CoinGecko HTTP ${res.status} (${target.label})`);
        }

        const json = (await res.json()) as T;
        const record = evidenceLedger.record({
          source: 'coingecko',
          endpoint: target.label,
          method: 'GET',
          status: res.status,
          latencyMs,
          cacheHit: false,
          summary,
          payload: json,
        });

        this.cache.set(cacheKey, {
          value: json,
          evidenceId: record.id,
          expiresAt: Date.now() + ttlMs,
        });

        return { data: json, evidenceId: record.id };
      }

      throw new Error(`CoinGecko request exhausted retries for ${pathWithQuery}`);
    })();

    this.inflight.set(cacheKey, work);
    try {
      return await work;
    } finally {
      this.inflight.delete(cacheKey);
    }
  }

  private parsePoolList(
    rawPools: RawPoolResource[],
    included: RawIncludedItem[] | undefined,
    evidenceId: string,
  ): PoolSummary[] {
    const tokenLookup = new Map<string, { symbol: string; name: string }>();
    for (const item of included || []) {
      if (item.type === 'token' && item.attributes) {
        tokenLookup.set(item.id, {
          symbol: String(item.attributes.symbol || ''),
          name: String(item.attributes.name || ''),
        });
      }
    }

    return rawPools.map((raw) => {
      const a = raw.attributes || {};
      const baseId = raw.relationships?.base_token?.data?.id || '';
      const quoteId = raw.relationships?.quote_token?.data?.id || '';
      const dexId = raw.relationships?.dex?.data?.id || 'solana-dex';
      const baseMeta = tokenLookup.get(baseId);
      const quoteMeta = tokenLookup.get(quoteId);
      const poolName = String(a.name || 'UNKNOWN / SOL');
      const [fallbackBase, fallbackQuote] = poolName.split('/').map((s) => s.trim());

      return {
        address: String(a.address || stripSolanaPrefix(raw.id)),
        name: poolName,
        dex: dexId,
        baseTokenMint: stripSolanaPrefix(baseId),
        baseTokenSymbol: baseMeta?.symbol || fallbackBase || 'TOKEN',
        baseTokenName: baseMeta?.name || fallbackBase || 'Solana Token',
        quoteTokenMint: stripSolanaPrefix(quoteId),
        quoteTokenSymbol: quoteMeta?.symbol || fallbackQuote || 'SOL',
        priceUsd: numOrZero(a.base_token_price_usd),
        fdvUsd: numOrNull(a.fdv_usd),
        marketCapUsd: numOrNull(a.market_cap_usd),
        reserveUsd: numOrZero(a.reserve_in_usd),
        volume24hUsd: numOrZero(a.volume_usd?.h24),
        volume1hUsd: numOrZero(a.volume_usd?.h1),
        priceChange5mPct: numOrZero(a.price_change_percentage?.m5),
        priceChange1hPct: numOrZero(a.price_change_percentage?.h1),
        priceChange6hPct: numOrZero(a.price_change_percentage?.h6),
        priceChange24hPct: numOrZero(a.price_change_percentage?.h24),
        buys1h: numOrZero(a.transactions?.h1?.buys),
        sells1h: numOrZero(a.transactions?.h1?.sells),
        buys24h: numOrZero(a.transactions?.h24?.buys),
        sells24h: numOrZero(a.transactions?.h24?.sells),
        uniqueBuyers24h: numOrNull(a.transactions?.h24?.buyers),
        uniqueSellers24h: numOrNull(a.transactions?.h24?.sellers),
        poolCreatedAt: a.pool_created_at || null,
        gtScore: numOrNull(a.gt_score),
        evidenceId,
      };
    });
  }

  async getTrendingPools(page = 1): Promise<{ pools: PoolSummary[]; evidenceId: string }> {
    const res = await this.requestJson<{
      data: RawPoolResource[];
      included?: RawIncludedItem[];
    }>(
      'onchain',
      `/networks/solana/trending_pools?include=base_token,quote_token,dex&page=${page}`,
      45_000,
      `Solana trending pools (page ${page})`,
    );

    return {
      pools: this.parsePoolList(res.data.data || [], res.data.included, res.evidenceId),
      evidenceId: res.evidenceId,
    };
  }

  async getNewPools(page = 1): Promise<{ pools: PoolSummary[]; evidenceId: string }> {
    const res = await this.requestJson<{
      data: RawPoolResource[];
      included?: RawIncludedItem[];
    }>(
      'onchain',
      `/networks/solana/new_pools?include=base_token,quote_token,dex&page=${page}`,
      45_000,
      `Solana newly created pools (page ${page})`,
    );

    return {
      pools: this.parsePoolList(res.data.data || [], res.data.included, res.evidenceId),
      evidenceId: res.evidenceId,
    };
  }

  async getMegafilterPools(minLiquidityUsd = 5000): Promise<{
    pools: PoolSummary[];
    evidenceId: string;
    usedMegafilter: boolean;
  }> {
    if (this.isProOrAnalyst()) {
      try {
        const res = await this.requestJson<{
          data: RawPoolResource[];
          included?: RawIncludedItem[];
        }>(
          'onchain',
          `/pools/megafilter?networks=solana&include=base_token,quote_token,dex&reserve_in_usd_min=${Math.max(1000, Math.round(minLiquidityUsd))}&sort=h24_volume_usd_desc&page=1`,
          45_000,
          'Solana megafilter screen',
        );
        return {
          pools: this.parsePoolList(res.data.data || [], res.data.included, res.evidenceId),
          evidenceId: res.evidenceId,
          usedMegafilter: true,
        };
      } catch {
        // Fall through to trending pools if plan lacks megafilter
      }
    }

    const trending = await this.getTrendingPools(1);
    return {
      pools: trending.pools,
      evidenceId: trending.evidenceId,
      usedMegafilter: false,
    };
  }

  async searchSolanaPools(query: string): Promise<{ pools: PoolSummary[]; evidenceId: string }> {
    const encoded = encodeURIComponent(query.trim());
    const res = await this.requestJson<{
      data: RawPoolResource[];
      included?: RawIncludedItem[];
    }>(
      'onchain',
      `/search/pools?query=${encoded}&network=solana&include=base_token,quote_token,dex&page=1`,
      30_000,
      `Search Solana pools for "${query.trim()}"`,
    );

    return {
      pools: this.parsePoolList(res.data.data || [], res.data.included, res.evidenceId),
      evidenceId: res.evidenceId,
    };
  }

  async getTokenWithPools(mint: string): Promise<{
    token: {
      address: string;
      name: string;
      symbol: string;
      decimals: number | null;
      imageUrl: string | null;
      priceUsd: number;
      fdvUsd: number | null;
      marketCapUsd: number | null;
      totalReserveUsd: number;
      volume24hUsd: number;
      coingeckoCoinId: string | null;
    };
    pools: PoolSummary[];
    evidenceId: string;
  }> {
    const res = await this.requestJson<{
      data?: {
        id: string;
        attributes?: RawTokenAttributes;
      };
      included?: RawIncludedItem[];
    }>(
      'onchain',
      `/networks/solana/tokens/${mint}?include=top_pools`,
      30_000,
      `Solana token overview & top pools for ${mint}`,
    );

    const attrs = res.data.data?.attributes || {};
    const includedPools = (res.data.included || [])
      .filter((item) => item.type === 'pool')
      .map((item) => ({
        id: item.id,
        type: item.type,
        attributes: item.attributes as unknown as RawPoolAttributes,
        relationships: undefined,
      }));

    const pools = this.parsePoolList(includedPools, res.data.included, res.evidenceId);
    const symbol = String(attrs.symbol || 'TOKEN');

    for (const p of pools) {
      if (!p.baseTokenMint) p.baseTokenMint = mint;
      if (p.baseTokenSymbol === 'TOKEN' || !p.baseTokenSymbol) {
        p.baseTokenSymbol = symbol;
      }
    }

    return {
      token: {
        address: String(attrs.address || mint),
        name: String(attrs.name || symbol),
        symbol,
        decimals: numOrNull(attrs.decimals),
        imageUrl: typeof attrs.image_url === 'string' && attrs.image_url !== 'missing.png' ? attrs.image_url : null,
        priceUsd: numOrZero(attrs.price_usd),
        fdvUsd: numOrNull(attrs.fdv_usd),
        marketCapUsd: numOrNull(attrs.market_cap_usd),
        totalReserveUsd: numOrZero(attrs.total_reserve_in_usd),
        volume24hUsd: numOrZero(attrs.volume_usd?.h24),
        coingeckoCoinId: attrs.coingecko_coin_id || null,
      },
      pools,
      evidenceId: res.evidenceId,
    };
  }

  async getTokenInfo(mint: string): Promise<{
    gtScore: number | null;
    gtVerified: boolean | null;
    categories: string[];
    coingeckoCoinId: string | null;
    holderCount: number | null;
    top10HolderPct: number | null;
    developerHoldingPct: number | null;
    isHoneypot: boolean | null;
    mintAuthorityFlag: string | null;
    freezeAuthorityFlag: string | null;
    imageUrl: string | null;
    evidenceId: string;
  }> {
    const res = await this.requestJson<{
      data?: {
        attributes?: {
          coingecko_coin_id?: string | null;
          gt_score?: number | null;
          gt_verified?: boolean | null;
          categories?: string[] | null;
          image_url?: string | null;
          holders?: {
            count?: number | null;
            distribution_percentage?: {
              top_10?: string | number | null;
            } | null;
          } | null;
          developer_holding_percentage?: string | number | null;
          is_honeypot?: boolean | null;
          mint_authority?: string | null;
          freeze_authority?: string | null;
        };
      };
    }>(
      'onchain',
      `/networks/solana/tokens/${mint}/info`,
      60_000,
      `CoinGecko token security & holder info for ${mint}`,
    );

    const a = res.data.data?.attributes || {};
    return {
      gtScore: numOrNull(a.gt_score),
      gtVerified: typeof a.gt_verified === 'boolean' ? a.gt_verified : null,
      categories: Array.isArray(a.categories) ? a.categories : [],
      coingeckoCoinId: a.coingecko_coin_id || null,
      holderCount: numOrNull(a.holders?.count),
      top10HolderPct: numOrNull(a.holders?.distribution_percentage?.top_10),
      developerHoldingPct: numOrNull(a.developer_holding_percentage),
      isHoneypot: typeof a.is_honeypot === 'boolean' ? a.is_honeypot : null,
      mintAuthorityFlag: a.mint_authority || null,
      freezeAuthorityFlag: a.freeze_authority || null,
      imageUrl: typeof a.image_url === 'string' && a.image_url !== 'missing.png' ? a.image_url : null,
      evidenceId: res.evidenceId,
    };
  }

  async getMultiTokens(mints: string[]): Promise<{
    tokens: Map<
      string,
      {
        mint: string;
        symbol: string;
        name: string;
        priceUsd: number;
        totalReserveUsd: number;
        topPoolAddress: string | null;
        topPoolDex: string | null;
        topPoolReserveUsd: number;
        evidenceId: string;
      }
    >;
    evidenceIds: string[];
  }> {
    const unique = Array.from(new Set(mints.filter(Boolean)));
    const result = new Map<
      string,
      {
        mint: string;
        symbol: string;
        name: string;
        priceUsd: number;
        totalReserveUsd: number;
        topPoolAddress: string | null;
        topPoolDex: string | null;
        topPoolReserveUsd: number;
        evidenceId: string;
      }
    >();
    const evidenceIds: string[] = [];

    for (let i = 0; i < unique.length; i += 30) {
      const batch = unique.slice(i, i + 30);
      const joined = batch.join(',');
      const res = await this.requestJson<{
        data?: Array<{
          id: string;
          attributes?: RawTokenAttributes;
          relationships?: {
            top_pools?: { data?: Array<{ id: string; type: string }> };
          };
        }>;
        included?: RawIncludedItem[];
      }>(
        'onchain',
        `/networks/solana/tokens/multi/${joined}?include=top_pools`,
        30_000,
        `Batch pricing for ${batch.length} Solana tokens`,
      );

      evidenceIds.push(res.evidenceId);

      const poolMap = new Map<string, { address: string; dex: string; reserveUsd: number }>();
      for (const inc of res.data.included || []) {
        if (inc.type === 'pool' && inc.attributes) {
          poolMap.set(inc.id, {
            address: String(inc.attributes.address || stripSolanaPrefix(inc.id)),
            dex: String((inc.attributes as { dex?: string }).dex || 'solana-dex'),
            reserveUsd: numOrZero(inc.attributes.reserve_in_usd),
          });
        }
      }

      for (const item of res.data.data || []) {
        const attrs = item.attributes || {};
        const mint = String(attrs.address || stripSolanaPrefix(item.id));
        const poolIds = item.relationships?.top_pools?.data?.map((p) => p.id) || [];
        let bestPool: { address: string; dex: string; reserveUsd: number } | null = null;

        for (const pid of poolIds) {
          const p = poolMap.get(pid);
          if (p && (!bestPool || p.reserveUsd > bestPool.reserveUsd)) {
            bestPool = p;
          }
        }

        const totalReserveUsd = numOrZero(attrs.total_reserve_in_usd);
        result.set(mint, {
          mint,
          symbol: String(attrs.symbol || mint.slice(0, 6)),
          name: String(attrs.name || attrs.symbol || 'SPL Token'),
          priceUsd: numOrZero(attrs.price_usd),
          totalReserveUsd,
          topPoolAddress: bestPool?.address || null,
          topPoolDex: bestPool?.dex || null,
          topPoolReserveUsd: bestPool?.reserveUsd || totalReserveUsd,
          evidenceId: res.evidenceId,
        });
      }
    }

    return { tokens: result, evidenceIds };
  }

  async getPoolOhlcv(
    poolAddress: string,
    timeframe: '15m' | '1h' | '4h' | '1d' = '1h',
    limit = 72,
    poolLabel?: string,
  ): Promise<{
    candles: OhlcvCandle[];
    tf: 'minute' | 'hour' | 'day';
    aggregate: number;
    evidenceId: string;
  }> {
    const map: Record<
      '15m' | '1h' | '4h' | '1d',
      { tf: 'minute' | 'hour' | 'day'; aggregate: number }
    > = {
      '15m': { tf: 'minute', aggregate: 15 },
      '1h': { tf: 'hour', aggregate: 1 },
      '4h': { tf: 'hour', aggregate: 4 },
      '1d': { tf: 'day', aggregate: 1 },
    };

    const chosen = map[timeframe];
    const res = await this.requestJson<{
      data?: {
        attributes?: {
          ohlcv_list?: number[][];
        };
      };
    }>(
      'onchain',
      `/networks/solana/pools/${poolAddress}/ohlcv/${chosen.tf}?aggregate=${chosen.aggregate}&limit=${limit}`,
      45_000,
      `OHLCV (${timeframe}) · ${poolLabel || poolAddress}`,
    );

    const list = res.data.data?.attributes?.ohlcv_list || [];
    const candles: OhlcvCandle[] = list
      .map((row) => ({
        timestamp: Number(row[0]) * 1000,
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
        volumeUsd: Number(row[5]),
      }))
      .filter((c) => Number.isFinite(c.timestamp) && Number.isFinite(c.close))
      .sort((a, b) => a.timestamp - b.timestamp);

    return {
      candles,
      tf: chosen.tf,
      aggregate: chosen.aggregate,
      evidenceId: res.evidenceId,
    };
  }

  async getPoolTrades(
    poolAddress: string,
    poolLabel?: string,
  ): Promise<{ trades: DexTrade[]; evidenceId: string }> {
    const res = await this.requestJson<{
      data?: Array<{
        attributes?: {
          tx_hash?: string;
          block_number?: number;
          block_timestamp?: string;
          kind?: 'buy' | 'sell';
          tx_from_address?: string;
          from_token_amount?: string | number;
          to_token_amount?: string | number;
          price_from_in_usd?: string | number;
          price_to_in_usd?: string | number;
          volume_in_usd?: string | number;
          is_anomalous?: boolean;
        };
      }>;
    }>(
      'onchain',
      `/networks/solana/pools/${poolAddress}/trades`,
      20_000,
      `DEX swap tape · ${poolLabel || poolAddress}`,
    );

    const trades: DexTrade[] = (res.data.data || []).map((item) => {
      const a = item.attributes || {};
      const kind = a.kind === 'sell' ? 'sell' : 'buy';
      const priceUsd =
        kind === 'buy'
          ? numOrZero(a.price_to_in_usd || a.price_from_in_usd)
          : numOrZero(a.price_from_in_usd || a.price_to_in_usd);
      return {
        txHash: String(a.tx_hash || ''),
        blockNumber: numOrZero(a.block_number),
        timestamp: String(a.block_timestamp || new Date().toISOString()),
        kind,
        traderAddress: String(a.tx_from_address || 'unknown'),
        fromTokenAmount: numOrZero(a.from_token_amount),
        toTokenAmount: numOrZero(a.to_token_amount),
        priceUsd,
        volumeUsd: numOrZero(a.volume_in_usd),
        isAnomalous: Boolean(a.is_anomalous),
      };
    });

    return { trades, evidenceId: res.evidenceId };
  }

  async getGlobalPriceUsd(
    coingeckoCoinId: string | null,
    mint: string,
  ): Promise<{ priceUsd: number | null; evidenceId: string | null }> {
    try {
      if (coingeckoCoinId) {
        const res = await this.requestJson<Record<string, { usd?: number }>>(
          'core',
          `/simple/price?ids=${encodeURIComponent(coingeckoCoinId)}&vs_currencies=usd`,
          90_000,
          `CoinGecko global CEX/DEX aggregate price for ${coingeckoCoinId}`,
        );
        const price = res.data[coingeckoCoinId]?.usd;
        return {
          priceUsd: typeof price === 'number' && Number.isFinite(price) ? price : null,
          evidenceId: res.evidenceId,
        };
      }

      const res = await this.requestJson<Record<string, { usd?: number }>>(
        'core',
        `/simple/token_price/solana?contract_addresses=${encodeURIComponent(mint)}&vs_currencies=usd`,
        90_000,
        `CoinGecko token oracle price for ${mint}`,
      );
      const entry = res.data[mint] || res.data[mint.toLowerCase()];
      const price = entry?.usd;
      return {
        priceUsd: typeof price === 'number' && Number.isFinite(price) ? price : null,
        evidenceId: res.evidenceId,
      };
    } catch {
      return { priceUsd: null, evidenceId: null };
    }
  }

  async getSolPriceUsd(): Promise<{ priceUsd: number; evidenceId: string }> {
    try {
      const res = await this.requestJson<{ solana?: { usd?: number } }>(
        'core',
        `/simple/price?ids=solana&vs_currencies=usd`,
        120_000,
        'CoinGecko SOL/USD spot reference price',
      );
      const price = res.data.solana?.usd;
      if (typeof price === 'number' && Number.isFinite(price) && price > 0) {
        this.lastSolPrice = { priceUsd: price, evidenceId: res.evidenceId };
        return this.lastSolPrice;
      }
    } catch {
      // Fall through to on-chain WSOL pool lookup when public /simple/price is rate-limited
    }

    try {
      const wsol = await this.getTokenWithPools('So11111111111111111111111111111111111111112');
      const price = wsol.pools[0]?.priceUsd || wsol.token.priceUsd;
      if (Number.isFinite(price) && price > 0) {
        this.lastSolPrice = { priceUsd: price, evidenceId: wsol.evidenceId };
        return this.lastSolPrice;
      }
    } catch {
      // Fall back to last verified SOL price if available
    }

    if (this.lastSolPrice) {
      return this.lastSolPrice;
    }

    throw new Error('SOL price unavailable from CoinGecko');
  }

  async getTokenTopHolders(mint: string): Promise<{
    holders: Array<{ address: string; label?: string; percentage: number }>;
    evidenceId: string | null;
  }> {
    if (!this.isProOrAnalyst()) {
      return { holders: [], evidenceId: null };
    }

    try {
      const res = await this.requestJson<{
        data?: {
          attributes?: {
            holders?: Array<{
              address?: string;
              label?: string | null;
              percentage?: string | number | null;
            }>;
          };
        };
      }>(
        'onchain',
        `/networks/solana/tokens/${mint}/top_holders`,
        60_000,
        `CoinGecko Pro top holders for ${mint}`,
      );

      const raw = res.data.data?.attributes?.holders || [];
      const holders = raw
        .map((h) => ({
          address: String(h.address || ''),
          label: h.label ? String(h.label) : undefined,
          percentage: numOrZero(h.percentage),
        }))
        .filter((h) => h.address && h.percentage > 0)
        .slice(0, 10);

      return { holders, evidenceId: res.evidenceId };
    } catch {
      return { holders: [], evidenceId: null };
    }
  }

  async getTokenHoldersChart(mint: string): Promise<{
    holderDelta24h: number | null;
    holderGrowth24hPct: number | null;
    evidenceId: string | null;
  }> {
    if (!this.isProOrAnalyst()) {
      return { holderDelta24h: null, holderGrowth24hPct: null, evidenceId: null };
    }

    try {
      const res = await this.requestJson<{
        data?: {
          attributes?: {
            token_holders_list?: Array<{ timestamp?: string; value?: string | number }>;
          };
        };
      }>(
        'onchain',
        `/networks/solana/tokens/${mint}/holders_chart?days=7`,
        90_000,
        `CoinGecko Pro 7d holder growth chart for ${mint}`,
      );

      const list = res.data.data?.attributes?.token_holders_list || [];
      if (list.length < 2) {
        return { holderDelta24h: null, holderGrowth24hPct: null, evidenceId: res.evidenceId };
      }
      const latest = numOrZero(list[list.length - 1]?.value);
      const prev = numOrZero(list[list.length - 2]?.value);
      const delta = Math.round(latest - prev);
      const pct = prev > 0 ? Number(((delta / prev) * 100).toFixed(2)) : null;

      return {
        holderDelta24h: delta,
        holderGrowth24hPct: pct,
        evidenceId: res.evidenceId,
      };
    } catch {
      return { holderDelta24h: null, holderGrowth24hPct: null, evidenceId: null };
    }
  }

  async getSolanaSectorPulse(): Promise<{
    sectors: SectorPulseItem[];
    evidenceId: string | null;
  }> {
    const TARGET_IDS = new Set([
      'solana-ecosystem',
      'solana-meme-coins',
      'artificial-intelligence',
      'depin',
      'real-world-assets-rwa',
      'tokenized-stock',
      'decentralized-exchange',
      'liquid-staking-tokens',
      'ai-agents',
    ]);

    try {
      const res = await this.requestJson<
        Array<{
          id?: string;
          name?: string;
          market_cap?: number | null;
          market_cap_change_24h?: number | null;
          volume_24h?: number | null;
        }>
      >(
        'core',
        '/coins/categories?order=market_cap_change_24h_desc',
        180_000,
        'CoinGecko ecosystem & RWA sector 24h momentum',
      );

      const list = Array.isArray(res.data) ? res.data : [];
      const picked = list
        .filter((item) => item.id && TARGET_IDS.has(item.id) && numOrZero(item.market_cap) > 0)
        .map((item) => ({
          id: String(item.id),
          name: String(item.name || item.id),
          marketCapUsd: numOrZero(item.market_cap),
          change24hPct: Number(numOrZero(item.market_cap_change_24h).toFixed(2)),
          volume24hUsd: numOrZero(item.volume_24h),
          evidenceId: res.evidenceId,
        }))
        .sort((a, b) => b.change24hPct - a.change24hPct);

      const sectors =
        picked.length > 0
          ? picked
          : list.slice(0, 8).map((item) => ({
              id: String(item.id || ''),
              name: String(item.name || item.id || 'Sector'),
              marketCapUsd: numOrZero(item.market_cap),
              change24hPct: Number(numOrZero(item.market_cap_change_24h).toFixed(2)),
              volume24hUsd: numOrZero(item.volume_24h),
              evidenceId: res.evidenceId,
            }));

      return { sectors: sectors.slice(0, 8), evidenceId: res.evidenceId };
    } catch {
      return { sectors: [], evidenceId: null };
    }
  }
}

export const coingeckoClient = new CoinGeckoClient();
