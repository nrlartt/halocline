import crypto from 'node:crypto';
import type { EvidenceRecord, EvidenceSource } from '../../../shared/types.js';

const MAX_EVIDENCE_RECORDS = 500;

function sanitizeEndpoint(endpoint: string): string {
  return endpoint
    .replace(/(x_cg_pro_api_key|x_cg_demo_api_key|api_key|key)=[^&]+/gi, '$1=[REDACTED]')
    .replace(/([a-zA-Z0-9_-]{24,})\.(helius|quiknode|alchemy)/gi, '[REDACTED].$2');
}

function truncatePayload(payload: unknown): unknown {
  try {
    const json = JSON.stringify(payload);
    if (json.length <= 24000) return payload;
    return {
      _truncated: true,
      originalBytes: json.length,
      preview: JSON.parse(json.slice(0, 12000).replace(/,[^,]*$/, '') + '}'),
    };
  } catch {
    return payload;
  }
}

class EvidenceLedger {
  private records: EvidenceRecord[] = [];
  private byId = new Map<string, EvidenceRecord>();
  private seq = 0;

  record(input: {
    source: EvidenceSource;
    endpoint: string;
    method: 'GET' | 'POST';
    status: number;
    latencyMs: number;
    cacheHit: boolean;
    summary: string;
    payload: unknown;
  }): EvidenceRecord {
    this.seq += 1;
    const prefix =
      input.source === 'coingecko' ? 'cg' : input.source === 'solana-rpc' ? 'sol' : 'jup';
    const id = `${prefix}-${String(this.seq).padStart(4, '0')}`;
    const entry: EvidenceRecord = {
      id,
      source: input.source,
      endpoint: sanitizeEndpoint(input.endpoint),
      method: input.method,
      status: input.status,
      latencyMs: Math.max(0, Math.round(input.latencyMs)),
      cacheHit: input.cacheHit,
      timestamp: new Date().toISOString(),
      summary: input.summary,
      payload: truncatePayload(input.payload),
    };

    this.records.unshift(entry);
    this.byId.set(id, entry);

    if (this.records.length > MAX_EVIDENCE_RECORDS) {
      const removed = this.records.pop();
      if (removed) {
        this.byId.delete(removed.id);
      }
    }

    return entry;
  }

  get(id: string): EvidenceRecord | undefined {
    return this.byId.get(id);
  }

  list(limit = 100, source?: EvidenceSource): EvidenceRecord[] {
    const filtered = source
      ? this.records.filter((r) => r.source === source)
      : this.records;
    return filtered.slice(0, Math.max(1, Math.min(limit, MAX_EVIDENCE_RECORDS)));
  }

  count(): number {
    return this.records.length;
  }
}

export const evidenceLedger = new EvidenceLedger();

export function canonicalSortKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalSortKeys);
  }
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) {
      sorted[key] = canonicalSortKeys(obj[key]);
    }
    return sorted;
  }
  return value;
}

export function computeAttestationHash(payload: unknown): string {
  const canonical = JSON.stringify(canonicalSortKeys(payload));
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export interface GroundingVerificationResult {
  verified: boolean;
  checkedNumbers: number[];
  ungroundedNumbers: number[];
}

/**
 * Extracts numeric values from generated narrative text and checks whether each
 * number can be traced (within rounding tolerance) to an explicit list of
 * observed numbers from upstream API evidence.
 */
export function verifyNumericGrounding(
  text: string,
  allowedNumbers: number[],
  tolerancePct = 2.0,
): GroundingVerificationResult {
  // Strip citation IDs like [cg-0001], dates/timestamps, and hyphenated compound tokens like top-10 before scanning numbers.
  const cleaned = text
    .replace(/\[(?:cg|sol|jup)-\d+\]/gi, ' ')
    .replace(/\b20\d{2}-\d{2}-\d{2}(?:T[\d:.]+Z)?\b/g, ' ')
    .replace(/\b\d+(?:m|h|d)\b/gi, ' ')
    .replace(/\b[a-zA-Z]+-\d+\b/g, ' ')
    .replace(/\b\d+-[a-zA-Z]+\b/g, ' ')
    .replace(/0x[a-f0-9]+/gi, ' ');

  const matches = cleaned.match(/(?:^|[\s($+])-?\d[\d,]*(?:\.\d+)?%?/g) || [];
  const checkedNumbers: number[] = [];
  const ungroundedNumbers: number[] = [];

  const validAllowed = allowedNumbers.filter((n) => Number.isFinite(n));

  for (const raw of matches) {
    const num = Number(raw.replace(/[\s($+,%]/g, ''));
    if (!Number.isFinite(num)) continue;
    checkedNumbers.push(num);

    const matched = validAllowed.some((ref) => {
      if (ref === 0 && num === 0) return true;
      const diff = Math.abs(num - ref);
      const scale = Math.max(Math.abs(ref), 1e-12);
      if ((diff / scale) * 100 <= tolerancePct) return true;
      // Also allow 1-decimal or integer rounded representations of small percentages
      if (Math.abs(ref) < 1000 && diff <= 0.6) return true;
      return false;
    });

    if (!matched) {
      ungroundedNumbers.push(num);
    }
  }

  return {
    verified: ungroundedNumbers.length === 0,
    checkedNumbers,
    ungroundedNumbers,
  };
}
