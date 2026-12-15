export interface BrowserSolanaProvider {
  isPhantom?: boolean;
  isSolflare?: boolean;
  publicKey?: { toString(): string };
  connect: () => Promise<{ publicKey: { toString(): string } }>;
  disconnect?: () => Promise<void>;
  signAndSendTransaction?: (tx: unknown) => Promise<{ signature: string }>;
  signTransaction?: (tx: unknown) => Promise<unknown>;
}

declare global {
  interface Window {
    solana?: BrowserSolanaProvider;
    solflare?: BrowserSolanaProvider;
    phantom?: { solana?: BrowserSolanaProvider };
  }
}

export function detectSolanaProvider(): BrowserSolanaProvider | null {
  if (typeof window === 'undefined') return null;
  return window.phantom?.solana || window.solana || window.solflare || null;
}

export async function connectSolanaWallet(): Promise<string> {
  const provider = detectSolanaProvider();
  if (!provider) {
    throw new Error('No Solana browser wallet detected (Phantom or Solflare).');
  }
  const resp = await provider.connect();
  const addr = resp?.publicKey?.toString() || provider.publicKey?.toString();
  if (!addr) {
    throw new Error('Wallet connected without returning a public key.');
  }
  return addr;
}

export async function disconnectSolanaWallet(): Promise<void> {
  const provider = detectSolanaProvider();
  if (provider?.disconnect) {
    await provider.disconnect();
  }
}

export function base64ToBytes(base64: string): Uint8Array {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}
