import { useEffect, useState } from 'react';
import { X, Database, Copy, Check } from 'lucide-react';
import type { EvidenceRecord } from '@shared/types';
import { apiClient } from '../lib/api';

interface EvidenceModalProps {
  evidenceId: string | null;
  onClose: () => void;
}

export function EvidenceModal({ evidenceId, onClose }: EvidenceModalProps) {
  const [record, setRecord] = useState<EvidenceRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!evidenceId) {
      setRecord(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    apiClient
      .getEvidence(evidenceId)
      .then((rec) => {
        if (!cancelled) setRecord(rec);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load evidence');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [evidenceId]);

  if (!evidenceId) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <aside className="modal-drawer" onClick={(e) => e.stopPropagation()}>
        <div className="pane-header">
          <div className="pane-title">
            <Database size={13} color="var(--cg-leaf)" />
            <span>Evidence Record · {evidenceId}</span>
          </div>
          <button type="button" className="h-btn h-btn-sm" onClick={onClose}>
            <X size={13} />
            Close
          </button>
        </div>

        <div className="pane-scroll" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
          {loading && <div className="mono" style={{ color: 'var(--ink-2)' }}>Loading record…</div>}
          {error && <span className="chip chip-outflow">{error}</span>}
          {record && (
            <>
              <div
                style={{
                  padding: 12,
                  borderRadius: 6,
                  border: '1px solid var(--line-hair)',
                  background: 'var(--bg-void)',
                  display: 'grid',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className="chip chip-neutral">{record.source}</span>
                  <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-3)' }}>
                    {record.timestamp}
                  </span>
                </div>
                <div style={{ fontWeight: 600 }}>{record.summary}</div>
                <div className="mono" style={{ fontSize: 11, color: 'var(--ink-2)', wordBreak: 'break-all' }}>
                  {record.method} {record.endpoint}
                </div>
                <div className="mono" style={{ display: 'flex', gap: 12, fontSize: 10.5, color: 'var(--ink-3)' }}>
                  <span>HTTP {record.status}</span>
                  <span>{record.latencyMs}ms</span>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-3)', textTransform: 'uppercase' }}>
                  Raw Upstream JSON
                </span>
                <button
                  type="button"
                  className="h-btn h-btn-sm"
                  onClick={() => {
                    navigator.clipboard.writeText(JSON.stringify(record.payload, null, 2));
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1400);
                  }}
                >
                  {copied ? <Check size={11} /> : <Copy size={11} />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>

              <pre className="raw-json">{JSON.stringify(record.payload, null, 2)}</pre>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
