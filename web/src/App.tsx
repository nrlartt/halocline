import { useEffect, useState } from 'react';
import { RefreshCw, Pause, Play, Wallet, LogOut, Network, Table2, Bot, Sparkles } from 'lucide-react';
import type { SystemStatus, TopologyGraph } from '@shared/types';
import { AgentQueryModal } from './components/AgentQueryModal';
import { EvidenceModal } from './components/EvidenceModal';
import { type CanvasLayoutMode } from './components/FlowCanvas';
import { HaloclineLogo } from './components/HaloclineLogo';
import { apiClient } from './lib/api';
import { fmtUsd, shortAddr } from './lib/format';
import { connectSolanaWallet, disconnectSolanaWallet } from './lib/wallet';
import { DeskView } from './views/DeskView';
import { FlowMapView } from './views/FlowMapView';
import { MatrixView } from './views/MatrixView';

type Tab = 'map' | 'matrix' | 'desk';

const EMPTY_TOPOLOGY: TopologyGraph = {
  cycleCount: 0,
  scanning: true,
  paused: false,
  scannedAt: null,
  nextScanAt: null,
  durationMs: null,
  tierMode: 'public',
  poolCount: 0,
  totalTradesAnalyzed: 0,
  uniqueWallets: 0,
  rotatingWallets: 0,
  totalRotatedUsd: 0,
  capitalWaveCount: 0,
  swarmClusterCount: 0,
  lastError: null,
  nodes: [],
  corridors: [],
  cohorts: [],
  agentLog: [],
  evidenceIds: [],
};

