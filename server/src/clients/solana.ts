import {
  PublicKey,
  Transaction,
  TransactionInstruction,
} from '@solana/web3.js';
import { appConfig } from '../config/env.js';
import { evidenceLedger } from '../engine/evidence.js';
import type { HolderEntry, Token2022ExtensionFlags } from '../../../shared/types.js';

export const SPL_TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const MEMO_V2_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
export const WSOL_MINT = 'So11111111111111111111111111111111111111112';

interface RpcCacheEntry<T> {
  value: T;
  evidenceId: string;
  expiresAt: number;
}

export function isValidSolanaAddress(address: string): boolean {
  try {
    new PublicKey(address.trim());
    return true;
  } catch {
    return false;
  }
}

class SolanaRpcClient {
  private cache = new Map<string, RpcCacheEntry<unknown>>();
  private inflight = new Map<string, Promise<{ data: unknown; evidenceId: string }>>();

  private async rpcCall<T>(
    method: string,
    params: unknown[],
    ttlMs: number,
    summary: string,
  ): Promise<{ data: T; evidenceId: string }> {
    const cacheKey = `${method}:${JSON.stringify(params)}`;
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
      const start = performance.now();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 14000);

      let res: Response;
      try {
        res = await fetch(appConfig.solanaRpcUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }

      const latencyMs = performance.now() - start;
      const body = (await res.json()) as {
        result?: T;
        error?: { code?: number; message?: string };
      };

      if (!res.ok || body.error) {
        const errCode = body.error?.code ?? res.status;
        const errMsg = body.error?.message ?? `HTTP ${res.status}`;
        evidenceLedger.record({
          source: 'solana-rpc',
          endpoint: `${method}`,
          method: 'POST',
          status: res.ok ? 429 : res.status,
          latencyMs,
          cacheHit: false,
          summary: `${method} error: ${errMsg}`,
          payload: body,
        });
        throw new Error(`Solana RPC ${method} (${errCode}): ${errMsg}`);
      }

      const record = evidenceLedger.record({
        source: 'solana-rpc',
        endpoint: method,
        method: 'POST',
        status: 200,
        latencyMs,
        cacheHit: false,
        summary,
        payload: body.result,
      });

      this.cache.set(cacheKey, {
        value: body.result,
        evidenceId: record.id,
        expiresAt: Date.now() + ttlMs,
      });

      return { data: body.result as T, evidenceId: record.id };
    })();

    this.inflight.set(cacheKey, work);
    try {
      return await work;
    } finally {
      this.inflight.delete(cacheKey);
    }
  }

  async getMintSecurity(mint: string): Promise<{
    programId: string;
    tokenStandard: 'SPL_TOKEN' | 'TOKEN_2022' | 'UNKNOWN';
    decimals: number | null;
    supplyRaw: string | null;
    supplyUi: number | null;
    isInitialized: boolean | null;
    mintAuthority: string | null;
    freezeAuthority: string | null;
    extensions: Token2022ExtensionFlags;
    evidenceId: string | null;
  }> {
    const emptyExt: Token2022ExtensionFlags = {
      transferFeeBps: null,
      hasPermanentDelegate: false,
      isNonTransferable: false,
      defaultAccountState: null,
      rawExtensions: [],
    };

    try {
      const res = await this.rpcCall<{
        value?: {
          owner?: string;
          data?: {
            parsed?: {
              type?: string;
              info?: {
                decimals?: number;
                supply?: string;
                isInitialized?: boolean;
                mintAuthority?: string | null;
                freezeAuthority?: string | null;
                extensions?: Array<{
                  extension?: string;
                  state?: Record<string, unknown>;
                }>;
              };
            };
          };
        } | null;
      }>(
        'getAccountInfo',
        [mint, { encoding: 'jsonParsed' }],
        45_000,
        `Solana RPC mint account audit for ${mint}`,
      );

      const val = res.data?.value;
      if (!val) {
        return {
          programId: 'UNKNOWN',
          tokenStandard: 'UNKNOWN',
          decimals: null,
          supplyRaw: null,
          supplyUi: null,
          isInitialized: null,
          mintAuthority: null,
          freezeAuthority: null,
          extensions: emptyExt,
          evidenceId: res.evidenceId,
        };
      }

      const owner = String(val.owner || 'UNKNOWN');
      const tokenStandard =
        owner === TOKEN_2022_PROGRAM
          ? 'TOKEN_2022'
          : owner === SPL_TOKEN_PROGRAM
            ? 'SPL_TOKEN'
            : 'UNKNOWN';

      const info = val.data?.parsed?.info;
      const decimals = typeof info?.decimals === 'number' ? info.decimals : null;
      const supplyRaw = typeof info?.supply === 'string' ? info.supply : null;
      const supplyUi =
        supplyRaw && decimals !== null ? Number(supplyRaw) / Math.pow(10, decimals) : null;

      const extensions: Token2022ExtensionFlags = { ...emptyExt, rawExtensions: [] };
      if (Array.isArray(info?.extensions)) {
        for (const ext of info.extensions) {
          const name = String(ext.extension || '');
          if (name) extensions.rawExtensions.push(name);
          if (name === 'permanentDelegate' && ext.state?.delegate) {
            extensions.hasPermanentDelegate = true;
          }
          if (name === 'nonTransferable') {
            extensions.isNonTransferable = true;
          }
          if (name === 'defaultAccountState' && ext.state?.accountState) {
            extensions.defaultAccountState = String(ext.state.accountState);
          }
          if (name === 'transferFeeConfig') {
            const newer = ext.state?.newerTransferFee as { transferFeeBasisPoints?: number } | undefined;
            const older = ext.state?.olderTransferFee as { transferFeeBasisPoints?: number } | undefined;
            const bps = newer?.transferFeeBasisPoints ?? older?.transferFeeBasisPoints;
            if (typeof bps === 'number') {
              extensions.transferFeeBps = bps;
            }
          }
        }
      }

      return {
        programId: owner,
        tokenStandard,
        decimals,
        supplyRaw,
        supplyUi: supplyUi !== null && Number.isFinite(supplyUi) ? supplyUi : null,
        isInitialized: typeof info?.isInitialized === 'boolean' ? info.isInitialized : null,
        mintAuthority: info?.mintAuthority || null,
        freezeAuthority: info?.freezeAuthority || null,
        extensions,
        evidenceId: res.evidenceId,
      };
    } catch {
      return {
        programId: 'UNKNOWN',
        tokenStandard: 'UNKNOWN',
        decimals: null,
        supplyRaw: null,
        supplyUi: null,
        isInitialized: null,
        mintAuthority: null,
        freezeAuthority: null,
        extensions: emptyExt,
        evidenceId: null,
      };
    }
  }

  async getLargestHolders(
    mint: string,
    supplyUi: number | null,
  ): Promise<{
    status: 'ok' | 'rate_limited' | 'unavailable';
    holders: HolderEntry[];
    top10Pct: number | null;
    evidenceId: string | null;
  }> {
    try {
      const res = await this.rpcCall<{
        value?: Array<{
          address: string;
          uiAmount: number | null;
          uiAmountString?: string;
        }>;
      }>(
        'getTokenLargestAccounts',
        [mint],
        60_000,
        `Top token accounts for mint ${mint}`,
      );

      const list = res.data?.value || [];
      const holders: HolderEntry[] = list.slice(0, 10).map((item) => {
        const ui =
          typeof item.uiAmount === 'number'
            ? item.uiAmount
            : Number(item.uiAmountString || 0);
        const sharePct =
          supplyUi && supplyUi > 0 ? Math.min(100, (ui / supplyUi) * 100) : null;
        return {
          address: item.address,
          uiAmount: Number.isFinite(ui) ? ui : 0,
          sharePct,
        };
      });

      const hasShares = holders.every((h) => h.sharePct !== null);
      const top10Pct =
        holders.length > 0 && hasShares
          ? Number(
              Math.min(
                100,
                holders.reduce((acc, h) => acc + (h.sharePct || 0), 0),
              ).toFixed(2),
            )
          : null;

      return {
        status: 'ok',
        holders,
        top10Pct,
        evidenceId: res.evidenceId,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      return {
        status: msg.includes('429') ? 'rate_limited' : 'unavailable',
        holders: [],
        top10Pct: null,
        evidenceId: null,
      };
    }
  }

  async getWalletHoldings(owner: string): Promise<{
    solBalance: number;
    tokens: Array<{ mint: string; decimals: number; balanceUi: number }>;
    evidenceIds: string[];
  }> {
    const evidenceIds: string[] = [];

    const [balRes, splRes, t22Res] = await Promise.all([
      this.rpcCall<{ value?: number }>(
        'getBalance',
        [owner],
        20_000,
        `SOL balance for wallet ${owner}`,
      ),
      this.rpcCall<{
        value?: Array<{
          account?: {
            data?: {
              parsed?: {
                info?: {
                  mint?: string;
                  tokenAmount?: { uiAmount?: number | null; decimals?: number };
                };
              };
            };
          };
        }>;
      }>(
        'getTokenAccountsByOwner',
        [owner, { programId: SPL_TOKEN_PROGRAM }, { encoding: 'jsonParsed' }],
        20_000,
        `SPL token accounts for wallet ${owner}`,
      ),
      this.rpcCall<{
        value?: Array<{
          account?: {
            data?: {
              parsed?: {
                info?: {
                  mint?: string;
                  tokenAmount?: { uiAmount?: number | null; decimals?: number };
                };
              };
            };
          };
        }>;
      }>(
        'getTokenAccountsByOwner',
        [owner, { programId: TOKEN_2022_PROGRAM }, { encoding: 'jsonParsed' }],
        20_000,
        `Token-2022 accounts for wallet ${owner}`,
      ).catch(() => null),
    ]);

    evidenceIds.push(balRes.evidenceId, splRes.evidenceId);
    if (t22Res) evidenceIds.push(t22Res.evidenceId);

    const solBalance = (balRes.data?.value || 0) / 1e9;
    const aggregated = new Map<string, { mint: string; decimals: number; balanceUi: number }>();

    const ingest = (
      accounts: Array<{
        account?: {
          data?: {
            parsed?: {
              info?: {
                mint?: string;
                tokenAmount?: { uiAmount?: number | null; decimals?: number };
              };
            };
          };
        };
      }>,
    ) => {
      for (const acc of accounts) {
        const info = acc.account?.data?.parsed?.info;
        const mint = info?.mint;
        const uiAmount = info?.tokenAmount?.uiAmount ?? 0;
        const decimals = info?.tokenAmount?.decimals ?? 0;
        if (!mint || !Number.isFinite(uiAmount) || uiAmount <= 0) continue;
        const existing = aggregated.get(mint);
        if (existing) {
          existing.balanceUi += uiAmount;
        } else {
          aggregated.set(mint, { mint, decimals, balanceUi: uiAmount });
        }
      }
    };

    ingest(splRes.data?.value || []);
    if (t22Res?.data?.value) ingest(t22Res.data.value);

    return {
      solBalance,
      tokens: Array.from(aggregated.values()),
      evidenceIds,
    };
  }

  async getBatchMintSecurity(mints: string[]): Promise<{
    results: Map<
      string,
      {
        tokenStandard: 'SPL_TOKEN' | 'TOKEN_2022' | 'UNKNOWN';
        mintAuthorityActive: boolean | null;
        freezeAuthorityActive: boolean | null;
      }
    >;
    evidenceId: string | null;
  }> {
    const unique = Array.from(new Set(mints.filter((m) => isValidSolanaAddress(m)))).slice(0, 30);
    const results = new Map<
      string,
      {
        tokenStandard: 'SPL_TOKEN' | 'TOKEN_2022' | 'UNKNOWN';
        mintAuthorityActive: boolean | null;
        freezeAuthorityActive: boolean | null;
      }
    >();

    if (unique.length === 0) {
      return { results, evidenceId: null };
    }

    try {
      const res = await this.rpcCall<{
        value?: Array<{
          owner?: string;
          data?: {
            parsed?: {
              info?: {
                mintAuthority?: string | null;
                freezeAuthority?: string | null;
              };
            };
          };
        } | null>;
      }>(
        'getMultipleAccounts',
        [unique, { encoding: 'jsonParsed' }],
        45_000,
        `Batched Solana RPC authority audit for ${unique.length} token mints`,
      );

      const vals = res.data?.value || [];
      unique.forEach((mint, idx) => {
        const val = vals[idx];
        if (!val) {
          results.set(mint, {
            tokenStandard: 'UNKNOWN',
            mintAuthorityActive: null,
            freezeAuthorityActive: null,
          });
          return;
        }
        const owner = String(val.owner || '');
        const tokenStandard =
          owner === TOKEN_2022_PROGRAM
            ? 'TOKEN_2022'
            : owner === SPL_TOKEN_PROGRAM
              ? 'SPL_TOKEN'
              : 'UNKNOWN';
        const info = val.data?.parsed?.info;
        results.set(mint, {
          tokenStandard,
          mintAuthorityActive:
            tokenStandard === 'UNKNOWN' ? null : Boolean(info?.mintAuthority),
          freezeAuthorityActive:
            tokenStandard === 'UNKNOWN' ? null : Boolean(info?.freezeAuthority),
        });
      });

      return { results, evidenceId: res.evidenceId };
    } catch {
      return { results, evidenceId: null };
    }
  }

  async buildMemoAttestationTx(
    payerAddress: string,
    memoPayload: string,
  ): Promise<{ transactionBase64: string; blockhash: string; evidenceId: string }> {
    const payer = new PublicKey(payerAddress);
    const memoProgram = new PublicKey(MEMO_V2_PROGRAM);

    const bhRes = await this.rpcCall<{
      value?: { blockhash?: string; lastValidBlockHeight?: number };
    }>(
      'getLatestBlockhash',
      [{ commitment: 'confirmed' }],
      10_000,
      `Latest Solana blockhash for attestation tx`,
    );

    const blockhash = bhRes.data?.value?.blockhash;
    if (!blockhash) {
      throw new Error('Solana RPC failed to return recent blockhash');
    }

    const tx = new Transaction({
      feePayer: payer,
      recentBlockhash: blockhash,
    });

    tx.add(
      new TransactionInstruction({
        keys: [{ pubkey: payer, isSigner: true, isWritable: false }],
        programId: memoProgram,
        data: Buffer.from(memoPayload, 'utf8'),
      }),
    );

    const serialized = tx.serialize({
      requireAllSignatures: false,
      verifySignatures: false,
    });

    return {
      transactionBase64: serialized.toString('base64'),
      blockhash,
      evidenceId: bhRes.evidenceId,
    };
  }
}

export const solanaRpcClient = new SolanaRpcClient();
