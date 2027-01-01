'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { parseEther, type Address, type Hex } from 'viem';
import { useAccount, usePublicClient, useSwitchChain, useWalletClient } from 'wagmi';
import {
  Shield,
  AlertTriangle,
  Download,
  CheckCircle2,
  Lock,
  KeyRound,
  Trash2,
  Rocket,
  ExternalLink,
  ArrowRight,
  AlertCircle,
} from 'lucide-react';
import { useNetwork } from '@/components/Providers';
import { RecoveryCardPrint } from '@/components/RecoveryCardPrint';
import { KeystoreSignerBox } from '@/components/KeystoreSignerBox';
import { FACTORY_ADDRESSES, explorerTxUrl, getPublicClient } from '@/lib/chains';
import { PQ_VAULT_FACTORY_ABI, decodeVaultError } from '@/lib/contracts';
import {
  deriveMLDSAPublicMaterial,
  deriveSLHDSAPublicKey,
  generateMLDSASeed,
  generateSLHDSASeed,
  verifyMLDSAChallenge,
  zeroBytes,
} from '@/lib/pqc';
import {
  MIN_PASSPHRASE_LENGTH,
  decryptKeystore,
  downloadJsonFile,
  encodeSLHDSASeedTo36Words,
  encryptKeystore,
  sha256Word,
  type AegisKeystoreV1,
} from '@/lib/keystore';

type Step = 1 | 2 | 3 | 4;

interface WordChallenge {
  index1Based: number; // 1..36
  part: 'A' | 'B';
  sha256: string;
}

