import { useEffect, useState } from 'react';
import { Activity, Terminal, Zap, Database, Play, RefreshCw, Download, RotateCcw, Copy, Check } from 'lucide-react';
import type { DeskPolicy, DeskState, EvidenceRecord, SectorPulseItem, TopologyGraph } from '@shared/types';
import { EquityChart } from '../components/EquityChart';
import { ProvenancePill } from '../components/ProvenancePill';
import { apiClient } from '../lib/api';
import { fmtPct, fmtPrice, fmtTimeAgo, fmtUsd } from '../lib/format';

interface DeskViewProps {
  topology: TopologyGraph;
  onInspectEvidence: (id: string) => void;
}

export function DeskView({ topology, onInspectEvidence }: DeskViewProps) {
  const [desk, setDesk] = useState<DeskState | null>(null);
  const [evidence, setEvidence] = useState<EvidenceRecord[]>([]);
  const [totalEv, setTotalEv] = useState(0);
  const [sectors, setSectors] = useState<SectorPulseItem[]>([]);
  const [copiedMcp, setCopiedMcp] = useState(false);

  const [minWallets, setMinWallets] = useState('2');
  const [minRotated, setMinRotated] = useState('1500');
  const [tpPct, setTpPct] = useState('12');
  const [slPct, setSlPct] = useState('8');

  const [mcpTool, setMcpTool] = useState('get_rotation_topology');
  const [mcpArgs, setMcpArgs] = useState('{}');
  const [mcpOut, setMcpOut] = useState('');
  const [mcpBusy, setMcpBusy] = useState(false);

  const [blinkMint, setBlinkMint] = useState(
    topology.nodes[0]?.tokenMint || 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
  );
  const [blinkData, setBlinkData] = useState<Record<string, unknown> | null>(null);

  const refreshAll = async () => {
    const [d, ev, pulse] = await Promise.all([
      apiClient.getDesk(),
      apiClient.listEvidence(),
      apiClient.getSectorPulse().catch(() => ({ sectors: [] as SectorPulseItem[] })),
    ]);
    setDesk(d);
    setMinWallets(String(d.policy.minRotatingWallets));
    setMinRotated(String(d.policy.minRotatedUsd));
    setTpPct(String(d.policy.takeProfitPct));
    setSlPct(String(d.policy.stopLossPct));
    setEvidence(ev.records);
    setTotalEv(ev.total);
    if (pulse.sectors.length > 0) setSectors(pulse.sectors);
  };

  useEffect(() => {
    void apiClient
      .callMcp('tools/list', {})
      .then((res) => setMcpOut(JSON.stringify(res, null, 2)))
      .catch(() => {});
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [topology.cycleCount]);

  useEffect(() => {
    if (!blinkMint) return;
    void apiClient.getActionPreview(blinkMint).then(setBlinkData).catch(() => {});
  }, [blinkMint]);

  const applyPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    const patch: Partial<DeskPolicy> = {
      minRotatingWallets: Number(minWallets) || 2,
      minRotatedUsd: Number(minRotated) || 1500,
      takeProfitPct: Number(tpPct) || 12,
      stopLossPct: Number(slPct) || 8,
    };
    const next = await apiClient.updateDeskPolicy(patch);
    setDesk(next);
  };

  const exportCsv = () => {
    if (!desk || desk.positions.length === 0) return;
    const header =
      'id,openedAt,closedAt,status,corridor,targetMint,entryUsd,markUsd,pnlPct,wallets,rotatedUsd,attestationHash';
    const rows = desk.positions.map((p) =>
      [
        p.id,
        p.openedAt,
        p.closedAt || '',
        p.status,
        `${p.sourceSymbol}->${p.targetSymbol}`,
        p.targetMint,
        p.entryPriceUsd,
        p.markPriceUsd,
        p.pnlPct,
        p.rotatingWalletsAtEntry,
        p.rotatedUsdAtEntry,
        p.attestationHash,
      ].join(','),
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `halocline-desk-audit-c${topology.cycleCount}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportJson = () => {
    if (!desk) return;
    const blob = new Blob([JSON.stringify(desk, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `halocline-desk-audit-c${topology.cycleCount}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const runMcpTool = async () => {
    setMcpBusy(true);
    try {
      const parsed = JSON.parse(mcpArgs || '{}');
      const res = await apiClient.callMcp('tools/call', { name: mcpTool, arguments: parsed });
      setMcpOut(JSON.stringify(res, null, 2));
      void refreshAll();
    } catch (err) {
      setMcpOut(JSON.stringify({ error: err instanceof Error ? err.message : 'MCP error' }, null, 2));
    } finally {
      setMcpBusy(false);
    }
  };

  return (
    <div className="full-grid-view desk-split">
      {/* Col 1: Autonomous Self-Auditing Rotation Desk */}
      <section className="grid-pane">
        <div className="pane-header">
          <div className="pane-title">
            <Activity size={13} color="var(--teal)" />
            <span>Autonomous Rotation Desk</span>
          </div>
          <div className="mono" style={{ display: 'flex', gap: 10, fontSize: 11 }}>
            <span>Open: {desk?.openCount ?? 0}</span>
            <span>Closed: {desk?.closedCount ?? 0}</span>
            <span className={(desk?.avgPnlPct ?? 0) >= 0 ? 'pos' : 'neg'}>
              Avg: {fmtPct(desk?.avgPnlPct)}
            </span>
          </div>
        </div>

        <form
          onSubmit={applyPolicy}
          style={{
            padding: '10px 12px',
            borderBottom: '1px solid var(--line-hair)',
            display: 'flex',
            gap: 8,
            flexWrap: 'wrap',
            alignItems: 'flex-end',
            background: 'var(--bg-void)',
          }}
        >
          <label style={{ display: 'grid', gap: 2, fontSize: 10, color: 'var(--ink-3)' }}>
            <span>Min Wallets</span>
            <input className="h-input mono" style={{ width: 68 }} value={minWallets} onChange={(e) => setMinWallets(e.target.value)} />
          </label>
          <label style={{ display: 'grid', gap: 2, fontSize: 10, color: 'var(--ink-3)' }}>
            <span>Min Rotated $</span>
            <input className="h-input mono" style={{ width: 88 }} value={minRotated} onChange={(e) => setMinRotated(e.target.value)} />
          </label>
          <label style={{ display: 'grid', gap: 2, fontSize: 10, color: 'var(--ink-3)' }}>
            <span>TP %</span>
            <input className="h-input mono" style={{ width: 62 }} value={tpPct} onChange={(e) => setTpPct(e.target.value)} />
          </label>
          <label style={{ display: 'grid', gap: 2, fontSize: 10, color: 'var(--ink-3)' }}>
            <span>SL %</span>
            <input className="h-input mono" style={{ width: 62 }} value={slPct} onChange={(e) => setSlPct(e.target.value)} />
          </label>
          <button type="submit" className="h-btn h-btn-teal h-btn-sm">
            Apply Policy
          </button>
          <button type="button" className="h-btn h-btn-sm" onClick={exportCsv} title="Export Audit CSV">
            <Download size={11} />
            CSV
          </button>
          <button type="button" className="h-btn h-btn-sm" onClick={exportJson} title="Export Audit JSON">
            JSON
          </button>
          <button
            type="button"
            className="h-btn h-btn-sm"
            title="Reset Desk History"
            onClick={async () => setDesk(await apiClient.resetDesk())}
          >
            <RotateCcw size={11} />
          </button>
        </form>

        {desk && desk.equityHistory.length > 0 && (
          <div style={{ padding: '8px 12px', borderBottom: '1px solid var(--line-hair)', background: 'var(--bg-void)' }}>
            <div className="mono" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: 'var(--ink-3)', marginBottom: 4 }}>
              <span>DESK EQUITY CURVE ({desk.equityHistory.length} CYCLES)</span>
              <span>Win Rate: {desk.winRatePct}%</span>
            </div>
            <EquityChart points={desk.equityHistory} height={96} />
          </div>
        )}

        <div className="pane-scroll">
          <table className="h-table">
            <thead>
              <tr>
                <th>Corridor</th>
                <th>Status</th>
                <th className="r">Entry</th>
                <th className="r">Mark</th>
                <th className="r">PnL</th>
                <th>Proof</th>
              </tr>
            </thead>
            <tbody>
              {!desk || desk.positions.length === 0 ? (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', color: 'var(--ink-3)', padding: 24 }}>
                    Awaiting qualifying rotation corridor crossing policy thresholds…
                  </td>
                </tr>
              ) : (
                desk.positions.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>
                        {p.sourceSymbol} → {p.targetSymbol}
                      </div>
                      <div className="mono" style={{ fontSize: 10, color: 'var(--ink-3)' }}>
                        {p.rotatingWalletsAtEntry}w · {fmtUsd(p.rotatedUsdAtEntry, true)}
                      </div>
                    </td>
                    <td>
                      <span
                        className={`chip ${
                          p.status === 'OPEN'
                            ? 'chip-inflow'
                            : p.status === 'CLOSED_TP'
                              ? 'chip-inflow'
                              : 'chip-outflow'
                        }`}
                      >
                        {p.status}
                      </span>
                    </td>
                    <td className="r mono">{fmtPrice(p.entryPriceUsd)}</td>
                    <td className="r mono">{fmtPrice(p.markPriceUsd)}</td>
                    <td className={`r mono ${p.pnlPct >= 0 ? 'pos' : 'neg'}`}>
                      {fmtPct(p.pnlPct)}
                    </td>
                    <td>
                      <ProvenancePill
                        evidenceId={p.markEvidenceId}
                        source="coingecko"
                        onInspect={onInspectEvidence}
                      />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Col 2: Solana Actions (Blinks) & Evidence Ledger */}
      <section className="grid-pane">
        <div className="pane-header">
          <div className="pane-title">
            <Zap size={13} color="var(--gold)" />
            <span>Solana Blink & Evidence Stream ({totalEv})</span>
          </div>
          <button type="button" className="h-btn h-btn-sm" onClick={() => void refreshAll()}>
            <RefreshCw size={11} />
          </button>
        </div>

        <div style={{ padding: 12, borderBottom: '1px solid var(--line-hair)', background: 'var(--bg-void)', display: 'grid', gap: 6 }}>
          {sectors.length > 0 && (
            <div style={{ display: 'grid', gap: 4, paddingBottom: 6, borderBottom: '1px solid var(--line-hair)' }}>
              <div className="mono" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 9.5, color: 'var(--ink-3)' }}>
                <span>COINGECKO ECOSYSTEM SECTOR PULSE (24H)</span>
                <ProvenancePill evidenceId={sectors[0].evidenceId} source="coingecko" onInspect={onInspectEvidence} />
              </div>
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                {sectors.slice(0, 6).map((s) => (
                  <span
                    key={s.id}
                    className={`chip ${s.change24hPct >= 0 ? 'chip-inflow' : 'chip-outflow'}`}
                  >
                    {s.name.replace(/ Ecosystem| Coins/gi, '')} {fmtPct(s.change24hPct)}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div style={{ display: 'flex', gap: 6 }}>
            <input
              className="h-input mono"
              style={{ flex: 1, fontSize: 11 }}
              value={blinkMint}
              onChange={(e) => setBlinkMint(e.target.value)}
              placeholder="Mint for Solana Blink preview"
            />
          </div>
          {blinkData && (
            <div style={{ display: 'grid', gap: 3 }}>
              <div style={{ fontWeight: 600, fontSize: 12 }}>{String(blinkData.title || '')}</div>
              <div className="mono" style={{ fontSize: 10.5, color: 'var(--ink-2)' }}>
                {String(blinkData.description || '')}
              </div>
            </div>
          )}
        </div>

        <div className="pane-scroll">
          <table className="h-table">
            <thead>
              <tr>
                <th>Citation</th>
                <th>Summary</th>
                <th className="r">ms</th>
              </tr>
            </thead>
            <tbody>
              {evidence.slice(0, 60).map((r) => (
                <tr key={r.id}>
                  <td>
                    <ProvenancePill evidenceId={r.id} source={r.source} onInspect={onInspectEvidence} />
                  </td>
                  <td style={{ maxWidth: 190, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {r.summary}
                  </td>
                  <td className="r mono">{r.latencyMs}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Col 3: MCP JSON-RPC 2.0 Console */}
      <section className="grid-pane">
        <div className="pane-header">
          <div className="pane-title">
            <Terminal size={13} color="var(--sky)" />
            <span>MCP JSON-RPC Console</span>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className="h-btn h-btn-sm"
              onClick={() => {
                const cfg = {
                  mcpServers: {
                    halocline: {
                      command: 'npm',
                      args: ['run', 'mcp'],
                    },
                  },
                };
                navigator.clipboard.writeText(JSON.stringify(cfg, null, 2));
                setCopiedMcp(true);
                setTimeout(() => setCopiedMcp(false), 1500);
              }}
            >
              {copiedMcp ? <Check size={11} /> : <Copy size={11} />}
              {copiedMcp ? 'Copied' : 'Config'}
            </button>
            <button
              type="button"
              className="h-btn h-btn-sm"
              onClick={async () => {
                const res = await apiClient.callMcp('tools/list', {});
                setMcpOut(JSON.stringify(res, null, 2));
              }}
            >
              tools/list
            </button>
          </div>
        </div>

        <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8, height: '100%', overflow: 'hidden' }}>
          <div style={{ display: 'flex', gap: 6 }}>
            <select
              className="h-select mono"
              style={{ flex: 1, fontSize: 11.5 }}
              value={mcpTool}
              onChange={(e) => {
                const t = e.target.value;
                setMcpTool(t);
                if (t === 'inspect_solana_pool') {
                  setMcpArgs(JSON.stringify({ poolOrMint: blinkMint, timeframe: '1h' }, null, 2));
                } else if (t === 'ask_halocline_agent') {
                  setMcpArgs(JSON.stringify({ query: 'Strongest whale capital waves' }, null, 2));
                } else if (t === 'get_evidence_record') {
                  setMcpArgs(JSON.stringify({ evidenceId: evidence[0]?.id || 'cg-0001' }, null, 2));
                } else {
                  setMcpArgs('{}');
                }
              }}
            >
              <option value="get_rotation_topology">get_rotation_topology</option>
              <option value="ask_halocline_agent">ask_halocline_agent</option>
              <option value="inspect_corridor_wallets">inspect_corridor_wallets</option>
              <option value="inspect_solana_pool">inspect_solana_pool</option>
              <option value="get_autonomous_desk">get_autonomous_desk</option>
              <option value="get_evidence_record">get_evidence_record</option>
            </select>
            <button type="button" className="h-btn h-btn-teal h-btn-sm" onClick={runMcpTool} disabled={mcpBusy}>
              <Play size={11} />
              Run
            </button>
          </div>

          <textarea
            className="h-input mono"
            rows={3}
            value={mcpArgs}
            onChange={(e) => setMcpArgs(e.target.value)}
            style={{ fontSize: 11, resize: 'none' }}
          />

          <pre className="raw-json" style={{ flex: 1, overflowY: 'auto' }}>
            {mcpOut || `// POST /api/mcp · ${topology.cycleCount} live cycle(s) indexed`}
          </pre>

          <div className="mono" style={{ fontSize: 10, color: 'var(--ink-3)', display: 'flex', alignItems: 'center', gap: 5 }}>
            <Database size={11} />
            <span>Last desk eval: {fmtTimeAgo(desk?.lastEvaluatedAt)}</span>
          </div>
        </div>
      </section>
    </div>
  );
}
