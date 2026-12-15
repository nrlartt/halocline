export type EvidenceSource = 'coingecko' | 'solana-rpc' | 'jupiter';

export interface EvidenceRecord {
  id: string;
  source: EvidenceSource;
  endpoint: string;
  method: 'GET' | 'POST';
  status: number;
  latencyMs: number;
  cacheHit: boolean;
  timestamp: string;
  summary: string;
  payload: unknown;
}

export interface CitationRef {
  evidenceId: string;
  source: EvidenceSource;
  path: string;
  label: string;
}

export interface PoolSummary {
  address: string;
  name: string;
  dex: string;
  baseTokenMint: string;
  baseTokenSymbol: string;
  baseTokenName: string;
  quoteTokenMint: string;
  quoteTokenSymbol: string;
  priceUsd: number;
  fdvUsd: number | null;
  marketCapUsd: number | null;
  reserveUsd: number;
  volume24hUsd: number;
  volume1hUsd: number;
  priceChange5mPct: number;
  priceChange1hPct: number;
  priceChange6hPct: number;
  priceChange24hPct: number;
  buys1h: number;
  sells1h: number;
  buys24h: number;
  sells24h: number;
  uniqueBuyers24h: number | null;
  uniqueSellers24h: number | null;
  poolCreatedAt: string | null;
  gtScore: number | null;
  evidenceId: string;
}

export interface OhlcvCandle {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volumeUsd: number;
}

export interface DexTrade {
  txHash: string;
  blockNumber: number;
  timestamp: string;
  kind: 'buy' | 'sell';
  traderAddress: string;
  fromTokenAmount: number;
  toTokenAmount: number;
  priceUsd: number;
  volumeUsd: number;
  isAnomalous: boolean;
}

export interface Token2022ExtensionFlags {
  transferFeeBps: number | null;
  hasPermanentDelegate: boolean;
  isNonTransferable: boolean;
  defaultAccountState: string | null;
  rawExtensions: string[];
}

export interface HolderEntry {
  address: string;
  uiAmount: number;
  sharePct: number | null;
}

export type NodeRole = 'INFLOW_SINK' | 'OUTFLOW_SOURCE' | 'COHORT_HUB' | 'NEUTRAL';

export interface TopologyNode {
  poolAddress: string;
  tokenMint: string;
  symbol: string;
  name: string;
  dex: string;
  priceUsd: number;
  reserveUsd: number;
  volume24hUsd: number;
  volume1hUsd: number;
  priceChange1hPct: number;
  priceChange24hPct: number;
  buys1h: number;
  sells1h: number;
  tradeCount: number;
  uniqueTraders: number;
  inflowUsd: number;
  outflowUsd: number;
  netRotationUsd: number;
  role: NodeRole;
  mintAuthorityActive: boolean | null;
  freezeAuthorityActive: boolean | null;
  evidenceId: string;
  tradesEvidenceId: string | null;
}

export interface WalletHop {
  wallet: string;
  sourcePool: string;
  sourceSymbol: string;
  targetPool: string;
  targetSymbol: string;
  sellTxHash: string;
  buyTxHash: string;
  sellVolumeUsd: number;
  buyVolumeUsd: number;
  rotatedUsd: number;
  deltaSec: number;
  directionType: 'DIRECTED_HOP' | 'CO_ACTIVE';
}

export type CorridorClass = 'CAPITAL_WAVE' | 'SWARM_CLUSTER' | 'ROTATION';

export interface AgentLogEntry {
  id: string;
  timestamp: string;
  cycle: number;
  level: 'signal' | 'swarm' | 'desk' | 'rpc';
  headline: string;
  detail: string;
  targetPool?: string;
  corridorId?: string;
  evidenceIds: string[];
}

export interface RotationCorridor {
  id: string;
  sourcePool: string;
  targetPool: string;
  sourceSymbol: string;
  targetSymbol: string;
  sourceMint: string;
  targetMint: string;
  walletCount: number;
  directedHopCount: number;
  totalRotatedUsd: number;
  avgUsdPerWallet: number;
  corridorClass: CorridorClass;
  avgDeltaSec: number;
  convictionScore: number;
  sampleHops: WalletHop[];
  evidenceIds: string[];
}

export interface WalletCohort {
  wallet: string;
  poolCount: number;
  pools: string[];
  symbols: string[];
  totalVolumeUsd: number;
  buyVolumeUsd: number;
  sellVolumeUsd: number;
  directedHops: number;
  latestTxHash: string;
  latestTimestamp: string;
}

export interface TopologyGraph {
  cycleCount: number;
  scanning: boolean;
  paused: boolean;
  scannedAt: string | null;
  nextScanAt: string | null;
  durationMs: number | null;
  tierMode: 'pro' | 'analyst' | 'demo' | 'public';
  poolCount: number;
  totalTradesAnalyzed: number;
  uniqueWallets: number;
  rotatingWallets: number;
  totalRotatedUsd: number;
  capitalWaveCount: number;
  swarmClusterCount: number;
  lastError: string | null;
  nodes: TopologyNode[];
  corridors: RotationCorridor[];
  cohorts: WalletCohort[];
  agentLog: AgentLogEntry[];
  evidenceIds: string[];
}

