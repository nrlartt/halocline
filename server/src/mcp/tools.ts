import { haloclineAgent } from '../agent/desk.js';
import { answerGroundedQueryWithLlm } from '../engine/brief.js';
import { evidenceLedger } from '../engine/evidence.js';

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: 'get_rotation_topology',
    description:
      'Retrieve the live Solana cross-pool capital rotation topology graph: pool nodes (inflow sinks vs outflow sources), directed wallet-hop corridors, and multi-pool wallet cohorts.',
    inputSchema: {
      type: 'object',
      properties: {
        refresh: {
          type: 'boolean',
          description: 'Trigger a live scan cycle before returning topology (default false)',
        },
      },
    },
  },
  {
    name: 'inspect_corridor_wallets',
    description:
      'List all cross-pool rotating wallets and exact sell/buy transaction hops inside a specific corridor or for a specific Solana token symbol/mint.',
    inputSchema: {
      type: 'object',
      properties: {
        corridorId: { type: 'string', description: 'Corridor ID (sourcePool->targetPool)' },
        symbolOrMint: { type: 'string', description: 'Optional filter by token symbol or mint address' },
      },
    },
  },
  {
    name: 'inspect_solana_pool',
    description:
      'Perform deep live verification of a Solana pool or mint: OHLCV candles, period drawdown, live Solana Mainnet RPC mint/freeze authority & Token-2022 extensions, Jupiter swap spread (bps), and SHA-256 attestation hash.',
    inputSchema: {
      type: 'object',
      properties: {
        poolOrMint: { type: 'string', description: 'Solana pool address or SPL/Token-2022 mint' },
        timeframe: { type: 'string', enum: ['15m', '1h', '4h', '1d'] },
      },
      required: ['poolOrMint'],
    },
  },
  {
    name: 'get_autonomous_desk',
    description:
      'Read the live Autonomous Self-Auditing Rotation Desk positions, mark-to-market CoinGecko PnL %, win rate, and entry policy thresholds.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'ask_halocline_agent',
    description:
      'Ask natural-language intelligence questions about live Solana capital waves, sniper swarms, token authority risk, or Autonomous Desk PnL. Every figure is verified against the evidence ledger.',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Question (e.g. "Strongest whale capital waves", "Flagged sniper swarms")',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_evidence_record',
    description:
      'Retrieve the raw upstream CoinGecko, Solana RPC, or Jupiter API payload behind any citation ID (e.g. cg-0001, sol-0002, jup-0003).',
    inputSchema: {
      type: 'object',
      properties: {
        evidenceId: { type: 'string', description: 'Citation ID' },
      },
      required: ['evidenceId'],
    },
  },
];

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export async function handleMcpJsonRpc(req: JsonRpcRequest): Promise<Record<string, unknown>> {
  const id = req.id ?? null;

  try {
    if (req.method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'halocline-rotation-agent', version: '1.0.0' },
        },
      };
    }

    if (req.method === 'notifications/initialized') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (req.method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: { tools: MCP_TOOLS },
      };
    }

    if (req.method === 'tools/call') {
      const name = String(req.params?.name || '');
      const args = (req.params?.arguments || {}) as Record<string, unknown>;
      let data: unknown;

      if (name === 'get_rotation_topology') {
        data = args.refresh ? await haloclineAgent.runScanCycle() : haloclineAgent.getTopology();
      } else if (name === 'inspect_corridor_wallets') {
        const topo = haloclineAgent.getTopology();
        const cid = String(args.corridorId || '').trim();
        const symOrMint = String(args.symbolOrMint || '').trim().toLowerCase();
        const matches = topo.corridors.filter((c) => {
          if (cid && c.id === cid) return true;
          if (
            symOrMint &&
            (c.sourceSymbol.toLowerCase() === symOrMint ||
              c.targetSymbol.toLowerCase() === symOrMint ||
              c.sourceMint.toLowerCase() === symOrMint ||
              c.targetMint.toLowerCase() === symOrMint)
          ) {
            return true;
          }
          return !cid && !symOrMint;
        });
        data = { corridors: matches.slice(0, 10), cohorts: topo.cohorts.slice(0, 15) };
      } else if (name === 'inspect_solana_pool') {
        const target = String(args.poolOrMint || '').trim();
        const tf = (['15m', '1h', '4h', '1d'].includes(String(args.timeframe))
          ? String(args.timeframe)
          : '1h') as '15m' | '1h' | '4h' | '1d';
        data = await haloclineAgent.inspectPool(target, tf);
      } else if (name === 'get_autonomous_desk') {
        data = haloclineAgent.getDeskState();
      } else if (name === 'ask_halocline_agent') {
        const query = String(args.query || '').trim();
        const pulse = await haloclineAgent.getSectorPulse().catch(() => ({ sectors: [] }));
        data = await answerGroundedQueryWithLlm(
          query,
          haloclineAgent.getTopology(),
          haloclineAgent.getDeskState(),
          pulse.sectors,
        );
      } else if (name === 'get_evidence_record') {
        const eid = String(args.evidenceId || '').trim();
        const rec = evidenceLedger.get(eid);
        if (!rec) throw new Error(`Evidence record not found: ${eid}`);
        data = rec;
      } else {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Unknown MCP tool: ${name}` },
        };
      }

      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
        },
      };
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Unsupported MCP method: ${req.method}` },
    };
  } catch (err) {
    return {
      jsonrpc: '2.0',
      id,
      error: {
        code: -32000,
        message: err instanceof Error ? err.message : String(err),
      },
    };
  }
}
