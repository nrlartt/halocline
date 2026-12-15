import { Router, type Request, type Response } from 'express';
import { haloclineAgent } from '../agent/desk.js';
import { isValidSolanaAddress, solanaRpcClient } from '../clients/solana.js';

export const actionsRouter = Router();

const DEFAULT_MINT = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';

function setActionHeaders(res: Response): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, Content-Encoding, Accept-Encoding, X-Action-Version, X-Blockchain-Ids',
  );
  res.setHeader('Access-Control-Expose-Headers', 'X-Action-Version, X-Blockchain-Ids');
  res.setHeader('X-Action-Version', '2.1.3');
  res.setHeader('X-Blockchain-Ids', 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp');
}

actionsRouter.options('/actions.json', (_req, res) => {
  setActionHeaders(res);
  res.status(204).end();
});

actionsRouter.get('/actions.json', (_req, res) => {
  setActionHeaders(res);
  res.json({
    rules: [
      {
        pathPattern: '/corridor/*',
        apiPath: '/api/actions/corridor',
      },
      {
        pathPattern: '/api/actions/**',
        apiPath: '/api/actions/**',
      },
    ],
  });
});

actionsRouter.options('/api/actions/corridor', (_req, res) => {
  setActionHeaders(res);
  res.status(204).end();
});

actionsRouter.get('/api/actions/corridor', async (req: Request, res: Response) => {
  setActionHeaders(res);
  const mint = String(req.query.mint || DEFAULT_MINT).trim();

  if (!isValidSolanaAddress(mint)) {
    res.status(400).json({ error: { message: 'Invalid Solana mint address' } });
    return;
  }

  try {
    const inspection = await haloclineAgent.inspectPool(mint, '1h');
    const authLabel =
      inspection.mintAuthority || inspection.freezeAuthority
        ? 'ACTIVE AUTHORITIES'
        : 'Authorities Renounced';

    const price = inspection.node.priceUsd
      ? `$${inspection.node.priceUsd < 0.01 ? inspection.node.priceUsd.toPrecision(4) : inspection.node.priceUsd.toFixed(4)}`
      : 'n/a';

    res.json({
      type: 'action',
      icon: 'https://www.coingecko.com/favicon.ico',
      title: `Halocline · ${inspection.node.symbol} (${inspection.node.role})`,
      description: `Price ${price} · Liquidity $${Math.round(inspection.node.reserveUsd).toLocaleString('en-US')} · Net Flow ${inspection.node.netRotationUsd >= 0 ? '+' : ''}$${Math.round(inspection.node.netRotationUsd).toLocaleString('en-US')} · ${authLabel}. Anchor SHA-256 verification digest on Solana Memo v2. Data provided by CoinGecko.`,
      label: `Anchor ${inspection.node.symbol} Flow Proof`,
      links: {
        actions: [
          {
            type: 'transaction',
            label: `Anchor ${inspection.node.symbol} Flow Proof`,
            href: `/api/actions/corridor?mint=${encodeURIComponent(mint)}`,
          },
        ],
      },
    });
  } catch (err) {
    res.status(500).json({
      error: { message: err instanceof Error ? err.message : 'Failed to build Solana Action' },
    });
  }
});

actionsRouter.post('/api/actions/corridor', async (req: Request, res: Response) => {
  setActionHeaders(res);
  const mint = String(req.query.mint || DEFAULT_MINT).trim();
  const account = String(req.body?.account || '').trim();

  if (!isValidSolanaAddress(mint) || !isValidSolanaAddress(account)) {
    res.status(400).json({
      error: { message: 'Valid Solana mint query param and signer account body field are required.' },
    });
    return;
  }

  try {
    const inspection = await haloclineAgent.inspectPool(mint, '1h');
    const memoText = JSON.stringify({
      app: 'halocline',
      v: 1,
      mint: inspection.node.tokenMint,
      sym: inspection.node.symbol,
      role: inspection.node.role,
      netFlowUsd: Math.round(inspection.node.netRotationUsd),
      liqUsd: Math.round(inspection.node.reserveUsd),
      digest: inspection.attestationHash.slice(0, 24),
      ts: new Date().toISOString(),
    });

    const tx = await solanaRpcClient.buildMemoAttestationTx(account, memoText);

    res.json({
      type: 'transaction',
      transaction: tx.transactionBase64,
      message: `Halocline flow proof prepared for ${inspection.node.symbol} (digest ${inspection.attestationHash.slice(0, 12)}).`,
    });
  } catch (err) {
    res.status(500).json({
      error: { message: err instanceof Error ? err.message : 'Failed to build Memo v2 transaction' },
    });
  }
});
