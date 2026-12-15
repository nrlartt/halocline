import { useMemo, useState } from 'react';
import { ArrowRight, ExternalLink, Wallet } from 'lucide-react';
import type { CorridorClass, TopologyGraph, WalletOnchainSnapshot } from '@shared/types';
import { ProvenancePill } from '../components/ProvenancePill';
import { apiClient } from '../lib/api';
import { fmtTimeAgo, fmtUsd, shortAddr } from '../lib/format';

interface MatrixViewProps {
  topology: TopologyGraph;
  onFocusCorridor: (corridorId: string) => void;
  onInspectEvidence: (id: string) => void;
}

export function MatrixView({ topology, onFocusCorridor, onInspectEvidence }: MatrixViewProps) {
  const [filter, setFilter] = useState('');
  const [classFilter, setClassFilter] = useState<'ALL' | CorridorClass>('ALL');
  const [directedOnly, setDirectedOnly] = useState(false);

  const [selectedWallet, setSelectedWallet] = useState<string | null>(null);
  const [walletSnap, setWalletSnap] = useState<WalletOnchainSnapshot | null>(null);
  const [loadingWallet, setLoadingWallet] = useState(false);

  const corridors = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return topology.corridors.filter((c) => {
      if (classFilter !== 'ALL' && c.corridorClass !== classFilter) return false;
      if (directedOnly && c.directedHopCount === 0) return false;
      if (!q) return true;
      return (
        c.sourceSymbol.toLowerCase().includes(q) ||
        c.targetSymbol.toLowerCase().includes(q) ||
        c.sourceMint.toLowerCase().includes(q) ||
        c.targetMint.toLowerCase().includes(q)
      );
    });
  }, [topology.corridors, filter, classFilter, directedOnly]);

  const inspectCohortWallet = async (addr: string) => {
    setSelectedWallet(addr);
    setLoadingWallet(true);
    try {
      const res = await apiClient.inspectWallet(addr);
      setWalletSnap(res);
    } catch {
      setWalletSnap(null);
    } finally {
      setLoadingWallet(false);
    }
  };

  return (
    <div className="full-grid-view matrix-split">
      {/* Left: Rotation Corridors Matrix */}
      <section className="grid-pane">
        <div className="pane-header">
          <div className="pane-title">
            <span>Cross-Pool Rotation Corridors ({corridors.length})</span>
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <select
              className="h-select mono"
              value={classFilter}
              onChange={(e) => setClassFilter(e.target.value as 'ALL' | CorridorClass)}
            >
              <option value="ALL">All Classes</option>
              <option value="CAPITAL_WAVE">Capital Waves</option>
              <option value="SWARM_CLUSTER">Swarm Clusters</option>
              <option value="ROTATION">Standard Flows</option>
            </select>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--ink-2)' }}>
              <input
                type="checkbox"
                checked={directedOnly}
                onChange={(e) => setDirectedOnly(e.target.checked)}
              />
              Directed Only
            </label>
            <input
              className="h-input mono"
              placeholder="Filter ticker or mint…"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              style={{ width: 170 }}
            />
          </div>
        </div>

        <div className="pane-scroll">
          <table className="h-table">
            <thead>
              <tr>
                <th>Corridor</th>
                <th>Class</th>
                <th className="r">Wallets</th>
                <th className="r">Avg $/W</th>
                <th className="r">Rotated USD</th>
                <th className="r">Avg Δt</th>
                <th>Evidence</th>
                <th className="r">Map</th>
              </tr>
            </thead>
            <tbody>
              {corridors.length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', color: 'var(--ink-3)', padding: 28 }}>
                    No corridors match current filter.
                  </td>
                </tr>
              ) : (
                corridors.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                        <span style={{ color: 'var(--vermilion)' }}>{c.sourceSymbol}</span>
                        <ArrowRight size={12} color="var(--ink-3)" />
                        <span style={{ color: 'var(--teal)' }}>{c.targetSymbol}</span>
                      </div>
                    </td>
                    <td>
                      <span
                        className={`chip ${
                          c.corridorClass === 'CAPITAL_WAVE'
                            ? 'chip-inflow'
                            : c.corridorClass === 'SWARM_CLUSTER'
                              ? 'chip-cohort'
                              : 'chip-neutral'
                        }`}
                      >
                        {c.corridorClass === 'CAPITAL_WAVE'
                          ? 'WAVE'
                          : c.corridorClass === 'SWARM_CLUSTER'
                            ? 'SWARM'
                            : 'FLOW'}
                      </span>
                    </td>
                    <td className="r mono">{c.walletCount}</td>
                    <td className="r mono">${c.avgUsdPerWallet}</td>
                    <td className="r mono" style={{ fontWeight: 600 }}>
                      {fmtUsd(c.totalRotatedUsd)}
                    </td>
                    <td className="r mono">{c.avgDeltaSec}s</td>
                    <td>
                      <div style={{ display: 'flex', gap: 4 }}>
                        {c.evidenceIds.slice(0, 2).map((eid) => (
                          <ProvenancePill
                            key={`${c.id}-${eid}`}
                            evidenceId={eid}
                            source="coingecko"
                            onInspect={onInspectEvidence}
                          />
                        ))}
                      </div>
                    </td>
                    <td className="r">
                      <button
                        type="button"
                        className="h-btn h-btn-teal h-btn-sm"
                        onClick={() => onFocusCorridor(c.id)}
                      >
                        Focus Arc
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Right: Multi-Pool Rotating Wallet Cohorts + On-Chain RPC Probe */}
      <section className="grid-pane">
        <div className="pane-header">
          <div className="pane-title">
            <Wallet size={13} color="var(--gold)" />
            <span>Multi-Pool Wallet Cohorts ({topology.cohorts.length})</span>
          </div>
          <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-3)' }}>
            Click wallet for Mainnet RPC state
          </span>
        </div>

        {selectedWallet && (
          <div
            style={{
              padding: 12,
              background: 'var(--bg-void)',
              borderBottom: '1px solid var(--line-hair)',
              display: 'grid',
              gap: 6,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="mono" style={{ fontWeight: 600 }}>
                {shortAddr(selectedWallet, 8, 6)}
              </span>
              <a
                href={`https://solscan.io/account/${selectedWallet}`}
                target="_blank"
                rel="noreferrer"
                className="mono"
                style={{ fontSize: 11 }}
              >
                Solscan <ExternalLink size={10} />
              </a>
            </div>
            {loadingWallet ? (
              <div className="mono" style={{ fontSize: 11, color: 'var(--ink-2)' }}>
                Fetching Solana Mainnet RPC balance…
              </div>
            ) : walletSnap ? (
              <div style={{ display: 'grid', gap: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <div className="mono" style={{ fontSize: 11.5 }}>
                    <b>Total {fmtUsd(walletSnap.totalValueUsd)}</b> ·{' '}
                    {Number(walletSnap.solBalance.toFixed(4))} SOL ({fmtUsd(walletSnap.solValueUsd)}
                    ) · SPL {fmtUsd(walletSnap.splValueUsd)} ({walletSnap.splTokenCount})
                  </div>
                  <div style={{ display: 'flex', gap: 4 }}>
                    {walletSnap.evidenceIds.slice(0, 2).map((eid) => (
                      <ProvenancePill key={eid} evidenceId={eid} onInspect={onInspectEvidence} />
                    ))}
                  </div>
                </div>
                {walletSnap.topHoldings.length > 0 && (
                  <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                    {walletSnap.topHoldings.map((h) => (
                      <span key={h.mint} className="chip chip-neutral">
                        {h.symbol}: {fmtUsd(h.valueUsd)}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ) : null}
          </div>
        )}

        <div className="pane-scroll">
          <table className="h-table">
            <thead>
              <tr>
                <th>Wallet</th>
                <th className="r">Pools</th>
                <th className="r">Hops</th>
                <th className="r">Volume</th>
                <th className="r">Last</th>
              </tr>
            </thead>
            <tbody>
              {topology.cohorts.map((w) => (
                <tr
                  key={w.wallet}
                  style={{ cursor: 'pointer' }}
                  onClick={() => void inspectCohortWallet(w.wallet)}
                >
                  <td>
                    <div className="mono" style={{ fontWeight: 600 }}>
                      {shortAddr(w.wallet, 5, 4)}
                    </div>
                    <div className="mono" style={{ fontSize: 10, color: 'var(--ink-3)' }}>
                      {w.symbols.join(' · ')}
                    </div>
                  </td>
                  <td className="r mono">{w.poolCount}</td>
                  <td className="r mono">{w.directedHops}</td>
                  <td className="r mono">{fmtUsd(w.totalVolumeUsd, true)}</td>
                  <td className="r mono" style={{ color: 'var(--ink-3)' }}>
                    {fmtTimeAgo(w.latestTimestamp)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
