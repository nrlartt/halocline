import { Router, type Request, type Response } from 'express';
import { haloclineAgent } from '../agent/desk.js';
import { coingeckoClient } from '../clients/coingecko.js';
import { llmClient } from '../clients/llm.js';
import { isValidSolanaAddress, solanaRpcClient } from '../clients/solana.js';
import { appConfig, getSolanaRpcHost } from '../config/env.js';
import { answerGroundedQueryWithLlm } from '../engine/brief.js';
import { evidenceLedger } from '../engine/evidence.js';
import { handleMcpJsonRpc, type JsonRpcRequest } from '../mcp/tools.js';
import type { EvidenceSource } from '../../../shared/types.js';

export const apiRouter = Router();

apiRouter.get('/health', (_req: Request, res: Response) => {
  res.json({
    service: 'halocline',
    version: '1.0.0',
    uptimeSec: Math.round(process.uptime()),
    coingeckoTier: coingeckoClient.getActiveTier(),
    coingeckoKeyConfigured: Boolean(appConfig.coingeckoApiKey),
    solanaRpcHost: getSolanaRpcHost(),
    evidenceCount: evidenceLedger.count(),
    llmConfigured: llmClient.isConfigured(),
    llmModel: llmClient.getModelLabel(),
  });
});

apiRouter.get('/topology', (_req: Request, res: Response) => {
  res.json(haloclineAgent.getTopology());
});

apiRouter.post('/topology/scan', async (_req: Request, res: Response) => {
  const graph = await haloclineAgent.runScanCycle();
  res.json(graph);
});

apiRouter.post('/topology/pause', (req: Request, res: Response) => {
  const paused = Boolean(req.body?.paused);
  res.json(haloclineAgent.setPaused(paused));
});

apiRouter.post('/topology/inject', async (req: Request, res: Response) => {
  const mint = String(req.body?.mint || '').trim();
  if (!isValidSolanaAddress(mint)) {
    res.status(400).json({ error: `Invalid Solana mint address: ${mint}` });
    return;
  }
  try {
    const graph = await haloclineAgent.injectMint(mint);
    res.json(graph);
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to inject token pool',
    });
  }
});

apiRouter.get('/topology/stream', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const sendUpdate = (graph: unknown) => {
    res.write(`event: topology_update\ndata: ${JSON.stringify(graph)}\n\n`);
  };

  sendUpdate(haloclineAgent.getTopology());

  const onUpdate = (graph: unknown) => sendUpdate(graph);
  haloclineAgent.on('update', onUpdate);

  const heartbeat = setInterval(() => {
    res.write(`event: heartbeat\ndata: ${JSON.stringify({ ts: new Date().toISOString() })}\n\n`);
  }, 20_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    haloclineAgent.off('update', onUpdate);
  });
});

apiRouter.get('/pool/:id', async (req: Request, res: Response) => {
  const id = String(req.params.id || '').trim();
  const tfRaw = String(req.query.timeframe || '1h');
  const timeframe = (['15m', '1h', '4h', '1d'].includes(tfRaw) ? tfRaw : '1h') as
    | '15m'
    | '1h'
    | '4h'
    | '1d';

  try {
    const inspection = await haloclineAgent.inspectPool(id, timeframe);
    res.json(inspection);
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Pool inspection failed',
    });
  }
});

apiRouter.get('/wallet/:address', async (req: Request, res: Response) => {
  const address = String(req.params.address || '').trim();
  if (!isValidSolanaAddress(address)) {
    res.status(400).json({ error: `Invalid Solana wallet address: ${address}` });
    return;
  }

  try {
    const snapshot = await haloclineAgent.inspectWallet(address);
    res.json(snapshot);
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Wallet inspection failed',
    });
  }
});

apiRouter.get('/desk', (_req: Request, res: Response) => {
  res.json(haloclineAgent.getDeskState());
});

