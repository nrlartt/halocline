# Deployment Guide

## Prerequisites

- **Node.js** `>= 20.0.0` (Node 22 LTS recommended)
- **npm** `>= 10.0.0`
- Optional: A CoinGecko Pro, Analyst, or Demo API key (`COINGECKO_API_KEY`). Leaving `COINGECKO_API_KEY` blank automatically routes market requests through CoinGecko and GeckoTerminal public endpoints.

---

## Local Development

```bash
cp .env.example .env
npm install
npm run dev
```

- Backend runs with hot reload on `http://localhost:3840`.
- Vite dev server proxies `/api` and `/actions.json` to the backend.

---

## Production Build & Verification

```bash
npm test
npm run typecheck
npm run build
npm start
```

- `npm run build` compiles TypeScript server output into `dist/server/` and bundles the React application into `dist/web/`.
- `npm start` launches Express on `0.0.0.0:${PORT:-3840}`, serves `dist/web/` for non-API routes, and initializes `HaloclineAgent`.
- Non-secret runtime desk state (open positions, equity curve, and policies) is persisted locally in `data/state.json`.

---

## Environment Variables

Configure these variables in `.env` locally or in your cloud provider dashboard (never commit `.env` or secret values):

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `3840` | HTTP port bound on `0.0.0.0` (automatically overridden by platforms such as Railway). |
| `COINGECKO_API_KEY` | *(empty)* | CoinGecko API key. Leave blank for public mode. |
| `COINGECKO_API_TIER` | `auto` | Tier selection: `auto` \| `pro` \| `analyst` \| `demo` \| `public`. |
| `SOLANA_RPC_URL` | `https://api.mainnet-beta.solana.com` | Solana Mainnet JSON-RPC endpoint (compatible with standard or custom RPC nodes). |
| `PATROL_INTERVAL_SEC` | `90` | Autonomous patrol interval in seconds (enforced minimum `30`). |
| `LLM_PROVIDER` | `opencode` | Narrative synthesis provider (`none` \| `opencode` \| `openai` \| `anthropic` \| `gemini`). Auto-selects `opencode` when `LLM_API_KEY` is provided. |
| `LLM_BASE_URL` | `https://opencode.ai/zen/v1` | OpenAI-compatible chat completions base URL. |
| `LLM_API_KEY` | *(empty)* | Optional API key for grounded free-form query synthesis. |
| `LLM_MODEL` | `deepseek-v4.1-flash` | Model identifier (e.g. `deepseek-v4.1-flash` or `deepseek-v4.1-flash-free`). |

---

## Railway Deployment

The repository includes `railway.json` configured for Node.js (`buildCommand: "npm ci && npm run build"`, `startCommand: "npm start"`, `healthcheckPath: "/api/health"`):

1. Create or link a Railway project (`railway init`).
2. Configure environment variables in the Railway service settings (`COINGECKO_API_KEY`, `COINGECKO_API_TIER=auto`, `SOLANA_RPC_URL`).
3. Deploy (`railway up`) and generate a public domain (`railway domain`).
4. Verify `GET https://<your-domain>/api/health` returns `"service": "halocline"` and expected `coingeckoTier`.