export function App() {
  const params = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '');
  const initialTab = (['map', 'matrix', 'desk'].includes(params.get('view') || '')
    ? params.get('view')
    : 'map') as Tab;
  const initialLayout = (params.get('layout') === 'lanes' ? 'lanes' : 'force') as CanvasLayoutMode;

  const [tab, setTab] = useState<Tab>(initialTab);
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [topology, setTopology] = useState<TopologyGraph>(EMPTY_TOPOLOGY);
  const [selectedPoolAddress, setSelectedPoolAddress] = useState<string | null>(null);
  const [selectedCorridorId, setSelectedCorridorId] = useState<string | null>(null);
  const [walletAddress, setWalletAddress] = useState<string | null>(null);
  const [inspectEvidenceId, setInspectEvidenceId] = useState<string | null>(null);
  const [queryOpen, setQueryOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setQueryOpen((v) => !v);
      } else if (e.key === 'Escape') {
        setQueryOpen(false);
        setInspectEvidenceId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    void apiClient.getHealth().then(setStatus).catch(() => {});
    void apiClient.getTopology().then(setTopology).catch(() => {});

    const es = new EventSource('/api/topology/stream');
    es.addEventListener('topology_update', (ev) => {
      try {
        const next = JSON.parse((ev as MessageEvent).data) as TopologyGraph;
        setTopology(next);
        void apiClient.getHealth().then(setStatus).catch(() => {});
      } catch {
        // Ignore malformed SSE event
      }
    });

    return () => es.close();
  }, []);

  const handleScanNow = async () => {
    const next = await apiClient.scanTopologyNow();
    setTopology(next);
  };

  const handleTogglePause = async () => {
    const next = await apiClient.setPaused(!topology.paused);
    setTopology(next);
  };

  const handleConnect = async () => {
    try {
      const addr = await connectSolanaWallet();
      setWalletAddress(addr);
    } catch {
      // Wallet extension not present or canceled
    }
  };

  return (
    <div className="viewport-shell">
      {/* Slim Full-Width Command Bar */}
      <header className="cmd-bar">
        <div className="cmd-left">
          <HaloclineLogo />

          <nav className="nav-pills">
            <button
              type="button"
              className={`nav-pill ${tab === 'map' ? 'active' : ''}`}
              onClick={() => setTab('map')}
            >
              <Network size={13} />
              Flow Map
            </button>
            <button
              type="button"
              className={`nav-pill ${tab === 'matrix' ? 'active' : ''}`}
              onClick={() => setTab('matrix')}
            >
              <Table2 size={13} />
              Corridor Matrix
            </button>
            <button
              type="button"
              className={`nav-pill ${tab === 'desk' ? 'active' : ''}`}
              onClick={() => setTab('desk')}
            >
              <Bot size={13} />
              Agent Desk &amp; MCP
            </button>
          </nav>
        </div>

        <div className="cmd-right">
          <div className="telemetry-strip">
            <span
              className={`live-indicator ${
                topology.scanning ? 'scanning' : topology.paused ? 'paused' : ''
              }`}
            />
            <span>C#{topology.cycleCount}</span>
            <span>{topology.poolCount} pools</span>
            <span style={{ color: 'var(--teal)' }}>
              {topology.rotatingWallets} rotating ({fmtUsd(topology.totalRotatedUsd, true)})
            </span>
            <span style={{ color: 'var(--cg-leaf)' }}>
              CG:{status?.coingeckoTier?.toUpperCase() || 'PUBLIC'}
            </span>
          </div>

          <button
            type="button"
            className="h-btn h-btn-sm"
            onClick={() => setQueryOpen(true)}
            title="Ask Halocline Agent (Ctrl+K)"
          >
            <Sparkles size={12} color="var(--teal)" />
            <span>Ask Agent</span>
            <span className="mono" style={{ fontSize: 9.5, color: 'var(--ink-3)' }}>⌘K</span>
          </button>

          <button type="button" className="h-btn h-btn-sm" onClick={handleTogglePause} title="Pause/Resume Autonomous Scan">
            {topology.paused ? <Play size={12} /> : <Pause size={12} />}
          </button>

          <button
            type="button"
            className="h-btn h-btn-teal h-btn-sm"
            disabled={topology.scanning}
            onClick={handleScanNow}
          >
            <RefreshCw size={12} />
            {topology.scanning ? 'Scanning' : 'Scan'}
          </button>

          {walletAddress ? (
            <div className="telemetry-strip" style={{ borderColor: 'rgba(0,212,170,0.4)' }}>
              <Wallet size={12} color="var(--teal)" />
              <span>{shortAddr(walletAddress)}</span>
              <button
                type="button"
                onClick={() => void disconnectSolanaWallet().then(() => setWalletAddress(null))}
                style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, display: 'inline-flex' }}
              >
                <LogOut size={11} color="var(--ink-3)" />
              </button>
            </div>
          ) : (
            <button type="button" className="h-btn h-btn-sm" onClick={handleConnect}>
              <Wallet size={12} />
              Connect
            </button>
          )}
        </div>
      </header>

      {/* Full-Viewport Workspace */}
      <main className="workspace-stage">
        {tab === 'map' && (
          <FlowMapView
            topology={topology}
            selectedPoolAddress={selectedPoolAddress}
            selectedCorridorId={selectedCorridorId}
            walletAddress={walletAddress}
            initialLayoutMode={initialLayout}
            onSelectPool={setSelectedPoolAddress}
            onSelectCorridor={setSelectedCorridorId}
            onTopologyUpdated={setTopology}
            onInspectEvidence={setInspectEvidenceId}
          />
        )}

        {tab === 'matrix' && (
          <MatrixView
            topology={topology}
            onFocusCorridor={(cid) => {
              setSelectedPoolAddress(null);
              setSelectedCorridorId(cid);
              setTab('map');
            }}
            onInspectEvidence={setInspectEvidenceId}
          />
        )}

        {tab === 'desk' && (
          <DeskView topology={topology} onInspectEvidence={setInspectEvidenceId} />
        )}
      </main>

      {/* CoinGecko Attribution & System Footer */}
      <footer className="bottom-bar">
        <a
          href="https://www.coingecko.com/en/api"
          target="_blank"
          rel="noreferrer"
          className="cg-credit"
        >
          <span>
            Market &amp; on-chain data provided by <strong>CoinGecko</strong> &amp; GeckoTerminal
          </span>
        </a>
        <div className="mono" style={{ fontSize: 10.5, color: 'var(--ink-3)' }}>
          {topology.totalTradesAnalyzed} swaps indexed · {topology.uniqueWallets} wallets · Evidence:{' '}
          {status?.evidenceCount ?? 0}
        </div>
      </footer>

      <AgentQueryModal
        open={queryOpen}
        onClose={() => setQueryOpen(false)}
        onFocusPool={(poolAddress) => {
          setSelectedCorridorId(null);
          setSelectedPoolAddress(poolAddress);
          setTab('map');
        }}
        onFocusCorridor={(corridorId) => {
          setSelectedPoolAddress(null);
          setSelectedCorridorId(corridorId);
          setTab('map');
        }}
        onInspectEvidence={setInspectEvidenceId}
      />

      <EvidenceModal
        evidenceId={inspectEvidenceId}
        onClose={() => setInspectEvidenceId(null)}
      />
    </div>
  );
}

export default App;
