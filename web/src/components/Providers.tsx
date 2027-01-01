'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WagmiProvider, useAccount, useSwitchChain } from 'wagmi';
import { wagmiConfig } from '@/lib/wagmi';
import { DEFAULT_CHAIN_ID, isSupportedChainId, type SupportedChainId } from '@/lib/chains';

interface NetworkContextValue {
  chainId: SupportedChainId;
  setChainId: (next: SupportedChainId, switchWallet?: boolean) => void;
}

const NetworkContext = createContext<NetworkContextValue>({
  chainId: DEFAULT_CHAIN_ID,
  setChainId: () => {},
});

export function useNetwork(): NetworkContextValue {
  return useContext(NetworkContext);
}

function NetworkState({ children }: { children: React.ReactNode }) {
  const [chainId, setChainIdState] = useState<SupportedChainId>(DEFAULT_CHAIN_ID);
  const { chainId: walletChainId, isConnected } = useAccount();
  const { switchChain } = useSwitchChain();

  // Keep selected network aligned when wallet switches between supported X Layer networks
  useEffect(() => {
    if (isConnected && isSupportedChainId(walletChainId)) {
      setChainIdState(walletChainId);
    }
  }, [isConnected, walletChainId]);

  const setChainId = (next: SupportedChainId, switchWallet = true) => {
    setChainIdState(next);
    if (switchWallet && isConnected && walletChainId !== next) {
      switchChain({ chainId: next });
    }
  };

  return (
    <NetworkContext.Provider value={{ chainId, setChainId }}>
      {children}
    </NetworkContext.Provider>
  );
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { staleTime: 10_000, refetchOnWindowFocus: false },
        },
      }),
  );

  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <NetworkState>{children}</NetworkState>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
