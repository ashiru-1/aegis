'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Shield, Wallet, AlertTriangle, LogOut } from 'lucide-react';
import { useAccount, useConnect, useDisconnect, useSwitchChain } from 'wagmi';
import { useNetwork } from './Providers';
import { isSupportedChainId, shortenHex, type SupportedChainId } from '@/lib/chains';

export function Navbar() {
  const pathname = usePathname();
  const { chainId, setChainId } = useNetwork();
  const { address, isConnected, chainId: walletChainId } = useAccount();
  const { connect, connectors, isPending: isConnecting } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain } = useSwitchChain();

  const chainMismatch = isConnected && walletChainId !== chainId;
  const unsupportedChain = isConnected && !isSupportedChainId(walletChainId);

  const navLink = (href: string, label: string) => {
    const active = href === '/' ? pathname === '/' : pathname?.startsWith(href);
    return (
      <Link
        href={href}
        className={`px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
          active
            ? 'bg-[#111824] text-white border border-[#243044]'
            : 'text-[#8a99b3] hover:text-white border border-transparent'
        }`}
      >
        {label}
      </Link>
    );
  };

  const handleSwitch = (target: SupportedChainId) => {
    setChainId(target, true);
  };

  const handleConnect = () => {
    const injected = connectors[0];
    if (injected) {
      connect({ connector: injected });
    }
  };

  return (
    <header className="no-print sticky top-0 z-40 border-b border-[#1c2536] bg-[#070a0f]/90 backdrop-blur-md">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
        <div className="flex items-center gap-6">
          <Link href="/" className="flex items-center gap-2.5 group">
            <div className="h-8 w-8 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center group-hover:border-emerald-400/60 transition-colors">
              <Shield className="h-4 w-4 text-emerald-400" />
            </div>
            <div className="flex items-baseline gap-2">
              <span className="font-semibold tracking-wide text-white">AEGIS</span>
              <span className="hidden sm:inline font-mono text-[10px] uppercase tracking-widest text-emerald-400/80">
                PQC Vault
              </span>
            </div>
          </Link>

          <nav className="hidden md:flex items-center gap-1">
            {navLink('/', 'Home')}
            {navLink('/setup', 'Create Vault')}
            {navLink('/dashboard', 'Dashboard')}
          </nav>
        </div>

        <div className="flex items-center gap-2.5">
          {/* Network switcher */}
          <div className="inline-flex rounded-lg border border-[#1c2536] bg-[#0c1119] p-0.5 text-xs font-medium">
            <button
              type="button"
              onClick={() => handleSwitch(1952)}
              className={`px-2.5 py-1 rounded-md transition-colors flex items-center gap-1.5 ${
                chainId === 1952
                  ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                  : 'text-[#8a99b3] hover:text-white border border-transparent'
              }`}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
              Testnet
            </button>
            <button
              type="button"
              onClick={() => handleSwitch(196)}
              className={`px-2.5 py-1 rounded-md transition-colors flex items-center gap-1.5 ${
                chainId === 196
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  : 'text-[#8a99b3] hover:text-white border border-transparent'
              }`}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              Mainnet
            </button>
          </div>

          {chainMismatch && (
            <button
              type="button"
              onClick={() => switchChain({ chainId })}
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs font-medium hover:bg-amber-500/20 transition-colors"
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              {unsupportedChain ? 'Wrong Network' : `Switch to ${chainId}`}
            </button>
          )}

          {isConnected && address ? (
            <div className="inline-flex items-center gap-1.5 rounded-lg border border-[#1c2536] bg-[#0c1119] pl-3 pr-1.5 py-1">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              <span className="font-mono text-xs text-white">{shortenHex(address, 4, 4)}</span>
              <button
                type="button"
                onClick={() => disconnect()}
                title="Disconnect wallet"
                className="p-1 rounded hover:bg-[#1c2536] text-[#8a99b3] hover:text-white transition-colors"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleConnect}
              disabled={isConnecting}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-[#04110b] px-3.5 py-1.5 text-xs font-semibold transition-colors"
            >
              <Wallet className="h-3.5 w-3.5" />
              {isConnecting ? 'Connecting…' : 'Connect Wallet'}
            </button>
          )}
        </div>
      </div>

      {/* Compact mobile nav */}
      <div className="md:hidden border-t border-[#1c2536] px-4 py-2 flex items-center gap-2">
        {navLink('/', 'Home')}
        {navLink('/setup', 'Create Vault')}
        {navLink('/dashboard', 'Dashboard')}
      </div>
    </header>
  );
}
