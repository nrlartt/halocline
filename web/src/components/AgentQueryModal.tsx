import { useEffect, useRef, useState } from 'react';
import { Sparkles, X, ShieldCheck, ArrowRight, CornerDownLeft } from 'lucide-react';
import type { AgentQueryResponse } from '@shared/types';
import { apiClient } from '../lib/api';
import { ProvenancePill } from './ProvenancePill';

const PRESET_QUERIES = [
  'Strongest whale capital waves',
  'Flagged sniper swarms',
  'Mutable mint authority risks',
  'Leading Solana & RWA sectors',
  'Autonomous desk PnL audit',
];

interface AgentQueryModalProps {
  open: boolean;
  onClose: () => void;
  onFocusPool: (poolAddress: string) => void;
  onFocusCorridor: (corridorId: string) => void;
  onInspectEvidence: (id: string) => void;
}

export function AgentQueryModal({
  open,
  onClose,
  onFocusPool,
  onFocusCorridor,
  onInspectEvidence,
}: AgentQueryModalProps) {
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<AgentQueryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const runQuery = async (q: string) => {
    setLoading(true);
    try {
      const res = await apiClient.askAgent(q);
      setResult(res);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 40);
      if (!result) {
        void runQuery('Strongest whale capital waves');
      }
    }
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="modal-backdrop"
      style={{ justifyContent: 'center', alignItems: 'flex-start', paddingTop: '8vh' }}
      onClick={onClose}
    >
      <div
        className="hud-panel"
        style={{
          width: 'min(680px, 92vw)',
          maxHeight: '78vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          background: 'var(--bg-surface)',
          border: '1px solid var(--line-strong)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (query.trim()) void runQuery(query.trim());
          }}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '12px 14px',
            borderBottom: '1px solid var(--line-hair)',
            background: 'var(--bg-void)',
          }}
        >
          <Sparkles size={15} color="var(--teal)" />
          <input
            ref={inputRef}
            className="mono"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Ask anything about live Solana flows, wallets, risk, or desk positions…"
            style={{
              flex: 1,
              background: 'transparent',
              border: 'none',
              outline: 'none',
              fontSize: 13,
            }}
          />
          <button type="submit" className="h-btn h-btn-teal h-btn-sm" disabled={loading}>
            <CornerDownLeft size={12} />
            {loading ? 'Querying…' : 'Ask'}
          </button>
          <button type="button" className="h-btn h-btn-sm" onClick={onClose}>
            <X size={13} />
          </button>
        </form>

        <div
          style={{
            display: 'flex',
            gap: 6,
            flexWrap: 'wrap',
            padding: '8px 14px',
            borderBottom: '1px solid var(--line-hair)',
          }}
        >
          {PRESET_QUERIES.map((preset) => (
            <button
              key={preset}
              type="button"
              className="h-btn h-btn-sm"
              onClick={() => {
                setQuery(preset);
                void runQuery(preset);
              }}
            >
              {preset}
            </button>
          ))}
        </div>

        <div className="pane-scroll" style={{ padding: 14, display: 'grid', gap: 10 }}>
          {result && (
            <>
              <div
                style={{
                  padding: 12,
                  borderRadius: 6,
                  background: 'var(--bg-void)',
                  border: '1px solid var(--line-hair)',
                  display: 'grid',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span className="chip chip-inflow">
                    <ShieldCheck size={11} />
                    {result.groundingVerified
                      ? `100% Grounded (${result.checkedNumberCount} nums checked)`
                      : 'Check grounding'}
                  </span>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    {result.modelUsed && (
                      <span className="mono" style={{ fontSize: 10.5, color: 'var(--teal)' }}>
                        {result.modelUsed}
                        {result.narrativeGrounded === false ? ' · unverified nums' : ''}
                      </span>
                    )}
                    <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-3)' }}>
                      intent: {result.intent}
                    </span>
                  </div>
                </div>
                {result.narrative && (
                  <div
                    style={{
                      fontSize: 13.5,
                      lineHeight: 1.5,
                      color: 'var(--ink-1)',
                      padding: '8px 10px',
                      borderRadius: 5,
                      background: 'var(--bg-surface)',
                      border: '1px solid var(--line-strong)',
                    }}
                  >
                    {result.narrative}
                  </div>
                )}
                <div style={{ fontWeight: 600, fontSize: 13 }}>{result.summary}</div>
              </div>

              {result.claims.map((c, idx) => (
                <div
                  key={idx}
                  style={{
                    padding: 10,
                    borderRadius: 6,
                    background: 'var(--bg-void)',
                    border: '1px solid var(--line-hair)',
                    display: 'grid',
                    gap: 5,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span
                      className={`chip ${
                        c.severity === 'signal'
                          ? 'chip-inflow'
                          : c.severity === 'critical'
                            ? 'chip-outflow'
                            : c.severity === 'warn'
                              ? 'chip-cohort'
                              : 'chip-neutral'
                      }`}
                    >
                      {c.severity}
                    </span>
                    <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
                      {c.evidenceIds.map((eid) => (
                        <ProvenancePill
                          key={`${idx}-${eid}`}
                          evidenceId={eid}
                          onInspect={onInspectEvidence}
                        />
                      ))}
                      {(c.corridorId || c.poolAddress) && (
                        <button
                          type="button"
                          className="h-btn h-btn-teal h-btn-sm"
                          onClick={() => {
                            if (c.corridorId) onFocusCorridor(c.corridorId);
                            else if (c.poolAddress) onFocusPool(c.poolAddress);
                            onClose();
                          }}
                        >
                          Focus
                          <ArrowRight size={10} />
                        </button>
                      )}
                    </div>
                  </div>
                  <div style={{ fontWeight: 600 }}>{c.headline}</div>
                  <div className="mono" style={{ fontSize: 11, color: 'var(--ink-2)' }}>
                    {c.detail}
                  </div>
                </div>
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

