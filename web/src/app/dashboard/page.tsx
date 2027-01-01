'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import QRCode from 'qrcode';
import {
  formatEther,
  formatUnits,
  isAddress,
  parseEther,
  parseUnits,
  zeroAddress,
  type Address,
  type Hex,
} from 'viem';
import { useAccount, useSwitchChain, useWalletClient } from 'wagmi';
import {
  Shield,
  Snowflake,
  Send,
  ArrowDownToLine,
  Copy,
  Check,
  ExternalLink,
  Plus,
  RefreshCw,
  AlertCircle,
  AlertTriangle,
  KeyRound,
  LifeBuoy,
  Sliders,
  Lock,
  CheckCircle2,
  X,
  Upload,
} from 'lucide-react';
import { useNetwork } from '@/components/Providers';
import { KeystoreSignerBox } from '@/components/KeystoreSignerBox';
import {
  COMMON_TOKENS,
  FACTORY_ADDRESSES,
  explorerAddressUrl,
  explorerTxUrl,
  getPublicClient,
  shortenHex,
  type KnownToken,
} from '@/lib/chains';
import {
  ERC20_ABI,
  HYBRID_PQ_VAULT_ABI,
  PQ_VAULT_FACTORY_ABI,
  buildEmergencyWithdrawDigest,
  buildFreezeDigest,
  buildLimitDigest,
  buildRecoverDigest,
  buildSpendDigest,
  decodeVaultError,
} from '@/lib/contracts';
import {
  decode36WordsToSLHDSASeed,
  decryptKeystore,
  parseKeystoreJson,
  validate36WordParts,
  type AegisKeystoreV1,
} from '@/lib/keystore';
import { deriveSLHDSAPublicKey, signWithMLDSASeed, signWithSLHDSASeed, zeroBytes } from '@/lib/pqc';

interface VaultSnapshot {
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

interface TokenBalanceRow extends KnownToken {
  balance: bigint;
  ecdsaLimit: bigint;
}

function DashboardInner() {
  const searchParams = useSearchParams();
  const initialVaultParam = searchParams.get('vault') || '';

  const { chainId } = useNetwork();
  const { address, isConnected, chainId: walletChainId } = useAccount();
  const { data: walletClient } = useWalletClient();
  const { switchChain } = useSwitchChain();

  const factoryAddress = FACTORY_ADDRESSES[chainId];

  // Vault selection
  const [ownedVaults, setOwnedVaults] = useState<Address[]>([]);
  const [vaultInput, setVaultInput] = useState(initialVaultParam);
  const [activeVault, setActiveVault] = useState<Address | null>(
    isAddress(initialVaultParam) ? (initialVaultParam as Address) : null,
  );
  const [snapshot, setSnapshot] = useState<VaultSnapshot | null>(null);
  const [loadingVault, setLoadingVault] = useState(false);
  const [vaultError, setVaultError] = useState<string | null>(null);

  // Tokens
  const [customTokens, setCustomTokens] = useState<KnownToken[]>([]);
  const [tokenBalances, setTokenBalances] = useState<TokenBalanceRow[]>([]);
  const [customTokenInput, setCustomTokenInput] = useState('');
  const [customTokenError, setCustomTokenError] = useState<string | null>(null);

  // Deposit + QR
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copiedAddr, setCopiedAddr] = useState(false);
  const [depositAmt, setDepositAmt] = useState('0.01');
  const [depositBusy, setDepositBusy] = useState(false);

  // Global status toast
  const [actionStatus, setActionStatus] = useState<{ kind: 'ok' | 'err'; msg: string; tx?: Hex } | null>(null);

  // Send panel
  const [sendAsset, setSendAsset] = useState<'OKB' | Address>('OKB');
  const [sendTo, setSendTo] = useState('');
  const [sendAmount, setSendAmount] = useState('');
  const [sendKeystore, setSendKeystore] = useState<AegisKeystoreV1 | null>(null);
  const [sendPassphrase, setSendPassphrase] = useState('');
  const [sendBusy, setSendBusy] = useState(false);

  // Limit update panel
  const [showLimits, setShowLimits] = useState(false);
  const [newOkbLimitInput, setNewOkbLimitInput] = useState('');
  const [limitTokenAddr, setLimitTokenAddr] = useState('');
  const [limitTokenAmt, setLimitTokenAmt] = useState('0');
  const [limitKeystore, setLimitKeystore] = useState<AegisKeystoreV1 | null>(null);
  const [limitPassphrase, setLimitPassphrase] = useState('');
  const [limitBusy, setLimitBusy] = useState(false);

  // Freeze panel
  const [freezeKeystore, setFreezeKeystore] = useState<AegisKeystoreV1 | null>(null);
  const [freezePassphrase, setFreezePassphrase] = useState('');
  const [freezeBusy, setFreezeBusy] = useState(false);

