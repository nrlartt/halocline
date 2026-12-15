import { useEffect, useMemo, useState } from 'react';
import {
  Plus,
  Minus,
  Maximize2,
  Play,
  Pause,
  X,
  ArrowRight,
  ExternalLink,
  Search,
  Lock,
  Unlock,
  Anchor,
  ChevronLeft,
  ChevronRight,
  Download,
  Copy,
  Check,
  Radio,
} from 'lucide-react';
import type { CorridorClass, GuardQuoteResponse, PoolInspection, TopologyGraph } from '@shared/types';
import { apiClient } from '../lib/api';
import { fmtPct, fmtPrice, fmtTimeAgo, fmtUsd, shortAddr } from '../lib/format';
import { base64ToBytes, detectSolanaProvider } from '../lib/wallet';
import { CandlestickChart } from '../components/CandlestickChart';
import {
  FlowCanvas,
  type CanvasEdgeFilter,
  type CanvasLayoutMode,
} from '../components/FlowCanvas';
import { ProvenancePill } from '../components/ProvenancePill';

interface FlowMapViewProps {
  topology: TopologyGraph;
  selectedPoolAddress: string | null;
  selectedCorridorId: string | null;
  walletAddress: string | null;
  initialLayoutMode?: CanvasLayoutMode;
  onSelectPool: (addr: string | null) => void;
  onSelectCorridor: (id: string | null) => void;
  onTopologyUpdated: (next: TopologyGraph) => void;
  onInspectEvidence: (id: string) => void;
}

function classBadge(cls: CorridorClass) {
  if (cls === 'CAPITAL_WAVE') {
    return <span className="chip chip-inflow">WAVE</span>;
  }
  if (cls === 'SWARM_CLUSTER') {
    return <span className="chip chip-cohort">SWARM</span>;
  }
  return <span className="chip chip-neutral">FLOW</span>;
}

