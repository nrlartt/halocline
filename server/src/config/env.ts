import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function findProjectRoot(startDir: string): string {
  let curr = startDir;
  for (let i = 0; i < 8; i += 1) {
    if (fs.existsSync(path.join(curr, 'package.json'))) {
      return curr;
    }
    const parent = path.dirname(curr);
    if (parent === curr) break;
    curr = parent;
  }
  return process.cwd();
}

const rootDir = findProjectRoot(__dirname);

dotenv.config({ path: path.join(rootDir, '.env') });

export type CoinGeckoTierConfig = 'auto' | 'pro' | 'analyst' | 'demo' | 'public';
export type LlmProviderConfig = 'none' | 'openai' | 'anthropic' | 'gemini';

export interface AppConfig {
  port: number;
  coingeckoApiKey: string;
  coingeckoTier: CoinGeckoTierConfig;
  solanaRpcUrl: string;
  patrolIntervalSec: number;
  llmProvider: LlmProviderConfig;
  llmApiKey: string;
  llmModel: string;
  rootDir: string;
}

function parseTier(raw: string | undefined): CoinGeckoTierConfig {
  const val = (raw || 'auto').trim().toLowerCase();
  if (val === 'pro' || val === 'analyst' || val === 'demo' || val === 'public') {
    return val;
  }
  return 'auto';
}

function parseLlmProvider(raw: string | undefined): LlmProviderConfig {
  const val = (raw || 'none').trim().toLowerCase();
  if (val === 'openai' || val === 'anthropic' || val === 'gemini') {
    return val;
  }
  return 'none';
}

const portNum = Number(process.env.PORT || 3840);
const intervalNum = Number(process.env.PATROL_INTERVAL_SEC || 90);

export const appConfig: AppConfig = {
  port: Number.isFinite(portNum) && portNum > 0 ? portNum : 3840,
  coingeckoApiKey: (process.env.COINGECKO_API_KEY || '').trim(),
  coingeckoTier: parseTier(process.env.COINGECKO_API_TIER),
  solanaRpcUrl: (process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com').trim(),
  patrolIntervalSec: Number.isFinite(intervalNum) && intervalNum >= 30 ? intervalNum : 90,
  llmProvider: parseLlmProvider(process.env.LLM_PROVIDER),
  llmApiKey: (process.env.LLM_API_KEY || '').trim(),
  llmModel: (process.env.LLM_MODEL || '').trim(),
  rootDir,
};

export function getSolanaRpcHost(): string {
  try {
    return new URL(appConfig.solanaRpcUrl).hostname;
  } catch {
    return 'api.mainnet-beta.solana.com';
  }
}
