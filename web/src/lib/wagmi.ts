import { createConfig, http } from 'wagmi';
import { injected } from 'wagmi/connectors';
import { xlayerMainnet, xlayerTestnet } from './chains';

export const wagmiConfig = createConfig({
  chains: [xlayerTestnet, xlayerMainnet],
  connectors: [injected({ shimDisconnect: true })],
  transports: {
    [xlayerTestnet.id]: http(xlayerTestnet.rpcUrls.default.http[0]),
    [xlayerMainnet.id]: http(xlayerMainnet.rpcUrls.default.http[0]),
  },
  ssr: true,
});