  // SLH-DSA Cold Recovery & Emergency Rescue Modal
  const [showRecoveryModal, setShowRecoveryModal] = useState(false);
  const [recoveryMode, setRecoveryMode] = useState<'recover' | 'emergency'>('recover');
  const [slhSource, setSlhSource] = useState<'words' | 'file'>('words');
  const [partAInput, setPartAInput] = useState('');
  const [partBInput, setPartBInput] = useState('');
  const [slhKeystore, setSlhKeystore] = useState<AegisKeystoreV1 | null>(null);
  const [slhFileName, setSlhFileName] = useState<string | null>(null);
  const [slhPassphrase, setSlhPassphrase] = useState('');
  const [newOwnerInput, setNewOwnerInput] = useState('');
  const [newMlPkHashInput, setNewMlPkHashInput] = useState('');
  const [rescueAsset, setRescueAsset] = useState<'OKB' | Address>('OKB');
  const [rescueTo, setRescueTo] = useState('');
  const [rescueAmount, setRescueAmount] = useState('');
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);

  const isOwner = !!snapshot && !!address && snapshot.ecdsaOwner.toLowerCase() === address.toLowerCase();
  const wrongNetwork = isConnected && walletChainId !== chainId;

  // Fetch owned vaults from factory
  useEffect(() => {
    if (!address || !factoryAddress) {
      setOwnedVaults([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const client = getPublicClient(chainId);
        const list = (await client.readContract({
          address: factoryAddress,
          abi: PQ_VAULT_FACTORY_ABI,
          functionName: 'getVaultsByOwner',
          args: [address],
        })) as Address[];
        if (!cancelled) {
          setOwnedVaults(list);
          if (!activeVault && list.length > 0 && !isAddress(initialVaultParam)) {
            setActiveVault(list[list.length - 1]);
            setVaultInput(list[list.length - 1]);
          }
        }
      } catch {
        if (!cancelled) setOwnedVaults([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [address, factoryAddress, chainId, activeVault, initialVaultParam]);

  // Load vault state + token balances
  const refreshVault = useCallback(async () => {
    if (!activeVault) {
      setSnapshot(null);
      return;
    }
    setLoadingVault(true);
    setVaultError(null);
    try {
      const client = getPublicClient(chainId);
      const [
        isAuthentic,
        label,
        ecdsaOwner,
        mlDsaPkHash,
        slhDsaPk,
        ecdsaLimit,
        nonce,
        ecdsaFrozen,
        pqTxCount,
        okbBalance,
      ] = await Promise.all([
        factoryAddress
          ? client.readContract({
              address: factoryAddress,
              abi: PQ_VAULT_FACTORY_ABI,
              functionName: 'isAegisVault',
              args: [activeVault],
            })
          : Promise.resolve(false),
        client.readContract({ address: activeVault, abi: HYBRID_PQ_VAULT_ABI, functionName: 'label' }),
        client.readContract({ address: activeVault, abi: HYBRID_PQ_VAULT_ABI, functionName: 'ecdsaOwner' }),
        client.readContract({ address: activeVault, abi: HYBRID_PQ_VAULT_ABI, functionName: 'mlDsaPkHash' }),
        client.readContract({ address: activeVault, abi: HYBRID_PQ_VAULT_ABI, functionName: 'slhDsaPk' }),
        client.readContract({ address: activeVault, abi: HYBRID_PQ_VAULT_ABI, functionName: 'ecdsaLimit' }),
        client.readContract({ address: activeVault, abi: HYBRID_PQ_VAULT_ABI, functionName: 'nonce' }),
        client.readContract({ address: activeVault, abi: HYBRID_PQ_VAULT_ABI, functionName: 'ecdsaFrozen' }),
        client.readContract({ address: activeVault, abi: HYBRID_PQ_VAULT_ABI, functionName: 'pqTxCount' }),
        client.getBalance({ address: activeVault }),
      ]);

      setSnapshot({
        isAuthentic: Boolean(isAuthentic),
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
      const rows = await Promise.all(
        tracked.map(async (t) => {
          try {
            const [balance, ecdsaLim] = await Promise.all([
              client.readContract({ address: t.address, abi: ERC20_ABI, functionName: 'balanceOf', args: [activeVault] }),
              client.readContract({
                address: activeVault,
                abi: HYBRID_PQ_VAULT_ABI,
                functionName: 'erc20EcdsaLimit',
                args: [t.address],
              }),
            ]);
            return { ...t, balance: balance as bigint, ecdsaLimit: ecdsaLim as bigint };
          } catch {
            return { ...t, balance: 0n, ecdsaLimit: 0n };
          }
        }),
      );
      setTokenBalances(rows);
    } catch (err) {
      setSnapshot(null);
      setVaultError(decodeVaultError(err));
    } finally {
      setLoadingVault(false);
    }
  }, [activeVault, chainId, factoryAddress, customTokens]);

  useEffect(() => {
    refreshVault();
  }, [refreshVault]);

  // Generate local QR code for deposit address
  useEffect(() => {
    if (!activeVault) {
      setQrDataUrl('');
      return;
    }
    QRCode.toDataURL(activeVault, {
      margin: 1,
      width: 140,
      color: { dark: '#e6ecf5', light: '#070a0f' },
    })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''));
  }, [activeVault]);

  const handleLoadVault = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = vaultInput.trim();
    if (!isAddress(trimmed)) {
      setVaultError('Enter a valid 0x vault address.');
      return;
    }
    setVaultError(null);
    setActiveVault(trimmed as Address);
  };

  const handleAddCustomToken = async (e: React.FormEvent) => {
    e.preventDefault();
    setCustomTokenError(null);
    const trimmed = customTokenInput.trim();
    if (!isAddress(trimmed)) {
      setCustomTokenError('Enter a valid ERC-20 contract address.');
      return;
    }
    const existing = [...COMMON_TOKENS[chainId], ...customTokens].some(
      (t) => t.address.toLowerCase() === trimmed.toLowerCase(),
    );
    if (existing) {
      setCustomTokenError('Token is already tracked.');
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
        {
          address: trimmed as Address,
          symbol: String(symbol),
          name: String(name),
          decimals: Number(decimals),
        },
      ]);
      setCustomTokenInput('');
    } catch {
      setCustomTokenError('Could not read ERC-20 metadata at that address on this network.');
    }
  };

  const selectedTokenRow = useMemo(() => {
    if (sendAsset === 'OKB') return null;
    return tokenBalances.find((t) => t.address.toLowerCase() === sendAsset.toLowerCase()) ?? null;
  }, [sendAsset, tokenBalances]);

  const sendAmountWei = useMemo(() => {
    if (!sendAmount.trim()) return null;
    try {
      const decimals = sendAsset === 'OKB' ? 18 : (selectedTokenRow?.decimals ?? 18);
      const v = parseUnits(sendAmount.trim(), decimals);
      return v > 0n ? v : null;
    } catch {
      return null;
    }
  }, [sendAmount, sendAsset, selectedTokenRow]);

  // Automatic tier detection: Routine ECDSA vs ML-DSA-65 Hybrid/Escape Mode
  const sendRequiresMLDSA = useMemo(() => {
    if (!snapshot) return true;
    if (snapshot.ecdsaFrozen || !isOwner) return true;
    if (sendAmountWei === null) return false;
    if (sendAsset === 'OKB') return sendAmountWei > snapshot.ecdsaLimit;
    return sendAmountWei > (selectedTokenRow?.ecdsaLimit ?? 0n);
  }, [snapshot, isOwner, sendAsset, sendAmountWei, selectedTokenRow]);

  const wordValidation = useMemo(
    () => (partAInput || partBInput ? validate36WordParts(partAInput, partBInput) : null),
    [partAInput, partBInput],
  );

  const requireWallet = (): boolean => {
    if (!isConnected || !address || !walletClient) {
      setActionStatus({ kind: 'err', msg: 'Connect your wallet first.' });
      return false;
    }
    if (wrongNetwork) {
      setActionStatus({ kind: 'err', msg: `Switch your wallet network to X Layer (${chainId}).` });
      return false;
    }
    return true;
  };

  const handleDepositOkb = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeVault || !requireWallet() || !walletClient || !address) return;
    setActionStatus(null);
    setDepositBusy(true);
    try {
      const value = parseEther(depositAmt.trim());
      if (value <= 0n) throw new Error('Deposit amount must be greater than zero.');
      const client = getPublicClient(chainId);
      const hash = await walletClient.sendTransaction({ to: activeVault, value });
      const receipt = await client.waitForTransactionReceipt({ hash, timeout: 120_000 });
      if (receipt.status !== 'success') throw new Error('Deposit transaction reverted.');
      setActionStatus({ kind: 'ok', msg: `Deposited ${depositAmt} OKB into vault.`, tx: hash });
      await refreshVault();
    } catch (err) {
      setActionStatus({ kind: 'err', msg: decodeVaultError(err) });
    } finally {
      setDepositBusy(false);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeVault || !snapshot || !requireWallet() || !walletClient || !address) return;
    setActionStatus(null);
    if (!isAddress(sendTo.trim())) {
      setActionStatus({ kind: 'err', msg: 'Enter a valid recipient 0x address.' });
      return;
    }
    if (sendAmountWei === null) {
      setActionStatus({ kind: 'err', msg: 'Enter a valid positive amount.' });
      return;
    }

    setSendBusy(true);
    const client = getPublicClient(chainId);
    let seed: Uint8Array | null = null;
    try {
      const to = sendTo.trim() as Address;
      let txHash: Hex;

      if (!sendRequiresMLDSA) {
        if (sendAsset === 'OKB') {
          const { request } = await client.simulateContract({
            account: address,
            address: activeVault,
            abi: HYBRID_PQ_VAULT_ABI,
            functionName: 'spendRoutine',
            args: [to, sendAmountWei],
          });
          txHash = await walletClient.writeContract(request);
        } else {
          const { request } = await client.simulateContract({
            account: address,
            address: activeVault,
            abi: HYBRID_PQ_VAULT_ABI,
            functionName: 'spendERC20Routine',
            args: [sendAsset, to, sendAmountWei],
          });
          txHash = await walletClient.writeContract(request);
        }
      } else {
        if (!sendKeystore) throw new Error('Upload your ML-DSA-65 keystore to authorize this transfer.');
        if (sendKeystore.publicKeyHash.toLowerCase() !== snapshot.mlDsaPkHash.toLowerCase()) {
          throw new Error('Keystore publicKeyHash does not match this vault’s mlDsaPkHash.');
        }
        seed = await decryptKeystore(sendKeystore, sendPassphrase);
        const latestBlock = await client.getBlock();
        const deadline = latestBlock.timestamp + 3600n;
        const currentNonce = (await client.readContract({
          address: activeVault,
          abi: HYBRID_PQ_VAULT_ABI,
          functionName: 'nonce',
        })) as bigint;
        const tokenAddr = sendAsset === 'OKB' ? zeroAddress : sendAsset;
        const digest = buildSpendDigest({
          chainId: BigInt(chainId),
          vault: activeVault,
          nonce: currentNonce,
          token: tokenAddr,
          to,
          amount: sendAmountWei,
          deadline,
        });
        const signed = signWithMLDSASeed(seed, digest);
        seed = null; // already zeroed in finally inside signWithMLDSASeed

        // Mandatory pre-flight simulation against live X Layer RPC before wallet popup
        const { request } = await client.simulateContract({
          account: address,
          address: activeVault,
          abi: HYBRID_PQ_VAULT_ABI,
          functionName: 'spendWithMLDSA',
          args: [tokenAddr, to, sendAmountWei, deadline, signed.publicKeyHex, signed.signatureHex],
        });
        txHash = await walletClient.writeContract(request);
        setSendPassphrase('');
      }

      const receipt = await client.waitForTransactionReceipt({ hash: txHash, timeout: 120_000 });
      if (receipt.status !== 'success') throw new Error('Transfer transaction reverted onchain.');
      setActionStatus({
        kind: 'ok',
        msg: sendRequiresMLDSA ? 'ML-DSA-65 transfer confirmed on X Layer.' : 'Routine ECDSA transfer confirmed.',
        tx: txHash,
      });
      setSendAmount('');
      await refreshVault();
    } catch (err) {
      setActionStatus({ kind: 'err', msg: decodeVaultError(err) });
    } finally {
      zeroBytes(seed);
      setSendBusy(false);
    }
  };

  const handleUpdateLimits = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeVault || !snapshot || !requireWallet() || !walletClient || !address) return;
    setActionStatus(null);
    if (!limitKeystore) {
      setActionStatus({ kind: 'err', msg: 'Upload your ML-DSA-65 keystore first.' });
      return;
    }
    setLimitBusy(true);
    let seed: Uint8Array | null = null;
    try {
      const client = getPublicClient(chainId);
      const newOkbWei = parseEther(newOkbLimitInput.trim() || formatEther(snapshot.ecdsaLimit));
      const tokenAddr = limitTokenAddr.trim() ? (limitTokenAddr.trim() as Address) : zeroAddress;
      if (tokenAddr !== zeroAddress && !isAddress(tokenAddr)) {
        throw new Error('Invalid ERC-20 token address.');
      }
      let newTokenWei = 0n;
      if (tokenAddr !== zeroAddress) {
        const decimals = (await client.readContract({
          address: tokenAddr,
          abi: ERC20_ABI,
          functionName: 'decimals',
        })) as number;
        newTokenWei = parseUnits(limitTokenAmt.trim() || '0', Number(decimals));
      }

      seed = await decryptKeystore(limitKeystore, limitPassphrase);
      const latestBlock = await client.getBlock();
      const deadline = latestBlock.timestamp + 3600n;
      const currentNonce = (await client.readContract({
        address: activeVault,
        abi: HYBRID_PQ_VAULT_ABI,
        functionName: 'nonce',
      })) as bigint;
      const digest = buildLimitDigest({
        chainId: BigInt(chainId),
        vault: activeVault,
        nonce: currentNonce,
        newOkbLimit: newOkbWei,
        token: tokenAddr,
        newTokenLimit: newTokenWei,
        deadline,
      });
      const signed = signWithMLDSASeed(seed, digest);
      seed = null;

      const { request } = await client.simulateContract({
        account: address,
        address: activeVault,
        abi: HYBRID_PQ_VAULT_ABI,
        functionName: 'updateLimitsWithMLDSA',
        args: [newOkbWei, tokenAddr, newTokenWei, deadline, signed.publicKeyHex, signed.signatureHex],
      });
      const txHash = await walletClient.writeContract(request);
      setLimitPassphrase('');
      const receipt = await client.waitForTransactionReceipt({ hash: txHash, timeout: 120_000 });
      if (receipt.status !== 'success') throw new Error('Limit update reverted.');
      setActionStatus({ kind: 'ok', msg: 'Routine limits updated via ML-DSA-65.', tx: txHash });
      setShowLimits(false);
      await refreshVault();
    } catch (err) {
      setActionStatus({ kind: 'err', msg: decodeVaultError(err) });
    } finally {
      zeroBytes(seed);
      setLimitBusy(false);
    }
  };

  const handleFreeze = async () => {
    if (!activeVault || !snapshot || !requireWallet() || !walletClient || !address) return;
    setActionStatus(null);
    setFreezeBusy(true);
    let seed: Uint8Array | null = null;
    try {
      const client = getPublicClient(chainId);
      let txHash: Hex;
      if (isOwner) {
        const { request } = await client.simulateContract({
          account: address,
          address: activeVault,
          abi: HYBRID_PQ_VAULT_ABI,
          functionName: 'triggerQuantumFreeze',
          args: [0n, '0x', '0x'],
        });
        txHash = await walletClient.writeContract(request);
      } else {
        if (!freezeKeystore) throw new Error('Non-owner relayer freeze requires your ML-DSA-65 keystore.');
        seed = await decryptKeystore(freezeKeystore, freezePassphrase);
        const latestBlock = await client.getBlock();
        const deadline = latestBlock.timestamp + 3600n;
        const currentNonce = (await client.readContract({
          address: activeVault,
          abi: HYBRID_PQ_VAULT_ABI,
          functionName: 'nonce',
        })) as bigint;
        const digest = buildFreezeDigest({
          chainId: BigInt(chainId),
          vault: activeVault,
          nonce: currentNonce,
          deadline,
        });
        const signed = signWithMLDSASeed(seed, digest);
        seed = null;

        const { request } = await client.simulateContract({
          account: address,
          address: activeVault,
          abi: HYBRID_PQ_VAULT_ABI,
          functionName: 'triggerQuantumFreeze',
          args: [deadline, signed.publicKeyHex, signed.signatureHex],
        });
        txHash = await walletClient.writeContract(request);
        setFreezePassphrase('');
      }
      const receipt = await client.waitForTransactionReceipt({ hash: txHash, timeout: 120_000 });
      if (receipt.status !== 'success') throw new Error('Quantum Freeze reverted.');
      setActionStatus({
        kind: 'ok',
        msg: 'QUANTUM FREEZE ACTIVATED — routine ECDSA spending is now locked.',
        tx: txHash,
      });
      await refreshVault();
    } catch (err) {
      setActionStatus({ kind: 'err', msg: decodeVaultError(err) });
    } finally {
      zeroBytes(seed);
      setFreezeBusy(false);
    }
  };

  const handleLoadSlhFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setRecoveryError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = parseKeystoreJson(await file.text(), 'SLH-DSA-SHA2-128s');
      if (snapshot && parsed.publicKeyHex.toLowerCase() !== snapshot.slhDsaPk.toLowerCase()) {
        setSlhKeystore(null);
        setSlhFileName(null);
        setRecoveryError(
          `SLH-DSA file mismatch! Keystore public key (${shortenHex(parsed.publicKeyHex)}) does not match this vault's onchain slhDsaPk (${shortenHex(snapshot.slhDsaPk)}).`,
        );
        return;
      }
      setSlhKeystore(parsed);
      setSlhFileName(file.name);
    } catch (err) {
      setSlhKeystore(null);
      setSlhFileName(null);
      setRecoveryError(err instanceof Error ? err.message : 'Invalid SLH-DSA recovery file.');
    }
  };

  const handleExecuteSLHDSA = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeVault || !snapshot || !requireWallet() || !walletClient || !address) return;
    setRecoveryError(null);
    setRecoveryBusy(true);
    let slhSeed: Uint8Array | null = null;
    try {
      if (slhSource === 'words') {
        slhSeed = decode36WordsToSLHDSASeed(partAInput, partBInput);
      } else {
        if (!slhKeystore) throw new Error('Upload aegis-slhdsa-recovery.json first.');
        slhSeed = await decryptKeystore(slhKeystore, slhPassphrase);
      }

      // Verify derived SLH-DSA public key matches vault.slhDsaPk BEFORE expensive signing
      const derivedPub = deriveSLHDSAPublicKey(slhSeed);
      if (derivedPub.publicKeyHex.toLowerCase() !== snapshot.slhDsaPk.toLowerCase()) {
        throw new Error(
          `Recovery key mismatch! Derived slhDsaPk (${shortenHex(derivedPub.publicKeyHex)}) does not match vault (${shortenHex(snapshot.slhDsaPk)}).`,
        );
      }

      const client = getPublicClient(chainId);
      const latestBlock = await client.getBlock();
      const deadline = latestBlock.timestamp + 3600n;
      const currentNonce = (await client.readContract({
        address: activeVault,
        abi: HYBRID_PQ_VAULT_ABI,
        functionName: 'nonce',
      })) as bigint;

      // Yield once so signing spinner updates before SLH-DSA-SHA2-128s signing
      await new Promise((r) => setTimeout(r, 30));

      let txHash: Hex;
      if (recoveryMode === 'recover') {
        if (!isAddress(newOwnerInput.trim())) throw new Error('Enter a valid new ECDSA owner address.');
        if (!/^0x[0-9a-fA-F]{64}$/.test(newMlPkHashInput.trim())) {
          throw new Error('Enter a valid 32-byte newMlDsaPkHash (0x followed by 64 hex chars).');
        }
        const nextOwner = newOwnerInput.trim() as Address;
        const nextHash = newMlPkHashInput.trim() as Hex;
        const digest = buildRecoverDigest({
          chainId: BigInt(chainId),
          vault: activeVault,
          nonce: currentNonce,
          newEcdsaOwner: nextOwner,
          newMlDsaPkHash: nextHash,
          deadline,
        });
        const signed = signWithSLHDSASeed(slhSeed, digest);
        slhSeed = null;

        const { request } = await client.simulateContract({
          account: address,
          address: activeVault,
          abi: HYBRID_PQ_VAULT_ABI,
          functionName: 'recoverWithSLHDSA',
          args: [nextOwner, nextHash, deadline, signed.signatureHex],
        });
        txHash = await walletClient.writeContract(request);
      } else {
        if (!isAddress(rescueTo.trim())) throw new Error('Enter a valid rescue destination address.');
        const tokenAddr = rescueAsset === 'OKB' ? zeroAddress : rescueAsset;
        const tokenRow =
          rescueAsset === 'OKB'
            ? null
            : tokenBalances.find((t) => t.address.toLowerCase() === rescueAsset.toLowerCase()) ?? null;
        const amountWei = parseUnits(rescueAmount.trim(), rescueAsset === 'OKB' ? 18 : (tokenRow?.decimals ?? 18));
        if (amountWei <= 0n) throw new Error('Rescue amount must be greater than zero.');

        const digest = buildEmergencyWithdrawDigest({
          chainId: BigInt(chainId),
          vault: activeVault,
          nonce: currentNonce,
          token: tokenAddr,
          to: rescueTo.trim() as Address,
          amount: amountWei,
          deadline,
        });
        const signed = signWithSLHDSASeed(slhSeed, digest);
        slhSeed = null;

        const { request } = await client.simulateContract({
          account: address,
          address: activeVault,
          abi: HYBRID_PQ_VAULT_ABI,
          functionName: 'emergencyWithdrawWithSLHDSA',
          args: [tokenAddr, rescueTo.trim() as Address, amountWei, deadline, signed.signatureHex],
        });
        txHash = await walletClient.writeContract(request);
      }

      // Wipe recovery phrases / passphrase from React state immediately
      setPartAInput('');
      setPartBInput('');
      setSlhPassphrase('');

      const receipt = await client.waitForTransactionReceipt({ hash: txHash, timeout: 120_000 });
      if (receipt.status !== 'success') throw new Error('SLH-DSA transaction reverted onchain.');
      setActionStatus({
        kind: 'ok',
        msg:
          recoveryMode === 'recover'
            ? 'Vault recovered: owner + mlDsaPkHash rotated and vault unfrozen.'
            : 'Emergency SLH-DSA withdrawal confirmed.',
        tx: txHash,
      });
      setShowRecoveryModal(false);
      await refreshVault();
    } catch (err) {
      setRecoveryError(decodeVaultError(err));
    } finally {
      zeroBytes(slhSeed);
      setRecoveryBusy(false);
    }
  };

  const handleCopyAddress = async () => {
    if (!activeVault) return;
    await navigator.clipboard.writeText(activeVault);
    setCopiedAddr(true);
    setTimeout(() => setCopiedAddr(false), 1800);
  };

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-8 space-y-6">
      {/* Top Bar: Vault Selector */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <div className="text-xs font-mono uppercase tracking-widest text-emerald-400">
            Vault Control Center · X Layer ({chainId})
          </div>
          <h1 className="text-2xl font-semibold text-white mt-0.5">
            {snapshot?.label || 'AEGIS Dashboard'}
          </h1>
        </div>

        <form onSubmit={handleLoadVault} className="flex flex-wrap items-center gap-2">
          {ownedVaults.length > 0 && (
            <select
              value={activeVault ?? ''}
              onChange={(e) => {
                const v = e.target.value as Address;
                setActiveVault(v);
                setVaultInput(v);
              }}
              className="rounded-lg border border-[#1c2536] bg-[#0c1119] px-3 py-2 font-mono text-xs text-white focus:outline-none focus:border-emerald-500/60"
            >
              {ownedVaults.map((v) => (
                <option key={v} value={v}>
                  Owned: {shortenHex(v, 6, 4)}
                </option>
              ))}
            </select>
          )}
          <input
            type="text"
            value={vaultInput}
            onChange={(e) => setVaultInput(e.target.value)}
            placeholder="Paste any vault 0x... (relayer/recovery)"
            className="w-72 rounded-lg border border-[#1c2536] bg-[#0c1119] px-3 py-2 font-mono text-xs text-white placeholder:text-[#475569] focus:outline-none focus:border-emerald-500/60"
          />
          <button
            type="submit"
            className="rounded-lg bg-[#162032] hover:bg-[#1e2c44] border border-[#243044] px-3.5 py-2 text-xs font-medium text-white"
          >
            Load
          </button>
          {activeVault && (
            <button
              type="button"
              onClick={refreshVault}
              title="Refresh onchain state"
              className="rounded-lg border border-[#1c2536] bg-[#0c1119] hover:border-[#334155] p-2 text-[#8a99b3] hover:text-white"
            >
              <RefreshCw className={`h-4 w-4 ${loadingVault ? 'animate-spin' : ''}`} />
            </button>
          )}
        </form>
      </div>

      {wrongNetwork && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-200">
          <span>Wallet is connected to chain {walletChainId}. Switch to X Layer ({chainId}) to sign transactions.</span>
          <button
            type="button"
            onClick={() => switchChain({ chainId })}
            className="shrink-0 rounded bg-amber-500 text-[#110a00] px-3 py-1.5 font-semibold"
          >
            Switch Network
          </button>
        </div>
      )}

      {actionStatus && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3.5 text-xs ${
            actionStatus.kind === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {actionStatus.kind === 'ok' ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertCircle className="h-4 w-4 text-rose-400 shrink-0" />
            )}
            <span className="break-words">{actionStatus.msg}</span>
          </div>
          {actionStatus.tx && (
            <a
              href={explorerTxUrl(chainId, actionStatus.tx)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-mono text-emerald-300 hover:underline"
            >
              OKLink Tx <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </div>
      )}

      {vaultError && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-300">
          {vaultError}
        </div>
      )}

      {!activeVault && !loadingVault && (
        <div className="rounded-xl border border-[#1c2536] bg-[#0c1119] p-10 text-center space-y-4">
          <Shield className="h-10 w-10 text-emerald-400 mx-auto opacity-80" />
          <h2 className="text-lg font-semibold text-white">No Vault Selected</h2>
          <p className="text-sm text-[#8a99b3] max-w-md mx-auto">
            Connect your wallet to load your AEGIS vaults, paste any vault address above (for relayer freeze or cold
            recovery), or deploy a new vault.
          </p>
          <Link
            href="/setup"
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#04110b] px-5 py-2.5 text-sm font-semibold"
          >
            Create Quantum Vault
          </Link>
        </div>
      )}

      {activeVault && snapshot && (
        <>
          {/* Status Banner */}
          <div className="rounded-xl border border-[#1c2536] bg-[#0c1119] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                {snapshot.ecdsaFrozen ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/15 px-3 py-1 text-xs font-mono font-semibold text-amber-300">
                    <Snowflake className="h-3.5 w-3.5" />
                    QUANTUM FROZEN (PQ-ONLY ESCAPE MODE)
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-xs font-mono font-semibold text-emerald-300">
                    <Shield className="h-3.5 w-3.5" />
                    AEGIS QUANTUM-LOCKED
                  </span>
                )}
                {!snapshot.isAuthentic && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[11px] font-mono text-rose-300">
                    <AlertTriangle className="h-3 w-3" /> Not in Factory Registry
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Link
                  href={`/vault/${activeVault}?chain=${chainId}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#243044] bg-[#111824] hover:border-emerald-500/40 px-3 py-1.5 text-emerald-300"
                >
                  Public Trust Page <ExternalLink className="h-3.5 w-3.5" />
                </Link>
                <a
                  href={explorerAddressUrl(chainId, activeVault)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#243044] bg-[#111824] px-3 py-1.5 text-[#cbd5e1] hover:text-white"
                >
                  OKLink <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
              <div className="rounded-lg border border-[#1c2536] bg-[#070a0f] p-3">
                <div className="text-[#8a99b3] text-[10px] font-mono uppercase">Vault Balance</div>
                <div className="text-lg font-mono font-semibold text-white mt-0.5">
                  {formatEther(snapshot.okbBalance)} <span className="text-xs text-[#8a99b3]">OKB</span>
                </div>
              </div>
              <div className="rounded-lg border border-[#1c2536] bg-[#070a0f] p-3">
                <div className="text-[#8a99b3] text-[10px] font-mono uppercase">ECDSA Per-Tx Cap</div>
                <div className="text-lg font-mono font-semibold text-amber-300 mt-0.5">
                  {formatEther(snapshot.ecdsaLimit)} <span className="text-xs text-[#8a99b3]">OKB</span>
                </div>
              </div>
              <div className="rounded-lg border border-[#1c2536] bg-[#070a0f] p-3">
                <div className="text-[#8a99b3] text-[10px] font-mono uppercase">Verified PQ Txs</div>
                <div className="text-lg font-mono font-semibold text-emerald-300 mt-0.5">
                  {snapshot.pqTxCount.toString()}
                </div>
              </div>
              <div className="rounded-lg border border-[#1c2536] bg-[#070a0f] p-3">
                <div className="text-[#8a99b3] text-[10px] font-mono uppercase">PQ Nonce</div>
                <div className="text-lg font-mono font-semibold text-white mt-0.5">{snapshot.nonce.toString()}</div>
              </div>
              <div className="rounded-lg border border-[#1c2536] bg-[#070a0f] p-3 col-span-2 lg:col-span-1">
                <div className="text-[#8a99b3] text-[10px] font-mono uppercase">ECDSA Owner</div>
                <div className="text-xs font-mono text-white mt-1.5 break-all">
                  {shortenHex(snapshot.ecdsaOwner, 6, 4)}
                  {isOwner && <span className="ml-1.5 text-emerald-400">(you)</span>}
                </div>
              </div>
            </div>
          </div>

          {/* Main Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Left column: Balances + Deposit */}
            <div className="space-y-6">
              {/* Assets */}
              <div className="rounded-xl border border-[#1c2536] bg-[#0c1119] p-5 space-y-4">
                <h2 className="text-sm font-semibold text-white">Assets & Routine Caps</h2>
                <div className="space-y-2 text-xs font-mono">
                  <div className="flex items-center justify-between rounded-lg border border-[#1c2536] bg-[#070a0f] px-3 py-2.5">
                    <div>
                      <div className="text-white font-semibold">OKB</div>
                      <div className="text-[10px] text-[#8a99b3]">Cap: {formatEther(snapshot.ecdsaLimit)} OKB</div>
                    </div>
                    <div className="text-white">{formatEther(snapshot.okbBalance)}</div>
                  </div>
                  {tokenBalances.map((t) => (
                    <div
                      key={t.address}
                      className="flex items-center justify-between rounded-lg border border-[#1c2536] bg-[#070a0f] px-3 py-2.5"
                    >
                      <div>
                        <div className="text-white font-semibold">{t.symbol}</div>
                        <div className="text-[10px] text-[#8a99b3]">
                          Cap: {formatUnits(t.ecdsaLimit, t.decimals)} {t.symbol}
                        </div>
                      </div>
                      <div className="text-white">{formatUnits(t.balance, t.decimals)}</div>
                    </div>
                  ))}
                </div>

                <form onSubmit={handleAddCustomToken} className="space-y-2 pt-2 border-t border-[#1c2536]">
                  <label className="text-[11px] text-[#8a99b3] block">Add Custom ERC-20 Address</label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={customTokenInput}
                      onChange={(e) => setCustomTokenInput(e.target.value)}
                      placeholder="0x..."
                      className="flex-1 rounded-lg border border-[#1c2536] bg-[#070a0f] px-3 py-1.5 font-mono text-xs text-white placeholder:text-[#475569]"
                    />
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1 rounded-lg border border-[#243044] bg-[#111824] px-2.5 py-1.5 text-xs text-white hover:border-emerald-500/40"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add
                    </button>
                  </div>
                  {customTokenError && <p className="text-[11px] text-rose-400">{customTokenError}</p>}
                </form>
              </div>

              {/* Deposit */}
              <div className="rounded-xl border border-[#1c2536] bg-[#0c1119] p-5 space-y-4">
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <ArrowDownToLine className="h-4 w-4 text-emerald-400" />
                  Deposit Funds
                </div>

                <div className="flex items-center gap-4">
                  {qrDataUrl && (
                    <img
                      src={qrDataUrl}
                      alt="Vault deposit QR"
                      className="h-28 w-28 rounded-lg border border-[#243044] bg-[#070a0f] shrink-0"
                    />
                  )}
                  <div className="min-w-0 space-y-2">
                    <div className="text-[11px] font-mono text-[#8a99b3] break-all">{activeVault}</div>
                    <button
                      type="button"
                      onClick={handleCopyAddress}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#243044] bg-[#111824] px-3 py-1.5 text-xs text-white hover:border-emerald-500/40"
                    >
                      {copiedAddr ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedAddr ? 'Copied!' : 'Copy Address'}
                    </button>
                  </div>
                </div>

                <form onSubmit={handleDepositOkb} className="flex gap-2 pt-2 border-t border-[#1c2536]">
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={depositAmt}
                    onChange={(e) => setDepositAmt(e.target.value)}
                    placeholder="OKB amount"
                    className="flex-1 rounded-lg border border-[#1c2536] bg-[#070a0f] px-3 py-2 font-mono text-xs text-white"
                  />
                  <button
                    type="submit"
                    disabled={depositBusy || !isConnected}
                    className="rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-[#04110b] px-4 py-2 text-xs font-semibold"
                  >
                    {depositBusy ? 'Sending…' : 'Deposit OKB'}
                  </button>
                </form>
              </div>
            </div>

            {/* Center/Right column: Auto-tiered Send + Freeze + Limits + Cold Recovery */}
            <div className="lg:col-span-2 space-y-6">
              {/* Auto-tiered Transfer */}
              <form onSubmit={handleSend} className="rounded-xl border border-[#1c2536] bg-[#0c1119] p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-white">
                    <Send className="h-4 w-4 text-emerald-400" />
                    Send Assets (Auto-Tiered Authorization)
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-mono uppercase tracking-wider border ${
                      sendRequiresMLDSA
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                        : 'border-[#243044] bg-[#111824] text-[#cbd5e1]'
                    }`}
                  >
                    {sendRequiresMLDSA
                      ? snapshot.ecdsaFrozen
                        ? 'PQ-Only Escape (ML-DSA-65)'
                        : 'Hybrid Mode (ECDSA + ML-DSA-65)'
                      : 'Routine ECDSA'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] text-[#8a99b3] mb-1">Asset</label>
                    <select
                      value={sendAsset}
                      onChange={(e) => setSendAsset(e.target.value as 'OKB' | Address)}
                      className="w-full rounded-lg border border-[#1c2536] bg-[#070a0f] px-3 py-2 text-xs text-white"
                    >
                      <option value="OKB">OKB (Native)</option>
                      {tokenBalances.map((t) => (
                        <option key={t.address} value={t.address}>
                          {t.symbol} ({shortenHex(t.address, 4, 4)})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#8a99b3] mb-1">Amount</label>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={sendAmount}
                      onChange={(e) => setSendAmount(e.target.value)}
                      placeholder="0.0"
                      className="w-full rounded-lg border border-[#1c2536] bg-[#070a0f] px-3 py-2 font-mono text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#8a99b3] mb-1">Recipient (0x...)</label>
                    <input
                      type="text"
                      value={sendTo}
                      onChange={(e) => setSendTo(e.target.value)}
                      placeholder="0x..."
                      className="w-full rounded-lg border border-[#1c2536] bg-[#070a0f] px-3 py-2 font-mono text-xs text-white"
                    />
                  </div>
                </div>

                {sendRequiresMLDSA && (
                  <KeystoreSignerBox
                    expectedMlDsaPkHash={snapshot.mlDsaPkHash}
                    keystore={sendKeystore}
                    onKeystoreLoaded={setSendKeystore}
                    passphrase={sendPassphrase}
                    onPassphraseChange={setSendPassphrase}
                  />
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <span className="text-[11px] text-[#8a99b3] flex items-center gap-1.5">
                    <Lock className="h-3 w-3 text-emerald-400" />
                    Pre-flight <code className="font-mono">simulateContract</code> runs before opening your wallet.
                  </span>
                  <button
                    type="submit"
                    disabled={sendBusy || !isConnected}
                    className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-[#04110b] px-5 py-2.5 text-xs font-semibold"
                  >
                    {sendBusy
                      ? 'Simulating & Submitting…'
                      : sendRequiresMLDSA
                        ? 'Sign with ML-DSA-65 & Send'
                        : 'Send via Routine ECDSA'}
                  </button>
                </div>
              </form>

              {/* Emergency Actions Row */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* Quantum Freeze */}
                <div className="rounded-xl border border-amber-500/25 bg-[#0c1119] p-5 space-y-3">
                  <div className="flex items-center gap-2 text-sm font-semibold text-amber-300">
                    <Snowflake className="h-4 w-4" />
                    Quantum Freeze Kill Switch
                  </div>
                  <p className="text-xs text-[#8a99b3]">
                    {isOwner
                      ? 'As ecdsaOwner, you can immediately lock all routine ECDSA spending in one click.'
                      : 'Any connected wallet can freeze this vault by providing a valid ML-DSA-65 signature.'}
                  </p>
                  {!isOwner && !snapshot.ecdsaFrozen && (
                    <KeystoreSignerBox
                      expectedMlDsaPkHash={snapshot.mlDsaPkHash}
                      keystore={freezeKeystore}
                      onKeystoreLoaded={setFreezeKeystore}
                      passphrase={freezePassphrase}
                      onPassphraseChange={setFreezePassphrase}
                      title="ML-DSA-65 Keystore (Relayer Freeze)"
                    />
                  )}
                  <button
                    type="button"
                    disabled={freezeBusy || snapshot.ecdsaFrozen || !isConnected}
                    onClick={handleFreeze}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-40 text-amber-200 px-4 py-2.5 text-xs font-semibold transition-colors"
                  >
                    <Snowflake className="h-4 w-4" />
                    {snapshot.ecdsaFrozen
                      ? 'Vault Already Frozen'
                      : freezeBusy
                        ? 'Freezing Vault…'
                        : isOwner
                          ? 'Trigger Quantum Freeze (Owner Fast-Path)'
                          : 'Trigger Quantum Freeze (ML-DSA Relayer)'}
                  </button>
                </div>

                {/* Cold Recovery & Emergency Rescue */}
                <div className="rounded-xl border border-sky-500/25 bg-[#0c1119] p-5 space-y-3">
                  <div className="flex items-center gap-2 text-sm font-semibold text-sky-300">
                    <LifeBuoy className="h-4 w-4" />
                    SLH-DSA Cold Recovery & Rescue
                  </div>
                  <p className="text-xs text-[#8a99b3]">
                    Use your 36-word BIP-39 Recovery Card or <code className="font-mono">aegis-slhdsa-recovery.json</code>{' '}
                    to rotate compromised keys, unfreeze, or rescue funds directly from any relayer wallet.
                  </p>
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setRecoveryMode('recover');
                        setRecoveryError(null);
                        setShowRecoveryModal(true);
                      }}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 text-sky-200 px-3 py-2.5 text-xs font-semibold"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      Rotate & Unfreeze
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRecoveryMode('emergency');
                        setRecoveryError(null);
                        setShowRecoveryModal(true);
                      }}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-rose-200 px-3 py-2.5 text-xs font-semibold"
                    >
                      <LifeBuoy className="h-3.5 w-3.5" />
                      Emergency Rescue
                    </button>
                  </div>
                </div>
              </div>

              {/* Update Limits (Collapsible) */}
              <div className="rounded-xl border border-[#1c2536] bg-[#0c1119] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowLimits((v) => !v)}
                  className="w-full px-5 py-4 flex items-center justify-between text-sm font-semibold text-white hover:bg-[#111824]/50 transition-colors"
                >
                  <span className="flex items-center gap-2">
                    <Sliders className="h-4 w-4 text-emerald-400" />
                    Update Routine ECDSA Limits (Requires ML-DSA-65)
                  </span>
                  <span className="text-xs text-[#8a99b3]">{showLimits ? 'Hide' : 'Expand'}</span>
                </button>
                {showLimits && (
                  <form onSubmit={handleUpdateLimits} className="px-5 pb-5 pt-1 space-y-4 border-t border-[#1c2536]">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[11px] text-[#8a99b3] mb-1">New OKB Limit</label>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={newOkbLimitInput}
                          onChange={(e) => setNewOkbLimitInput(e.target.value)}
                          placeholder={formatEther(snapshot.ecdsaLimit)}
                          className="w-full rounded-lg border border-[#1c2536] bg-[#070a0f] px-3 py-2 font-mono text-xs text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#8a99b3] mb-1">ERC-20 Address (optional)</label>
                        <input
                          type="text"
                          value={limitTokenAddr}
                          onChange={(e) => setLimitTokenAddr(e.target.value)}
                          placeholder="0x... or leave blank"
                          className="w-full rounded-lg border border-[#1c2536] bg-[#070a0f] px-3 py-2 font-mono text-xs text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#8a99b3] mb-1">ERC-20 Routine Cap</label>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={limitTokenAmt}
                          onChange={(e) => setLimitTokenAmt(e.target.value)}
                          className="w-full rounded-lg border border-[#1c2536] bg-[#070a0f] px-3 py-2 font-mono text-xs text-white"
                        />
                      </div>
                    </div>
                    <KeystoreSignerBox
                      expectedMlDsaPkHash={snapshot.mlDsaPkHash}
                      keystore={limitKeystore}
                      onKeystoreLoaded={setLimitKeystore}
                      passphrase={limitPassphrase}
                      onPassphraseChange={setLimitPassphrase}
                    />
                    <button
                      type="submit"
                      disabled={limitBusy || !isConnected}
                      className="rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-[#04110b] px-5 py-2 text-xs font-semibold"
                    >
                      {limitBusy ? 'Updating Limits…' : 'Sign with ML-DSA-65 & Update Limits'}
                    </button>
                  </form>
                )}
              </div>
            </div>
          </div>

          {/* Cold Recovery / Emergency Rescue Modal */}
          {showRecoveryModal && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
              <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl border border-[#243044] bg-[#0c1119] p-6 space-y-5 shadow-2xl">
                <div className="flex items-center justify-between border-b border-[#1c2536] pb-3">
                  <div>
                    <div className="text-[10px] font-mono uppercase tracking-widest text-sky-400">
                      SLH-DSA-SHA2-128s (FIPS 205) · Callable from Any Relayer
                    </div>
                    <h3 className="text-lg font-semibold text-white">
                      {recoveryMode === 'recover' ? 'Rotate Keys & Unfreeze Vault' : 'Emergency Direct Withdrawal'}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowRecoveryModal(false)}
                    className="p-1.5 rounded-lg hover:bg-[#1c2536] text-[#8a99b3] hover:text-white"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <form onSubmit={handleExecuteSLHDSA} className="space-y-4">
                  {/* Source switcher */}
                  <div className="inline-flex rounded-lg border border-[#1c2536] bg-[#070a0f] p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setSlhSource('words')}
                      className={`px-3 py-1.5 rounded-md font-medium ${
                        slhSource === 'words' ? 'bg-[#162032] text-white' : 'text-[#8a99b3]'
                      }`}
                    >
                      36-Word Recovery Phrase
                    </button>
                    <button
                      type="button"
                      onClick={() => setSlhSource('file')}
                      className={`px-3 py-1.5 rounded-md font-medium ${
                        slhSource === 'file' ? 'bg-[#162032] text-white' : 'text-[#8a99b3]'
                      }`}
                    >
                      aegis-slhdsa-recovery.json
                    </button>
                  </div>

                  {slhSource === 'words' ? (
                    <div className="space-y-3">
                      <div>
                        <div className="flex items-center justify-between text-[11px] mb-1">
                          <label className="text-[#cbd5e1]">Part A (Words 1–18)</label>
                          {wordValidation && (
                            <span
                              className={`font-mono ${
                                wordValidation.partA.valid ? 'text-emerald-400' : 'text-amber-300'
                              }`}
                            >
                              {wordValidation.partA.valid
                                ? 'Checksum valid ✓'
                                : `${wordValidation.partA.wordCount}/18 words`}
                            </span>
                          )}
                        </div>
                        <textarea
                          rows={2}
                          value={partAInput}
                          onChange={(e) => setPartAInput(e.target.value)}
                          placeholder="Paste or type words 1 through 18 separated by spaces"
                          spellCheck={false}
                          className="w-full rounded-lg border border-[#1c2536] bg-[#070a0f] px-3 py-2 font-mono text-xs text-white focus:outline-none focus:border-sky-500/60"
                        />
                        {wordValidation && !wordValidation.partA.valid && partAInput.trim() && (
                          <p className="text-[11px] text-rose-400 mt-1">{wordValidation.partA.error}</p>
                        )}
                      </div>

                      <div>
                        <div className="flex items-center justify-between text-[11px] mb-1">
                          <label className="text-[#cbd5e1]">Part B (Words 19–36)</label>
                          {wordValidation && (
                            <span
                              className={`font-mono ${
                                wordValidation.partB.valid ? 'text-emerald-400' : 'text-amber-300'
                              }`}
                            >
                              {wordValidation.partB.valid
                                ? 'Checksum valid ✓'
                                : `${wordValidation.partB.wordCount}/18 words`}
                            </span>
                          )}
                        </div>
                        <textarea
                          rows={2}
                          value={partBInput}
                          onChange={(e) => setPartBInput(e.target.value)}
                          placeholder="Paste or type words 19 through 36 separated by spaces"
                          spellCheck={false}
                          className="w-full rounded-lg border border-[#1c2536] bg-[#070a0f] px-3 py-2 font-mono text-xs text-white focus:outline-none focus:border-sky-500/60"
                        />
                        {wordValidation && !wordValidation.partB.valid && partBInput.trim() && (
                          <p className="text-[11px] text-rose-400 mt-1">{wordValidation.partB.error}</p>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3 rounded-lg border border-[#1c2536] bg-[#070a0f] p-4">
                      <label className="flex items-center justify-center gap-2 rounded-lg border border-dashed border-[#2c3a52] bg-[#0c1119] px-4 py-3 text-xs text-[#8a99b3] hover:text-white cursor-pointer">
                        <Upload className="h-4 w-4 text-sky-400" />
                        <span>{slhFileName ? `Loaded: ${slhFileName}` : 'Choose aegis-slhdsa-recovery.json'}</span>
                        <input
                          type="file"
                          accept="application/json,.json"
                          className="hidden"
                          onChange={handleLoadSlhFile}
                        />
                      </label>
                      <input
                        type="password"
                        value={slhPassphrase}
                        onChange={(e) => setSlhPassphrase(e.target.value)}
                        placeholder="Recovery keystore passphrase"
                        autoComplete="off"
                        className="w-full rounded-lg border border-[#1c2536] bg-[#0c1119] px-3 py-2 text-xs text-white"
                      />
                    </div>
                  )}

                  {recoveryMode === 'recover' ? (
                    <div className="grid grid-cols-1 gap-3 border-t border-[#1c2536] pt-4">
                      <div>
                        <label className="block text-[11px] text-[#8a99b3] mb-1">New ECDSA Owner Address</label>
                        <input
                          type="text"
                          value={newOwnerInput}
                          onChange={(e) => setNewOwnerInput(e.target.value)}
                          placeholder={address ?? '0x...'}
                          className="w-full rounded-lg border border-[#1c2536] bg-[#070a0f] px-3 py-2 font-mono text-xs text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#8a99b3] mb-1">
                          New ML-DSA-65 Public Key Hash (bytes32)
                        </label>
                        <input
                          type="text"
                          value={newMlPkHashInput}
                          onChange={(e) => setNewMlPkHashInput(e.target.value)}
                          placeholder="0x... (64 hex chars — from your new ML-DSA keystore)"
                          className="w-full rounded-lg border border-[#1c2536] bg-[#070a0f] px-3 py-2 font-mono text-xs text-white"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 border-t border-[#1c2536] pt-4">
                      <div>
                        <label className="block text-[11px] text-[#8a99b3] mb-1">Asset</label>
                        <select
                          value={rescueAsset}
                          onChange={(e) => setRescueAsset(e.target.value as 'OKB' | Address)}
                          className="w-full rounded-lg border border-[#1c2536] bg-[#070a0f] px-3 py-2 text-xs text-white"
                        >
                          <option value="OKB">OKB (Native)</option>
                          {tokenBalances.map((t) => (
                            <option key={t.address} value={t.address}>
                              {t.symbol}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#8a99b3] mb-1">Amount</label>
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={rescueAmount}
                          onChange={(e) => setRescueAmount(e.target.value)}
                          placeholder="0.0"
                          className="w-full rounded-lg border border-[#1c2536] bg-[#070a0f] px-3 py-2 font-mono text-xs text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#8a99b3] mb-1">Destination (0x...)</label>
                        <input
                          type="text"
                          value={rescueTo}
                          onChange={(e) => setRescueTo(e.target.value)}
                          placeholder={address ?? '0x...'}
                          className="w-full rounded-lg border border-[#1c2536] bg-[#070a0f] px-3 py-2 font-mono text-xs text-white"
                        />
                      </div>
                    </div>
                  )}

                  {recoveryError && (
                    <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
                      {recoveryError}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={recoveryBusy || !isConnected}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-[#04101a] px-4 py-2.5 text-xs font-semibold"
                  >
                    {recoveryBusy
                      ? 'Signing SLH-DSA-SHA2-128s & Simulating…'
                      : recoveryMode === 'recover'
                        ? 'Sign with SLH-DSA & Recover Vault'
                        : 'Sign with SLH-DSA & Emergency Withdraw'}
                  </button>
                </form>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default function DashboardPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-7xl px-4 py-16 text-center text-sm text-[#8a99b3]">
          Loading AEGIS Dashboard…
        </div>
      }
    >
      <DashboardInner />
    </Suspense>
  );
}