export interface PoolInspection {
  node: TopologyNode;
  ohlcvTimeframe: '15m' | '1h' | '4h' | '1d';
  ohlcv: OhlcvCandle[];
  periodReturnPct: number;
  maxDrawdownPct: number;
  recentTrades: DexTrade[];
  tokenStandard: 'SPL_TOKEN' | 'TOKEN_2022' | 'UNKNOWN';
  mintAuthority: string | null;
  freezeAuthority: string | null;
  extensions: Token2022ExtensionFlags;
  top10HolderPct: number | null;
  holderCount: number | null;
  topHolders: Array<{ address: string; label?: string; percentage: number }>;
  holderDelta24h: number | null;
  holderGrowth24hPct: number | null;
  globalPriceUsd: number | null;
  jupiterPriceUsd: number | null;
  jupiterSpreadBps: number | null;
  jupiterPriceImpactPct: number | null;
  jupiterQuoteSizeUsd: number;
  jupiterRouteDexes: string[];
  inboundCorridors: RotationCorridor[];
  outboundCorridors: RotationCorridor[];
  attestationHash: string;
  evidenceIds: string[];
}

export interface DeskPolicy {
  minDestLiquidityUsd: number;
  minRotatingWallets: number;
  minRotatedUsd: number;
  maxJupiterSpreadBps: number;
  requireRenouncedAuthorities: boolean;
  takeProfitPct: number;
  stopLossPct: number;
  intervalSec: number;
}

export interface DeskPosition {
  id: string;
  openedAt: string;
  closedAt: string | null;
  status: 'OPEN' | 'CLOSED_TP' | 'CLOSED_SL' | 'CLOSED_REVERSAL';
  corridorId: string;
  sourceSymbol: string;
  targetSymbol: string;
  targetMint: string;
  targetPool: string;
  entryPriceUsd: number;
  markPriceUsd: number;
  pnlPct: number;
  rotatingWalletsAtEntry: number;
  rotatedUsdAtEntry: number;
  destLiquidityUsd: number;
  jupiterSpreadBps: number | null;
  attestationHash: string;
  entryEvidenceId: string;
  markEvidenceId: string;
}

export interface EquityPoint {
  cycle: number;
  timestamp: string;
  cumulativePnlPct: number;
  openCount: number;
  closedCount: number;
  totalRotatedUsd: number;
}

export interface DeskState {
  policy: DeskPolicy;
  positions: DeskPosition[];
  equityHistory: EquityPoint[];
  openCount: number;
  closedCount: number;
  avgPnlPct: number;
  winRatePct: number;
  lastEvaluatedAt: string | null;
}

export interface WalletOnchainSnapshot {
  address: string;
  solBalance: number;
  solValueUsd: number;
  splValueUsd: number;
  totalValueUsd: number;
  splTokenCount: number;
  topHoldings: Array<{
    mint: string;
    symbol: string;
    balanceUi: number;
    valueUsd: number;
  }>;
  observedPools: string[];
  observedHops: WalletHop[];
  evidenceIds: string[];
}

export interface AgentBriefClaim {
  severity: 'signal' | 'warn' | 'critical' | 'info';
  headline: string;
  detail: string;
  corridorId?: string;
  poolAddress?: string;
  evidenceIds: string[];
}

export interface AgentQueryResponse {
  query: string;
  answeredAt: string;
  intent: string;
  groundingVerified: boolean;
  checkedNumberCount: number;
  summary: string;
  narrative?: string;
  narrativeGrounded?: boolean;
  modelUsed?: string;
  claims: AgentBriefClaim[];
  evidenceIds: string[];
}

export interface GuardQuoteResponse {
  mint: string;
  symbol: string;
  tradeSizeUsd: number;
  verdict: 'CLEAR' | 'CAUTION' | 'BLOCK';
  coingeckoPriceUsd: number | null;
  jupiterPriceUsd: number | null;
  spreadBps: number | null;
  priceImpactPct: number | null;
  routeDexes: string[];
  mintAuthorityActive: boolean | null;
  freezeAuthorityActive: boolean | null;
  transferFeeBps: number | null;
  hasPermanentDelegate: boolean;
  reasons: string[];
  evidenceIds: string[];
}

export interface SectorPulseItem {
  id: string;
  name: string;
  marketCapUsd: number;
  change24hPct: number;
  volume24hUsd: number;
  evidenceId: string;
}

export interface SectorPulseResponse {
  updatedAt: string;
  sectors: SectorPulseItem[];
  evidenceId: string | null;
}

export interface SystemStatus {
  service: string;
  version: string;
  uptimeSec: number;
  coingeckoTier: 'pro' | 'analyst' | 'demo' | 'public';
  coingeckoKeyConfigured: boolean;
  solanaRpcHost: string;
  evidenceCount: number;
  llmConfigured?: boolean;
  llmModel?: string | null;
}
