# AEGIS — Deployment Record

All contract addresses, verification proofs, and live onchain transaction hashes for **AEGIS** on X Layer.

---

## X Layer Testnet (Chain ID `1952`) — Gate 2

- **RPC:** `https://testrpc.xlayer.tech/terigon`
- **Explorer:** https://www.oklink.com/xlayer-test
- **Deployer:** [`0x2E243A8D7a7C0aE368381707950Dbd011351ccdC`](https://www.oklink.com/xlayer-test/address/0x2E243A8D7a7C0aE368381707950Dbd011351ccdC)
- **Native Precompiles:**
  - ML-DSA-65 (FIPS 204): `0x786c617965720000000000000000000000000100`
  - SLH-DSA-SHA2-128s (FIPS 205): `0x786c617965720000000000000000000000000101`

### Deployed Contracts

| Contract | Address | OKLink Explorer | Sourcify Verification |
|---|---|---|---|
| `PQVaultFactory` | `0xC81FDE6a5c4155875eb0E3fbb441d526d903F443` | [View Factory](https://www.oklink.com/xlayer-test/address/0xC81FDE6a5c4155875eb0E3fbb441d526d903F443) | `exact_match` ([Job](https://sourcify.dev/server/verify-ui/jobs/3a7703dc-fd12-4cbe-89ab-7827b81ded3d)) |
| `HybridPQVault` (Gate 2 E2E test vault) | `0xecafb68Bf44866f1B74ca467ec68d39b88443a3e` | [View Vault](https://www.oklink.com/xlayer-test/address/0xecafb68Bf44866f1B74ca467ec68d39b88443a3e) | `exact_match` ([Job](https://sourcify.dev/server/verify-ui/jobs/7a8f4562-f269-44c8-9b0b-b5b2f40ad320)) |

- **Factory Deploy Tx:** [`0xdf5a19b27d3608c174d3966afc2b0e7af4ed0f7bb125c4283ba3acf26811e68c`](https://www.oklink.com/xlayer-test/tx/0xdf5a19b27d3608c174d3966afc2b0e7af4ed0f7bb125c4283ba3acf26811e68c) (Block `50369253`, Gas `1,761,850`)

### Test Vault Public PQ Commitments & Final State

- **Vault Address:** `0xecafb68Bf44866f1B74ca467ec68d39b88443a3e`
- **Initial `mlDsaPkHash`:** `0xc504fcc0fdf6150c9fc57dffb6ca24746fa26f8a3546a9997e46970aec94fcf7`
- **Rotated `mlDsaPkHash` (after `recoverWithSLHDSA`):** `0x616c4fe13e96752b752c939defe2fe1df3d2f37aaee1db8fbf31b373df9fe8d9`
- **Cold Recovery `slhDsaPk`:** `0xbe3b345584346836b95db819e67f0bfd1e0b8dfa2d7ddc7e8001bac191321886`
- **Routine `ecdsaLimit`:** `0.001 OKB` (`1000000000000000` wei)
- **Final Onchain State:** `nonce = 3`, `pqTxCount = 3`, `ecdsaFrozen = false`, balance = `0 OKB`

### Live Testnet E2E Transactions (Vault `0xecafb68B…3a3e`)

All 7 transactions were executed and confirmed on X Layer Testnet (`1952`) via `scripts/testnet-e2e.ts` using real ML-DSA-65 and SLH-DSA-SHA2-128s signatures generated with `@noble/post-quantum@0.7.1`.

| # | Action | Tx Hash | Block | Gas Used | Detail |
|---|---|---|---|---|---|
| 1 | `createVault` | [`0x70a3bd26…d80`](https://www.oklink.com/xlayer-test/tx/0x70a3bd26e9db3c50f2ca711b3668d9e2fd75d1d57a424ac7ade65f0ab55c8d80) | `50369330` | `1,423,089` | `limit=0.001 OKB` |
| 2 | `deposit` | [`0xfad9bd07…20a`](https://www.oklink.com/xlayer-test/tx/0xfad9bd079cac53034d92a0bb15e36f0f574e8c89637513d93bbdbe274a89120a) | `50369337` | `22,871` | `0.005 OKB` via `receive()` |
| 3 | `spendRoutine` | [`0x687163d8…bd6`](https://www.oklink.com/xlayer-test/tx/0x687163d8a3ae9a37d3db25ad0e08106f2631c76597d532f1357760bf268d3bd6) | `50369344` | `39,789` | `0.0005 OKB` to deployer (under limit) |
| 4 | `triggerQuantumFreeze` | [`0x440542bc…42f`](https://www.oklink.com/xlayer-test/tx/0x440542bc7f2370a0b8d1fde0e5a84d18e73396e22e3d43ed7692675dfb57142f) | `50369348` | `53,044` | Owner fast-freeze; routine `eth_call` verified reverting |
| 5 | `spendWithMLDSA` | [`0xfca58436…24b`](https://www.oklink.com/xlayer-test/tx/0xfca58436c993f34cb439ceb7372fad6fccc10f71f2a9d97cfff0063823b1f24b) | `50369359` | `234,470` | `0.002 OKB` above limit while frozen (real ML-DSA-65 sig) |
| 6 | `recoverWithSLHDSA` | [`0x258dad31…414`](https://www.oklink.com/xlayer-test/tx/0x258dad31bff34f15a43bc8215a743d3a8e54bdead501e728acc197324da66414) | `50369374` | `337,850` | Rotated `mlDsaPkHash` + unfroze (real SLH-DSA-SHA2-128s sig) |
| 7 | `emergencyWithdrawWithSLHDSA` | [`0xae4244dc…6ae`](https://www.oklink.com/xlayer-test/tx/0xae4244dcf5b024ec049aa791915d85b1bb07bbd38e78706d6576137983c0b6ae) | `50369388` | `337,780` | Rescued remaining `0.0025 OKB` (real SLH-DSA-SHA2-128s sig) |

Full machine-readable summary: [`scripts/testnet-e2e-result.json`](scripts/testnet-e2e-result.json).

---

## X Layer Mainnet (Chain ID `196`) — Gate 3 (Pending)

- **RPC:** `https://rpc.xlayer.tech`
- **Explorer:** https://www.oklink.com/xlayer
- **`PQVaultFactory`:** _Pending Gate 3 approval & Mainnet deployment_
