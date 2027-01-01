'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LogOut } from 'lucide-react';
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
    const active = pathname?.startsWith(href);
    return (
      <Link
        href={href}
        className={`px-2.5 py-1 text-xs font-medium transition-colors rounded-md ${
          active ? 'text-[#FAFAFA] bg-[#18181B]' : 'text-[#8E8E93] hover:text-[#FAFAFA]'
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
    <header className="no-print sticky top-0 z-40 border-b border-[#232329] bg-[#09090B]">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
        <div className="flex items-center gap-6">
          <Link
            href="/"
            className="text-sm font-semibold uppercase tracking-[0.18em] text-[#FAFAFA] hover:opacity-80 transition-opacity"
          >
            AEGIS
          </Link>

          <nav className="hidden sm:flex items-center gap-1">
            {navLink('/dashboard', 'Dashboard')}
            {navLink('/setup', 'Setup')}
          </nav>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex items-center rounded-md border border-[#232329] bg-[#111113] p-0.5 text-[11px] font-medium">
            <button
              type="button"
              onClick={() => handleSwitch(196)}
              className={`px-2.5 py-1 rounded-[4px] transition-colors flex items-center gap-1.5 ${
                chainId === 196
                  ? 'bg-[#18181B] text-[#FAFAFA]'
                  : 'text-[#8E8E93] hover:text-[#FAFAFA]'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  chainId === 196 ? 'bg-[#22C55E]' : 'bg-[#52525B]'
                }`}
              />
              Mainnet
            </button>
            <button
              type="button"
              onClick={() => handleSwitch(1952)}
              className={`px-2.5 py-1 rounded-[4px] transition-colors flex items-center gap-1.5 ${
                chainId === 1952
                  ? 'bg-[#18181B] text-[#FAFAFA]'
                  : 'text-[#8E8E93] hover:text-[#FAFAFA]'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  chainId === 1952 ? 'bg-[#F59E0B]' : 'bg-[#52525B]'
                }`}
              />
              Testnet
            </button>
          </div>

          {chainMismatch && (
            <button
              type="button"
              onClick={() => switchChain({ chainId })}
              className="hidden sm:inline-flex items-center gap-1.5 rounded-md border border-[#F59E0B]/40 bg-[#111113] px-2.5 py-1.5 text-[11px] font-medium text-[#F59E0B] hover:bg-[#18181B] transition-colors"
            >
              {unsupportedChain ? 'Wrong Network' : `Switch to ${chainId}`}
            </button>
          )}

          {isConnected && address ? (
            <div className="inline-flex items-center gap-1.5 rounded-md border border-[#232329] bg-[#111113] pl-2.5 pr-1 py-1">
              <span className="h-1.5 w-1.5 rounded-full bg-[#22C55E]" />
              <span className="font-mono tabular-nums text-[11px] text-[#FAFAFA]">
                {shortenHex(address, 4, 4)}
              </span>
              <button
                type="button"
                onClick={() => disconnect()}
                title="Disconnect wallet"
                aria-label="Disconnect wallet"
                className="p-1 rounded-[4px] text-[#8E8E93] hover:text-[#FAFAFA] hover:bg-[#18181B] transition-colors"
              >
                <LogOut className="h-3 w-3" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleConnect}
              disabled={isConnecting}
              className="inline-flex items-center justify-center rounded-md bg-[#FAFAFA] hover:bg-[#E4E4E7] disabled:opacity-50 text-[#09090B] px-3 py-1.5 text-xs font-medium transition-colors"
            >
              {isConnecting ? 'Connecting…' : 'Connect Wallet'}
            </button>
          )}
        </div>
      </div>

      <div className="sm:hidden border-t border-[#232329] px-4 py-1.5 flex items-center gap-1">
        {navLink('/dashboard', 'Dashboard')}
        {navLink('/setup', 'Setup')}
      </div>
    </header>
  );
}
