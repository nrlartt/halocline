import type {
  AgentQueryResponse,
  DeskPolicy,
  DeskState,
  EvidenceRecord,
  GuardQuoteResponse,
  PoolInspection,
  PoolSummary,
  SectorPulseResponse,
  SystemStatus,
  TopologyGraph,
  WalletOnchainSnapshot,
} from '@shared/types';

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const apiClient = {
  getHealth: () => fetchJson<SystemStatus>('/api/health'),
  getTopology: () => fetchJson<TopologyGraph>('/api/topology'),
  scanTopologyNow: () => fetchJson<TopologyGraph>('/api/topology/scan', { method: 'POST' }),
  setPaused: (paused: boolean) =>
    fetchJson<TopologyGraph>('/api/topology/pause', {
      method: 'POST',
      body: JSON.stringify({ paused }),
    }),
  injectMint: (mint: string) =>
    fetchJson<TopologyGraph>('/api/topology/inject', {
      method: 'POST',
      body: JSON.stringify({ mint }),
    }),
  inspectPool: (poolOrMint: string, timeframe: '15m' | '1h' | '4h' | '1d' = '1h') =>
    fetchJson<PoolInspection>(
      `/api/pool/${encodeURIComponent(poolOrMint)}?timeframe=${timeframe}`,
    ),
  inspectWallet: (address: string) =>
    fetchJson<WalletOnchainSnapshot>(`/api/wallet/${encodeURIComponent(address)}`),
  getDesk: () => fetchJson<DeskState>('/api/desk'),
  getSectorPulse: () => fetchJson<SectorPulseResponse>('/api/pulse'),
  updateDeskPolicy: (policy: Partial<DeskPolicy>) =>
    fetchJson<DeskState>('/api/desk/policy', {
      method: 'POST',
      body: JSON.stringify(policy),
    }),
  resetDesk: () => fetchJson<DeskState>('/api/desk/reset', { method: 'POST' }),
  askAgent: (query: string) =>
    fetchJson<AgentQueryResponse>('/api/agent/ask', {
      method: 'POST',
      body: JSON.stringify({ query }),
    }),
  guardQuote: (mint: string, tradeSizeUsd: number) =>
    fetchJson<GuardQuoteResponse>('/api/guard/quote', {
      method: 'POST',
      body: JSON.stringify({ mint, tradeSizeUsd }),
    }),
  searchPools: (q: string) =>
    fetchJson<{ pools: PoolSummary[] }>(`/api/tokens/search?q=${encodeURIComponent(q)}`),
  buildAttestationTx: (body: {
    payer: string;
    mint: string;
    symbol: string;
    netFlowUsd: number;
    attestationHash: string;
  }) =>
    fetchJson<{ transactionBase64: string; blockhash: string; memo: string }>(
      '/api/attestation-tx',
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    ),
  listEvidence: (source?: string) =>
    fetchJson<{ total: number; records: EvidenceRecord[] }>(
      `/api/evidence${source ? `?source=${encodeURIComponent(source)}` : ''}`,
    ),
  getEvidence: (id: string) => fetchJson<EvidenceRecord>(`/api/evidence/${encodeURIComponent(id)}`),
  callMcp: (method: string, params?: Record<string, unknown>) =>
    fetchJson<Record<string, unknown>>('/api/mcp', {
      method: 'POST',
      body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params }),
    }),
  getActionPreview: (mint: string) =>
    fetchJson<Record<string, unknown>>(`/api/actions/corridor?mint=${encodeURIComponent(mint)}`),
};