export function FlowMapView({
  topology,
  selectedPoolAddress,
  selectedCorridorId,
  walletAddress,
  initialLayoutMode = 'force',
  onSelectPool,
  onSelectCorridor,
  onTopologyUpdated,
  onInspectEvidence,
}: FlowMapViewProps) {
  const [animateFlow, setAnimateFlow] = useState(true);
  const [layoutMode, setLayoutMode] = useState<CanvasLayoutMode>(initialLayoutMode);
  const [edgeFilter, setEdgeFilter] = useState<CanvasEdgeFilter>('top24');
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [railFilter, setRailFilter] = useState<'ALL' | 'CAPITAL_WAVE' | 'SWARM_CLUSTER'>('ALL');
  const [logExpanded, setLogExpanded] = useState(false);

  const [zoomSignal, setZoomSignal] = useState<{ action: 'in' | 'out' | 'fit'; nonce: number } | null>(
    null,
  );
  const [injectQuery, setInjectQuery] = useState('');
  const [injecting, setInjecting] = useState(false);
  const [injectErr, setInjectErr] = useState<string | null>(null);

  const [timeframe, setTimeframe] = useState<'15m' | '1h' | '4h' | '1d'>('1h');
  const [inspection, setInspection] = useState<PoolInspection | null>(null);
  const [loadingPool, setLoadingPool] = useState(false);
  const [memoNotice, setMemoNotice] = useState<string | null>(null);
  const [unsignedTxBase64, setUnsignedTxBase64] = useState<string | null>(null);
  const [copiedTx, setCopiedTx] = useState(false);
  const [copiedBlink, setCopiedBlink] = useState(false);
  const [guardSizeUsd, setGuardSizeUsd] = useState(1000);
  const [guardQuote, setGuardQuote] = useState<GuardQuoteResponse | null>(null);
  const [loadingGuard, setLoadingGuard] = useState(false);

  useEffect(() => {
    setLayoutMode(initialLayoutMode);
  }, [initialLayoutMode]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      if (e.key === 'l' || e.key === 'L') {
        setLayoutMode((m) => (m === 'force' ? 'lanes' : 'force'));
      } else if (e.key === ' ') {
        e.preventDefault();
        setAnimateFlow((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const selectedCorridor =
    topology.corridors.find((c) => c.id === selectedCorridorId) || null;

  const railCorridors = useMemo(() => {
    if (railFilter === 'ALL') return topology.corridors.slice(0, 30);
    return topology.corridors.filter((c) => c.corridorClass === railFilter).slice(0, 30);
  }, [topology.corridors, railFilter]);

  useEffect(() => {
    if (!selectedPoolAddress) {
      setInspection(null);
      setGuardQuote(null);
      setMemoNotice(null);
      return;
    }
    let cancelled = false;
    setLoadingPool(true);
    setMemoNotice(null);
    apiClient
      .inspectPool(selectedPoolAddress, timeframe)
      .then((res) => {
        if (!cancelled) {
          setInspection(res);
          setLoadingGuard(true);
          void apiClient
            .guardQuote(res.node.tokenMint, guardSizeUsd)
            .then((gq) => {
              if (!cancelled) setGuardQuote(gq);
            })
            .catch(() => {})
            .finally(() => {
              if (!cancelled) setLoadingGuard(false);
            });
        }
      })
      .catch(() => {
        if (!cancelled) setInspection(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingPool(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedPoolAddress, timeframe]);

  const runGuardCheck = async (mint: string, sizeUsd: number) => {
    setGuardSizeUsd(sizeUsd);
    setLoadingGuard(true);
    try {
      const res = await apiClient.guardQuote(mint, sizeUsd);
      setGuardQuote(res);
    } finally {
      setLoadingGuard(false);
    }
  };

  const handleInject = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = injectQuery.trim();
    if (!q) return;
    setInjecting(true);
    setInjectErr(null);
    try {
      let targetMint = q;
      if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(q)) {
        const sr = await apiClient.searchPools(q);
        const first = sr.pools[0];
        if (!first?.baseTokenMint) {
          throw new Error(`No Solana pool found for "${q}"`);
        }
        targetMint = first.baseTokenMint;
      }
      const next = await apiClient.injectMint(targetMint);
      onTopologyUpdated(next);
      const added = next.nodes.find((n) => n.tokenMint === targetMint);
      if (added) {
        onSelectCorridor(null);
        onSelectPool(added.poolAddress);
      }
      setInjectQuery('');
    } catch (err) {
      setInjectErr(err instanceof Error ? err.message : 'Inject failed');
      setTimeout(() => setInjectErr(null), 4000);
    } finally {
      setInjecting(false);
    }
  };

  const handlePrepareMemo = async () => {
    if (!inspection) return;
    if (!walletAddress) {
      setMemoNotice('Connect wallet in top bar to prepare Memo v2 proof.');
      return;
    }
    const provider = detectSolanaProvider();
    if (!provider) {
      setMemoNotice('No browser Solana wallet detected.');
      return;
    }
    setMemoNotice('Building Memo v2 transaction…');
    setUnsignedTxBase64(null);
    try {
      const built = await apiClient.buildAttestationTx({
        payer: walletAddress,
        mint: inspection.node.tokenMint,
        symbol: inspection.node.symbol,
        netFlowUsd: inspection.node.netRotationUsd,
        attestationHash: inspection.attestationHash,
      });
      const bytes = base64ToBytes(built.transactionBase64);
      setUnsignedTxBase64(built.transactionBase64);
      setMemoNotice(
        `Memo v2 proof built (${bytes.length}B · blockhash ${shortAddr(built.blockhash)}). Digest: ${inspection.attestationHash.slice(0, 14)}…`,
      );
    } catch (err) {
      setMemoNotice(err instanceof Error ? err.message : 'Memo build failed');
    }
  };

  const handleExportSignedDossier = () => {
    if (!inspection) return;
    const blob = new Blob([JSON.stringify(inspection, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `halocline-${inspection.node.symbol}-${inspection.attestationHash.slice(0, 8)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyBlink = () => {
    if (!inspection) return;
    const blinkUrl = `${window.location.origin}/api/actions/corridor?mint=${inspection.node.tokenMint}`;
    navigator.clipboard.writeText(blinkUrl);
    setCopiedBlink(true);
    setTimeout(() => setCopiedBlink(false), 1500);
  };

  const inspectorOpen = Boolean(selectedCorridor || selectedPoolAddress);

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
      {/* Full-Bleed Interactive Spatial Graph */}
      <FlowCanvas
        nodes={topology.nodes}
        corridors={topology.corridors}
        selectedPoolAddress={selectedPoolAddress}
        selectedCorridorId={selectedCorridorId}
        layoutMode={layoutMode}
        edgeFilter={edgeFilter}
        animateFlow={animateFlow}
        zoomSignal={zoomSignal}
        onSelectPool={onSelectPool}
        onSelectCorridor={onSelectCorridor}
      />

      {/* Top-Left Floating Corridor Rail (Collapsible) */}
      {railCollapsed ? (
        <button
          type="button"
          className="hud-panel h-btn h-btn-sm"
          style={{ position: 'absolute', top: 14, left: 14, zIndex: 20 }}
          onClick={() => setRailCollapsed(false)}
        >
          <ChevronRight size={13} />
          Corridors ({topology.corridors.length})
        </button>
      ) : (
        <aside className="hud-panel hud-left-rail">
          <div
            style={{
              padding: '8px 10px',
              borderBottom: '1px solid var(--line-hair)',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <span className="pane-title">Corridors ({topology.corridors.length})</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span className="mono" style={{ fontSize: 10, color: 'var(--teal)' }}>
                {topology.capitalWaveCount}w · {topology.swarmClusterCount}s
              </span>
              <button
                type="button"
                className="h-btn h-btn-sm"
                style={{ padding: '2px 5px' }}
                onClick={() => setRailCollapsed(true)}
                title="Collapse Rail"
              >
                <ChevronLeft size={12} />
              </button>
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              gap: 4,
              padding: '6px 10px',
              borderBottom: '1px solid var(--line-hair)',
            }}
          >
            {(['ALL', 'CAPITAL_WAVE', 'SWARM_CLUSTER'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                className={`seg-btn ${railFilter === tab ? 'active' : ''}`}
                onClick={() => setRailFilter(tab)}
              >
                {tab === 'ALL' ? 'All' : tab === 'CAPITAL_WAVE' ? 'Waves' : 'Swarms'}
              </button>
            ))}
          </div>

          <div className="pane-scroll" style={{ maxHeight: 480 }}>
            {railCorridors.length === 0 ? (
              <div className="mono" style={{ padding: 14, color: 'var(--ink-3)', fontSize: 11 }}>
                {topology.scanning
                  ? 'Ingesting live DEX swap tapes…'
                  : 'No corridors in this filter.'}
              </div>
            ) : (
              railCorridors.map((c) => (
                <div
                  key={c.id}
                  className={`corridor-row ${selectedCorridorId === c.id ? 'selected' : ''}`}
                  onClick={() => {
                    onSelectPool(null);
                    onSelectCorridor(c.id);
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontWeight: 600 }}>
                      <span style={{ color: 'var(--vermilion)' }}>{c.sourceSymbol}</span>
                      <ArrowRight size={11} color="var(--ink-3)" />
                      <span style={{ color: 'var(--teal)' }}>{c.targetSymbol}</span>
                    </div>
                    <span className="mono" style={{ fontWeight: 600 }}>
                      {fmtUsd(c.totalRotatedUsd, true)}
                    </span>
                  </div>
                  <div
                    className="mono"
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      fontSize: 10,
                      color: 'var(--ink-2)',
                    }}
                  >
                    <span>
                      {c.walletCount}w · ${c.avgUsdPerWallet}/w
                    </span>
                    {classBadge(c.corridorClass)}
                  </div>
                </div>
              ))
            )}
          </div>
        </aside>
      )}

      {/* Top-Center Compact Inject / Search Bar */}
      <form className="hud-panel hud-search-bar" onSubmit={handleInject}>
        <Search size={13} color="var(--ink-3)" style={{ marginLeft: 4 }} />
        <input
          className="mono"
          value={injectQuery}
          onChange={(e) => setInjectQuery(e.target.value)}
          placeholder="Inject Solana mint or symbol into map (e.g. JUP, BONK)…"
          style={{
            flex: 1,
            background: 'transparent',
            border: 'none',
            outline: 'none',
            fontSize: 11.5,
          }}
        />
        <button type="submit" className="h-btn h-btn-teal h-btn-sm" disabled={injecting}>
          {injecting ? 'Adding…' : 'Inject'}
        </button>
        {injectErr && (
          <span className="chip chip-outflow" style={{ position: 'absolute', top: 44, left: 0 }}>
            {injectErr}
          </span>
        )}
      </form>

      {/* Bottom-Left Map Controls, Layout Mode & Edge Filter */}
      <div className="hud-panel hud-bottom-controls" style={{ flexWrap: 'wrap' }}>
        <div style={{ display: 'inline-flex', gap: 4 }}>
          <button
            type="button"
            className="h-btn h-btn-sm"
            onClick={() => setZoomSignal((s) => ({ action: 'in', nonce: (s?.nonce || 0) + 1 }))}
            title="Zoom In"
          >
            <Plus size={12} />
          </button>
          <button
            type="button"
            className="h-btn h-btn-sm"
            onClick={() => setZoomSignal((s) => ({ action: 'out', nonce: (s?.nonce || 0) + 1 }))}
            title="Zoom Out"
          >
            <Minus size={12} />
          </button>
          <button
            type="button"
            className="h-btn h-btn-sm"
            onClick={() => setZoomSignal((s) => ({ action: 'fit', nonce: (s?.nonce || 0) + 1 }))}
            title="Reset Camera"
          >
            <Maximize2 size={12} />
          </button>
          <button
            type="button"
            className="h-btn h-btn-sm"
            onClick={() => setAnimateFlow((v) => !v)}
            title="Toggle Particle Flow"
          >
            {animateFlow ? <Pause size={12} /> : <Play size={12} />}
          </button>
        </div>

        <div className="seg-group">
          <button
            type="button"
            className={`seg-btn ${layoutMode === 'force' ? 'active' : ''}`}
            onClick={() => setLayoutMode('force')}
          >
            Force
          </button>
          <button
            type="button"
            className={`seg-btn ${layoutMode === 'lanes' ? 'active' : ''}`}
            onClick={() => setLayoutMode('lanes')}
          >
            Flow Lanes
          </button>
        </div>

        <div className="seg-group">
          {(['top24', 'waves', 'swarms', 'directed'] as const).map((ef) => (
            <button
              key={ef}
              type="button"
              className={`seg-btn ${edgeFilter === ef ? 'active' : ''}`}
              onClick={() => setEdgeFilter(ef)}
            >
              {ef === 'top24'
                ? 'Top 24'
                : ef === 'waves'
                  ? 'Waves'
                  : ef === 'swarms'
                    ? 'Swarms'
                    : 'Directed'}
            </button>
          ))}
        </div>
      </div>

      {/* Bottom-Right Collapsible Autonomous Agent Log Ticker */}
      {topology.agentLog.length > 0 && (
        <div
          className={`hud-panel hud-agent-ticker ${inspectorOpen ? 'inspector-open' : ''}`}
        >
          <div
            style={{
              padding: '7px 10px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              cursor: 'pointer',
              borderBottom: logExpanded ? '1px solid var(--line-hair)' : 'none',
            }}
            onClick={() => setLogExpanded((v) => !v)}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
              <Radio size={12} color="var(--teal)" />
              <span
                className="mono"
                style={{
                  fontSize: 11,
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {topology.agentLog[0].headline}
              </span>
            </div>
            <span className="mono" style={{ fontSize: 10, color: 'var(--ink-3)', marginLeft: 8 }}>
              {logExpanded ? 'Hide' : `Log (${topology.agentLog.length})`}
            </span>
          </div>

          {logExpanded && (
            <div className="pane-scroll" style={{ maxHeight: 210, padding: '6px 10px', display: 'grid', gap: 6 }}>
              {topology.agentLog.slice(0, 12).map((entry) => (
                <div
                  key={entry.id}
                  style={{
                    padding: '6px 8px',
                    background: 'var(--bg-void)',
                    border: '1px solid var(--line-hair)',
                    borderRadius: 5,
                    cursor: entry.corridorId || entry.targetPool ? 'pointer' : 'default',
                  }}
                  onClick={() => {
                    if (entry.corridorId) {
                      onSelectPool(null);
                      onSelectCorridor(entry.corridorId);
                    } else if (entry.targetPool) {
                      onSelectCorridor(null);
                      onSelectPool(entry.targetPool);
                    }
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <span
                      className={`chip ${
                        entry.level === 'signal'
                          ? 'chip-inflow'
                          : entry.level === 'swarm'
                            ? 'chip-cohort'
                            : 'chip-neutral'
                      }`}
                    >
                      {entry.level}
                    </span>
                    <span className="mono" style={{ fontSize: 10, color: 'var(--ink-3)' }}>
                      C#{entry.cycle} · {fmtTimeAgo(entry.timestamp)}
                    </span>
                  </div>
                  <div style={{ fontWeight: 600, fontSize: 11.5, marginTop: 3 }}>{entry.headline}</div>
                  <div className="mono" style={{ fontSize: 10, color: 'var(--ink-2)' }}>{entry.detail}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Right Contextual Slide-Over Inspector */}
      {inspectorOpen && (
        <aside className="hud-panel hud-right-inspector">
          {selectedCorridor && (
            <>
              <div className="pane-header">
                <div className="pane-title">
                  <span style={{ color: 'var(--vermilion)' }}>{selectedCorridor.sourceSymbol}</span>
                  <ArrowRight size={13} />
                  <span style={{ color: 'var(--teal)' }}>{selectedCorridor.targetSymbol}</span>
                  {classBadge(selectedCorridor.corridorClass)}
                </div>
                <button
                  type="button"
                  className="h-btn h-btn-sm"
                  onClick={() => onSelectCorridor(null)}
                >
                  <X size={13} />
                </button>
              </div>

              <div className="pane-scroll" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                  <div style={{ padding: 8, background: 'var(--bg-void)', borderRadius: 6, border: '1px solid var(--line-hair)' }}>
                    <div className="mono" style={{ fontSize: 9.5, color: 'var(--ink-3)' }}>ROTATED</div>
                    <div className="mono" style={{ fontSize: 15, fontWeight: 600, color: 'var(--teal)' }}>
                      {fmtUsd(selectedCorridor.totalRotatedUsd, true)}
                    </div>
                  </div>
                  <div style={{ padding: 8, background: 'var(--bg-void)', borderRadius: 6, border: '1px solid var(--line-hair)' }}>
                    <div className="mono" style={{ fontSize: 9.5, color: 'var(--ink-3)' }}>WALLETS / AVG</div>
                    <div className="mono" style={{ fontSize: 13.5, fontWeight: 600 }}>
                      {selectedCorridor.walletCount}w · ${selectedCorridor.avgUsdPerWallet}
                    </div>
                  </div>
                  <div style={{ padding: 8, background: 'var(--bg-void)', borderRadius: 6, border: '1px solid var(--line-hair)' }}>
                    <div className="mono" style={{ fontSize: 9.5, color: 'var(--ink-3)' }}>AVG ΔT</div>
                    <div className="mono" style={{ fontSize: 15, fontWeight: 600 }}>
                      {selectedCorridor.avgDeltaSec}s
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="h-btn h-btn-sm"
                    onClick={() => {
                      onSelectCorridor(null);
                      onSelectPool(selectedCorridor.sourcePool);
                    }}
                  >
                    Inspect {selectedCorridor.sourceSymbol}
                  </button>
                  <button
                    type="button"
                    className="h-btn h-btn-teal h-btn-sm"
                    onClick={() => {
                      onSelectCorridor(null);
                      onSelectPool(selectedCorridor.targetPool);
                    }}
                  >
                    Inspect {selectedCorridor.targetSymbol}
                  </button>
                </div>

                <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                  {selectedCorridor.evidenceIds.map((eid) => (
                    <ProvenancePill
                      key={eid}
                      evidenceId={eid}
                      source="coingecko"
                      onInspect={onInspectEvidence}
                    />
                  ))}
                </div>

                <div className="mono" style={{ fontSize: 10, color: 'var(--ink-3)', textTransform: 'uppercase' }}>
                  Observed Cross-Pool Wallet Hops
                </div>

                <div style={{ display: 'grid', gap: 6 }}>
                  {selectedCorridor.sampleHops.map((h, idx) => (
                    <div
                      key={`${h.wallet}-${idx}`}
                      style={{
                        padding: 9,
                        background: 'var(--bg-void)',
                        borderRadius: 6,
                        border: '1px solid var(--line-hair)',
                        display: 'grid',
                        gap: 5,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span className="mono" style={{ fontWeight: 600 }}>
                          {shortAddr(h.wallet, 6, 5)}
                        </span>
                        <span className={`chip ${h.directionType === 'DIRECTED_HOP' ? 'chip-inflow' : 'chip-cohort'}`}>
                          {h.directionType === 'DIRECTED_HOP' ? 'DIRECTED' : 'CO-ACTIVE'}
                        </span>
                      </div>
                      <div className="mono" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--ink-2)' }}>
                        <span>Rotated {fmtUsd(h.rotatedUsd)}</span>
                        <span>Δ {h.deltaSec}s</span>
                      </div>
                      <div className="mono" style={{ display: 'flex', gap: 10, fontSize: 10.5 }}>
                        <a href={`https://solscan.io/tx/${h.sellTxHash}`} target="_blank" rel="noreferrer">
                          Src Tx <ExternalLink size={10} />
                        </a>
                        <a href={`https://solscan.io/tx/${h.buyTxHash}`} target="_blank" rel="noreferrer">
                          Dst Tx <ExternalLink size={10} />
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}

          {!selectedCorridor && selectedPoolAddress && (
            <>
              <div className="pane-header">
                <div className="pane-title">
                  <span>{inspection?.node.symbol || 'Pool Telemetry'}</span>
                  {inspection && (
                    <span className="mono" style={{ fontSize: 11, color: 'var(--ink-2)' }}>
                      {fmtPrice(inspection.node.priceUsd)}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  className="h-btn h-btn-sm"
                  onClick={() => onSelectPool(null)}
                >
                  <X size={13} />
                </button>
              </div>

              <div className="pane-scroll" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 11 }}>
                {loadingPool && !inspection && (
                  <div className="mono" style={{ color: 'var(--ink-2)', fontSize: 11 }}>
                    Querying CoinGecko Pro OHLCV, Holders, Solana RPC & Jupiter…
                  </div>
                )}

                {inspection && (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <div className="mono" style={{ fontSize: 10.5, color: 'var(--ink-3)' }}>
                        {inspection.node.dex} · {shortAddr(inspection.node.tokenMint, 6, 5)}
                      </div>
                      <div style={{ display: 'flex', gap: 4 }}>
                        {(['15m', '1h', '4h', '1d'] as const).map((tf) => (
                          <button
                            key={tf}
                            type="button"
                            className={`h-btn h-btn-sm ${timeframe === tf ? 'h-btn-teal' : ''}`}
                            onClick={() => setTimeframe(tf)}
                          >
                            {tf}
                          </button>
                        ))}
                      </div>
                    </div>

                    <CandlestickChart candles={inspection.ohlcv} height={165} />

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 7 }}>
                      <div style={{ padding: 8, background: 'var(--bg-void)', borderRadius: 6, border: '1px solid var(--line-hair)' }}>
                        <div className="mono" style={{ fontSize: 9.5, color: 'var(--ink-3)' }}>RESERVE / RETURN</div>
                        <div className="mono" style={{ fontSize: 12, fontWeight: 600 }}>
                          {fmtUsd(inspection.node.reserveUsd, true)} ·{' '}
                          <span className={inspection.periodReturnPct >= 0 ? 'pos' : 'neg'}>
                            {fmtPct(inspection.periodReturnPct)}
                          </span>
                        </div>
                      </div>
                      <div style={{ padding: 8, background: 'var(--bg-void)', borderRadius: 6, border: '1px solid var(--line-hair)' }}>
                        <div className="mono" style={{ fontSize: 9.5, color: 'var(--ink-3)' }}>NET ROTATION FLOW</div>
                        <div className={`mono ${inspection.node.netRotationUsd >= 0 ? 'pos' : 'neg'}`} style={{ fontSize: 12, fontWeight: 600 }}>
                          {inspection.node.netRotationUsd >= 0 ? '+' : ''}
                          {fmtUsd(inspection.node.netRotationUsd, true)}
                        </div>
                      </div>
                      <div style={{ padding: 8, background: 'var(--bg-void)', borderRadius: 6, border: '1px solid var(--line-hair)' }}>
                        <div className="mono" style={{ fontSize: 9.5, color: 'var(--ink-3)' }}>SOLANA RPC AUTH</div>
                        <div className="mono" style={{ fontSize: 11, display: 'flex', alignItems: 'center', gap: 5 }}>
                          {inspection.mintAuthority || inspection.freezeAuthority ? (
                            <>
                              <Unlock size={11} color="var(--vermilion)" />
                              <span className="neg">ACTIVE</span>
                            </>
                          ) : (
                            <>
                              <Lock size={11} color="var(--teal)" />
                              <span className="pos">RENOUNCED</span>
                            </>
                          )}
                          <span style={{ color: 'var(--ink-3)' }}>· {inspection.tokenStandard}</span>
                        </div>
                      </div>
                      <div style={{ padding: 8, background: 'var(--bg-void)', borderRadius: 6, border: '1px solid var(--line-hair)' }}>
                        <div className="mono" style={{ fontSize: 9.5, color: 'var(--ink-3)' }}>
                          JUPITER ${inspection.jupiterQuoteSizeUsd} QUOTE
                        </div>
                        <div className="mono" style={{ fontSize: 12, fontWeight: 600 }}>
                          {inspection.jupiterSpreadBps !== null ? `${inspection.jupiterSpreadBps} bps` : '—'}
                          {inspection.jupiterPriceImpactPct !== null
                            ? ` · ${inspection.jupiterPriceImpactPct.toFixed(2)}% imp`
                            : ''}
                        </div>
                      </div>
                    </div>

                    {/* Holder Concentration & 24h Holder Growth */}
                    {(inspection.top10HolderPct !== null || inspection.topHolders.length > 0) && (
                      <div style={{ padding: 9, background: 'var(--bg-void)', borderRadius: 6, border: '1px solid var(--line-hair)', display: 'grid', gap: 6 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <span className="mono" style={{ fontSize: 9.5, color: 'var(--ink-3)' }}>
                            HOLDERS ({inspection.holderCount?.toLocaleString('en-US') || '—'})
                          </span>
                          <span className="mono" style={{ fontSize: 10.5 }}>
                            Top-10: <b>{inspection.top10HolderPct !== null ? `${inspection.top10HolderPct.toFixed(1)}%` : '—'}</b>
                            {inspection.holderDelta24h !== null && (
                              <span className={inspection.holderDelta24h >= 0 ? 'pos' : 'neg'} style={{ marginLeft: 8 }}>
                                24h {inspection.holderDelta24h >= 0 ? '+' : ''}{inspection.holderDelta24h}
                              </span>
                            )}
                          </span>
                        </div>
                        {inspection.topHolders.slice(0, 4).map((h) => (
                          <div key={h.address} style={{ display: 'grid', gap: 2 }}>
                            <div className="mono" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: 'var(--ink-2)' }}>
                              <span>{h.label || shortAddr(h.address, 5, 4)}</span>
                              <span>{h.percentage.toFixed(2)}%</span>
                            </div>
                            <div className="holder-bar-track">
                              <div className="holder-bar-fill" style={{ width: `${Math.min(100, h.percentage)}%` }} />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Pre-Trade Execution Guard (CoinGecko vs Jupiter + Solana Authorities) */}
                    <div style={{ padding: 9, background: 'var(--bg-void)', borderRadius: 6, border: '1px solid var(--line-hair)', display: 'grid', gap: 6 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span className="mono" style={{ fontSize: 9.5, color: 'var(--ink-3)' }}>
                          PRE-TRADE EXECUTION GUARD
                        </span>
                        {loadingGuard ? (
                          <span className="chip chip-neutral">Simulating…</span>
                        ) : guardQuote ? (
                          <span
                            className={`chip ${
                              guardQuote.verdict === 'CLEAR'
                                ? 'chip-inflow'
                                : guardQuote.verdict === 'CAUTION'
                                  ? 'chip-cohort'
                                  : 'chip-outflow'
                            }`}
                          >
                            {guardQuote.verdict}
                          </span>
                        ) : null}
                      </div>
                      <div style={{ display: 'flex', gap: 4 }}>
                        {[100, 500, 1000, 5000].map((sz) => (
                          <button
                            key={sz}
                            type="button"
                            className={`seg-btn ${guardSizeUsd === sz ? 'active' : ''}`}
                            onClick={() => void runGuardCheck(inspection.node.tokenMint, sz)}
                          >
                            ${sz >= 1000 ? `${sz / 1000}K` : sz}
                          </button>
                        ))}
                      </div>
                      {guardQuote && (
                        <div className="mono" style={{ fontSize: 10.5, color: 'var(--ink-2)', display: 'grid', gap: 5 }}>
                          <div>
                            Route: {guardQuote.routeDexes.join(' → ') || 'direct'} · Spread:{' '}
                            <b>{guardQuote.spreadBps !== null ? `${guardQuote.spreadBps} bps` : '—'}</b>
                          </div>
                          <div style={{ color: guardQuote.verdict === 'BLOCK' ? 'var(--vermilion)' : 'var(--ink-2)' }}>
                            {guardQuote.reasons[0]}
                          </div>
                          <a
                            href={`https://jup.ag/swap/USDC-${inspection.node.tokenMint}`}
                            target="_blank"
                            rel="noreferrer"
                            className={`h-btn h-btn-sm ${guardQuote.verdict === 'CLEAR' ? 'h-btn-teal' : ''}`}
                            style={{ justifyContent: 'space-between' }}
                          >
                            <span>
                              {guardQuote.verdict === 'BLOCK'
                                ? 'Open on Jupiter (Policy Flagged)'
                                : 'Swap Safely on Jupiter'}
                            </span>
                            <ExternalLink size={11} />
                          </a>
                        </div>
                      )}
                    </div>

                    {/* Action Bar: Memo v2, Signed Export, Copy Blink */}
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <button type="button" className="h-btn h-btn-teal h-btn-sm" onClick={handlePrepareMemo}>
                        <Anchor size={11} />
                        Memo Proof
                      </button>
                      {unsignedTxBase64 && (
                        <button
                          type="button"
                          className="h-btn h-btn-sm"
                          onClick={() => {
                            navigator.clipboard.writeText(unsignedTxBase64);
                            setCopiedTx(true);
                            setTimeout(() => setCopiedTx(false), 1500);
                          }}
                        >
                          {copiedTx ? <Check size={11} /> : <Copy size={11} />}
                          {copiedTx ? 'Tx Copied' : 'Unsigned Tx'}
                        </button>
                      )}
                      <button type="button" className="h-btn h-btn-sm" onClick={handleExportSignedDossier}>
                        <Download size={11} />
                        Signed JSON
                      </button>
                      <button type="button" className="h-btn h-btn-sm" onClick={handleCopyBlink}>
                        {copiedBlink ? <Check size={11} /> : <Copy size={11} />}
                        {copiedBlink ? 'Copied' : 'Blink URL'}
                      </button>
                    </div>

                    {memoNotice && (
                      <div className="mono" style={{ fontSize: 10.5, color: 'var(--sky)', background: 'var(--bg-void)', padding: 8, borderRadius: 5, border: '1px solid var(--line-hair)' }}>
                        {memoNotice}
                      </div>
                    )}

                    {(inspection.inboundCorridors.length > 0 || inspection.outboundCorridors.length > 0) && (
                      <div style={{ display: 'grid', gap: 5 }}>
                        <div className="mono" style={{ fontSize: 10, color: 'var(--ink-3)', textTransform: 'uppercase' }}>
                          Connected Corridors
                        </div>
                        {[...inspection.inboundCorridors, ...inspection.outboundCorridors].slice(0, 6).map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            className="h-btn h-btn-sm"
                            style={{ justifyContent: 'space-between', width: '100%' }}
                            onClick={() => {
                              onSelectPool(null);
                              onSelectCorridor(c.id);
                            }}
                          >
                            <span>
                              {c.sourceSymbol} → {c.targetSymbol}
                            </span>
                            <span className="mono">{c.walletCount}w · {fmtUsd(c.totalRotatedUsd, true)}</span>
                          </button>
                        ))}
                      </div>
                    )}

                    <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                      {inspection.evidenceIds.map((eid) => (
                        <ProvenancePill key={eid} evidenceId={eid} onInspect={onInspectEvidence} />
                      ))}
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </aside>
      )}
    </div>
  );
}
