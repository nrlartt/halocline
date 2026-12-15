# Halocline Architecture

Halocline maps live cross-pool capital rotation across Solana decentralized exchanges. Rather than treating token pairs as isolated price charts, the engine correlates individual signer wallets (`tx_from_address`) across concurrent swap tapes, extracts directed capital hops, separates high-conviction whale rotation from synchronized micro-ticket swarms, and verifies destination liquidity on-chain before allocating autonomous desk risk.

---

## System Data Flow

```mermaid
flowchart LR
    CG["CoinGecko API (Pro / Demo / Public)"] --> Agent["HaloclineAgent Daemon"]
    RPC["Solana Mainnet JSON-RPC"] --> Agent
    JUP["Jupiter v1 Quote API"] --> Agent

    Agent --> Ledger["EvidenceLedger (500-entry ring buffer)"]
    Agent --> Engine["Cross-Pool Rotation Engine"]
    Engine --> Brief["Grounded Brief Engine (Numeric Verifier)"]
    Engine --> Desk["Autonomous Self-Auditing Desk"]

    Desk --> State["data/state.json"]
    Engine --> API["REST + SSE (/api/topology/stream)"]
    Engine --> Blinks["Solana Actions (/actions.json)"]
    Engine --> MCP["MCP JSON-RPC 2.0 (HTTP + stdio)"]

    API --> UI["100vw Spatial Canvas + Desk Terminal"]
```

---

## Cross-Pool Rotation Topology (`server/src/engine/rotation.ts`)

### 1. Pool Discovery & Live Trade Ingestion

Each patrol cycle selects up to **16 active Solana pools** from CoinGecko On-Chain endpoints (`trending_pools`, `new_pools`, and `megafilter` on Pro/Analyst tiers) plus any user-injected token mints. For every pool, Halocline pulls the latest DEX trade tape and records per-wallet buy/sell volume, timestamps, and highest-volume transaction signatures.

### 2. Wallet Hop Extraction

Any signer wallet (`tx_from_address`) active in $k \ge 2$ pools during the observation window induces pairwise edges across those pools:

- **Directed Hop (`DIRECTED_HOP`)**: Wallet exhibits a sell in Pool $A$ and a buy in Pool $B$ (oriented by dominant sell-side flow when bilateral):
  $$\text{rotatedUsd} = \min(\text{sellVolume}_A, \text{buyVolume}_B), \quad \Delta t = |t_{\text{buy},B} - t_{\text{sell},A}|$$
- **Co-Active Cohort (`CO_ACTIVE`)**: Wallet acts on the same side across both pools; edge orientation follows higher 1h momentum with weight $0.5 \cdot \min(\text{vol}_A, \text{vol}_B)$.

### 3. Corridor Classification & Conviction Scoring

Corridors aggregate all hops sharing an ordered `(sourcePool -> targetPool)` pair and are classified deterministically:

| Class | Rule | Interpretation |
| :--- | :--- | :--- |
| `CAPITAL_WAVE` | `totalRotatedUsd >= $2,000` and `avgUsdPerWallet >= $120` | High-dollar institutional or whale rotation |
| `SWARM_CLUSTER` | `walletCount >= 8` and `avgUsdPerWallet < $75` | Synchronized micro-ticket or automated wallet cluster |
| `ROTATION` | All remaining multi-pool corridors | Organic mid-size cross-pool rebalancing |

Corridor `convictionScore` (bounded `[8, 99]`) combines wallet breadth (`min(35, walletCount * 8)`), directed-hop ratio (`round(directedRatio * 20)`), log-scaled dollar volume (`min(30, round(log10(max(10, rotated)) * 5.2))`), and destination pool liquidity bonus (`+15` if `>= $50,000`, `+8` if `>= $15,000`).

### 4. Node Role Classification

Every pool node tracks incoming and outgoing corridor capital:

