'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { isAddress } from 'viem';
import {
  Shield,
  Lock,
  KeyRound,
  Search,
  ArrowRight,
  ExternalLink,
  CheckCircle2,
  Snowflake,
} from 'lucide-react';
import { useNetwork } from '@/components/Providers';
import {
  FACTORY_ADDRESSES,
  ML_DSA_65_PRECOMPILE,
  SLH_DSA_128S_PRECOMPILE,
  TESTNET_SAMPLE_VAULT,
  explorerAddressUrl,
  shortenHex,
} from '@/lib/chains';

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
    <div className="aegis-grid-bg">
      {/* Hero */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 pt-16 pb-14 lg:pt-24 lg:pb-20">
        <div className="max-w-3xl">
          <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-mono text-emerald-300 mb-6">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            Live on X Layer Native PQC Precompiles · Zero Mocks
          </div>

          <h1 className="text-4xl sm:text-5xl lg:text-6xl font-semibold tracking-tight text-white leading-[1.1]">
            Hybrid Post-Quantum Custody for{' '}
            <span className="text-emerald-400">Everyday X Layer Security</span>
          </h1>

          <p className="mt-5 text-base sm:text-lg text-[#94a3b8] leading-relaxed max-w-2xl">
            AEGIS protects personal wallets and project treasuries against ECDSA drainers today and quantum threats
            tomorrow. Set per-tx ECDSA limits, trigger an instant Quantum Freeze, authorize large transfers with{' '}
            <span className="text-white font-medium">ML-DSA-65 (FIPS 204)</span>, and recover cold with{' '}
            <span className="text-white font-medium">SLH-DSA-SHA2-128s (FIPS 205)</span>.
          </p>

          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link
              href="/setup"
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#04110b] px-5 py-3 text-sm font-semibold transition-colors"
            >
              Create Quantum Vault
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-2 rounded-lg border border-[#243044] bg-[#0c1119] hover:border-[#3b4d6b] text-white px-5 py-3 text-sm font-medium transition-colors"
            >
              Open Dashboard
            </Link>
          </div>
        </div>

        {/* Public Trust Page Lookup */}
        <div className="mt-12 max-w-2xl rounded-xl border border-[#1c2536] bg-[#0c1119]/90 p-5 shadow-xl">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-emerald-400">
              <Search className="h-3.5 w-3.5" />
              Public Trust Page Lookup — Zero Wallet Required
            </div>
            <span className="text-[11px] font-mono text-[#8a99b3]">
              Network: {chainId === 196 ? 'Mainnet (196)' : 'Testnet (1952)'}
            </span>
          </div>

          <form onSubmit={handleLookup} className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              value={lookup}
              onChange={(e) => {
                setLookup(e.target.value);
                if (lookupError) setLookupError(null);
              }}
              placeholder="Inspect any AEGIS Vault (0x...)"
              className="flex-1 rounded-lg border border-[#1c2536] bg-[#070a0f] px-3.5 py-2.5 font-mono text-sm text-white placeholder:text-[#475569] focus:outline-none focus:border-emerald-500/60"
            />
            <button
              type="submit"
              className="shrink-0 inline-flex items-center justify-center gap-2 rounded-lg bg-[#162032] hover:bg-[#1e2c44] border border-[#243044] text-white px-4 py-2.5 text-sm font-medium transition-colors"
            >
              Inspect Vault
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </form>

          {lookupError && <p className="mt-2 text-xs text-rose-400">{lookupError}</p>}

          {chainId === 1952 && (
            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-[#8a99b3]">
              <span>Live Gate 2 Testnet vault:</span>
              <Link
                href={`/vault/${TESTNET_SAMPLE_VAULT}?chain=1952`}
                className="font-mono text-emerald-400 hover:text-emerald-300 underline underline-offset-4"
              >
                {shortenHex(TESTNET_SAMPLE_VAULT, 8, 6)}
              </Link>
              <span className="text-[#475569]">·</span>
              <span>Factory:</span>
              {factoryAddress && (
                <a
                  href={explorerAddressUrl(1952, factoryAddress)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-[#cbd5e1] hover:text-white"
                >
                  {shortenHex(factoryAddress, 6, 4)}
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          )}

          {chainId === 196 && !factoryAddress && (
            <p className="mt-3 text-xs text-amber-300/90">
              Mainnet factory deployment is pending Gate 3 approval. Switch to Testnet (1952) to create and test live
              vaults now.
            </p>
          )}
        </div>
      </section>

      {/* Architecture pillars */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 pb-16">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          <div className="rounded-xl border border-[#1c2536] bg-[#0c1119] p-6">
            <div className="h-10 w-10 rounded-lg bg-amber-500/10 border border-amber-500/30 flex items-center justify-center mb-4">
              <Snowflake className="h-5 w-5 text-amber-400" />
            </div>
            <h2 className="text-base font-semibold text-white">Anti-Drainer Limits & Quantum Freeze</h2>
            <p className="mt-2 text-sm text-[#8a99b3] leading-relaxed">
              Cap per-tx OKB exposure (ERC-20 defaults to 0). If your ECDSA wallet is compromised, freeze routine
              spending instantly from the owner wallet or any relayer with your ML-DSA-65 keystore.
            </p>
          </div>

          <div className="rounded-xl border border-[#1c2536] bg-[#0c1119] p-6">
            <div className="h-10 w-10 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center mb-4">
              <KeyRound className="h-5 w-5 text-emerald-400" />
            </div>
            <h2 className="text-base font-semibold text-white">Native ML-DSA-65 Authorization</h2>
            <p className="mt-2 text-sm text-[#8a99b3] leading-relaxed">
              High-value transfers and limit updates execute against X Layer’s live FIPS 204 precompile. Only the
              32-byte <code className="text-emerald-300 font-mono text-xs">mlDsaPkHash</code> is stored onchain — your
              seed stays encrypted in your local browser keystore.
            </p>
          </div>

          <div className="rounded-xl border border-[#1c2536] bg-[#0c1119] p-6">
            <div className="h-10 w-10 rounded-lg bg-sky-500/10 border border-sky-500/30 flex items-center justify-center mb-4">
              <Lock className="h-5 w-5 text-sky-400" />
            </div>
            <h2 className="text-base font-semibold text-white">SLH-DSA Cold Recovery & Escape Hatch</h2>
            <p className="mt-2 text-sm text-[#8a99b3] leading-relaxed">
              An independent 48-byte hash-based key backed by a printable 36-word BIP-39 card can rotate compromised
              keys, unfreeze the vault, or rescue OKB and ERC-20 tokens directly from any relayer wallet.
            </p>
          </div>
        </div>
      </section>

      {/* Protocol Specs Table */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 pb-20">
        <div className="rounded-xl border border-[#1c2536] bg-[#0c1119] overflow-hidden">
          <div className="px-6 py-4 border-b border-[#1c2536] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Shield className="h-4 w-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-white">Verified Onchain Cryptographic Specification</h3>
            </div>
            <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-emerald-400">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Zero Admin Keys · Zero Proxies · Zero Fees
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#070a0f] text-[#8a99b3] font-mono uppercase tracking-wider text-[10px]">
                <tr>
                  <th className="px-6 py-3">Component</th>
                  <th className="px-6 py-3">Standard</th>
                  <th className="px-6 py-3">X Layer Address / Format</th>
                  <th className="px-6 py-3">Input Layout</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1c2536] font-mono">
                <tr>
                  <td className="px-6 py-3.5 text-white">Active PQ Signer</td>
                  <td className="px-6 py-3.5 text-emerald-300">ML-DSA-65 (FIPS 204)</td>
                  <td className="px-6 py-3.5 text-[#cbd5e1]">{ML_DSA_65_PRECOMPILE}</td>
                  <td className="px-6 py-3.5 text-[#94a3b8]">pk(1952) || sig(3309) || msg(32)</td>
                </tr>
                <tr>
                  <td className="px-6 py-3.5 text-white">Cold Recovery Key</td>
                  <td className="px-6 py-3.5 text-sky-300">SLH-DSA-SHA2-128s (FIPS 205)</td>
                  <td className="px-6 py-3.5 text-[#cbd5e1]">{SLH_DSA_128S_PRECOMPILE}</td>
                  <td className="px-6 py-3.5 text-[#94a3b8]">pk(32) || msg(32) || sig(7856)</td>
                </tr>
                <tr>
                  <td className="px-6 py-3.5 text-white">Keystore Encryption</td>
                  <td className="px-6 py-3.5 text-amber-300">PBKDF2-SHA256 + AES-256-GCM</td>
                  <td className="px-6 py-3.5 text-[#cbd5e1]">aegis-mldsa-keystore.json</td>
                  <td className="px-6 py-3.5 text-[#94a3b8]">600,000 iters · 32B salt · 12B IV</td>
                </tr>
                <tr>
                  <td className="px-6 py-3.5 text-white">Offline Recovery Card</td>
                  <td className="px-6 py-3.5 text-amber-300">Two-Part BIP-39 (English)</td>
                  <td className="px-6 py-3.5 text-[#cbd5e1]">36 words (Part A 18 + Part B 18)</td>
                  <td className="px-6 py-3.5 text-[#94a3b8]">24B + 24B = 48B SLH-DSA seed</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
}
