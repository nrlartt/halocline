# Halocline REST API, Solana Actions & MCP Reference

Base URL (local default): `http://localhost:3840`

---

## REST Endpoints

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Service health, uptime, active CoinGecko tier, key configuration boolean, Solana RPC host, and evidence count. |
| `GET` | `/api/topology` | Current `RotationTopologyGraph` (`nodes`, `corridors`, `cohorts`, `agentLogs`, `attestationHash`). |
| `POST` | `/api/topology/scan` | Trigger an immediate CoinGecko + Solana RPC patrol cycle and broadcast via SSE. |
| `POST` | `/api/topology/pause` | Pause or resume autonomous background scans (`{ "paused": true \| false }`). |
| `POST` | `/api/topology/inject` | Resolve top Solana pool for a token mint (`{ "mint": "<address>" }`) and pin it into topology tracking. |
| `GET` | `/api/topology/stream` | Server-Sent Events stream emitting `topology_update` payloads and 20s `heartbeat` frames. |
| `GET` | `/api/pool/:id?timeframe=15m\|1h\|4h\|1d` | Deep pool inspection: OHLCV candles, drawdown %, Top-10 holders, holder growth, Solana RPC SPL/Token-2022 audit, Jupiter quote parity, and SHA-256 digest. |
| `GET` | `/api/wallet/:address` | Live Solana Mainnet `getBalance` + SPL/Token-2022 token balances enriched with CoinGecko batch pricing. |
| `GET` | `/api/desk` | Autonomous Execution Desk state: cash balance, total equity, realized/unrealized PnL %, equity curve, positions, and policy thresholds. |
| `POST` | `/api/desk/policy` | Update Autonomous Desk policy thresholds (`minRotatedUsd`, `minTargetLiquidityUsd`, `minWalletCount`, `requireRenouncedAuthorities`, `takeProfitPct`, `stopLossPct`, `maxOpenPositions`, `allocationPct`). |
| `POST` | `/api/desk/reset` | Reset paper execution portfolio equity and closed trade history back to baseline. |
| `GET` | `/api/pulse` | Live Solana ecosystem sector pulse from CoinGecko `/coins/categories`. |
| `POST` | `/api/agent/ask` | Submit natural-language query (`{ "query": "..." }`) to the zero-hallucination brief engine; returns `answer`, `groundingVerified`, `checkedNumbers`, `ungroundedNumbers`, and `evidenceIds`. |
| `POST` | `/api/guard/quote` | Pre-Trade Execution Guard (`{ "mint": "<address>", "tradeSizeUsd": 1000 }`) combining Solana RPC authority/Token-2022 checks with live Jupiter swap spread and price impact (`CLEAR` / `CAUTION` / `BLOCK`). |
| `POST` | `/api/attestation-tx` | Build an unsigned base64 Solana Memo v2 transaction (`{ "payer": "...", "mint": "...", "symbol": "...", "netFlowUsd": 0, "attestationHash": "..." }`). |
| `GET` | `/api/tokens/search?q=<query>` | Search Solana pools and tokens via CoinGecko `/onchain/search/pools`. |
| `GET` | `/api/evidence?limit=120&source=` | List sanitized evidence ledger metadata (`source`: `coingecko` \| `solana-rpc` \| `jupiter`). |
| `GET` | `/api/evidence/:id` | Retrieve full upstream JSON payload recorded under citation ID (e.g. `cg-0001`, `sol-0002`). |
| `POST` | `/api/mcp` | HTTP JSON-RPC 2.0 endpoint implementing the Model Context Protocol (`initialize`, `tools/list`, `tools/call`). |

---

## Solana Actions / Blinks

Halocline implements the Solana Actions specification with CORS and `X-Action-Version: 2.1.3` (`solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp`):

- `GET /actions.json` — Action discovery manifest mapping `/corridor/*` to `/api/actions/corridor`.
- `GET /api/actions/corridor?mint=<SOLANA_MINT>` — Returns interactive Blink metadata displaying live price, liquidity, net corridor flow, authority status, and CoinGecko attribution.
- `POST /api/actions/corridor?mint=<SOLANA_MINT>` — Accepts `{ "account": "<SIGNER_PUBKEY>" }` and returns a base64 unsigned Solana Memo v2 transaction anchoring the token's canonical SHA-256 verification digest.

---

## Model Context Protocol (MCP)

Halocline exposes **6 MCP tools** over both HTTP (`POST /api/mcp`) and stdio (`npm run mcp`):

| Tool | Required Args | Description |
| :--- | :--- | :--- |
| `get_rotation_topology` | — | Returns the live rotation graph (`nodes`, `corridors`, `cohorts`), optional `{ "refresh": true }`. |
| `inspect_corridor_wallets` | — | Lists wallet hops (`sellTxHash -> buyTxHash`) filtered by `corridorId` or `symbolOrMint`. |
| `inspect_solana_pool` | `poolOrMint` | Deep pool audit combining CoinGecko OHLCV/holders, Solana RPC authority checks, and Jupiter spread parity. |
| `get_autonomous_desk` | — | Returns Autonomous Desk equity, open/closed positions, and policy config. |
| `ask_halocline_agent` | `query` | Grounded natural-language intelligence response verified by `verifyNumericGrounding()`. |
| `get_evidence_record` | `evidenceId` | Fetches exact sanitized upstream CoinGecko, Solana RPC, or Jupiter JSON payload for any citation ID. |

### Example HTTP JSON-RPC Request

```bash
curl -s -X POST http://localhost:3840/api/mcp \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "tools/call",
    "params": {
      "name": "ask_halocline_agent",
      "arguments": { "query": "Strongest whale capital waves" }
    }
  }'
```

### Stdio MCP Client Config (`claude_desktop_config.json` / Cursor)

```json
{
  "mcpServers": {
    "halocline": {
      "command": "npm",
      "args": ["run", "mcp"],
      "cwd": "/absolute/path/to/halocline"
    }
  }
}
```
