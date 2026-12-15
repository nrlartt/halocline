import type { EvidenceSource } from '@shared/types';

interface ProvenancePillProps {
  evidenceId: string;
  source?: EvidenceSource;
  label?: string;
  onInspect: (id: string) => void;
}

export function ProvenancePill({ evidenceId, source, label, onInspect }: ProvenancePillProps) {
  const cls =
    source === 'solana-rpc' || evidenceId.startsWith('sol-')
      ? 'sol'
      : source === 'jupiter' || evidenceId.startsWith('jup-')
        ? 'jup'
        : 'cg';

  return (
    <button
      type="button"
      className={`provenance-pill ${cls}`}
      title={`Inspect raw API evidence (${evidenceId})`}
      onClick={(e) => {
        e.stopPropagation();
        onInspect(evidenceId);
      }}
    >
      <span>{label ? `${label} · ` : ''}{evidenceId}</span>
    </button>
  );
}
