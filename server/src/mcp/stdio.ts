import readline from 'node:readline';
import { handleMcpJsonRpc, type JsonRpcRequest } from './tools.js';

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;

  try {
    const req = JSON.parse(trimmed) as JsonRpcRequest;
    const response = await handleMcpJsonRpc(req);
    process.stdout.write(`${JSON.stringify(response)}\n`);
  } catch (err) {
    const errResp = {
      jsonrpc: '2.0',
      id: null,
      error: {
        code: -32700,
        message: err instanceof Error ? err.message : 'Parse error',
      },
    };
    process.stdout.write(`${JSON.stringify(errResp)}\n`);
  }
});