- `INFLOW_SINK`: `netRotationUsd > $100` and `inflowUsd >= 1.15 * outflowUsd`
- `OUTFLOW_SOURCE`: `netRotationUsd < -$100` and `outflowUsd >= 1.15 * inflowUsd`
- `COHORT_HUB`: `degree >= 3` without asymmetric net flow
- `NEUTRAL`: Balanced or isolated pool

---

## Solana Mainnet Verification (`server/src/clients/solana.ts`)

1. **Batched Authority Audit**: A single JSON-RPC `getMultipleAccounts` (`jsonParsed`) call inspects all topology token mints per cycle, identifying `SPL Token` vs. `Token-2022` program ownership alongside active `mintAuthority` and `freezeAuthority` flags.
2. **Token-2022 Extension Inspection**: Deep pool analysis (`GET /api/pool/:id`) and Pre-Trade Execution Guard (`POST /api/guard/quote`) inspect parsed account extensions including `transferFeeConfig`, `permanentDelegate`, and `nonTransferable`.
3. **Cohort Portfolio Resolution**: Clicking any multi-pool wallet triggers live `getBalance` + dual `getTokenAccountsByOwner` (SPL + Token-2022) queries enriched via CoinGecko `/onchain/networks/solana/tokens/multi/{addresses}`.
4. **Jupiter Execution Guard (`server/src/clients/jupiter.ts`)**: Evaluates real-time executable swap quotes (`lite-api.jup.ag/swap/v1/quote`) from USDC (`EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`) to compute implied price, spot spread (bps), price impact %, and route DEX breakdown, returning `CLEAR`, `CAUTION`, or `BLOCK`.
5. **Memo v2 Attestation**: Canonical SHA-256 topology and pool verification digests can be anchored on Solana via the Memo v2 program (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`) directly through `/api/actions/corridor` (Solana Actions) or `/api/attestation-tx`.

---

## Evidence Ledger & Zero-Hallucination Grounding (`server/src/engine/evidence.ts`, `brief.ts`)

- **Immutable Evidence Ring Buffer**: Every CoinGecko, Solana RPC, and Jupiter request is sanitized (stripping API keys or provider subdomains), timed, and assigned a monotonic citation ID (`cg-0001`, `sol-0001`, `jup-0001`), capped at 500 records.
- **Canonical Attestation Digest**: `computeAttestationHash()` recursively sorts object keys before computing a deterministic SHA-256 digest over nodes, corridors, and desk decisions.
- **Numeric Grounding Verifier**: Every natural-language answer produced by `answerGroundedQuery()` passes through `verifyNumericGrounding()`. After stripping citation IDs (`[cg-xxxx]`), ISO dates, timeframe literals (`15m`, `1h`, `4h`, `1d`), and hyphenated tokens (`top-10`), every extracted numeric figure must match an observed upstream number (plus explicit `$M` / `$B` scaled representations) within tolerance.

---

## Client Architecture (`web/src/`)

- **Full-Viewport Spatial Canvas (`FlowCanvas.tsx`)**: Hardware-accelerated HTML5 2D canvas running a dual-mode layout (`Force` bounded simulation and 3-column `Flow Lanes`: `Outflow Sources -> Cohort Hubs -> Inflow Sinks`) with directional Bezier arcs, animated particles, zoom/pan, camera `flyTo`, and node dragging.
- **Zero-Reload Real-Time Sync**: Connected browsers subscribe to `GET /api/topology/stream` (Server-Sent Events) for live cycle updates and autonomous execution logs.
- **Three Operational Workspaces**:
  - `Flow Map` (`?view=map`): Spatial canvas, corridor rail, ticker inject bar, live Agent Decision Log ticker, and slide-over pool/corridor inspector.
  - `Corridors Matrix` (`?view=matrix`): Sortable/filterable table of corridors and multi-pool wallet cohorts with live on-chain balance lookup.
  - `Agent Desk & MCP` (`?view=desk`): Policy controls, equity curve (`EquityChart`), open/closed positions with CSV/JSON export, CoinGecko Sector Pulse (`coins/categories`), Solana Blink preview, Evidence Ledger stream, and interactive MCP JSON-RPC Console.
