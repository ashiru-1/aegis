import { createPublicClient, defineChain, http, isAddress, type Address, type PublicClient } from 'viem';

export const XLAYER_TESTNET_RPC =
  process.env.NEXT_PUBLIC_XLAYER_TESTNET_RPC || 'https://testrpc.xlayer.tech/terigon';
export const XLAYER_MAINNET_RPC =
  process.env.NEXT_PUBLIC_XLAYER_MAINNET_RPC || 'https://rpc.xlayer.tech';

export const xlayerTestnet = defineChain({
  id: 1952,
  name: 'X Layer Testnet',
  nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
  rpcUrls: {
    default: { http: [XLAYER_TESTNET_RPC] },
  },
  blockExplorers: {
    default: { name: 'OKLink Testnet', url: 'https://www.oklink.com/xlayer-test' },
  },
  testnet: true,
});

export const xlayerMainnet = defineChain({
  id: 196,
  name: 'X Layer Mainnet',
  nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
  rpcUrls: {
    default: { http: [XLAYER_MAINNET_RPC] },
  },
  blockExplorers: {
    default: { name: 'OKLink', url: 'https://www.oklink.com/xlayer' },
  },
});

export const SUPPORTED_CHAINS = [xlayerTestnet, xlayerMainnet] as const;
export type SupportedChainId = 1952 | 196;

export const DEFAULT_CHAIN_ID: SupportedChainId =
  process.env.NEXT_PUBLIC_DEFAULT_CHAIN_ID === '196' ? 196 : 1952;

export const ML_DSA_65_PRECOMPILE: Address = '0x786c617965720000000000000000000000000100';
export const SLH_DSA_128S_PRECOMPILE: Address = '0x786c617965720000000000000000000000000101';

export const TESTNET_SAMPLE_VAULT: Address = '0xecafb68Bf44866f1B74ca467ec68d39b88443a3e';

function parseOptionalAddress(raw: string | undefined): Address | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  return isAddress(trimmed) ? (trimmed as Address) : null;
}

export const FACTORY_ADDRESSES: Record<SupportedChainId, Address | null> = {
  1952: parseOptionalAddress(process.env.NEXT_PUBLIC_FACTORY_TESTNET) ?? '0xC81FDE6a5c4155875eb0E3fbb441d526d903F443',
  196: parseOptionalAddress(process.env.NEXT_PUBLIC_FACTORY_MAINNET),
};

export interface KnownToken {
  symbol: string;
  name: string;
  address: Address;
  decimals: number;
}

export const COMMON_TOKENS: Record<SupportedChainId, KnownToken[]> = {
  1952: [],
  196: [
    {
      symbol: 'USDT',
      name: 'Tether USD',
      address: '0x1E4a5963aBFD975d8c9021ce480b42188849D41d',
      decimals: 6,
    },
    {
      symbol: 'USDC',
      name: 'USD Coin',
      address: '0x74b7F16337b8972027F6196A17a631aC6dE26d22',
      decimals: 6,
    },
    {
      symbol: 'WOKB',
      name: 'Wrapped OKB',
      address: '0xe538905cf8410324e03A5A23C1c177a474D59b2b',
      decimals: 18,
    },
  ],
};

export function getChain(chainId: SupportedChainId) {
  return chainId === 196 ? xlayerMainnet : xlayerTestnet;
}

export function isSupportedChainId(chainId: number | undefined): chainId is SupportedChainId {
  return chainId === 1952 || chainId === 196;
}

export function getExplorerBase(chainId: SupportedChainId): string {
  return chainId === 196 ? 'https://www.oklink.com/xlayer' : 'https://www.oklink.com/xlayer-test';
}

export function explorerAddressUrl(chainId: SupportedChainId, address: string): string {
  return `${getExplorerBase(chainId)}/address/${address}`;
}

export function explorerTxUrl(chainId: SupportedChainId, hash: string): string {
  return `${getExplorerBase(chainId)}/tx/${hash}`;
}

export function shortenHex(value: string, head = 6, tail = 4): string {
  if (!value || value.length <= head + tail + 2) return value;
  return `${value.slice(0, head + 2)}…${value.slice(-tail)}`;
}

// Module-level cached public clients (zero wallet required for Public Trust Page & pre-flight checks)
const clientCache: Partial<Record<SupportedChainId, PublicClient>> = {};

export function getPublicClient(chainId: SupportedChainId): PublicClient {
  const cached = clientCache[chainId];
  if (cached) return cached;
  const chain = getChain(chainId);
  const client = createPublicClient({
    chain,
    transport: http(chain.rpcUrls.default.http[0], { timeout: 25_000, retryCount: 2 }),
  });
  clientCache[chainId] = client;
  return client;
}
