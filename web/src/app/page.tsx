'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { isAddress } from 'viem';
import { ArrowRight } from 'lucide-react';
import { useNetwork } from '@/components/Providers';
import { FACTORY_ADDRESSES, TESTNET_SAMPLE_VAULT, shortenHex } from '@/lib/chains';

export default function LandingPage() {
  const router = useRouter();
  const { chainId } = useNetwork();
  const [lookup, setLookup] = useState('');
  const [lookupError, setLookupError] = useState<string | null>(null);

  const factoryAddress = FACTORY_ADDRESSES[chainId];

  const handleLookup = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = lookup.trim();
    if (!isAddress(trimmed)) {
      setLookupError('Enter a valid 0x vault address (42 hex characters).');
      return;
    }
    setLookupError(null);
    router.push(`/vault/${trimmed}?chain=${chainId}`);
  };

  return (
    <div className="mx-auto max-w-5xl px-4 sm:px-6 pt-20 pb-20 sm:pt-28">
      {/* Centered utilitarian app entry */}
      <div className="mx-auto max-w-3xl text-center">
        <h1 className="text-3xl sm:text-5xl font-semibold tracking-tight text-[#FAFAFA] leading-[1.12]">
          Hybrid Post-Quantum Custody on X Layer
        </h1>

        <p className="mt-4 text-sm sm:text-base text-[#8E8E93] max-w-xl mx-auto leading-relaxed">
          Non-custodial smart vaults with per-tx ECDSA limits, instant freeze, ML-DSA-65
          authorization, and SLH-DSA cold recovery.
        </p>

        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/setup"
            className="inline-flex items-center gap-2 rounded-md bg-[#FAFAFA] hover:bg-[#E4E4E7] text-[#09090B] px-5 py-2.5 text-sm font-medium transition-colors"
          >
            Create Vault
            <ArrowRight className="h-4 w-4" />
          </Link>
          <Link
            href="/dashboard"
            className="inline-flex items-center justify-center rounded-md border border-[#232329] bg-[#111113] hover:bg-[#18181B] text-[#FAFAFA] px-5 py-2.5 text-sm font-medium transition-colors"
          >
            Open Dashboard
          </Link>
        </div>

        {/* Single-row Public Trust Page Lookup */}
        <div className="mt-14 mx-auto max-w-xl text-left">
          <label
            htmlFor="vault-lookup"
            className="block text-[11px] font-mono uppercase tracking-[0.12em] text-[#52525B] mb-2"
          >
            Public Trust Page Lookup · {chainId === 196 ? 'Mainnet (196)' : 'Testnet (1952)'}
          </label>
          <form onSubmit={handleLookup} className="flex gap-2">
            <input
              id="vault-lookup"
              type="text"
              value={lookup}
              onChange={(e) => {
                setLookup(e.target.value);
                if (lookupError) setLookupError(null);
              }}
              placeholder="Paste any AEGIS vault 0x..."
              spellCheck={false}
              className="flex-1 rounded-md border border-[#232329] bg-[#111113] px-3.5 py-2.5 font-mono text-xs text-[#FAFAFA] placeholder:text-[#52525B] focus:outline-none focus:border-[#8E8E93]"
            />
            <button
              type="submit"
              className="shrink-0 rounded-md border border-[#232329] bg-[#111113] hover:bg-[#18181B] text-[#FAFAFA] px-4 py-2.5 text-xs font-medium transition-colors"
            >
              Inspect
            </button>
          </form>

          {lookupError && <p className="mt-2 text-xs text-[#EF4444]">{lookupError}</p>}

          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#52525B]">
            {chainId === 1952 ? (
              <span>
                Example Testnet vault:{' '}
                <Link
                  href={`/vault/${TESTNET_SAMPLE_VAULT}?chain=1952`}
                  className="font-mono text-[#8E8E93] hover:text-[#FAFAFA] underline underline-offset-4 transition-colors"
                >
                  {TESTNET_SAMPLE_VAULT}
                </Link>
              </span>
            ) : !factoryAddress ? (
              <span className="text-[#F59E0B]">
                Mainnet factory deployment pending. Switch to Testnet (1952) to create vaults.
              </span>
            ) : (
              <span>
                Factory:{' '}
                <span className="font-mono text-[#8E8E93]">{shortenHex(factoryAddress, 6, 4)}</span>
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Flat border-separated 4-column horizontal spec strip */}
      <div className="mt-24 border-t border-b border-[#232329] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#232329]">
        <div className="py-6 sm:px-5 lg:pl-0">
          <div className="text-xs font-medium text-[#FAFAFA]">X Layer Native Precompiles</div>
          <div className="mt-1 font-mono text-[11px] text-[#52525B] tabular-nums">
            0x…0100 · 0x…0101
          </div>
        </div>
        <div className="py-6 sm:px-5">
          <div className="text-xs font-medium text-[#FAFAFA]">ML-DSA-65 + SLH-DSA</div>
          <div className="mt-1 font-mono text-[11px] text-[#52525B]">
            FIPS 204 · FIPS 205
          </div>
        </div>
        <div className="py-6 sm:px-5">
          <div className="text-xs font-medium text-[#FAFAFA]">Non-Custodial · Zero Admin</div>
          <div className="mt-1 font-mono text-[11px] text-[#52525B]">
            No proxy · No fees
          </div>
        </div>
        <div className="py-6 sm:px-5 lg:pr-0">
          <div className="text-xs font-medium text-[#FAFAFA]">Shareable Trust Proof</div>
          <div className="mt-1 font-mono text-[11px] text-[#52525B]">
            Zero-wallet /vault/[address]
          </div>
        </div>
      </div>
    </div>
  );
}
