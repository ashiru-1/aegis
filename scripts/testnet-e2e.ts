/**
 * AEGIS — Gate 2 live X Layer Testnet (1952) end-to-end integration test.
 *
 * Reads DEPLOYER_PRIVATE_KEY, XLAYER_TESTNET_RPC, and NEXT_PUBLIC_FACTORY_TESTNET from ../.env.
 * Never logs or persists any private key, PQ seed, or secret key; zeroes all PQ secret buffers in finally.
 *
 * Executes real confirmed transactions on X Layer Testnet (1952):
 *   1. createVault
 *   2. Deposit 0.005 OKB (receive())
 *   3. spendRoutine (0.0005 OKB, under 0.001 OKB limit)
 *   4. triggerQuantumFreeze (owner fast-freeze; confirms routine eth_call reverts)
 *   5. spendWithMLDSA (0.002 OKB, above limit while frozen, real ML-DSA-65 sig)
 *   6. recoverWithSLHDSA (real SLH-DSA-SHA2-128s sig rotating mlDsaPkHash + unfreezing)
 *   7. emergencyWithdrawWithSLHDSA (real SLH-DSA-SHA2-128s sig rescuing remaining 0.0025 OKB)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { setDefaultResultOrder } from 'node:dns';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  encodeAbiParameters,
  formatEther,
  http,
  keccak256,
  parseAbi,
  parseEther,
  toHex,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { mlDsaKeys, mlDsaSign, slhDsaKeys, slhDsaSign } from './pqc-sign.ts';

setDefaultResultOrder('ipv4first');

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const EXPLORER_TX = 'https://www.oklink.com/xlayer-test/tx/';

function loadEnv(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const k = line.slice(0, eq).trim();
    const v = line.slice(eq + 1).trim();
    out[k] = v;
  }
  return out;
}

const FACTORY_ABI = parseAbi([
  'function createVault(address ecdsaOwner, bytes32 mlDsaPkHash, bytes32 slhDsaPk, uint256 ecdsaLimit, string label) returns (address vault)',
  'function isAegisVault(address vault) view returns (bool)',
  'function totalVaults() view returns (uint256)',
  'event VaultCreated(address indexed vault, address indexed ecdsaOwner, bytes32 mlDsaPkHash, bytes32 slhDsaPk, uint256 ecdsaLimit, string label)',
]);

const VAULT_ABI = parseAbi([
  'function ecdsaOwner() view returns (address)',
  'function mlDsaPkHash() view returns (bytes32)',
  'function slhDsaPk() view returns (bytes32)',
  'function ecdsaLimit() view returns (uint256)',
  'function nonce() view returns (uint256)',
  'function ecdsaFrozen() view returns (bool)',
  'function pqTxCount() view returns (uint256)',
  'function label() view returns (string)',
  'function spendRoutine(address payable to, uint256 amount)',
  'function spendWithMLDSA(address token, address payable to, uint256 amount, uint256 deadline, bytes mlDsaPk, bytes mlDsaSig)',
  'function triggerQuantumFreeze(uint256 deadline, bytes mlDsaPk, bytes mlDsaSig)',
  'function recoverWithSLHDSA(address newEcdsaOwner, bytes32 newMlDsaPkHash, uint256 deadline, bytes slhDsaSig)',
  'function emergencyWithdrawWithSLHDSA(address token, address payable to, uint256 amount, uint256 deadline, bytes slhDsaSig)',
]);

type TxRecord = { step: string; hash: Hex; gasUsed: string; blockNumber: string; oklink: string; detail: string };

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`);
}

async function waitFor<T>(fn: () => Promise<T>, pred: (v: T) => boolean, label: string): Promise<T> {
  let last: T | undefined;
  for (let i = 0; i < 12; i++) {
    last = await fn();
    if (pred(last)) return last;
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`ASSERTION FAILED (timed out waiting for RPC sync): ${label} (last=${String(last)})`);
}

async function main(): Promise<void> {
  const env = loadEnv(join(ROOT, '.env'));
  const pk = env.DEPLOYER_PRIVATE_KEY as Hex | undefined;
  const rpcUrl = env.XLAYER_TESTNET_RPC || 'https://testrpc.xlayer.tech/terigon';
  const factoryAddress = env.NEXT_PUBLIC_FACTORY_TESTNET as Address | undefined;

  if (!pk || !/^0x[0-9a-fA-F]{64}$/.test(pk)) {
    throw new Error('Missing or malformed DEPLOYER_PRIVATE_KEY in .env');
  }
  if (!factoryAddress || !/^0x[0-9a-fA-F]{40}$/.test(factoryAddress)) {
    throw new Error('Missing or malformed NEXT_PUBLIC_FACTORY_TESTNET in .env');
  }

  const xlayerTestnet = defineChain({
    id: 1952,
    name: 'X Layer Testnet',
    nativeCurrency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl] } },
    blockExplorers: { default: { name: 'OKLink', url: 'https://www.oklink.com/xlayer-test' } },
  });

  const account = privateKeyToAccount(pk);
  const transport = http(rpcUrl, { timeout: 30_000, retryCount: 3 });
  const publicClient = createPublicClient({ chain: xlayerTestnet, transport });
  const walletClient = createWalletClient({ account, chain: xlayerTestnet, transport });

  const chainId = await publicClient.getChainId();
  assert(chainId === 1952, `Expected chainId 1952, got ${chainId}`);

  console.log('AEGIS Gate 2 — Live X Layer Testnet (1952) Integration Suite');
  console.log(`Factory  : ${factoryAddress}`);
  console.log(`Deployer : ${account.address}`);
  console.log(`Balance  : ${formatEther(await publicClient.getBalance({ address: account.address }))} OKB\n`);

  // Ephemeral real PQ keys (zeroed in finally)
  const mlSeed1 = new Uint8Array(randomBytes(32));
  const mlSeed2 = new Uint8Array(randomBytes(32));
  const slhSeed = new Uint8Array(randomBytes(48));

  const ml1 = mlDsaKeys(mlSeed1);
  const ml2 = mlDsaKeys(mlSeed2);
  const slh = slhDsaKeys(slhSeed);

  const records: TxRecord[] = [];
  const wait = async (step: string, hash: Hex, detail: string) => {
    const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 });
    assert(receipt.status === 'success', `${step} reverted (${hash})`);
    const rec: TxRecord = {
      step,
      hash,
      gasUsed: receipt.gasUsed.toString(),
      blockNumber: receipt.blockNumber.toString(),
      oklink: `${EXPLORER_TX}${hash}`,
      detail,
    };
    records.push(rec);
    console.log(`  ✅ ${step}`);
    console.log(`     tx   : ${hash}`);
    console.log(`     gas  : ${rec.gasUsed} (block ${rec.blockNumber})`);
    console.log(`     link : ${rec.oklink}`);
    return receipt;
  };

  try {
    const mlPk1Hex = toHex(ml1.publicKey);
    const mlPkHash1 = keccak256(ml1.publicKey);
    const mlPkHash2 = keccak256(ml2.publicKey);
    const slhPkHex = toHex(slh.publicKey) as Hex;

    const ecdsaLimit = parseEther('0.001');
    const depositAmt = parseEther('0.005');
    const routineAmt = parseEther('0.0005');
    const mlSpendAmt = parseEther('0.002');
    const expectedRemaining = depositAmt - routineAmt - mlSpendAmt; // 0.0025 OKB

    // 1. createVault
    const createHash = await walletClient.writeContract({
      address: factoryAddress,
      abi: FACTORY_ABI,
      functionName: 'createVault',
      args: [account.address, mlPkHash1, slhPkHex, ecdsaLimit, 'AEGIS Gate 2 Testnet Vault'],
    });
    const createReceipt = await wait('createVault', createHash, `limit=${formatEther(ecdsaLimit)} OKB`);
    const vaultsCount = await publicClient.readContract({
      address: factoryAddress,
      abi: FACTORY_ABI,
      functionName: 'totalVaults',
    });
    const log = createReceipt.logs.find((l) => l.address.toLowerCase() === factoryAddress.toLowerCase());
    assert(!!log && !!log.topics[1], 'VaultCreated log not found');
    const vaultAddress = `0x${log!.topics[1]!.slice(26)}` as Address;
    const authentic = await waitFor(
      () =>
        publicClient.readContract({
          address: factoryAddress,
          abi: FACTORY_ABI,
          functionName: 'isAegisVault',
          args: [vaultAddress],
        }),
      (v) => v === true,
      'isAegisVault must be true',
    );
    assert(authentic === true, 'isAegisVault must be true');
    console.log(`     vault: ${vaultAddress} (totalVaults=${vaultsCount})\n`);

    // 2. Deposit 0.005 OKB
    const depositHash = await walletClient.sendTransaction({
      to: vaultAddress,
      value: depositAmt,
    });
    await wait('deposit', depositHash, `${formatEther(depositAmt)} OKB via receive()`);
    await waitFor(
      () => publicClient.getBalance({ address: vaultAddress }),
      (b) => b === depositAmt,
      'vault balance mismatch after deposit',
    );
    console.log('');

    // 3. Routine spend (0.0005 OKB < 0.001 OKB)
    const routineHash = await walletClient.writeContract({
      address: vaultAddress,
      abi: VAULT_ABI,
      functionName: 'spendRoutine',
      args: [account.address, routineAmt],
    });
    await wait('spendRoutine', routineHash, `${formatEther(routineAmt)} OKB to deployer`);
    console.log('');

    // 4. Quantum Freeze (owner fast-freeze)
    const freezeHash = await walletClient.writeContract({
      address: vaultAddress,
      abi: VAULT_ABI,
      functionName: 'triggerQuantumFreeze',
      args: [0n, '0x', '0x'],
    });
    const freezeReceipt = await wait('triggerQuantumFreeze', freezeHash, 'owner fast-freeze');
    await waitFor(
      () => publicClient.readContract({ address: vaultAddress, abi: VAULT_ABI, functionName: 'ecdsaFrozen' }),
      (v) => v === true,
      'ecdsaFrozen must be true',
    );
    // Verify routine spend now reverts via read-only eth_call pinned to mined block
    let routineReverted = false;
    try {
      await publicClient.simulateContract({
        account,
        address: vaultAddress,
        abi: VAULT_ABI,
        functionName: 'spendRoutine',
        args: [account.address, routineAmt],
        blockNumber: freezeReceipt.blockNumber,
      });
    } catch {
      routineReverted = true;
    }
    assert(routineReverted, 'spendRoutine must revert when frozen');
    console.log('     verified: spendRoutine simulation reverts with VaultFrozen\n');

    // 5. spendWithMLDSA (0.002 OKB > 0.001 OKB limit while frozen)
    const latestBlock = await publicClient.getBlock();
    const deadline = latestBlock.timestamp + 3600n;
    const spendNonce = await publicClient.readContract({
      address: vaultAddress,
      abi: VAULT_ABI,
      functionName: 'nonce',
      blockNumber: freezeReceipt.blockNumber,
    });
    const spendDigest = keccak256(
      encodeAbiParameters(
        [
          { type: 'uint256' },
          { type: 'address' },
          { type: 'uint256' },
          { type: 'string' },
          { type: 'address' },
          { type: 'address' },
          { type: 'uint256' },
          { type: 'uint256' },
        ],
        [1952n, vaultAddress, spendNonce, 'AEGIS_SPEND', zeroAddress, account.address, mlSpendAmt, deadline],
      ),
    );
    const spendSig = mlDsaSign(ml1.secretKey, Buffer.from(spendDigest.slice(2), 'hex'));
    const mlSpendHash = await walletClient.writeContract({
      address: vaultAddress,
      abi: VAULT_ABI,
      functionName: 'spendWithMLDSA',
      args: [zeroAddress, account.address, mlSpendAmt, deadline, mlPk1Hex, toHex(spendSig)],
    });
    const mlSpendReceipt = await wait(
      'spendWithMLDSA',
      mlSpendHash,
      `${formatEther(mlSpendAmt)} OKB (real ML-DSA-65 sig)`,
    );
    await waitFor(
      () => publicClient.readContract({ address: vaultAddress, abi: VAULT_ABI, functionName: 'nonce' }),
      (v) => v === 1n,
      'nonce must be 1',
    );
    await waitFor(
      () => publicClient.readContract({ address: vaultAddress, abi: VAULT_ABI, functionName: 'pqTxCount' }),
      (v) => v === 1n,
      'pqTxCount must be 1',
    );
    console.log('');

    // 6. recoverWithSLHDSA (rotate mlDsaPkHash to mlPkHash2 + unfreeze)
    const recNonce = await publicClient.readContract({
      address: vaultAddress,
      abi: VAULT_ABI,
      functionName: 'nonce',
      blockNumber: mlSpendReceipt.blockNumber,
    });
    const recDigest = keccak256(
      encodeAbiParameters(
        [
          { type: 'uint256' },
          { type: 'address' },
          { type: 'uint256' },
          { type: 'string' },
          { type: 'address' },
          { type: 'bytes32' },
          { type: 'uint256' },
        ],
        [1952n, vaultAddress, recNonce, 'AEGIS_RECOVER', account.address, mlPkHash2, deadline],
      ),
    );
    const recSig = slhDsaSign(slh.secretKey, Buffer.from(recDigest.slice(2), 'hex'));
    const recHash = await walletClient.writeContract({
      address: vaultAddress,
      abi: VAULT_ABI,
      functionName: 'recoverWithSLHDSA',
      args: [account.address, mlPkHash2, deadline, toHex(recSig)],
    });
    const recReceipt = await wait(
      'recoverWithSLHDSA',
      recHash,
      'rotate mlDsaPkHash + unfreeze (real SLH-DSA-SHA2-128s sig)',
    );
    await waitFor(
      () => publicClient.readContract({ address: vaultAddress, abi: VAULT_ABI, functionName: 'ecdsaFrozen' }),
      (v) => v === false,
      'vault must be unfrozen after recovery',
    );
    await waitFor(
      () => publicClient.readContract({ address: vaultAddress, abi: VAULT_ABI, functionName: 'mlDsaPkHash' }),
      (v) => v.toLowerCase() === mlPkHash2.toLowerCase(),
      'mlDsaPkHash must equal mlPkHash2',
    );
    await waitFor(
      () => publicClient.readContract({ address: vaultAddress, abi: VAULT_ABI, functionName: 'nonce' }),
      (v) => v === 2n,
      'nonce must be 2',
    );
    await waitFor(
      () => publicClient.readContract({ address: vaultAddress, abi: VAULT_ABI, functionName: 'pqTxCount' }),
      (v) => v === 2n,
      'pqTxCount must be 2',
    );
    console.log('');

    // 7. emergencyWithdrawWithSLHDSA (rescue remaining 0.0025 OKB)
    const emNonce = await publicClient.readContract({
      address: vaultAddress,
      abi: VAULT_ABI,
      functionName: 'nonce',
      blockNumber: recReceipt.blockNumber,
    });
    const emDigest = keccak256(
      encodeAbiParameters(
        [
          { type: 'uint256' },
          { type: 'address' },
          { type: 'uint256' },
          { type: 'string' },
          { type: 'address' },
          { type: 'address' },
          { type: 'uint256' },
          { type: 'uint256' },
        ],
        [
          1952n,
          vaultAddress,
          emNonce,
          'AEGIS_EMERGENCY_WITHDRAW',
          zeroAddress,
          account.address,
          expectedRemaining,
          deadline,
        ],
      ),
    );
    const emSig = slhDsaSign(slh.secretKey, Buffer.from(emDigest.slice(2), 'hex'));
    const emHash = await walletClient.writeContract({
      address: vaultAddress,
      abi: VAULT_ABI,
      functionName: 'emergencyWithdrawWithSLHDSA',
      args: [zeroAddress, account.address, expectedRemaining, deadline, toHex(emSig)],
    });
    await wait(
      'emergencyWithdrawWithSLHDSA',
      emHash,
      `${formatEther(expectedRemaining)} OKB rescued (real SLH-DSA-SHA2-128s sig)`,
    );
    await waitFor(
      () => publicClient.getBalance({ address: vaultAddress }),
      (b) => b === 0n,
      'vault balance must be 0 after emergency withdraw',
    );
    await waitFor(
      () => publicClient.readContract({ address: vaultAddress, abi: VAULT_ABI, functionName: 'nonce' }),
      (v) => v === 3n,
      'nonce must be 3',
    );
    await waitFor(
      () => publicClient.readContract({ address: vaultAddress, abi: VAULT_ABI, functionName: 'pqTxCount' }),
      (v) => v === 3n,
      'pqTxCount must be 3',
    );

    const summary = {
      network: 'X Layer Testnet',
      chainId: 1952,
      rpc: rpcUrl,
      timestamp: new Date().toISOString(),
      deployer: account.address,
      factoryAddress,
      vaultAddress,
      mlDsaPkHashInitial: mlPkHash1,
      mlDsaPkHashRotated: mlPkHash2,
      slhDsaPk: slhPkHex,
      ecdsaLimitWei: ecdsaLimit.toString(),
      finalNonce: '3',
      finalPqTxCount: '3',
      finalVaultBalanceWei: '0',
      transactions: records,
    };

    const outPath = join(dirname(fileURLToPath(import.meta.url)), 'testnet-e2e-result.json');
    writeFileSync(outPath, JSON.stringify(summary, null, 2) + '\n');
    console.log(`\n✅ All 7 live X Layer Testnet transactions confirmed and verified!`);
    console.log(`Summary written to ${outPath}`);
  } finally {
    // Strict memory hygiene: zero all PQ secret material
    mlSeed1.fill(0);
    mlSeed2.fill(0);
    slhSeed.fill(0);
    ml1.secretKey.fill(0);
    ml2.secretKey.fill(0);
    slh.secretKey.fill(0);
  }
}

main().catch((err) => {
  console.error('❌ E2E FAILED:', err);
  process.exit(1);
});
