'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { formatEther, formatUnits, isAddress, zeroAddress, type Address, type Hex } from 'viem';
import { ArrowLeft, Check, Copy, ExternalLink, RefreshCw } from 'lucide-react';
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
  tone: 'ok' | 'warn' | 'danger' | 'neutral';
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

      const [
        label,
        ecdsaOwner,
        mlDsaPkHash,
        slhDsaPk,
        ecdsaLimit,
        nonce,
        ecdsaFrozen,
        pqTxCount,
        okbBalance,
        latestBlock,
      ] = await Promise.all([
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
                  tone: 'neutral',
                };
              case 'RoutineSpent':
                return {
                  name: 'RoutineSpent',
                  detail: `ECDSA transfer to ${shortenHex(String(args.to ?? ''), 4, 4)}`,
                  txHash,
                  blockNumber,
                  tone: 'neutral',
                };
              case 'PQSpent':
                return {
                  name: 'PQSpent',
                  detail: `ML-DSA-65 nonce #${String(args.nonce ?? '?')} → ${shortenHex(String(args.to ?? ''), 4, 4)}`,
                  txHash,
                  blockNumber,
                  tone: 'ok',
                };
              case 'LimitsUpdated':
                return {
                  name: 'LimitsUpdated',
                  detail: `New cap ${formatEther((args.newOkbLimit as bigint) ?? 0n)} OKB`,
                  txHash,
                  blockNumber,
                  tone: 'warn',
                };
              case 'QuantumFrozen':
                return {
                  name: 'QuantumFrozen',
                  detail: args.viaMLDSA ? 'ML-DSA-65 relayer' : 'Owner fast-path',
                  txHash,
                  blockNumber,
                  tone: 'danger',
                };
              case 'VaultRecovered':
                return {
                  name: 'VaultRecovered',
                  detail: `SLH-DSA → owner ${shortenHex(String(args.newEcdsaOwner ?? ''), 4, 4)}`,
                  txHash,
                  blockNumber,
                  tone: 'ok',
                };
              case 'EmergencyWithdrawn':
                return {
                  name: 'EmergencyWithdrawn',
                  detail: `SLH-DSA → ${shortenHex(String(args.to ?? ''), 4, 4)}`,
                  txHash,
                  blockNumber,
                  tone: 'warn',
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
          setEventsNote('No events in the latest 50,000 blocks. Full history is on OKLink.');
        }
      } catch {
        setEvents([]);
        setEventsNote('Event log window restricted by RPC. View complete history on OKLink.');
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

  const toneDot = (tone: ActivityEvent['tone']) => {
    if (tone === 'ok') return 'bg-[#22C55E]';
    if (tone === 'warn') return 'bg-[#F59E0B]';
    if (tone === 'danger') return 'bg-[#EF4444]';
    return 'bg-[#52525B]';
  };

  return (
    <div className="mx-auto max-w-4xl px-4 sm:px-6 py-10 space-y-8">
      {/* Minimal top navigation row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-xs text-[#8E8E93] hover:text-[#FAFAFA] transition-colors"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Lookup
        </Link>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={load}
            aria-label="Refresh"
            className="inline-flex items-center gap-1.5 rounded-md border border-[#232329] bg-[#111113] hover:bg-[#18181B] px-2.5 py-1.5 text-xs text-[#8E8E93] hover:text-[#FAFAFA] transition-colors"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
          {validAddress && (
            <button
              type="button"
              onClick={handleCopyShareLink}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#FAFAFA] hover:bg-[#E4E4E7] text-[#09090B] px-3 py-1.5 text-xs font-medium transition-colors"
            >
              {copiedLink ? (
                <>
                  <Check className="h-3.5 w-3.5" /> Link Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" /> Copy Share Link
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {loading && !data && (
        <div className="border-t border-[#232329] py-16 text-center text-xs text-[#52525B]">
          Verifying onchain state on X Layer ({chainId})…
        </div>
      )}

      {error && (
        <div className="border-l-2 border-[#EF4444] pl-3.5 py-1 text-xs text-[#EF4444]">{error}</div>
      )}

      {/* Unverified Warning */}
      {data && !data.isAuthentic && (
        <div className="rounded-md border border-[#EF4444]/40 bg-[#111113] p-6 space-y-3">
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-[0.12em] text-[#EF4444]">
            <span className="h-1.5 w-1.5 rounded-full bg-[#EF4444]" />
            Unverified Contract
          </div>
          <p className="text-sm text-[#FAFAFA]">
            This address is not an authentic AEGIS vault on X Layer ({chainId}).
          </p>
          <p className="text-xs font-mono text-[#8E8E93] break-all">
            factory.isAegisVault({rawAddress}) == false
          </p>
          {!factoryAddress && (
            <p className="text-xs text-[#F59E0B]">
              No factory configured for Mainnet (196). Append ?chain=1952 for Testnet vaults.
            </p>
          )}
          <a
            href={explorerAddressUrl(chainId, rawAddress)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs text-[#8E8E93] hover:text-[#FAFAFA] underline underline-offset-4"
          >
            Inspect on OKLink <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      )}

      {/* Institutional Custody Certificate */}
      {data && data.isAuthentic && vaultAddress && (
        <div className="space-y-8">
          {/* Verification Banner + Balance */}
          <div className="border-t border-b border-[#232329] py-6 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-[0.12em] text-[#22C55E]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#22C55E]" />
                  VERIFIED AEGIS VAULT
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-md border border-[#232329] bg-[#111113] px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider ${
                    data.ecdsaFrozen ? 'text-[#EF4444]' : 'text-[#22C55E]'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      data.ecdsaFrozen ? 'bg-[#EF4444]' : 'bg-[#22C55E]'
                    }`}
                  />
                  {data.ecdsaFrozen ? 'QUANTUM FROZEN' : 'HYBRID ACTIVE'}
                </span>
              </div>

              <a
                href={explorerAddressUrl(chainId, vaultAddress)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs text-[#8E8E93] hover:text-[#FAFAFA] transition-colors"
              >
                OKLink Explorer <ExternalLink className="h-3 w-3" />
              </a>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <h1 className="text-2xl font-semibold tracking-tight text-[#FAFAFA]">
                  {data.label || 'AEGIS Smart Vault'}
                </h1>
                <p className="font-mono tabular-nums text-xs text-[#8E8E93] break-all">
                  {vaultAddress}
                </p>
              </div>
              <div className="sm:text-right shrink-0">
                <div className="text-[10px] font-mono uppercase tracking-[0.12em] text-[#52525B]">
                  Live OKB Balance · Chain {chainId}
                </div>
                <div className="text-3xl sm:text-4xl font-mono tabular-nums font-medium text-[#FAFAFA]">
                  {formatEther(data.okbBalance)}
                  <span className="ml-1.5 text-sm font-normal text-[#8E8E93]">OKB</span>
                </div>
              </div>
            </div>
          </div>

          {/* 2-Column Cryptographic Commitments Table */}
          <section className="space-y-3">
            <h2 className="text-[11px] font-mono uppercase tracking-[0.12em] text-[#52525B]">
              Onchain Commitments & Policy
            </h2>
            <div className="border-t border-b border-[#232329] divide-y divide-[#232329] text-xs">
              <div className="py-3 grid grid-cols-1 sm:grid-cols-3 gap-2">
                <span className="text-[#8E8E93]">ecdsaOwner</span>
                <a
                  href={explorerAddressUrl(chainId, data.ecdsaOwner)}
                  target="_blank"
                  rel="noreferrer"
                  className="sm:col-span-2 font-mono tabular-nums text-[#FAFAFA] hover:underline break-all inline-flex items-center gap-1.5"
                >
                  {data.ecdsaOwner}
                  <ExternalLink className="h-3 w-3 shrink-0 text-[#52525B]" />
                </a>
              </div>
              <div className="py-3 grid grid-cols-1 sm:grid-cols-3 gap-2">
                <span className="text-[#8E8E93]">mlDsaPkHash</span>
                <span className="sm:col-span-2 font-mono tabular-nums text-[#FAFAFA] break-all">
                  {data.mlDsaPkHash}
                </span>
              </div>
              <div className="py-3 grid grid-cols-1 sm:grid-cols-3 gap-2">
                <span className="text-[#8E8E93]">slhDsaPk</span>
                <span className="sm:col-span-2 font-mono tabular-nums text-[#FAFAFA] break-all">
                  {data.slhDsaPk}
                </span>
              </div>
              <div className="py-3 grid grid-cols-1 sm:grid-cols-3 gap-2">
                <span className="text-[#8E8E93]">ecdsaLimit</span>
                <span className="sm:col-span-2 font-mono tabular-nums text-[#FAFAFA]">
                  {formatEther(data.ecdsaLimit)} OKB / tx
                </span>
              </div>
              <div className="py-3 grid grid-cols-1 sm:grid-cols-3 gap-2">
                <span className="text-[#8E8E93]">pqTxCount</span>
                <span className="sm:col-span-2 font-mono tabular-nums text-[#FAFAFA]">
                  {data.pqTxCount.toString()} verified post-quantum executions
                </span>
              </div>
              <div className="py-3 grid grid-cols-1 sm:grid-cols-3 gap-2">
                <span className="text-[#8E8E93]">nonce</span>
                <span className="sm:col-span-2 font-mono tabular-nums text-[#FAFAFA]">
                  {data.nonce.toString()}
                </span>
              </div>
            </div>
          </section>

          {/* ERC-20 Balances */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[11px] font-mono uppercase tracking-[0.12em] text-[#52525B]">
                ERC-20 Balances
              </h2>
              <form onSubmit={handleAddToken} className="flex gap-2">
                <input
                  type="text"
                  value={customTokenInput}
                  onChange={(e) => setCustomTokenInput(e.target.value)}
                  placeholder="Check ERC-20 0x..."
                  spellCheck={false}
                  className="w-48 rounded-md border border-[#232329] bg-[#111113] px-2.5 py-1 font-mono text-[11px] text-[#FAFAFA] placeholder:text-[#52525B] focus:outline-none focus:border-[#8E8E93]"
                />
                <button
                  type="submit"
                  className="rounded-md border border-[#232329] bg-[#111113] hover:bg-[#18181B] px-2.5 py-1 text-[11px] text-[#FAFAFA] transition-colors"
                >
                  Check
                </button>
              </form>
            </div>
            {customErr && <p className="text-xs text-[#EF4444]">{customErr}</p>}
            {tokens.length > 0 ? (
              <div className="border-t border-b border-[#232329]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#232329] text-[10px] font-mono uppercase tracking-wider text-[#52525B]">
                    <tr>
                      <th className="py-2 pr-3 font-normal">Token</th>
                      <th className="py-2 px-3 font-normal">Contract</th>
                      <th className="py-2 pl-3 font-normal text-right">Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#232329] font-mono tabular-nums">
                    {tokens.map((t) => (
                      <tr key={t.address}>
                        <td className="py-2.5 pr-3 text-[#FAFAFA]">{t.symbol}</td>
                        <td className="py-2.5 px-3 text-[#8E8E93]">
                          {shortenHex(t.address, 6, 4)}
                        </td>
                        <td className="py-2.5 pl-3 text-right text-[#FAFAFA]">
                          {formatUnits(t.balance, t.decimals)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-xs text-[#52525B] border-t border-[#232329] pt-3">
                Enter any ERC-20 contract address to verify this vault&apos;s live token balance.
              </p>
            )}
          </section>

          {/* Horizontal Ledger Table of Recent Onchain Events */}
          <section className="space-y-3">
            <h2 className="text-[11px] font-mono uppercase tracking-[0.12em] text-[#52525B]">
              Onchain Activity Ledger
            </h2>
            {events.length > 0 ? (
              <div className="border-t border-b border-[#232329] overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#232329] text-[10px] font-mono uppercase tracking-wider text-[#52525B]">
                    <tr>
                      <th className="py-2.5 pr-3 font-normal">Event</th>
                      <th className="py-2.5 px-3 font-normal">Details</th>
                      <th className="py-2.5 px-3 font-normal text-right">Block</th>
                      <th className="py-2.5 pl-3 font-normal text-right">Transaction</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#232329]">
                    {events.map((ev, idx) => (
                      <tr key={`${ev.txHash}-${idx}`} className="hover:bg-[#111113] transition-colors">
                        <td className="py-3 pr-3 whitespace-nowrap font-mono text-[#FAFAFA]">
                          <span className="inline-flex items-center gap-2">
                            <span className={`h-1.5 w-1.5 rounded-full ${toneDot(ev.tone)}`} />
                            {ev.name}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-[#8E8E93]">{ev.detail}</td>
                        <td className="py-3 px-3 font-mono tabular-nums text-right text-[#8E8E93]">
                          {ev.blockNumber.toString()}
                        </td>
                        <td className="py-3 pl-3 text-right whitespace-nowrap">
                          <a
                            href={explorerTxUrl(chainId, ev.txHash)}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-mono tabular-nums text-[#8E8E93] hover:text-[#FAFAFA]"
                          >
                            {shortenHex(ev.txHash, 4, 4)}
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-xs text-[#52525B] border-t border-[#232329] pt-3">
                {eventsNote || 'No recent events found.'}
              </p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

export default function TrustPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-4xl px-4 py-16 text-center text-xs text-[#52525B]">
          Loading certificate…
        </div>
      }
    >
      <TrustPageInner />
    </Suspense>
  );
}
