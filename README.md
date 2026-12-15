# Halocline

**Autonomous Solana Cross-Pool Capital Rotation Topology, Wallet Cohort Intelligence, and Self-Auditing Execution Desk.**

[![Live Terminal](https://img.shields.io/badge/Live%20Terminal-halocline--production.up.railway.app-14F195.svg)](https://halocline-production.up.railway.app)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-blue.svg)](tsconfig.json)
[![Solana](https://img.shields.io/badge/Solana-Mainnet%20RPC%20%2B%20Blinks-14F195.svg)](#how-solana-is-used)
[![CoinGecko API](https://img.shields.io/badge/Data-CoinGecko%20API-8DC63F.svg)](https://www.coingecko.com/en/api)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

> **Live App:** [halocline-production.up.railway.app](https://halocline-production.up.railway.app) · **Documentation:** [Architecture & Rotation Math](docs/ARCHITECTURE.md) · [REST API, Solana Actions & MCP](docs/API_AND_MCP.md) · [Deployment Guide](docs/DEPLOYMENT.md)

Halocline maps live capital migration across Solana decentralized exchanges at the individual signer-wallet level. Instead of watching isolated token pairs, the engine correlates cross-pool DEX swap tapes in real time, extracts directed wallet hops (`SELL Pool A -> BUY Pool B`), separates institutional **Capital Waves** from synchronized micro-ticket **Swarm Clusters**, verifies destination liquidity through batched Solana Mainnet RPC and Jupiter swap quotes, answers natural-language queries with a **Zero-Hallucination Numeric Grounding Verifier (`⌘K`)**, and runs a self-auditing autonomous execution desk where every number links back to its sanitized upstream JSON record.

---

## Live Terminal Views

### 1. Spatial Flow Map (`Force` Topology)
![Halocline Spatial Flow Map](docs/screenshots/flow-map.png)

### 2. Pool Inspector, Solana Authority Audit & Pre-Trade Execution Guard
![Halocline Pool Inspector](docs/screenshots/pool-inspector.png)

### 3. Flow Lanes (`Outflow Sources -> Cohort Hubs -> Inflow Sinks`)
![Halocline Flow Lanes](docs/screenshots/flow-lanes.png)

### 4. Corridors Matrix & Multi-Pool Cohort Wallet Portfolio
![Halocline Corridors Matrix](docs/screenshots/corridor-matrix.png)

### 5. Autonomous Desk, Sector Pulse, Solana Blink & MCP Console
![Halocline Agent Desk](docs/screenshots/agent-desk.png)

---

## Core Architecture

1. **Cross-Pool Capital Rotation & Wave/Swarm Engine (`server/src/engine/rotation.ts`)**
   - Tracks individual Solana signer wallets (`tx_from_address`) across up to 16 active DEX pools per cycle.
   - Computes **Directed Hops** (`SELL Pool A -> BUY Pool B`) and **Co-Active Cohorts**, measuring rotated USD volume, average ticket per wallet (`$/w`), and hop latency (`Δt`).
   - Classifies corridors into **Capital Waves** (`>= $2,000` rotated, `>= $120/w`), **Swarm Clusters** (`>= 8 wallets`, `< $75/w`), and **Standard Rotations**, and assigns pool node roles (**Inflow Sinks**, **Outflow Sources**, **Cohort Hubs**).
2. **Full-Viewport Spatial Canvas (`web/src/components/FlowCanvas.tsx`)**
   - Hardware-accelerated `100vw × 100vh` 2D canvas supporting `Force` and 3-column `Flow Lanes` topologies, curved directional Bezier arcs, animated capital particles, smooth `flyTo` camera focus, zoom/pan, node dragging, hover HUD tooltips, live Agent Decision Log ticker, and slide-over Pool/Corridor Inspectors with **Pre-Trade Execution Guard** and signed JSON dossier export.
3. **Zero-Hallucination Grounded Query Engine (`server/src/engine/brief.ts`, `⌘K`)**
   - Answers natural-language questions (`POST /api/agent/ask`, `⌘K` modal, and MCP `ask_halocline_agent`) strictly from live topology, sector pulse, and desk state, validating every numeric figure against observed API telemetry via `verifyNumericGrounding()`.
4. **Autonomous Self-Auditing Desk (`server/src/agent/desk.ts`)**
   - Evaluates rotation corridors against configurable liquidity, wallet-breadth, and Solana authority policies, opens paper positions marked to live CoinGecko spot prices, tracks per-cycle equity curves (`EquityChart`), auto-closes on take-profit/stop-loss/reversal, exports CSV/JSON trade journals, and signs snapshots with a canonical SHA-256 digest (`computeAttestationHash`).

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for equations, system flowcharts, and classification thresholds.

---

## How CoinGecko API Is Used

- **Tier-Aware Routing (`server/src/clients/coingecko.ts`)**: Automatically detects and routes through CoinGecko Pro/Analyst (`pro-api.coingecko.com/api/v3`, `x-cg-pro-api-key`), Demo (`api.coingecko.com/api/v3`, `x-cg-demo-api-key`), or public CoinGecko / GeckoTerminal routes with singleflight deduplication, TTL caching, and `Retry-After` backoff.
- **Endpoints Integrated**:
  - `/onchain/networks/solana/trending_pools`, `/onchain/networks/solana/new_pools`, and `/onchain/pools/megafilter` (Pro/Analyst) — active Solana pool discovery
  - `/onchain/networks/solana/pools/{pool}/trades` — live swap tapes and `tx_from_address` extraction for cross-pool wallet hop graphs
  - `/onchain/networks/solana/pools/{pool}/ohlcv/{timeframe}` — `15m`, `1h`, `4h`, and `1d` candlestick series and drawdown analytics
  - `/onchain/networks/solana/tokens/{mint}?include=top_pools`, `/tokens/{mint}/info`, `/tokens/{mint}/top_holders` (Pro/Analyst), `/tokens/{mint}/holders_chart` (Pro/Analyst), and `/tokens/multi/{addresses}` — holder concentration, 24h holder delta, reserve depth, and batch cohort wallet pricing
  - `/onchain/search/pools` — real-time Solana ticker/pool resolution for canvas injection
  - `/coins/categories` — Solana ecosystem sector cap & 24h performance (`Solana Sector Pulse`)
  - `/simple/price` & `/simple/token_price/solana` — SOL spot pricing (with WSOL pool fallback) and benchmark parity
- **Attribution**: Persistent footer attribution linking to `https://www.coingecko.com/en/api`, paired with clickable raw evidence citations (`cg-xxxx`) across UI tables, charts, and grounded agent briefs.

---

## How Solana Is Used

- **Batched Mainnet JSON-RPC (`server/src/clients/solana.ts`)**:
  - Single-roundtrip `getMultipleAccounts` (`jsonParsed`) verifies `SPL Token` vs. `Token-2022` program ownership alongside `mintAuthority` and `freezeAuthority` flags across all topology pools per cycle.
  - Deep pool inspection and **Pre-Trade Execution Guard** inspect Token-2022 extensions (`transferFeeConfig`, `permanentDelegate`, `nonTransferable`) via `getAccountInfo`.
  - Cohort wallet inspection runs `getBalance` + dual `getTokenAccountsByOwner` (`SPL` + `Token-2022`) enriched by CoinGecko batch pricing.
- **Jupiter Swap Parity (`server/src/clients/jupiter.ts`)**:
  - Queries `lite-api.jup.ag/swap/v1/quote` to compare real-time executable swap prices against CoinGecko spot rates (`bps` spread, price impact %, and DEX route) and compute `CLEAR` / `CAUTION` / `BLOCK` trade verdicts.
- **Solana Actions (Blinks) & Memo v2 (`server/src/routes/actions.ts`)**:
  - Serves `GET /actions.json` and `GET`/`POST /api/actions/corridor` (`X-Action-Version: 2.1.3`) to construct unsigned Solana Memo v2 (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`) transactions anchoring SHA-256 verification digests on-chain.

---

## MCP Agent Integration

Halocline implements a complete **Model Context Protocol (MCP)** server with 6 grounded tools (`get_rotation_topology`, `inspect_corridor_wallets`, `inspect_solana_pool`, `get_autonomous_desk`, `ask_halocline_agent`, `get_evidence_record`) over both HTTP (`POST /api/mcp`) and stdio (`npm run mcp`).

Connect from Claude Desktop, Cursor, or any MCP client:

```json
{
  "mcpServers": {
    "halocline": {
      "command": "npm",
      "args": ["run", "mcp"],
      "cwd": "/path/to/halocline"
    }
  }
}
```

Full REST schemas, SSE streams, and MCP payloads are documented in [docs/API_AND_MCP.md](docs/API_AND_MCP.md).

---

## Quick Start

```bash
cp .env.example .env
npm install
npm test
npm run typecheck
npm run build
npm start
```

Open `http://localhost:3840` in your browser. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for environment options and Railway deployment.

---

## License

Released under the [MIT License](LICENSE). Market and on-chain DEX data provided by [CoinGecko & GeckoTerminal](https://www.coingecko.com/en/api).
