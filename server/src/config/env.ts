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
export type LlmProviderConfig = 'none' | 'opencode' | 'openai' | 'anthropic' | 'gemini';

export interface AppConfig {
  port: number;
  coingeckoApiKey: string;
  coingeckoTier: CoinGeckoTierConfig;
  solanaRpcUrl: string;
  patrolIntervalSec: number;
  llmProvider: LlmProviderConfig;
  llmApiKey: string;
  llmModel: string;
  llmBaseUrl: string;
  rootDir: string;
}

function parseTier(raw: string | undefined): CoinGeckoTierConfig {
  const val = (raw || 'auto').trim().toLowerCase();
  if (val === 'pro' || val === 'analyst' || val === 'demo' || val === 'public') {
    return val;
  }
  return 'auto';
}

function parseLlmProvider(raw: string | undefined, hasApiKey: boolean): LlmProviderConfig {
  const val = (raw || '').trim().toLowerCase();
  if (val === 'opencode' || val === 'openai' || val === 'anthropic' || val === 'gemini') {
    return val;
  }
  if (!val && hasApiKey) {
    return 'opencode';
  }
  if (val === 'none' && hasApiKey && (process.env.LLM_MODEL || '').trim()) {
    return 'opencode';
  }
  return 'none';
}

function normalizeLlmModel(raw: string | undefined): string {
  const trimmed = (raw || '').trim().replace(/^opencode\//i, '');
  if (!trimmed) return 'deepseek-v4.1-flash';
  const exactVariants = new Set([
    'deepseek-v4.1-flash',
    'deepseek-v4.1-flash-free',
    'deepseek-v4.1-flash-fast',
    'deepseek-v4.1-flash-ultra-fast',
  ]);
  if (exactVariants.has(trimmed.toLowerCase())) {
    return trimmed.toLowerCase();
  }
  if (/^deepseek[\s._-]*v?4\.1[\s._-]*flash(?:[\s._-]*1214)?$/i.test(trimmed)) {
    return 'deepseek-v4.1-flash';
  }
  return trimmed;
}

const portNum = Number(process.env.PORT || 3840);
const intervalNum = Number(process.env.PATROL_INTERVAL_SEC || 90);
const llmApiKey = (process.env.LLM_API_KEY || process.env.OPENCODE_API_KEY || '').trim();
const llmProvider = parseLlmProvider(process.env.LLM_PROVIDER, Boolean(llmApiKey));
const defaultLlmBaseUrl =
  llmProvider === 'openai' ? 'https://api.openai.com/v1' : 'https://opencode.ai/zen/v1';

export const appConfig: AppConfig = {
  port: Number.isFinite(portNum) && portNum > 0 ? portNum : 3840,
  coingeckoApiKey: (process.env.COINGECKO_API_KEY || '').trim(),
  coingeckoTier: parseTier(process.env.COINGECKO_API_TIER),
  solanaRpcUrl: (process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com').trim(),
  patrolIntervalSec: Number.isFinite(intervalNum) && intervalNum >= 30 ? intervalNum : 90,
  llmProvider,
  llmApiKey,
  llmModel: normalizeLlmModel(process.env.LLM_MODEL),
  llmBaseUrl: (process.env.LLM_BASE_URL || defaultLlmBaseUrl).trim().replace(/\/+$/, ''),
  rootDir,
};

export function getSolanaRpcHost(): string {
  try {
    return new URL(appConfig.solanaRpcUrl).hostname;
  } catch {
    return 'api.mainnet-beta.solana.com';
  }
}
