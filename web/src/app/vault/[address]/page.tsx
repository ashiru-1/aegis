'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { formatEther, formatUnits, isAddress, zeroAddress, type Address, type Hex } from 'viem';
import {
  Shield,
  ShieldAlert,
  Snowflake,
  Copy,
  Check,
  ExternalLink,
  CheckCircle2,
  Plus,
  RefreshCw,
  ArrowLeft,
} from 'lucide-react';
import { useNetwork } from '@/components/Providers';
import {
  COMMON_TOKENS,
  FACTORY_ADDRESSES,
  explorerAddressUrl,
  explorerTxUrl,
  getPublicClient,
  isSupportedChainId,
  shortenHex,
  type KnownToken,
  type SupportedChainId,
} from '@/lib/chains';
import { ERC20_ABI, HYBRID_PQ_VAULT_ABI, PQ_VAULT_FACTORY_ABI, decodeVaultError } from '@/lib/contracts';

interface TrustPageData {
  isAuthentic: boolean;
  label: string;
  ecdsaOwner: Address;
  mlDsaPkHash: Hex;
  slhDsaPk: Hex;
  ecdsaLimit: bigint;
  nonce: bigint;
  ecdsaFrozen: boolean;
  pqTxCount: bigint;
  okbBalance: bigint;
}

interface ActivityEvent {
  name: string;
  detail: string;
  txHash: Hex;
  blockNumber: bigint;
  badge: 'emerald' | 'amber' | 'sky' | 'slate';
}

interface TokenRow extends KnownToken {
  balance: bigint;
}

