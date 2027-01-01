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
import { Check, Copy, ExternalLink, RefreshCw, Upload } from 'lucide-react';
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
import {
  deriveSLHDSAPublicKey,
  signWithMLDSASeed,
  signWithSLHDSASeed,
  zeroBytes,
} from '@/lib/pqc';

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

type ActionTab = 'send' | 'deposit' | 'limits' | 'freeze' | 'recover';

const ACTION_TABS: Array<{ id: ActionTab; label: string }> = [
  { id: 'send', label: 'Send' },
  { id: 'deposit', label: 'Deposit' },
  { id: 'limits', label: 'Limits' },
  { id: 'freeze', label: 'Freeze' },
  { id: 'recover', label: 'Recover' },
];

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

  // Right-column active tab
  const [activeTab, setActiveTab] = useState<ActionTab>('send');

  // Tokens
  const [customTokens, setCustomTokens] = useState<KnownToken[]>([]);
  const [tokenBalances, setTokenBalances] = useState<TokenBalanceRow[]>([]);
  const [customTokenInput, setCustomTokenInput] = useState('');
  const [customTokenError, setCustomTokenError] = useState<string | null>(null);

  // Deposit + QR
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copiedAddr, setCopiedAddr] = useState(false);
  const [copiedTrustLink, setCopiedTrustLink] = useState(false);
  const [depositAmt, setDepositAmt] = useState('0.01');
  const [depositBusy, setDepositBusy] = useState(false);

  // Global status banner
  const [actionStatus, setActionStatus] = useState<{
    kind: 'ok' | 'err';
    msg: string;
    tx?: Hex;
  } | null>(null);

  // Send panel
  const [sendAsset, setSendAsset] = useState<'OKB' | Address>('OKB');
  const [sendTo, setSendTo] = useState('');
  const [sendAmount, setSendAmount] = useState('');
  const [sendKeystore, setSendKeystore] = useState<AegisKeystoreV1 | null>(null);
  const [sendPassphrase, setSendPassphrase] = useState('');
  const [sendBusy, setSendBusy] = useState(false);

  // Limit update panel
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

  // SLH-DSA Cold Recovery & Emergency Rescue (inline in Recover tab)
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

  const isOwner =
    !!snapshot && !!address && snapshot.ecdsaOwner.toLowerCase() === address.toLowerCase();
  const wrongNetwork = isConnected && walletChainId !== chainId;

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
        client.readContract({
          address: activeVault,
          abi: HYBRID_PQ_VAULT_ABI,
          functionName: 'label',
        }),
        client.readContract({
          address: activeVault,
          abi: HYBRID_PQ_VAULT_ABI,
          functionName: 'ecdsaOwner',
        }),
        client.readContract({
          address: activeVault,
          abi: HYBRID_PQ_VAULT_ABI,
          functionName: 'mlDsaPkHash',
        }),
        client.readContract({
          address: activeVault,
          abi: HYBRID_PQ_VAULT_ABI,
          functionName: 'slhDsaPk',
        }),
        client.readContract({
          address: activeVault,
          abi: HYBRID_PQ_VAULT_ABI,
          functionName: 'ecdsaLimit',
        }),
        client.readContract({
          address: activeVault,
          abi: HYBRID_PQ_VAULT_ABI,
          functionName: 'nonce',
        }),
        client.readContract({
          address: activeVault,
          abi: HYBRID_PQ_VAULT_ABI,
          functionName: 'ecdsaFrozen',
        }),
        client.readContract({
          address: activeVault,
          abi: HYBRID_PQ_VAULT_ABI,
          functionName: 'pqTxCount',
        }),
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
              client.readContract({
                address: t.address,
                abi: ERC20_ABI,
                functionName: 'balanceOf',
                args: [activeVault],
              }),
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

  useEffect(() => {
    if (!activeVault) {
      setQrDataUrl('');
      return;
    }
    QRCode.toDataURL(activeVault, {
      margin: 1,
      width: 140,
      color: { dark: '#FAFAFA', light: '#09090B' },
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
        client.readContract({
          address: trimmed as Address,
          abi: ERC20_ABI,
          functionName: 'symbol',
        }),
        client.readContract({
          address: trimmed as Address,
          abi: ERC20_ABI,
          functionName: 'name',
        }),
        client.readContract({
          address: trimmed as Address,
          abi: ERC20_ABI,
          functionName: 'decimals',
        }),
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
      setActionStatus({ kind: 'err', msg: `Switch wallet network to X Layer (${chainId}).` });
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
      setActionStatus({ kind: 'ok', msg: `Deposited ${depositAmt} OKB.`, tx: hash });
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
        if (!sendKeystore) throw new Error('Upload your ML-DSA-65 keystore to authorize.');
        if (sendKeystore.publicKeyHash.toLowerCase() !== snapshot.mlDsaPkHash.toLowerCase()) {
          throw new Error('Keystore publicKeyHash does not match this vault.');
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
        seed = null;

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
        msg: sendRequiresMLDSA
          ? 'ML-DSA-65 transfer confirmed.'
          : 'Routine ECDSA transfer confirmed.',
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
        args: [
          newOkbWei,
          tokenAddr,
          newTokenWei,
          deadline,
          signed.publicKeyHex,
          signed.signatureHex,
        ],
      });
      const txHash = await walletClient.writeContract(request);
      setLimitPassphrase('');
      const receipt = await client.waitForTransactionReceipt({ hash: txHash, timeout: 120_000 });
      if (receipt.status !== 'success') throw new Error('Limit update reverted.');
      setActionStatus({ kind: 'ok', msg: 'Limits updated via ML-DSA-65.', tx: txHash });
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
        if (!freezeKeystore) {
          throw new Error('Non-owner relayer freeze requires your ML-DSA-65 keystore.');
        }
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
        msg: 'Quantum Freeze activated — routine ECDSA spending is locked.',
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
          `SLH-DSA file mismatch: keystore key (${shortenHex(parsed.publicKeyHex)}) does not match vault slhDsaPk (${shortenHex(snapshot.slhDsaPk)}).`,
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

      const derivedPub = deriveSLHDSAPublicKey(slhSeed);
      if (derivedPub.publicKeyHex.toLowerCase() !== snapshot.slhDsaPk.toLowerCase()) {
        throw new Error(
          `Recovery key mismatch: derived slhDsaPk (${shortenHex(derivedPub.publicKeyHex)}) does not match vault (${shortenHex(snapshot.slhDsaPk)}).`,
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

      await new Promise((r) => setTimeout(r, 30));

      let txHash: Hex;
      if (recoveryMode === 'recover') {
        if (!isAddress(newOwnerInput.trim())) {
          throw new Error('Enter a valid new ECDSA owner address.');
        }
        if (!/^0x[0-9a-fA-F]{64}$/.test(newMlPkHashInput.trim())) {
          throw new Error('Enter a valid 32-byte newMlDsaPkHash (0x + 64 hex chars).');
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
        if (!isAddress(rescueTo.trim())) {
          throw new Error('Enter a valid rescue destination address.');
        }
        const tokenAddr = rescueAsset === 'OKB' ? zeroAddress : rescueAsset;
        const tokenRow =
          rescueAsset === 'OKB'
            ? null
            : (tokenBalances.find((t) => t.address.toLowerCase() === rescueAsset.toLowerCase()) ??
              null);
        const amountWei = parseUnits(
          rescueAmount.trim(),
          rescueAsset === 'OKB' ? 18 : (tokenRow?.decimals ?? 18),
        );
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

      setPartAInput('');
      setPartBInput('');
      setSlhPassphrase('');

      const receipt = await client.waitForTransactionReceipt({ hash: txHash, timeout: 120_000 });
      if (receipt.status !== 'success') throw new Error('SLH-DSA transaction reverted onchain.');
      setActionStatus({
        kind: 'ok',
        msg:
          recoveryMode === 'recover'
            ? 'Vault recovered: owner and mlDsaPkHash rotated, vault unfrozen.'
            : 'Emergency SLH-DSA withdrawal confirmed.',
        tx: txHash,
      });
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

  const handleCopyTrustLink = async () => {
    if (!activeVault) return;
    await navigator.clipboard.writeText(
      `${window.location.origin}/vault/${activeVault}?chain=${chainId}`,
    );
    setCopiedTrustLink(true);
    setTimeout(() => setCopiedTrustLink(false), 1800);
  };

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 py-8 space-y-6">
      {/* Top Vault Strip */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-[#232329] pb-5">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-lg font-semibold tracking-tight text-[#FAFAFA] truncate">
              {snapshot?.label || 'Dashboard'}
            </h1>
            {snapshot && (
              <span
                className={`inline-flex items-center gap-1.5 rounded-md border border-[#232329] bg-[#111113] px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider ${
                  snapshot.ecdsaFrozen ? 'text-[#EF4444]' : 'text-[#22C55E]'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    snapshot.ecdsaFrozen ? 'bg-[#EF4444]' : 'bg-[#22C55E]'
                  }`}
                />
                {snapshot.ecdsaFrozen ? 'QUANTUM FROZEN' : 'HYBRID ACTIVE'}
              </span>
            )}
          </div>
          {activeVault && (
            <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono tabular-nums text-[#8E8E93]">
              <span className="break-all">{activeVault}</span>
              <button
                type="button"
                onClick={handleCopyTrustLink}
                className="inline-flex items-center gap-1 text-[#8E8E93] hover:text-[#FAFAFA] transition-colors font-sans"
              >
                {copiedTrustLink ? (
                  <>
                    <Check className="h-3 w-3 text-[#22C55E]" /> Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" /> Copy Trust Link
                  </>
                )}
              </button>
              <Link
                href={`/vault/${activeVault}?chain=${chainId}`}
                className="inline-flex items-center gap-1 text-[#8E8E93] hover:text-[#FAFAFA] transition-colors font-sans"
              >
                Trust Page <ExternalLink className="h-3 w-3" />
              </Link>
              <a
                href={explorerAddressUrl(chainId, activeVault)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-[#8E8E93] hover:text-[#FAFAFA] transition-colors font-sans"
              >
                OKLink <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          )}
        </div>

        {/* Switcher & Paste Input */}
        <form onSubmit={handleLoadVault} className="flex flex-wrap items-center gap-2">
          {ownedVaults.length > 0 && (
            <select
              value={activeVault ?? ''}
              onChange={(e) => {
                const v = e.target.value as Address;
                setActiveVault(v);
                setVaultInput(v);
              }}
              className="rounded-md border border-[#232329] bg-[#111113] px-2.5 py-1.5 font-mono text-xs text-[#FAFAFA] focus:outline-none focus:border-[#8E8E93]"
            >
              {ownedVaults.map((v) => (
                <option key={v} value={v}>
                  {shortenHex(v, 5, 4)}
                </option>
              ))}
            </select>
          )}
          <input
            type="text"
            value={vaultInput}
            onChange={(e) => setVaultInput(e.target.value)}
            placeholder="Load vault 0x..."
            spellCheck={false}
            className="w-48 sm:w-56 rounded-md border border-[#232329] bg-[#111113] px-2.5 py-1.5 font-mono text-xs text-[#FAFAFA] placeholder:text-[#52525B] focus:outline-none focus:border-[#8E8E93]"
          />
          <button
            type="submit"
            className="rounded-md border border-[#232329] bg-[#111113] hover:bg-[#18181B] px-3 py-1.5 text-xs font-medium text-[#FAFAFA] transition-colors"
          >
            Load
          </button>
          {activeVault && (
            <button
              type="button"
              onClick={refreshVault}
              aria-label="Refresh vault"
              className="rounded-md border border-[#232329] bg-[#111113] hover:bg-[#18181B] p-1.5 text-[#8E8E93] hover:text-[#FAFAFA] transition-colors"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingVault ? 'animate-spin' : ''}`} />
            </button>
          )}
        </form>
      </div>

      {/* Global feedback lines */}
      {wrongNetwork && (
        <div className="flex items-center justify-between gap-3 border-l-2 border-[#F59E0B] pl-3.5 py-1 text-xs text-[#8E8E93]">
          <span>Wallet connected to chain {walletChainId}. Switch to X Layer ({chainId}).</span>
          <button
            type="button"
            onClick={() => switchChain({ chainId })}
            className="shrink-0 rounded-md border border-[#232329] bg-[#111113] px-3 py-1 text-xs text-[#FAFAFA] hover:bg-[#18181B]"
          >
            Switch Network
          </button>
        </div>
      )}

      {actionStatus && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 border-l-2 pl-3.5 py-1 text-xs ${
            actionStatus.kind === 'ok'
              ? 'border-[#22C55E] text-[#FAFAFA]'
              : 'border-[#EF4444] text-[#EF4444]'
          }`}
        >
          <span className="break-words">{actionStatus.msg}</span>
          {actionStatus.tx && (
            <a
              href={explorerTxUrl(chainId, actionStatus.tx)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-mono text-[11px] text-[#8E8E93] hover:text-[#FAFAFA]"
            >
              View Tx <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>
      )}

      {vaultError && (
        <div className="border-l-2 border-[#EF4444] pl-3.5 py-1 text-xs text-[#EF4444]">
          {vaultError}
        </div>
      )}

      {!activeVault && !loadingVault && (
        <div className="py-20 text-center space-y-4">
          <p className="text-sm text-[#8E8E93]">
            Connect your wallet to load your vaults, paste an address above, or deploy a new vault.
          </p>
          <Link
            href="/setup"
            className="inline-flex items-center justify-center rounded-md bg-[#FAFAFA] hover:bg-[#E4E4E7] text-[#09090B] px-4 py-2 text-xs font-medium transition-colors"
          >
            Create Vault
          </Link>
        </div>
      )}

      {/* Clean 2-Column Workspace (60% / 40%) */}
      {activeVault && snapshot && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left column (60%): Balance + ERC-20 table + Policy summary */}
          <div className="lg:col-span-7 space-y-8">
            {/* Native OKB Balance */}
            <div className="space-y-1">
              <div className="text-[11px] font-mono uppercase tracking-[0.12em] text-[#52525B]">
                Vault Balance
              </div>
              <div className="text-4xl sm:text-5xl font-mono tabular-nums font-medium tracking-tight text-[#FAFAFA]">
                {formatEther(snapshot.okbBalance)}
                <span className="ml-2 text-base font-normal text-[#8E8E93]">OKB</span>
              </div>
              {!snapshot.isAuthentic && (
                <p className="pt-1 text-xs text-[#EF4444]">
                  Warning: address is not registered in PQVaultFactory ({chainId}).
                </p>
              )}
            </div>

            {/* Tracked ERC-20 Table */}
            <div className="space-y-3">
              <div className="text-xs font-medium text-[#FAFAFA]">ERC-20 Assets</div>
              <div className="border-t border-[#232329]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#232329] text-[10px] font-mono uppercase tracking-wider text-[#52525B]">
                    <tr>
                      <th className="py-2.5 pr-3 font-normal">Token</th>
                      <th className="py-2.5 px-3 font-normal text-right">Balance</th>
                      <th className="py-2.5 pl-3 font-normal text-right">ECDSA Cap</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#232329] font-mono tabular-nums">
                    {tokenBalances.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="py-4 text-[#52525B] font-sans text-xs">
                          No ERC-20 tokens tracked on this network. Add a token address below.
                        </td>
                      </tr>
                    ) : (
                      tokenBalances.map((t) => (
                        <tr key={t.address} className="hover:bg-[#111113] transition-colors">
                          <td className="py-3 pr-3 text-[#FAFAFA]">
                            {t.symbol}
                            <span className="ml-2 text-[10px] text-[#52525B]">
                              {shortenHex(t.address, 4, 4)}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right text-[#FAFAFA]">
                            {formatUnits(t.balance, t.decimals)}
                          </td>
                          <td className="py-3 pl-3 text-right text-[#8E8E93]">
                            {formatUnits(t.ecdsaLimit, t.decimals)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <form onSubmit={handleAddCustomToken} className="flex gap-2">
                <input
                  type="text"
                  value={customTokenInput}
                  onChange={(e) => setCustomTokenInput(e.target.value)}
                  placeholder="Track custom ERC-20 address (0x...)"
                  spellCheck={false}
                  className="flex-1 rounded-md border border-[#232329] bg-[#111113] px-3 py-1.5 font-mono text-xs text-[#FAFAFA] placeholder:text-[#52525B] focus:outline-none focus:border-[#8E8E93]"
                />
                <button
                  type="submit"
                  className="shrink-0 rounded-md border border-[#232329] bg-[#111113] hover:bg-[#18181B] px-3 py-1.5 text-xs font-medium text-[#FAFAFA] transition-colors"
                >
                  Add Token
                </button>
              </form>
              {customTokenError && <p className="text-xs text-[#EF4444]">{customTokenError}</p>}
            </div>

            {/* Security Policy Summary */}
            <div className="space-y-3">
              <div className="text-xs font-medium text-[#FAFAFA]">Security Policy</div>
              <div className="border-t border-b border-[#232329] divide-y divide-[#232329] text-xs">
                <div className="py-2.5 grid grid-cols-3 gap-4">
                  <span className="text-[#8E8E93]">ECDSA Limit</span>
                  <span className="col-span-2 font-mono tabular-nums text-[#FAFAFA] text-right">
                    {formatEther(snapshot.ecdsaLimit)} OKB / tx
                  </span>
                </div>
                <div className="py-2.5 grid grid-cols-3 gap-4">
                  <span className="text-[#8E8E93]">PQ Nonce</span>
                  <span className="col-span-2 font-mono tabular-nums text-[#FAFAFA] text-right">
                    {snapshot.nonce.toString()}
                  </span>
                </div>
                <div className="py-2.5 grid grid-cols-3 gap-4">
                  <span className="text-[#8E8E93]">PQ Executions</span>
                  <span className="col-span-2 font-mono tabular-nums text-[#FAFAFA] text-right">
                    {snapshot.pqTxCount.toString()}
                  </span>
                </div>
                <div className="py-2.5 grid grid-cols-3 gap-4 items-center">
                  <span className="text-[#8E8E93]">ECDSA Owner</span>
                  <span className="col-span-2 font-mono tabular-nums text-[11px] text-[#FAFAFA] text-right break-all">
                    {shortenHex(snapshot.ecdsaOwner, 6, 4)}
                    {isOwner && <span className="ml-1.5 text-[#22C55E] font-sans">(you)</span>}
                  </span>
                </div>
                <div className="py-2.5 flex flex-col gap-1">
                  <span className="text-[#8E8E93]">mlDsaPkHash (FIPS 204)</span>
                  <span className="font-mono tabular-nums text-[11px] text-[#8E8E93] break-all">
                    {snapshot.mlDsaPkHash}
                  </span>
                </div>
                <div className="py-2.5 flex flex-col gap-1">
                  <span className="text-[#8E8E93]">slhDsaPk (FIPS 205)</span>
                  <span className="font-mono tabular-nums text-[11px] text-[#8E8E93] break-all">
                    {snapshot.slhDsaPk}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Right column (40%): Single Tabbed Action Module */}
          <div className="lg:col-span-5 rounded-md border border-[#232329] bg-[#111113] overflow-hidden">
            {/* Tab Bar */}
            <div className="grid grid-cols-5 border-b border-[#232329] text-[11px] font-medium">
              {ACTION_TABS.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(tab.id);
                      setRecoveryError(null);
                    }}
                    className={`py-2.5 transition-colors border-b-2 -mb-px ${
                      active
                        ? tab.id === 'freeze'
                          ? 'border-[#EF4444] text-[#FAFAFA] bg-[#18181B]'
                          : 'border-[#FAFAFA] text-[#FAFAFA] bg-[#18181B]'
                        : 'border-transparent text-[#8E8E93] hover:text-[#FAFAFA]'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="p-5">
              {/* SEND TAB */}
              {activeTab === 'send' && (
                <form onSubmit={handleSend} className="space-y-4">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#8E8E93]">Authorization</span>
                    <span
                      className={`font-mono ${
                        sendRequiresMLDSA ? 'text-[#F59E0B]' : 'text-[#22C55E]'
                      }`}
                    >
                      {sendRequiresMLDSA
                        ? snapshot.ecdsaFrozen
                          ? 'PQ-Only ML-DSA-65'
                          : 'Hybrid ECDSA + ML-DSA-65'
                        : 'Routine ECDSA'}
                    </span>
                  </div>

                  <div>
                    <label className="block text-[11px] text-[#8E8E93] mb-1">Asset</label>
                    <select
                      value={sendAsset}
                      onChange={(e) => setSendAsset(e.target.value as 'OKB' | Address)}
                      className="w-full rounded-md border border-[#232329] bg-[#09090B] px-3 py-2 text-xs text-[#FAFAFA] focus:outline-none focus:border-[#8E8E93]"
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
                    <label className="block text-[11px] text-[#8E8E93] mb-1">Amount</label>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={sendAmount}
                      onChange={(e) => setSendAmount(e.target.value)}
                      placeholder="0.0"
                      className="w-full rounded-md border border-[#232329] bg-[#09090B] px-3 py-2 font-mono tabular-nums text-xs text-[#FAFAFA] placeholder:text-[#52525B] focus:outline-none focus:border-[#8E8E93]"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] text-[#8E8E93] mb-1">Recipient</label>
                    <input
                      type="text"
                      value={sendTo}
                      onChange={(e) => setSendTo(e.target.value)}
                      placeholder="0x..."
                      spellCheck={false}
                      className="w-full rounded-md border border-[#232329] bg-[#09090B] px-3 py-2 font-mono text-xs text-[#FAFAFA] placeholder:text-[#52525B] focus:outline-none focus:border-[#8E8E93]"
                    />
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

                  <button
                    type="submit"
                    disabled={sendBusy || !isConnected}
                    className="w-full rounded-md bg-[#FAFAFA] hover:bg-[#E4E4E7] disabled:opacity-35 text-[#09090B] px-4 py-2.5 text-xs font-medium transition-colors"
                  >
                    {sendBusy
                      ? 'Simulating & Submitting…'
                      : sendRequiresMLDSA
                        ? 'Sign with ML-DSA-65 & Send'
                        : 'Send'}
                  </button>

                  <p className="text-[11px] text-[#52525B] text-center">
                    Pre-flight simulation runs before opening your wallet.
                  </p>
                </form>
              )}

              {/* DEPOSIT TAB */}
              {activeTab === 'deposit' && (
                <div className="space-y-5">
                  <div className="flex flex-col items-center gap-3 py-2">
                    {qrDataUrl && (
                      <img
                        src={qrDataUrl}
                        alt="Vault deposit QR"
                        className="h-36 w-36 rounded-md border border-[#232329] bg-[#09090B]"
                      />
                    )}
                    <div className="w-full font-mono tabular-nums text-[11px] text-[#8E8E93] break-all text-center">
                      {activeVault}
                    </div>
                    <button
                      type="button"
                      onClick={handleCopyAddress}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#232329] bg-[#09090B] hover:bg-[#18181B] px-3 py-1.5 text-xs text-[#FAFAFA] transition-colors"
                    >
                      {copiedAddr ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-[#22C55E]" /> Address Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5 text-[#8E8E93]" /> Copy Address
                        </>
                      )}
                    </button>
                  </div>

                  <form
                    onSubmit={handleDepositOkb}
                    className="space-y-3 border-t border-[#232329] pt-4"
                  >
                    <label className="block text-[11px] text-[#8E8E93]">Direct OKB Deposit</label>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={depositAmt}
                      onChange={(e) => setDepositAmt(e.target.value)}
                      placeholder="0.01"
                      className="w-full rounded-md border border-[#232329] bg-[#09090B] px-3 py-2 font-mono tabular-nums text-xs text-[#FAFAFA] focus:outline-none focus:border-[#8E8E93]"
                    />
                    <button
                      type="submit"
                      disabled={depositBusy || !isConnected}
                      className="w-full rounded-md bg-[#FAFAFA] hover:bg-[#E4E4E7] disabled:opacity-35 text-[#09090B] px-4 py-2.5 text-xs font-medium transition-colors"
                    >
                      {depositBusy ? 'Depositing…' : 'Deposit OKB'}
                    </button>
                  </form>
                </div>
              )}

              {/* LIMITS TAB */}
              {activeTab === 'limits' && (
                <form onSubmit={handleUpdateLimits} className="space-y-4">
                  <p className="text-xs text-[#8E8E93]">
                    Update per-transaction ECDSA caps. Requires ML-DSA-65 authorization.
                  </p>

                  <div>
                    <label className="block text-[11px] text-[#8E8E93] mb-1">
                      New OKB Per-Tx Limit
                    </label>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={newOkbLimitInput}
                      onChange={(e) => setNewOkbLimitInput(e.target.value)}
                      placeholder={formatEther(snapshot.ecdsaLimit)}
                      className="w-full rounded-md border border-[#232329] bg-[#09090B] px-3 py-2 font-mono tabular-nums text-xs text-[#FAFAFA] placeholder:text-[#52525B] focus:outline-none focus:border-[#8E8E93]"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] text-[#8E8E93] mb-1">
                      ERC-20 Token Address (optional)
                    </label>
                    <input
                      type="text"
                      value={limitTokenAddr}
                      onChange={(e) => setLimitTokenAddr(e.target.value)}
                      placeholder="0x..."
                      spellCheck={false}
                      className="w-full rounded-md border border-[#232329] bg-[#09090B] px-3 py-2 font-mono text-xs text-[#FAFAFA] placeholder:text-[#52525B] focus:outline-none focus:border-[#8E8E93]"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] text-[#8E8E93] mb-1">
                      ERC-20 Per-Tx Cap
                    </label>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={limitTokenAmt}
                      onChange={(e) => setLimitTokenAmt(e.target.value)}
                      className="w-full rounded-md border border-[#232329] bg-[#09090B] px-3 py-2 font-mono tabular-nums text-xs text-[#FAFAFA] focus:outline-none focus:border-[#8E8E93]"
                    />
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
                    className="w-full rounded-md bg-[#FAFAFA] hover:bg-[#E4E4E7] disabled:opacity-35 text-[#09090B] px-4 py-2.5 text-xs font-medium transition-colors"
                  >
                    {limitBusy ? 'Updating Limits…' : 'Sign with ML-DSA-65 & Update'}
                  </button>
                </form>
              )}

              {/* FREEZE TAB */}
              {activeTab === 'freeze' && (
                <div className="space-y-4">
                  <div className="border-l-2 border-[#EF4444] pl-3 py-0.5 text-xs text-[#8E8E93] leading-relaxed">
                    {snapshot.ecdsaFrozen
                      ? 'This vault is already Quantum Frozen. Routine ECDSA spending is locked. Use Send (ML-DSA-65) or Recover (SLH-DSA) to move funds or rotate keys.'
                      : isOwner
                        ? 'Immediately locks all routine ECDSA spending. Only ML-DSA-65 and SLH-DSA recovery can execute until recovered.'
                        : 'Freeze from any relayer wallet by signing with your ML-DSA-65 keystore.'}
                  </div>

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
                    className="w-full rounded-md bg-[#EF4444] hover:bg-[#DC2626] disabled:opacity-35 text-[#FAFAFA] px-4 py-2.5 text-xs font-medium transition-colors"
                  >
                    {snapshot.ecdsaFrozen
                      ? 'Vault Frozen'
                      : freezeBusy
                        ? 'Freezing Vault…'
                        : isOwner
                          ? 'Trigger Quantum Freeze'
                          : 'Freeze via ML-DSA-65 Relayer'}
                  </button>
                </div>
              )}

              {/* RECOVER TAB (inline SLH-DSA Cold Recovery & Emergency Rescue) */}
              {activeTab === 'recover' && (
                <form onSubmit={handleExecuteSLHDSA} className="space-y-4">
                  {/* Action mode toggle */}
                  <div className="grid grid-cols-2 rounded-md border border-[#232329] bg-[#09090B] p-0.5 text-[11px] font-medium">
                    <button
                      type="button"
                      onClick={() => {
                        setRecoveryMode('recover');
                        setRecoveryError(null);
                      }}
                      className={`py-1.5 rounded-[4px] transition-colors ${
                        recoveryMode === 'recover'
                          ? 'bg-[#18181B] text-[#FAFAFA]'
                          : 'text-[#8E8E93] hover:text-[#FAFAFA]'
                      }`}
                    >
                      Rotate & Unfreeze
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRecoveryMode('emergency');
                        setRecoveryError(null);
                      }}
                      className={`py-1.5 rounded-[4px] transition-colors ${
                        recoveryMode === 'emergency'
                          ? 'bg-[#18181B] text-[#EF4444]'
                          : 'text-[#8E8E93] hover:text-[#FAFAFA]'
                      }`}
                    >
                      Emergency Rescue
                    </button>
                  </div>

                  {/* Credential source toggle */}
                  <div className="flex items-center gap-3 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setSlhSource('words')}
                      className={`pb-0.5 border-b ${
                        slhSource === 'words'
                          ? 'border-[#FAFAFA] text-[#FAFAFA]'
                          : 'border-transparent text-[#8E8E93] hover:text-[#FAFAFA]'
                      }`}
                    >
                      36-Word Phrase
                    </button>
                    <button
                      type="button"
                      onClick={() => setSlhSource('file')}
                      className={`pb-0.5 border-b ${
                        slhSource === 'file'
                          ? 'border-[#FAFAFA] text-[#FAFAFA]'
                          : 'border-transparent text-[#8E8E93] hover:text-[#FAFAFA]'
                      }`}
                    >
                      Recovery JSON
                    </button>
                  </div>

                  {slhSource === 'words' ? (
                    <div className="space-y-3">
                      <div>
                        <div className="flex justify-between text-[11px] mb-1">
                          <label className="text-[#8E8E93]">Part A (Words 1–18)</label>
                          {wordValidation && (
                            <span
                              className={`font-mono tabular-nums ${
                                wordValidation.partA.valid ? 'text-[#22C55E]' : 'text-[#F59E0B]'
                              }`}
                            >
                              {wordValidation.partA.valid
                                ? 'valid'
                                : `${wordValidation.partA.wordCount}/18`}
                            </span>
                          )}
                        </div>
                        <textarea
                          rows={2}
                          value={partAInput}
                          onChange={(e) => setPartAInput(e.target.value)}
                          placeholder="words 1..18"
                          spellCheck={false}
                          className="w-full rounded-md border border-[#232329] bg-[#09090B] px-3 py-2 font-mono text-[11px] text-[#FAFAFA] placeholder:text-[#52525B] focus:outline-none focus:border-[#8E8E93]"
                        />
                        {wordValidation && !wordValidation.partA.valid && partAInput.trim() && (
                          <p className="text-[11px] text-[#EF4444] mt-1">
                            {wordValidation.partA.error}
                          </p>
                        )}
                      </div>

                      <div>
                        <div className="flex justify-between text-[11px] mb-1">
                          <label className="text-[#8E8E93]">Part B (Words 19–36)</label>
                          {wordValidation && (
                            <span
                              className={`font-mono tabular-nums ${
                                wordValidation.partB.valid ? 'text-[#22C55E]' : 'text-[#F59E0B]'
                              }`}
                            >
                              {wordValidation.partB.valid
                                ? 'valid'
                                : `${wordValidation.partB.wordCount}/18`}
                            </span>
                          )}
                        </div>
                        <textarea
                          rows={2}
                          value={partBInput}
                          onChange={(e) => setPartBInput(e.target.value)}
                          placeholder="words 19..36"
                          spellCheck={false}
                          className="w-full rounded-md border border-[#232329] bg-[#09090B] px-3 py-2 font-mono text-[11px] text-[#FAFAFA] placeholder:text-[#52525B] focus:outline-none focus:border-[#8E8E93]"
                        />
                        {wordValidation && !wordValidation.partB.valid && partBInput.trim() && (
                          <p className="text-[11px] text-[#EF4444] mt-1">
                            {wordValidation.partB.error}
                          </p>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <label className="flex items-center justify-between gap-2 rounded-md border border-[#232329] bg-[#09090B] hover:bg-[#18181B] px-3 py-2 text-xs cursor-pointer transition-colors">
                        <span className="font-mono text-[11px] text-[#8E8E93] truncate">
                          {slhFileName ? slhFileName : 'Select aegis-slhdsa-recovery.json'}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[11px] text-[#FAFAFA]">
                          <Upload className="h-3.5 w-3.5 text-[#8E8E93]" /> Browse
                        </span>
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
                        className="w-full rounded-md border border-[#232329] bg-[#09090B] px-3 py-2 text-xs text-[#FAFAFA] placeholder:text-[#52525B] focus:outline-none focus:border-[#8E8E93]"
                      />
                    </div>
                  )}

                  {recoveryMode === 'recover' ? (
                    <div className="space-y-3 border-t border-[#232329] pt-3">
                      <div>
                        <label className="block text-[11px] text-[#8E8E93] mb-1">
                          New ECDSA Owner
                        </label>
                        <input
                          type="text"
                          value={newOwnerInput}
                          onChange={(e) => setNewOwnerInput(e.target.value)}
                          placeholder={address ?? '0x...'}
                          spellCheck={false}
                          className="w-full rounded-md border border-[#232329] bg-[#09090B] px-3 py-2 font-mono text-xs text-[#FAFAFA] placeholder:text-[#52525B] focus:outline-none focus:border-[#8E8E93]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#8E8E93] mb-1">
                          New mlDsaPkHash (bytes32)
                        </label>
                        <input
                          type="text"
                          value={newMlPkHashInput}
                          onChange={(e) => setNewMlPkHashInput(e.target.value)}
                          placeholder="0x..."
                          spellCheck={false}
                          className="w-full rounded-md border border-[#232329] bg-[#09090B] px-3 py-2 font-mono text-xs text-[#FAFAFA] placeholder:text-[#52525B] focus:outline-none focus:border-[#8E8E93]"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3 border-t border-[#232329] pt-3">
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] text-[#8E8E93] mb-1">Asset</label>
                          <select
                            value={rescueAsset}
                            onChange={(e) => setRescueAsset(e.target.value as 'OKB' | Address)}
                            className="w-full rounded-md border border-[#232329] bg-[#09090B] px-2.5 py-2 text-xs text-[#FAFAFA]"
                          >
                            <option value="OKB">OKB</option>
                            {tokenBalances.map((t) => (
                              <option key={t.address} value={t.address}>
                                {t.symbol}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#8E8E93] mb-1">Amount</label>
                          <input
                            type="number"
                            step="any"
                            min="0"
                            value={rescueAmount}
                            onChange={(e) => setRescueAmount(e.target.value)}
                            placeholder="0.0"
                            className="w-full rounded-md border border-[#232329] bg-[#09090B] px-2.5 py-2 font-mono tabular-nums text-xs text-[#FAFAFA]"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#8E8E93] mb-1">
                          Destination Address
                        </label>
                        <input
                          type="text"
                          value={rescueTo}
                          onChange={(e) => setRescueTo(e.target.value)}
                          placeholder={address ?? '0x...'}
                          spellCheck={false}
                          className="w-full rounded-md border border-[#232329] bg-[#09090B] px-3 py-2 font-mono text-xs text-[#FAFAFA] placeholder:text-[#52525B]"
                        />
                      </div>
                    </div>
                  )}

                  {recoveryError && (
                    <div className="border-l-2 border-[#EF4444] pl-3 py-0.5 text-xs text-[#EF4444]">
                      {recoveryError}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={recoveryBusy || !isConnected}
                    className={`w-full rounded-md px-4 py-2.5 text-xs font-medium disabled:opacity-35 transition-colors ${
                      recoveryMode === 'emergency'
                        ? 'bg-[#EF4444] hover:bg-[#DC2626] text-[#FAFAFA]'
                        : 'bg-[#FAFAFA] hover:bg-[#E4E4E7] text-[#09090B]'
                    }`}
                  >
                    {recoveryBusy
                      ? 'Signing SLH-DSA & Simulating…'
                      : recoveryMode === 'recover'
                        ? 'Sign & Recover Vault'
                        : 'Sign & Emergency Withdraw'}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function DashboardPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-6xl px-4 py-16 text-center text-xs text-[#52525B]">
          Loading dashboard…
        </div>
      }
    >
      <DashboardInner />
    </Suspense>
  );
}