export default function SetupPage() {
  const { chainId } = useNetwork();
  const { address, isConnected, chainId: walletChainId } = useAccount();
  const { data: walletClient } = useWalletClient();
  const wagmiPublicClient = usePublicClient({ chainId });
  const { switchChain } = useSwitchChain();

  const factoryAddress = FACTORY_ADDRESSES[chainId];

  const [step, setStep] = useState<Step>(1);

  // Step 1: Policy
  const [vaultLabel, setVaultLabel] = useState('');
  const [ecdsaLimitOkb, setEcdsaLimitOkb] = useState('0.5');

  // Step 2: Keygen & Export (ephemeral — zeroed before Step 3)
  const [passphrase, setPassphrase] = useState('');
  const [passphraseConfirm, setPassphraseConfirm] = useState('');
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);

  const [mlPublicKeyHash, setMlPublicKeyHash] = useState<Hex | null>(null);
  const [slhPublicKeyHex, setSlhPublicKeyHex] = useState<Hex | null>(null);
  const [mlKeystoreObj, setMlKeystoreObj] = useState<AegisKeystoreV1 | null>(null);
  const [slhRecoveryObj, setSlhRecoveryObj] = useState<AegisKeystoreV1 | null>(null);
  const [slhWordsPartA, setSlhWordsPartA] = useState<string[] | null>(null);
  const [slhWordsPartB, setSlhWordsPartB] = useState<string[] | null>(null);
  const [mlDownloaded, setMlDownloaded] = useState(false);
  const [slhDownloadedOrPrinted, setSlhDownloadedOrPrinted] = useState(false);

  // Ephemeral ref buffers wiped on transition to Step 3 (stored as SHA-256 word hashes only)
  const [wordChallenges, setWordChallenges] = useState<WordChallenge[]>([]);

  // Step 3: Proof-of-Backup Gate
  const [verifyKeystore, setVerifyKeystore] = useState<AegisKeystoreV1 | null>(null);
  const [verifyPassphrase, setVerifyPassphrase] = useState('');
  const [mlChallengePassed, setMlChallengePassed] = useState(false);
  const [mlChallengeBusy, setMlChallengeBusy] = useState(false);
  const [mlChallengeError, setMlChallengeError] = useState<string | null>(null);

  const [wordInputs, setWordInputs] = useState<[string, string, string]>(['', '', '']);
  const [wordsChallengePassed, setWordsChallengePassed] = useState(false);
  const [wordsChallengeError, setWordsChallengeError] = useState<string | null>(null);

  // Step 4: Deploy
  const [deployBusy, setDeployBusy] = useState(false);
  const [deployError, setDeployError] = useState<string | null>(null);
  const [deployTxHash, setDeployTxHash] = useState<Hex | null>(null);
  const [deployedVault, setDeployedVault] = useState<Address | null>(null);

  const parsedLimitWei = useMemo(() => {
    try {
      const v = parseEther(ecdsaLimitOkb.trim() || '0');
      return v >= 0n ? v : null;
    } catch {
      return null;
    }
  }, [ecdsaLimitOkb]);

  const backupGatePassed = mlChallengePassed && wordsChallengePassed;
  const canDeploy =
    backupGatePassed &&
    isConnected &&
    walletChainId === chainId &&
    !!factoryAddress &&
    !!mlPublicKeyHash &&
    !!slhPublicKeyHex &&
    parsedLimitWei !== null &&
    !deployBusy &&
    !deployedVault;

  const handleGenerateKeys = async () => {
    setGenError(null);
    if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
      setGenError(`Passphrase must be at least ${MIN_PASSPHRASE_LENGTH} characters.`);
      return;
    }
    if (passphrase !== passphraseConfirm) {
      setGenError('Passphrases do not match.');
      return;
    }
    setGenerating(true);
    let mlSeed: Uint8Array | null = null;
    let slhSeed: Uint8Array | null = null;
    try {
      // Yield once so the spinner paints before PBKDF2 (600k iters) runs
      await new Promise((r) => setTimeout(r, 30));

      mlSeed = generateMLDSASeed();
      slhSeed = generateSLHDSASeed();

      const mlPub = deriveMLDSAPublicMaterial(mlSeed);
      const slhPub = deriveSLHDSAPublicKey(slhSeed);

      const mlKs = await encryptKeystore({
        scheme: 'ML-DSA-65',
        seed: mlSeed,
        publicKeyHex: mlPub.publicKeyHex,
        passphrase,
      });

      const slhKs = await encryptKeystore({
        scheme: 'SLH-DSA-SHA2-128s',
        seed: slhSeed,
        publicKeyHex: slhPub.publicKeyHex,
        passphrase,
      });

      const words = encodeSLHDSASeedTo36Words(slhSeed);
      const allWords = [...words.partA, ...words.partB];

      // Pick 3 random distinct indices: guarantee at least one from Part A and one from Part B
      const rnd = new Uint32Array(3);
      crypto.getRandomValues(rnd);
      const idxA = rnd[0] % 18; // 0..17
      const idxB = 18 + (rnd[1] % 18); // 18..35
      let idxC = rnd[2] % 36;
      while (idxC === idxA || idxC === idxB) {
        idxC = (idxC + 1) % 36;
      }
      const chosen = [idxA, idxB, idxC].sort((a, b) => a - b);
      const challenges: WordChallenge[] = await Promise.all(
        chosen.map(async (i) => ({
          index1Based: i + 1,
          part: i < 18 ? 'A' : 'B',
          sha256: await sha256Word(allWords[i]),
        })),
      );

      setMlPublicKeyHash(mlPub.publicKeyHash);
      setSlhPublicKeyHex(slhPub.publicKeyHex);
      setMlKeystoreObj(mlKs);
      setSlhRecoveryObj(slhKs);
      setSlhWordsPartA(words.partA);
      setSlhWordsPartB(words.partB);
      setWordChallenges(challenges);
      setMlDownloaded(false);
      setSlhDownloadedOrPrinted(false);
      setPassphrase('');
      setPassphraseConfirm('');
    } catch (err) {
      setGenError(err instanceof Error ? err.message : 'Key generation failed.');
    } finally {
      // Strictly wipe raw seed buffers immediately after keystore + mnemonic derivation
      zeroBytes(mlSeed, slhSeed);
      setGenerating(false);
    }
  };

  const handleDownloadMlKeystore = () => {
    if (!mlKeystoreObj) return;
    downloadJsonFile('aegis-mldsa-keystore.json', mlKeystoreObj);
    setMlDownloaded(true);
  };

  const handleDownloadSlhRecoveryJson = () => {
    if (!slhRecoveryObj) return;
    downloadJsonFile('aegis-slhdsa-recovery.json', slhRecoveryObj);
    setSlhDownloadedOrPrinted(true);
  };

  // Wipe all in-memory exported keystores & plaintext recovery words before Proof-of-Backup Gate
  const handleWipeAndVerify = () => {
    setMlKeystoreObj(null);
    setSlhRecoveryObj(null);
    setSlhWordsPartA(null);
    setSlhWordsPartB(null);
    setPassphrase('');
    setPassphraseConfirm('');
    setMlChallengePassed(false);
    setWordsChallengePassed(false);
    setVerifyKeystore(null);
    setVerifyPassphrase('');
    setWordInputs(['', '', '']);
    setMlChallengeError(null);
    setWordsChallengeError(null);
    setStep(3);
  };

  const handleVerifyKeystoreChallenge = async () => {
    setMlChallengeError(null);
    if (!verifyKeystore || !mlPublicKeyHash) {
      setMlChallengeError('Upload your downloaded aegis-mldsa-keystore.json file first.');
      return;
    }
    if (!verifyPassphrase) {
      setMlChallengeError('Enter your keystore passphrase.');
      return;
    }
    setMlChallengeBusy(true);
    let seed: Uint8Array | null = null;
    try {
      await new Promise((r) => setTimeout(r, 25));
      seed = await decryptKeystore(verifyKeystore, verifyPassphrase);
      // verifyMLDSAChallenge runs a real local ML-DSA-65 sign+verify and zeroes seed + secretKey in finally
      const ok = verifyMLDSAChallenge(seed, mlPublicKeyHash);
      seed = null;
      if (!ok) {
        setMlChallengeError('Local ML-DSA-65 sign & verify challenge failed.');
        setMlChallengePassed(false);
        return;
      }
      setVerifyPassphrase('');
      setMlChallengePassed(true);
    } catch (err) {
      setMlChallengeError(err instanceof Error ? err.message : 'Keystore verification failed.');
      setMlChallengePassed(false);
    } finally {
      zeroBytes(seed);
      setMlChallengeBusy(false);
    }
  };

  const handleVerifyRecoveryWords = async () => {
    setWordsChallengeError(null);
    if (wordChallenges.length !== 3) {
      setWordsChallengeError('Recovery word challenge unavailable.');
      return;
    }
    for (let i = 0; i < 3; i++) {
      const entered = wordInputs[i].trim().toLowerCase();
      if (!entered) {
        setWordsChallengeError(`Please enter Word #${wordChallenges[i].index1Based}.`);
        return;
      }
      const digest = await sha256Word(entered);
      if (digest !== wordChallenges[i].sha256) {
        setWordsChallengeError(
          `Word #${wordChallenges[i].index1Based} (Part ${wordChallenges[i].part}) does not match your recovery card.`,
        );
        setWordsChallengePassed(false);
        return;
      }
    }
    setWordInputs(['', '', '']);
    setWordsChallengePassed(true);
  };

  const handleDeploy = async () => {
    setDeployError(null);
    if (!canDeploy || !walletClient || !address || !factoryAddress || !mlPublicKeyHash || !slhPublicKeyHex || parsedLimitWei === null) {
      return;
    }
    setDeployBusy(true);
    try {
      const publicClient = wagmiPublicClient ?? getPublicClient(chainId);
      const { request } = await publicClient.simulateContract({
        account: address,
        address: factoryAddress,
        abi: PQ_VAULT_FACTORY_ABI,
        functionName: 'createVault',
        args: [
          address,
          mlPublicKeyHash,
          slhPublicKeyHex,
          parsedLimitWei,
          vaultLabel.trim() || 'AEGIS Smart Vault',
        ],
      });

      const hash = await walletClient.writeContract(request);
      setDeployTxHash(hash);

      const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 });
      if (receipt.status !== 'success') {
        throw new Error('Deployment transaction reverted onchain.');
      }

      const log = receipt.logs.find(
        (l) => l.address.toLowerCase() === factoryAddress.toLowerCase() && l.topics[1],
      );
      if (log?.topics[1]) {
        const vaultAddr = `0x${log.topics[1].slice(26)}` as Address;
        setDeployedVault(vaultAddr);
      } else {
        throw new Error('Vault deployed, but VaultCreated log was not found in receipt.');
      }
    } catch (err) {
      setDeployError(decodeVaultError(err));
    } finally {
      setDeployBusy(false);
    }
  };

  const stepTab = (num: Step, label: string) => {
    const active = step === num;
    const completed = step > num || (num === 4 && !!deployedVault);
    return (
      <div
        className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium ${
          active
            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
            : completed
              ? 'border-[#243044] bg-[#0c1119] text-emerald-400'
              : 'border-[#1c2536] bg-[#0c1119]/60 text-[#64748b]'
        }`}
      >
        <span
          className={`h-5 w-5 rounded-full flex items-center justify-center font-mono text-[10px] ${
            completed ? 'bg-emerald-500 text-[#04110b]' : active ? 'bg-emerald-500/20 text-emerald-300' : 'bg-[#1c2536]'
          }`}
        >
          {completed ? '✓' : num}
        </span>
        <span className="hidden sm:inline">{label}</span>
      </div>
    );
  };

  return (
    <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 py-10 space-y-8">
      <div className="no-print space-y-2">
        <div className="text-xs font-mono uppercase tracking-widest text-emerald-400">
          Non-Custodial Guided Deployment · X Layer ({chainId})
        </div>
        <h1 className="text-3xl font-semibold text-white">Create Your AEGIS Hybrid PQ Vault</h1>
        <p className="text-sm text-[#8a99b3]">
          All post-quantum keys are generated locally in your browser using WebCrypto randomness and encrypted before
          export. Deployment stays strictly locked until you prove you backed up both keys.
        </p>
      </div>

      {/* Step Indicator */}
      <div className="no-print grid grid-cols-4 gap-2.5">
        {stepTab(1, 'Policy')}
        {stepTab(2, 'Keygen & Backup')}
        {stepTab(3, 'Proof-of-Backup')}
        {stepTab(4, 'Deploy Vault')}
      </div>

      {/* STEP 1 — Policy */}
      {step === 1 && (
        <section className="rounded-xl border border-[#1c2536] bg-[#0c1119] p-6 space-y-6">
          <div>
            <h2 className="text-lg font-semibold text-white">Step 1 · Configure Vault Policy</h2>
            <p className="text-sm text-[#8a99b3] mt-1">
              Set a public label and the maximum native OKB spendable per transaction with your regular ECDSA wallet alone.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <label className="block text-xs font-medium text-[#cbd5e1] mb-1.5">
                Vault Label (visible on Public Trust Page)
              </label>
              <input
                type="text"
                value={vaultLabel}
                onChange={(e) => setVaultLabel(e.target.value)}
                placeholder="e.g. Personal Reserve or Treasury"
                maxLength={64}
                className="w-full rounded-lg border border-[#1c2536] bg-[#070a0f] px-3.5 py-2.5 text-sm text-white placeholder:text-[#475569] focus:outline-none focus:border-emerald-500/60"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#cbd5e1] mb-1.5">
                Routine Per-Tx ECDSA Limit (OKB)
              </label>
              <input
                type="number"
                step="any"
                min="0"
                value={ecdsaLimitOkb}
                onChange={(e) => setEcdsaLimitOkb(e.target.value)}
                className="w-full rounded-lg border border-[#1c2536] bg-[#070a0f] px-3.5 py-2.5 font-mono text-sm text-white focus:outline-none focus:border-emerald-500/60"
              />
              {parsedLimitWei === null && (
                <p className="mt-1 text-xs text-rose-400">Enter a valid non-negative OKB amount.</p>
              )}
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-4 text-xs text-amber-200/90">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-400" />
            <div className="space-y-1">
              <div className="font-semibold text-amber-300">ECDSA Exposure Cap Warning</div>
              <p>
                If your everyday wallet is phished or compromised, an attacker could spend up to{' '}
                <span className="font-mono font-semibold text-white">{ecdsaLimitOkb || '0'} OKB per transaction</span>{' '}
                until you trigger Quantum Freeze. All ERC-20 tokens default to a routine limit of{' '}
                <span className="font-mono font-semibold text-white">0</span> (require ML-DSA-65 unless changed later).
              </p>
            </div>
          </div>

          {!factoryAddress && (
            <div className="flex items-start gap-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs text-rose-200">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-rose-400" />
              <span>
                No <code className="font-mono">PQVaultFactory</code> address is configured for X Layer Mainnet (196) yet.
                Switch to Testnet (1952) in the top navbar to deploy and test live vaults.
              </span>
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="button"
              disabled={parsedLimitWei === null}
              onClick={() => setStep(2)}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#04110b] px-5 py-2.5 text-sm font-semibold transition-colors"
            >
              Continue to PQ Key Generation
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </section>
      )}

      {/* STEP 2 — Keygen & Export */}
      {step === 2 && (
        <section className="space-y-6">
          {!mlKeystoreObj && (
            <div className="rounded-xl border border-[#1c2536] bg-[#0c1119] p-6 space-y-5">
              <div>
                <h2 className="text-lg font-semibold text-white">Step 2 · Generate Local Post-Quantum Keys</h2>
                <p className="text-sm text-[#8a99b3] mt-1">
                  Generates a fresh 32-byte <strong className="text-white">ML-DSA-65</strong> active key and an
                  independent 48-byte <strong className="text-white">SLH-DSA-SHA2-128s</strong> cold recovery key
                  directly in your browser.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#cbd5e1] mb-1.5">
                    Keystore Passphrase (min {MIN_PASSPHRASE_LENGTH} chars)
                  </label>
                  <input
                    type="password"
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    placeholder="Choose a strong passphrase"
                    autoComplete="new-password"
                    className="w-full rounded-lg border border-[#1c2536] bg-[#070a0f] px-3.5 py-2.5 text-sm text-white placeholder:text-[#475569] focus:outline-none focus:border-emerald-500/60"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#cbd5e1] mb-1.5">Confirm Passphrase</label>
                  <input
                    type="password"
                    value={passphraseConfirm}
                    onChange={(e) => setPassphraseConfirm(e.target.value)}
                    placeholder="Re-enter passphrase"
                    autoComplete="new-password"
                    className="w-full rounded-lg border border-[#1c2536] bg-[#070a0f] px-3.5 py-2.5 text-sm text-white placeholder:text-[#475569] focus:outline-none focus:border-emerald-500/60"
                  />
                </div>
              </div>

              <div className="text-xs text-[#8a99b3] flex items-center gap-2">
                <Lock className="h-3.5 w-3.5 text-emerald-400" />
                Encrypted with WebCrypto PBKDF2-SHA256 (600,000 iterations) + AES-256-GCM. Never leaves this device.
              </div>

              {genError && (
                <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
                  {genError}
                </div>
              )}

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="text-xs text-[#8a99b3] hover:text-white transition-colors"
                >
                  ← Back to Policy
                </button>
                <button
                  type="button"
                  disabled={generating}
                  onClick={handleGenerateKeys}
                  className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-[#04110b] px-5 py-2.5 text-sm font-semibold transition-colors"
                >
                  <KeyRound className="h-4 w-4" />
                  {generating ? 'Generating & Encrypting (600k PBKDF2)…' : 'Generate ML-DSA & SLH-DSA Keys'}
                </button>
              </div>
            </div>
          )}

          {mlKeystoreObj && mlPublicKeyHash && slhPublicKeyHex && slhWordsPartA && slhWordsPartB && (
            <div className="space-y-6">
              {/* Public commitments */}
              <div className="no-print rounded-xl border border-emerald-500/30 bg-[#0c1119] p-5 space-y-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-emerald-400">
                  <CheckCircle2 className="h-4 w-4" />
                  Keys Generated Locally — Raw Seeds Zeroed from Memory
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
                  <div className="rounded-lg border border-[#1c2536] bg-[#070a0f] p-3">
                    <div className="text-[#8a99b3] text-[10px] uppercase mb-1">ML-DSA-65 Commitment (mlDsaPkHash)</div>
                    <div className="text-white break-all">{mlPublicKeyHash}</div>
                  </div>
                  <div className="rounded-lg border border-[#1c2536] bg-[#070a0f] p-3">
                    <div className="text-[#8a99b3] text-[10px] uppercase mb-1">SLH-DSA-128s Public Key (slhDsaPk)</div>
                    <div className="text-white break-all">{slhPublicKeyHex}</div>
                  </div>
                </div>
              </div>

              {/* Downloads */}
              <div className="no-print grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-xl border border-[#1c2536] bg-[#0c1119] p-5 space-y-3">
                  <div className="text-sm font-semibold text-white">1. Active Keystore (Required)</div>
                  <p className="text-xs text-[#8a99b3]">
                    Encrypted ML-DSA-65 seed for authorizing high-value spends, limit updates, and relayer freezes.
                  </p>
                  <button
                    type="button"
                    onClick={handleDownloadMlKeystore}
                    className={`w-full inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-xs font-semibold transition-colors ${
                      mlDownloaded
                        ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-300'
                        : 'bg-emerald-500 hover:bg-emerald-400 text-[#04110b]'
                    }`}
                  >
                    <Download className="h-4 w-4" />
                    {mlDownloaded ? 'Downloaded aegis-mldsa-keystore.json ✓' : 'Download aegis-mldsa-keystore.json'}
                  </button>
                </div>

                <div className="rounded-xl border border-[#1c2536] bg-[#0c1119] p-5 space-y-3">
                  <div className="text-sm font-semibold text-white">2. Digital Recovery File (Optional Secondary Backup)</div>
                  <p className="text-xs text-[#8a99b3]">
                    Encrypted SLH-DSA-SHA2-128s seed using the same passphrase. Always save the 36-word card below too.
                  </p>
                  <button
                    type="button"
                    onClick={handleDownloadSlhRecoveryJson}
                    className={`w-full inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-xs font-semibold transition-colors border ${
                      slhDownloadedOrPrinted
                        ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                        : 'bg-[#111824] border-[#243044] hover:border-sky-400/50 text-white'
                    }`}
                  >
                    <Download className="h-4 w-4" />
                    {slhDownloadedOrPrinted
                      ? 'Backup Saved aegis-slhdsa-recovery.json ✓'
                      : 'Download aegis-slhdsa-recovery.json'}
                  </button>
                </div>
              </div>

              {/* Printable 36-word recovery card */}
              <RecoveryCardPrint
                vaultLabel={vaultLabel || 'AEGIS Smart Vault'}
                slhDsaPk={slhPublicKeyHex}
                partA={slhWordsPartA}
                partB={slhWordsPartB}
                chainId={chainId}
              />

              <div className="no-print flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-xl border border-[#1c2536] bg-[#0c1119] p-5">
                <label className="inline-flex items-center gap-2.5 text-xs text-[#cbd5e1] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={slhDownloadedOrPrinted}
                    onChange={(e) => setSlhDownloadedOrPrinted(e.target.checked)}
                    className="h-4 w-4 rounded border-[#334155] bg-[#070a0f] accent-emerald-500"
                  />
                  I have written down or printed all 36 SLH-DSA recovery words offline.
                </label>

                <button
                  type="button"
                  disabled={!mlDownloaded || !slhDownloadedOrPrinted}
                  onClick={handleWipeAndVerify}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-[#110a00] px-5 py-2.5 text-xs font-semibold transition-colors"
                >
                  <Trash2 className="h-4 w-4" />
                  Wipe Memory & Proceed to Proof-of-Backup
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* STEP 3 — Mandatory Proof-of-Backup Gate */}
      {step === 3 && (
        <section className="rounded-xl border border-[#1c2536] bg-[#0c1119] p-6 space-y-6">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-amber-400 mb-1">
              <Shield className="h-3.5 w-3.5" />
              Mandatory Anti-Lockout Gate
            </div>
            <h2 className="text-lg font-semibold text-white">Step 3 · Prove Both Backups Before Deploying</h2>
            <p className="text-sm text-[#8a99b3] mt-1">
              In-memory keys and plaintext recovery words have been wiped. Pass both checks below to unlock vault
              deployment.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Check A: ML-DSA keystore re-upload + local sign/verify challenge */}
            <div className="rounded-xl border border-[#1c2536] bg-[#0a0f17] p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">Check 1 · ML-DSA-65 Keystore Challenge</h3>
                {mlChallengePassed && (
                  <span className="inline-flex items-center gap-1 text-xs font-mono text-emerald-400">
                    <CheckCircle2 className="h-4 w-4" /> PASSED
                  </span>
                )}
              </div>

              <KeystoreSignerBox
                expectedMlDsaPkHash={mlPublicKeyHash ?? undefined}
                keystore={verifyKeystore}
                onKeystoreLoaded={setVerifyKeystore}
                passphrase={verifyPassphrase}
                onPassphraseChange={setVerifyPassphrase}
                title="Re-upload aegis-mldsa-keystore.json"
              />

              {mlChallengeError && (
                <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-300">
                  {mlChallengeError}
                </div>
              )}

              <button
                type="button"
                disabled={mlChallengeBusy || mlChallengePassed}
                onClick={handleVerifyKeystoreChallenge}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#04110b] px-4 py-2.5 text-xs font-semibold transition-colors"
              >
                {mlChallengePassed
                  ? 'Local ML-DSA-65 Sign & Verify Passed ✓'
                  : mlChallengeBusy
                    ? 'Decrypting & Signing Challenge…'
                    : 'Run Local ML-DSA-65 Sign & Verify'}
              </button>
            </div>

            {/* Check B: 3 Random SLH-DSA Recovery Words */}
            <div className="rounded-xl border border-[#1c2536] bg-[#0a0f17] p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">Check 2 · 36-Word Recovery Spot-Check</h3>
                {wordsChallengePassed && (
                  <span className="inline-flex items-center gap-1 text-xs font-mono text-emerald-400">
                    <CheckCircle2 className="h-4 w-4" /> PASSED
                  </span>
                )}
              </div>

              <p className="text-xs text-[#8a99b3]">
                Enter the exact words from your offline SLH-DSA-SHA2-128s Recovery Card:
              </p>

              <div className="space-y-3">
                {wordChallenges.map((c, idx) => (
                  <div key={c.index1Based}>
                    <label className="block text-[11px] font-mono text-[#cbd5e1] mb-1">
                      Word #{c.index1Based} <span className="text-[#8a99b3]">(Part {c.part})</span>
                    </label>
                    <input
                      type="text"
                      disabled={wordsChallengePassed}
                      value={wordInputs[idx]}
                      onChange={(e) => {
                        const next = [...wordInputs] as [string, string, string];
                        next[idx] = e.target.value;
                        setWordInputs(next);
                        setWordsChallengeError(null);
                      }}
                      placeholder={`Enter word #${c.index1Based}`}
                      autoComplete="off"
                      spellCheck={false}
                      className="w-full rounded-lg border border-[#1c2536] bg-[#070a0f] px-3 py-2 font-mono text-sm text-white placeholder:text-[#475569] focus:outline-none focus:border-amber-500/60 disabled:opacity-60"
                    />
                  </div>
                ))}
              </div>

              {wordsChallengeError && (
                <div className="rounded-md border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-300">
                  {wordsChallengeError}
                </div>
              )}

              <button
                type="button"
                disabled={wordsChallengePassed}
                onClick={handleVerifyRecoveryWords}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-[#110a00] px-4 py-2.5 text-xs font-semibold transition-colors"
              >
                {wordsChallengePassed ? 'Recovery Words Verified ✓' : 'Verify 3 Recovery Words'}
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-[#1c2536]">
            <span className="text-xs text-[#8a99b3]">
              Deploy Vault remains strictly locked until both checks pass.
            </span>
            <button
              type="button"
              disabled={!backupGatePassed}
              onClick={() => setStep(4)}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-[#04110b] px-5 py-2.5 text-sm font-semibold transition-colors"
            >
              Proceed to Deploy
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </section>
      )}

      {/* STEP 4 — Deploy Vault */}
      {step === 4 && (
        <section className="rounded-xl border border-[#1c2536] bg-[#0c1119] p-6 space-y-6">
          <div>
            <h2 className="text-lg font-semibold text-white">Step 4 · Deploy Your Vault via PQVaultFactory</h2>
            <p className="text-sm text-[#8a99b3] mt-1">
              Deploys your standalone, immutable <code className="font-mono text-white">HybridPQVault</code> contract on X
              Layer ({chainId}) with zero admin keys or upgrade proxies.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
            <div className="rounded-lg border border-[#1c2536] bg-[#070a0f] p-3">
              <div className="text-[#8a99b3] text-[10px] uppercase mb-1">Vault Label</div>
              <div className="text-white">{vaultLabel.trim() || 'AEGIS Smart Vault'}</div>
            </div>
            <div className="rounded-lg border border-[#1c2536] bg-[#070a0f] p-3">
              <div className="text-[#8a99b3] text-[10px] uppercase mb-1">Per-Tx ECDSA Limit</div>
              <div className="text-emerald-300">{ecdsaLimitOkb} OKB (ERC-20 default: 0)</div>
            </div>
            <div className="rounded-lg border border-[#1c2536] bg-[#070a0f] p-3">
              <div className="text-[#8a99b3] text-[10px] uppercase mb-1">mlDsaPkHash</div>
              <div className="text-white break-all">{mlPublicKeyHash}</div>
            </div>
            <div className="rounded-lg border border-[#1c2536] bg-[#070a0f] p-3">
              <div className="text-[#8a99b3] text-[10px] uppercase mb-1">slhDsaPk</div>
              <div className="text-white break-all">{slhPublicKeyHex}</div>
            </div>
          </div>

          {!isConnected && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3.5 text-xs text-amber-200">
              Connect your wallet in the top navbar to deploy your vault.
            </div>
          )}

          {isConnected && walletChainId !== chainId && (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3.5 text-xs text-amber-200">
              <span>Your wallet is on chain {walletChainId}. Switch to X Layer ({chainId}) to deploy.</span>
              <button
                type="button"
                onClick={() => switchChain({ chainId })}
                className="shrink-0 rounded bg-amber-500 text-[#110a00] px-3 py-1.5 font-semibold"
              >
                Switch Network
              </button>
            </div>
          )}

          {deployError && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3.5 text-xs text-rose-300 break-words">
              {deployError}
            </div>
          )}

          {deployedVault ? (
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-5 space-y-4">
              <div className="flex items-center gap-2 text-base font-semibold text-emerald-300">
                <CheckCircle2 className="h-5 w-5" />
                Vault Deployed & Verified Authentic
              </div>
              <div className="text-xs font-mono text-white break-all">Vault Address: {deployedVault}</div>
              {deployTxHash && (
                <a
                  href={explorerTxUrl(chainId, deployTxHash)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-mono text-emerald-300 hover:underline"
                >
                  View Deploy Tx on OKLink <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
              <div className="flex flex-wrap gap-3 pt-1">
                <Link
                  href={`/dashboard?vault=${deployedVault}`}
                  className="inline-flex items-center gap-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#04110b] px-4 py-2 text-xs font-semibold"
                >
                  Open Vault Dashboard <ArrowRight className="h-3.5 w-3.5" />
                </Link>
                <Link
                  href={`/vault/${deployedVault}?chain=${chainId}`}
                  className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-[#0c1119] text-emerald-300 px-4 py-2 text-xs font-medium"
                >
                  Open Public Trust Page <ExternalLink className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>
          ) : (
            <button
              type="button"
              disabled={!canDeploy}
              onClick={handleDeploy}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-[#04110b] px-5 py-3 text-sm font-semibold transition-colors"
            >
              <Rocket className="h-4 w-4" />
              {deployBusy
                ? 'Deploying Vault on X Layer…'
                : backupGatePassed
                  ? `Deploy Vault on X Layer (${chainId})`
                  : 'Locked — Pass Proof-of-Backup Gate First'}
            </button>
          )}
        </section>
      )}
    </div>
  );
}