function TrustPageInner() {
  const params = useParams<{ address: string }>();
  const searchParams = useSearchParams();
  const { chainId: navChainId } = useNetwork();

  const rawAddress = params?.address ?? '';
  const chainParam = Number(searchParams.get('chain'));
  const chainId: SupportedChainId = isSupportedChainId(chainParam) ? chainParam : navChainId;
  const factoryAddress = FACTORY_ADDRESSES[chainId];

  const validAddress = isAddress(rawAddress);
  const vaultAddress = validAddress ? (rawAddress as Address) : null;

  const [data, setData] = useState<TrustPageData | null>(null);
  const [tokens, setTokens] = useState<TokenRow[]>([]);
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [eventsNote, setEventsNote] = useState<string | null>(null);
  const [customTokenInput, setCustomTokenInput] = useState('');
  const [customTokens, setCustomTokens] = useState<KnownToken[]>([]);
  const [customErr, setCustomErr] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const load = useCallback(async () => {
    if (!vaultAddress) {
      setLoading(false);
      setError('Invalid Ethereum / X Layer address format.');
      return;
    }
    setLoading(true);
    setError(null);
    setEventsNote(null);

    try {
      const client = getPublicClient(chainId);

      // 1. Always verify factory.isAegisVault(address) onchain (zero wallet required)
      const isAuthentic = factoryAddress
        ? Boolean(
            await client.readContract({
              address: factoryAddress,
              abi: PQ_VAULT_FACTORY_ABI,
              functionName: 'isAegisVault',
              args: [vaultAddress],
            }),
          )
        : false;

      if (!isAuthentic) {
        setData({
          isAuthentic: false,
          label: 'Unverified Contract',
          ecdsaOwner: zeroAddress,
          mlDsaPkHash: `0x${'0'.repeat(64)}`,
          slhDsaPk: `0x${'0'.repeat(64)}`,
          ecdsaLimit: 0n,
          nonce: 0n,
          ecdsaFrozen: false,
          pqTxCount: 0n,
          okbBalance: await client.getBalance({ address: vaultAddress }),
        });
        setTokens([]);
        setEvents([]);
        return;
      }

      // 2. Parallel reads for authentic vault state
      const [label, ecdsaOwner, mlDsaPkHash, slhDsaPk, ecdsaLimit, nonce, ecdsaFrozen, pqTxCount, okbBalance, latestBlock] =
        await Promise.all([
          client.readContract({ address: vaultAddress, abi: HYBRID_PQ_VAULT_ABI, functionName: 'label' }),
          client.readContract({ address: vaultAddress, abi: HYBRID_PQ_VAULT_ABI, functionName: 'ecdsaOwner' }),
          client.readContract({ address: vaultAddress, abi: HYBRID_PQ_VAULT_ABI, functionName: 'mlDsaPkHash' }),
          client.readContract({ address: vaultAddress, abi: HYBRID_PQ_VAULT_ABI, functionName: 'slhDsaPk' }),
          client.readContract({ address: vaultAddress, abi: HYBRID_PQ_VAULT_ABI, functionName: 'ecdsaLimit' }),
          client.readContract({ address: vaultAddress, abi: HYBRID_PQ_VAULT_ABI, functionName: 'nonce' }),
          client.readContract({ address: vaultAddress, abi: HYBRID_PQ_VAULT_ABI, functionName: 'ecdsaFrozen' }),
          client.readContract({ address: vaultAddress, abi: HYBRID_PQ_VAULT_ABI, functionName: 'pqTxCount' }),
          client.getBalance({ address: vaultAddress }),
          client.getBlockNumber(),
        ]);

      setData({
        isAuthentic: true,
        label: String(label),
        ecdsaOwner: ecdsaOwner as Address,
        mlDsaPkHash: mlDsaPkHash as Hex,
        slhDsaPk: slhDsaPk as Hex,
        ecdsaLimit: ecdsaLimit as bigint,
        nonce: nonce as bigint,
        ecdsaFrozen: Boolean(ecdsaFrozen),
        pqTxCount: pqTxCount as bigint,
        okbBalance,
      });

      // 3. Tracked ERC-20 balances
      const tracked = [...COMMON_TOKENS[chainId], ...customTokens];
      const tokenRows = await Promise.all(
        tracked.map(async (t) => {
          try {
            const bal = (await client.readContract({
              address: t.address,
              abi: ERC20_ABI,
              functionName: 'balanceOf',
              args: [vaultAddress],
            })) as bigint;
            return { ...t, balance: bal };
          } catch {
            return { ...t, balance: 0n };
          }
        }),
      );
      setTokens(tokenRows);

      // 4. Recent activity logs (bounded block range so public RPC stays fast)
      try {
        const fromBlock = latestBlock > 50_000n ? latestBlock - 50_000n : 0n;
        const logs = await client.getContractEvents({
          address: vaultAddress,
          abi: HYBRID_PQ_VAULT_ABI,
          fromBlock,
          toBlock: latestBlock,
        });
        const mapped: ActivityEvent[] = logs
          .map((l): ActivityEvent | null => {
            const args = (l.args ?? {}) as Record<string, unknown>;
            const txHash = (l.transactionHash ?? '0x') as Hex;
            const blockNumber = l.blockNumber ?? 0n;
            switch (l.eventName) {
              case 'Deposited':
                return {
                  name: 'Deposited',
                  detail: `${formatEther((args.amount as bigint) ?? 0n)} OKB from ${shortenHex(String(args.from ?? ''), 4, 4)}`,
                  txHash,
                  blockNumber,
                  badge: 'slate',
                };
              case 'RoutineSpent':
                return {
                  name: 'RoutineSpent',
                  detail: `ECDSA transfer to ${shortenHex(String(args.to ?? ''), 4, 4)}`,
                  txHash,
                  blockNumber,
                  badge: 'slate',
                };
              case 'PQSpent':
                return {
                  name: 'PQSpent (ML-DSA-65)',
                  detail: `Nonce #${String(args.nonce ?? '?')} → ${shortenHex(String(args.to ?? ''), 4, 4)}`,
                  txHash,
                  blockNumber,
                  badge: 'emerald',
                };
              case 'LimitsUpdated':
                return {
                  name: 'LimitsUpdated (ML-DSA-65)',
                  detail: `New cap: ${formatEther((args.newOkbLimit as bigint) ?? 0n)} OKB`,
                  txHash,
                  blockNumber,
                  badge: 'emerald',
                };
              case 'QuantumFrozen':
                return {
                  name: 'QuantumFrozen',
                  detail: args.viaMLDSA ? 'Triggered via ML-DSA-65 relayer' : 'Triggered via owner fast-path',
                  txHash,
                  blockNumber,
                  badge: 'amber',
                };
              case 'VaultRecovered':
                return {
                  name: 'VaultRecovered (SLH-DSA)',
                  detail: `Rotated owner to ${shortenHex(String(args.newEcdsaOwner ?? ''), 4, 4)}`,
                  txHash,
                  blockNumber,
                  badge: 'sky',
                };
              case 'EmergencyWithdrawn':
                return {
                  name: 'EmergencyWithdrawn (SLH-DSA)',
                  detail: `Rescued funds to ${shortenHex(String(args.to ?? ''), 4, 4)}`,
                  txHash,
                  blockNumber,
                  badge: 'sky',
                };
              default:
                return null;
            }
          })
          .filter((x): x is ActivityEvent => x !== null)
          .sort((a, b) => (b.blockNumber > a.blockNumber ? 1 : b.blockNumber < a.blockNumber ? -1 : 0))
          .slice(0, 20);
        setEvents(mapped);
        if (mapped.length === 0) {
          setEventsNote('No events in the latest 50,000 blocks. Full history is available on OKLink.');
        }
      } catch {
        setEvents([]);
        setEventsNote('Public RPC limited event log range. Click OKLink above to inspect complete transaction history.');
      }
    } catch (err) {
      setError(decodeVaultError(err));
    } finally {
      setLoading(false);
    }
  }, [vaultAddress, chainId, factoryAddress, customTokens]);

  useEffect(() => {
    load();
  }, [load]);

  const handleCopyShareLink = async () => {
    const url = `${window.location.origin}/vault/${rawAddress}?chain=${chainId}`;
    await navigator.clipboard.writeText(url);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 1800);
  };

  const handleAddToken = async (e: React.FormEvent) => {
    e.preventDefault();
    setCustomErr(null);
    const trimmed = customTokenInput.trim();
    if (!isAddress(trimmed)) {
      setCustomErr('Enter a valid ERC-20 contract address.');
      return;
    }
    try {
      const client = getPublicClient(chainId);
      const [symbol, name, decimals] = await Promise.all([
        client.readContract({ address: trimmed as Address, abi: ERC20_ABI, functionName: 'symbol' }),
        client.readContract({ address: trimmed as Address, abi: ERC20_ABI, functionName: 'name' }),
        client.readContract({ address: trimmed as Address, abi: ERC20_ABI, functionName: 'decimals' }),
      ]);
      setCustomTokens((prev) => [
        ...prev,
        { address: trimmed as Address, symbol: String(symbol), name: String(name), decimals: Number(decimals) },
      ]);
      setCustomTokenInput('');
    } catch {
      setCustomErr('Failed to read ERC-20 metadata on this network.');
    }
  };

  return (
    <div className="aegis-grid-bg min-h-[calc(100vh-4rem)]">
      <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 py-10 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link href="/" className="inline-flex items-center gap-1.5 text-xs text-[#8a99b3] hover:text-white">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Lookup
          </Link>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={load}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1c2536] bg-[#0c1119] px-3 py-1.5 text-xs text-[#cbd5e1] hover:text-white"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            {validAddress && (
              <button
                type="button"
                onClick={handleCopyShareLink}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#04110b] px-3.5 py-1.5 text-xs font-semibold"
              >
                {copiedLink ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedLink ? 'Trust Link Copied!' : 'Share Verification Link'}
              </button>
            )}
          </div>
        </div>

        {loading && !data && (
          <div className="rounded-xl border border-[#1c2536] bg-[#0c1119] p-12 text-center text-sm text-[#8a99b3]">
            Querying X Layer ({chainId}) directly — zero wallet required…
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-6 text-sm text-rose-200">{error}</div>
        )}

        {data && !data.isAuthentic && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-8 space-y-3">
            <div className="flex items-center gap-2.5 text-rose-300 text-lg font-semibold">
              <ShieldAlert className="h-6 w-6 shrink-0" />
              Unverified Address — Not an Authentic AEGIS Vault
            </div>
            <p className="text-sm text-rose-200/90 leading-relaxed">
              Onchain check <code className="font-mono">factory.isAegisVault({rawAddress})</code> returned{' '}
              <code className="font-mono font-semibold">false</code> on X Layer ({chainId}). Do not trust this address
              as a post-quantum protected AEGIS vault.
            </p>
            {!factoryAddress && (
              <p className="text-xs text-amber-300">
                Note: No factory address is configured for X Layer Mainnet (196) yet. If this is a Testnet vault, append{' '}
                <code className="font-mono">?chain=1952</code>.
              </p>
            )}
            <a
              href={explorerAddressUrl(chainId, rawAddress)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-mono text-white underline underline-offset-4"
            >
              Inspect on OKLink <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        )}

        {data && data.isAuthentic && vaultAddress && (
          <>
            {/* Header Card */}
            <div className="rounded-xl border border-[#1c2536] bg-[#0c1119] p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {data.ecdsaFrozen ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/15 px-3 py-1 text-xs font-mono font-semibold text-amber-300">
                        <Snowflake className="h-3.5 w-3.5" />
                        QUANTUM FROZEN
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-xs font-mono font-semibold text-emerald-300">
                        <Shield className="h-3.5 w-3.5" />
                        AEGIS QUANTUM-LOCKED
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-400">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Verified by PQVaultFactory ({chainId})
                    </span>
                  </div>
                  <h1 className="text-2xl sm:text-3xl font-semibold text-white">{data.label || 'AEGIS Smart Vault'}</h1>
                  <p className="font-mono text-xs text-[#8a99b3] break-all">{vaultAddress}</p>
                </div>

                <a
                  href={explorerAddressUrl(chainId, vaultAddress)}
                  target="_blank"
                  rel="noreferrer"
                  className="shrink-0 inline-flex items-center gap-1.5 rounded-lg border border-[#243044] bg-[#111824] px-3.5 py-2 text-xs font-medium text-white hover:border-emerald-500/40"
                >
                  View on OKLink <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>

              {/* Key Metrics */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-2 border-t border-[#1c2536]">
                <div className="rounded-lg border border-[#1c2536] bg-[#070a0f] p-3.5">
                  <div className="text-[10px] font-mono uppercase text-[#8a99b3]">Native OKB Balance</div>
                  <div className="text-xl font-mono font-semibold text-white mt-1">
                    {formatEther(data.okbBalance)} <span className="text-xs text-[#8a99b3]">OKB</span>
                  </div>
                </div>
                <div className="rounded-lg border border-[#1c2536] bg-[#070a0f] p-3.5">
                  <div className="text-[10px] font-mono uppercase text-[#8a99b3]">ECDSA Per-Tx Cap</div>
                  <div className="text-xl font-mono font-semibold text-amber-300 mt-1">
                    {formatEther(data.ecdsaLimit)} <span className="text-xs text-[#8a99b3]">OKB</span>
                  </div>
                </div>
                <div className="rounded-lg border border-[#1c2536] bg-[#070a0f] p-3.5">
                  <div className="text-[10px] font-mono uppercase text-[#8a99b3]">Verified PQ Executions</div>
                  <div className="text-xl font-mono font-semibold text-emerald-300 mt-1">
                    {data.pqTxCount.toString()}
                  </div>
                </div>
                <div className="rounded-lg border border-[#1c2536] bg-[#070a0f] p-3.5">
                  <div className="text-[10px] font-mono uppercase text-[#8a99b3]">Current PQ Nonce</div>
                  <div className="text-xl font-mono font-semibold text-white mt-1">{data.nonce.toString()}</div>
                </div>
              </div>
            </div>

            {/* Commitments */}
            <div className="rounded-xl border border-[#1c2536] bg-[#0c1119] p-6 space-y-4">
              <h2 className="text-sm font-semibold text-white">Onchain Cryptographic Commitments</h2>
              <div className="grid grid-cols-1 gap-3 text-xs font-mono">
                <div className="rounded-lg border border-[#1c2536] bg-[#070a0f] p-3.5">
                  <div className="text-[10px] uppercase text-[#8a99b3] mb-1">ECDSA Owner Wallet</div>
                  <a
                    href={explorerAddressUrl(chainId, data.ecdsaOwner)}
                    target="_blank"
                    rel="noreferrer"
                    className="text-white hover:text-emerald-300 break-all inline-flex items-center gap-1.5"
                  >
                    {data.ecdsaOwner} <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                </div>
                <div className="rounded-lg border border-[#1c2536] bg-[#070a0f] p-3.5">
                  <div className="text-[10px] uppercase text-[#8a99b3] mb-1">
                    ML-DSA-65 Public Key Hash (<code className="text-emerald-300">mlDsaPkHash</code> · FIPS 204)
                  </div>
                  <div className="text-emerald-300 break-all">{data.mlDsaPkHash}</div>
                </div>
                <div className="rounded-lg border border-[#1c2536] bg-[#070a0f] p-3.5">
                  <div className="text-[10px] uppercase text-[#8a99b3] mb-1">
                    SLH-DSA-SHA2-128s Public Key (<code className="text-sky-300">slhDsaPk</code> · FIPS 205)
                  </div>
                  <div className="text-sky-300 break-all">{data.slhDsaPk}</div>
                </div>
              </div>
            </div>

            {/* Tracked ERC-20 Balances */}
            <div className="rounded-xl border border-[#1c2536] bg-[#0c1119] p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-white">Tracked ERC-20 Balances</h2>
                <form onSubmit={handleAddToken} className="flex gap-2">
                  <input
                    type="text"
                    value={customTokenInput}
                    onChange={(e) => setCustomTokenInput(e.target.value)}
                    placeholder="Check ERC-20 0x..."
                    className="w-52 rounded-lg border border-[#1c2536] bg-[#070a0f] px-3 py-1.5 font-mono text-xs text-white"
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1 rounded-lg border border-[#243044] bg-[#111824] px-2.5 py-1.5 text-xs text-white hover:border-emerald-500/40"
                  >
                    <Plus className="h-3.5 w-3.5" /> Check
                  </button>
                </form>
              </div>
              {customErr && <p className="text-xs text-rose-400">{customErr}</p>}
              {tokens.length === 0 ? (
                <p className="text-xs text-[#8a99b3]">
                  Paste any ERC-20 contract address above to verify this vault’s live balance on X Layer ({chainId}).
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 font-mono text-xs">
                  {tokens.map((t) => (
                    <div key={t.address} className="rounded-lg border border-[#1c2536] bg-[#070a0f] p-3">
                      <div className="text-[#8a99b3]">{t.symbol}</div>
                      <div className="text-white text-sm font-semibold mt-0.5">
                        {formatUnits(t.balance, t.decimals)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Recent Activity */}
            <div className="rounded-xl border border-[#1c2536] bg-[#0c1119] p-6 space-y-4">
              <h2 className="text-sm font-semibold text-white">Recent Onchain Activity</h2>
              {events.length > 0 ? (
                <div className="divide-y divide-[#1c2536]">
                  {events.map((ev, idx) => (
                    <div key={`${ev.txHash}-${idx}`} className="py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`rounded px-2 py-0.5 font-mono text-[10px] border ${
                            ev.badge === 'emerald'
                              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                              : ev.badge === 'amber'
                                ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                                : ev.badge === 'sky'
                                  ? 'border-sky-500/40 bg-sky-500/10 text-sky-300'
                                  : 'border-[#243044] bg-[#111824] text-[#cbd5e1]'
                          }`}
                        >
                          {ev.name}
                        </span>
                        <span className="text-[#cbd5e1]">{ev.detail}</span>
                      </div>
                      <a
                        href={explorerTxUrl(chainId, ev.txHash)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-mono text-[#8a99b3] hover:text-emerald-300"
                      >
                        Block {ev.blockNumber.toString()} · {shortenHex(ev.txHash, 4, 4)}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-xs text-[#8a99b3]">{eventsNote || 'No recent events found.'}</div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default function TrustPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-5xl px-4 py-16 text-center text-sm text-[#8a99b3]">
          Loading Public Trust Page…
        </div>
      }
    >
      <TrustPageInner />
    </Suspense>
  );
}