apiRouter.post('/desk/policy', (req: Request, res: Response) => {
  const policy = req.body && typeof req.body === 'object' ? req.body : {};
  res.json(haloclineAgent.updateDeskPolicy(policy));
});

apiRouter.post('/desk/reset', (_req: Request, res: Response) => {
  res.json(haloclineAgent.resetDesk());
});

apiRouter.get('/pulse', async (_req: Request, res: Response) => {
  const pulse = await haloclineAgent.getSectorPulse();
  res.json(pulse);
});

apiRouter.post('/agent/ask', async (req: Request, res: Response) => {
  const query = String(req.body?.query || '').trim();
  const pulse = await haloclineAgent.getSectorPulse().catch(() => ({ sectors: [] }));
  const response = await answerGroundedQueryWithLlm(
    query,
    haloclineAgent.getTopology(),
    haloclineAgent.getDeskState(),
    pulse.sectors,
  );
  res.json(response);
});

apiRouter.post('/guard/quote', async (req: Request, res: Response) => {
  const mint = String(req.body?.mint || '').trim();
  const tradeSizeUsd = Number(req.body?.tradeSizeUsd || 1000);
  if (!isValidSolanaAddress(mint)) {
    res.status(400).json({ error: `Invalid Solana mint address: ${mint}` });
    return;
  }
  try {
    const quote = await haloclineAgent.evaluateGuardQuote(mint, tradeSizeUsd);
    res.json(quote);
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Guard quote failed',
    });
  }
});

apiRouter.post('/attestation-tx', async (req: Request, res: Response) => {
  const payer = String(req.body?.payer || '').trim();
  const mint = String(req.body?.mint || '').trim();
  const symbol = String(req.body?.symbol || 'TOKEN').slice(0, 16);
  const netFlowUsd = Number(req.body?.netFlowUsd ?? 0);
  const digest = String(req.body?.attestationHash || '').slice(0, 24);

  if (!isValidSolanaAddress(payer) || !isValidSolanaAddress(mint)) {
    res.status(400).json({ error: 'Valid payer and mint Solana addresses are required.' });
    return;
  }

  try {
    const memo = JSON.stringify({
      app: 'halocline',
      v: 1,
      mint,
      sym: symbol,
      netFlowUsd: Math.round(netFlowUsd),
      digest,
      ts: new Date().toISOString(),
    });
    const tx = await solanaRpcClient.buildMemoAttestationTx(payer, memo);
    res.json({ ...tx, memo });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to build Memo transaction',
    });
  }
});

apiRouter.get('/tokens/search', async (req: Request, res: Response) => {
  const q = String(req.query.q || '').trim();
  if (!q) {
    res.json({ pools: [] });
    return;
  }

  try {
    const result = await coingeckoClient.searchSolanaPools(q);
    res.json({ pools: result.pools.slice(0, 12), evidenceId: result.evidenceId });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Search failed' });
  }
});

apiRouter.get('/evidence', (req: Request, res: Response) => {
  const limit = Number(req.query.limit || 120);
  const sourceParam = String(req.query.source || '');
  const source = (['coingecko', 'solana-rpc', 'jupiter'].includes(sourceParam)
    ? sourceParam
    : undefined) as EvidenceSource | undefined;

  res.json({
    total: evidenceLedger.count(),
    records: evidenceLedger.list(limit, source).map((r) => ({
      ...r,
      payload: undefined,
    })),
  });
});

apiRouter.get('/evidence/:id', (req: Request, res: Response) => {
  const id = String(req.params.id || '').trim();
  const record = evidenceLedger.get(id);
  if (!record) {
    res.status(404).json({ error: `Evidence record ${id} not found` });
    return;
  }
  res.json(record);
});

apiRouter.post('/mcp', async (req: Request, res: Response) => {
  const body = req.body as JsonRpcRequest;
  if (!body || typeof body.method !== 'string') {
    res.status(400).json({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: 'Invalid JSON-RPC request' },
    });
    return;
  }
  const result = await handleMcpJsonRpc(body);
  res.json(result);
});
