'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { parseEther, type Address, type Hex } from 'viem';
import { useAccount, usePublicClient, useSwitchChain, useWalletClient } from 'wagmi';
import { ArrowRight, Check, Download, ExternalLink } from 'lucide-react';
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

const STEPS: Array<{ num: Step; label: string }> = [
  { num: 1, label: 'Policy' },
  { num: 2, label: 'Keys' },
  { num: 3, label: 'Verify' },
  { num: 4, label: 'Deploy' },
];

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

  // Stored as SHA-256 word hashes only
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
      const idxA = rnd[0] % 18;
      const idxB = 18 + (rnd[1] % 18);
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
        setWordsChallengeError(`Enter Word #${wordChallenges[i].index1Based}.`);
        return;
      }
      const digest = await sha256Word(entered);
      if (digest !== wordChallenges[i].sha256) {
        setWordsChallengeError(
          `Word #${wordChallenges[i].index1Based} (Part ${wordChallenges[i].part}) does not match.`,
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
    if (
      !canDeploy ||
      !walletClient ||
      !address ||
      !factoryAddress ||
      !mlPublicKeyHash ||
      !slhPublicKeyHex ||
      parsedLimitWei === null
    ) {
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

  return (
    <div className="mx-auto max-w-xl px-4 sm:px-6 py-12 space-y-8">
      <div className="no-print space-y-1">
        <div className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#52525B]">
          X Layer ({chainId}) · Non-Custodial Setup
        </div>
        <h1 className="text-2xl font-semibold tracking-tight text-[#FAFAFA]">Create Vault</h1>
      </div>

      {/* Horizontal 4-step indicator */}
      <div className="no-print flex items-center justify-between border-b border-[#232329] pb-4 text-xs">
        {STEPS.map((s, idx) => {
          const active = step === s.num;
          const done = step > s.num || (s.num === 4 && !!deployedVault);
          return (
            <div key={s.num} className="flex items-center gap-2">
              <span
                className={`font-mono tabular-nums ${
                  active ? 'text-[#FAFAFA] font-medium' : done ? 'text-[#22C55E]' : 'text-[#52525B]'
                }`}
              >
                {s.num}. {s.label}
              </span>
              {idx < STEPS.length - 1 && <span className="text-[#52525B] select-none">→</span>}
            </div>
          );
        })}
      </div>

      {/* STEP 1 — Policy */}
      {step === 1 && (
        <section className="space-y-6">
          <div className="space-y-4">
            <div>
              <label htmlFor="vault-label" className="block text-xs font-medium text-[#FAFAFA] mb-1.5">
                Vault Label
              </label>
              <input
                id="vault-label"
                type="text"
                value={vaultLabel}
                onChange={(e) => setVaultLabel(e.target.value)}
                placeholder="Treasury or Personal Reserve"
                maxLength={64}
                className="w-full rounded-md border border-[#232329] bg-[#111113] px-3 py-2.5 text-sm text-[#FAFAFA] placeholder:text-[#52525B] focus:outline-none focus:border-[#8E8E93]"
              />
              <p className="mt-1 text-[11px] text-[#52525B]">
                Displayed publicly on /vault/[address].
              </p>
            </div>

            <div>
              <label htmlFor="ecdsa-limit" className="block text-xs font-medium text-[#FAFAFA] mb-1.5">
                Routine Per-Tx ECDSA Limit (OKB)
              </label>
              <input
                id="ecdsa-limit"
                type="number"
                step="any"
                min="0"
                value={ecdsaLimitOkb}
                onChange={(e) => setEcdsaLimitOkb(e.target.value)}
                className="w-full rounded-md border border-[#232329] bg-[#111113] px-3 py-2.5 font-mono tabular-nums text-sm text-[#FAFAFA] focus:outline-none focus:border-[#8E8E93]"
              />
              {parsedLimitWei === null && (
                <p className="mt-1 text-xs text-[#EF4444]">Enter a valid non-negative OKB amount.</p>
              )}
            </div>
          </div>

          <div className="border-l-2 border-[#F59E0B] pl-3.5 py-0.5 text-xs text-[#8E8E93] leading-relaxed">
            If your regular wallet is compromised, an attacker can spend up to{' '}
            <span className="font-mono tabular-nums text-[#FAFAFA]">
              {ecdsaLimitOkb || '0'} OKB/tx
            </span>{' '}
            until Quantum Freeze is triggered. All ERC-20 tokens default to a routine cap of{' '}
            <span className="font-mono text-[#FAFAFA]">0</span>.
          </div>

          {!factoryAddress && (
            <div className="border-l-2 border-[#EF4444] pl-3.5 py-0.5 text-xs text-[#EF4444]">
              No PQVaultFactory configured for X Layer Mainnet (196). Switch to Testnet (1952) to
              deploy.
            </div>
          )}

          <button
            type="button"
            disabled={parsedLimitWei === null}
            onClick={() => setStep(2)}
            className="w-full inline-flex items-center justify-center gap-2 rounded-md bg-[#FAFAFA] hover:bg-[#E4E4E7] disabled:opacity-40 text-[#09090B] px-4 py-2.5 text-xs font-medium transition-colors"
          >
            Continue to Key Generation
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </section>
      )}

      {/* STEP 2 — Keygen & Export */}
      {step === 2 && (
        <section className="space-y-6">
          {!mlKeystoreObj && (
            <div className="space-y-5">
              <p className="text-xs text-[#8E8E93] leading-relaxed">
                Generates a 32-byte ML-DSA-65 active key and an independent 48-byte
                SLH-DSA-SHA2-128s cold recovery key locally. Encrypted with PBKDF2-SHA256 (600,000
                iterations) + AES-256-GCM before export.
              </p>

              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-[#FAFAFA] mb-1.5">
                    Keystore Passphrase (min {MIN_PASSPHRASE_LENGTH} chars)
                  </label>
                  <input
                    type="password"
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    placeholder="Choose a strong passphrase"
                    autoComplete="new-password"
                    className="w-full rounded-md border border-[#232329] bg-[#111113] px-3 py-2.5 text-sm text-[#FAFAFA] placeholder:text-[#52525B] focus:outline-none focus:border-[#8E8E93]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#FAFAFA] mb-1.5">
                    Confirm Passphrase
                  </label>
                  <input
                    type="password"
                    value={passphraseConfirm}
                    onChange={(e) => setPassphraseConfirm(e.target.value)}
                    placeholder="Re-enter passphrase"
                    autoComplete="new-password"
                    className="w-full rounded-md border border-[#232329] bg-[#111113] px-3 py-2.5 text-sm text-[#FAFAFA] placeholder:text-[#52525B] focus:outline-none focus:border-[#8E8E93]"
                  />
                </div>
              </div>

              {genError && (
                <div className="border-l-2 border-[#EF4444] pl-3 py-0.5 text-xs text-[#EF4444]">
                  {genError}
                </div>
              )}

              <div className="flex items-center justify-between gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="text-xs text-[#8E8E93] hover:text-[#FAFAFA] transition-colors"
                >
                  Back
                </button>
                <button
                  type="button"
                  disabled={generating}
                  onClick={handleGenerateKeys}
                  className="inline-flex items-center justify-center rounded-md bg-[#FAFAFA] hover:bg-[#E4E4E7] disabled:opacity-50 text-[#09090B] px-5 py-2.5 text-xs font-medium transition-colors"
                >
                  {generating ? 'Generating & Encrypting…' : 'Generate Keys'}
                </button>
              </div>
            </div>
          )}

          {mlKeystoreObj && mlPublicKeyHash && slhPublicKeyHex && slhWordsPartA && slhWordsPartB && (
            <div className="space-y-6">
              {/* Public commitments */}
              <div className="no-print border-t border-b border-[#232329] divide-y divide-[#232329] text-[11px] font-mono tabular-nums">
                <div className="py-3 flex flex-col gap-1">
                  <span className="text-[#52525B] uppercase font-sans text-[10px] tracking-wider">
                    mlDsaPkHash (FIPS 204)
                  </span>
                  <span className="text-[#FAFAFA] break-all">{mlPublicKeyHash}</span>
                </div>
                <div className="py-3 flex flex-col gap-1">
                  <span className="text-[#52525B] uppercase font-sans text-[10px] tracking-wider">
                    slhDsaPk (FIPS 205)
                  </span>
                  <span className="text-[#FAFAFA] break-all">{slhPublicKeyHex}</span>
                </div>
              </div>

              {/* Downloads */}
              <div className="no-print space-y-2.5">
                <button
                  type="button"
                  onClick={handleDownloadMlKeystore}
                  className={`w-full flex items-center justify-between rounded-md px-4 py-2.5 text-xs font-medium transition-colors ${
                    mlDownloaded
                      ? 'border border-[#232329] bg-[#111113] text-[#22C55E]'
                      : 'bg-[#FAFAFA] hover:bg-[#E4E4E7] text-[#09090B]'
                  }`}
                >
                  <span className="font-mono">aegis-mldsa-keystore.json</span>
                  <span className="inline-flex items-center gap-1.5">
                    {mlDownloaded ? (
                      <>
                        <Check className="h-3.5 w-3.5" /> Downloaded
                      </>
                    ) : (
                      <>
                        <Download className="h-3.5 w-3.5" /> Download (Required)
                      </>
                    )}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handleDownloadSlhRecoveryJson}
                  className="w-full flex items-center justify-between rounded-md border border-[#232329] bg-[#111113] hover:bg-[#18181B] px-4 py-2.5 text-xs text-[#FAFAFA] transition-colors"
                >
                  <span className="font-mono text-[#8E8E93]">aegis-slhdsa-recovery.json</span>
                  <span className="inline-flex items-center gap-1.5 text-[#8E8E93]">
                    {slhDownloadedOrPrinted ? (
                      <span className="text-[#22C55E] inline-flex items-center gap-1">
                        <Check className="h-3.5 w-3.5" /> Saved
                      </span>
                    ) : (
                      <>
                        <Download className="h-3.5 w-3.5" /> Optional Backup
                      </>
                    )}
                  </span>
                </button>
              </div>

              {/* Printable 3x6 Part A / 3x6 Part B recovery card */}
              <RecoveryCardPrint
                vaultLabel={vaultLabel || 'AEGIS Smart Vault'}
                slhDsaPk={slhPublicKeyHex}
                partA={slhWordsPartA}
                partB={slhWordsPartB}
                chainId={chainId}
              />

              <div className="no-print space-y-4 pt-2 border-t border-[#232329]">
                <label className="flex items-start gap-2.5 text-xs text-[#8E8E93] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={slhDownloadedOrPrinted}
                    onChange={(e) => setSlhDownloadedOrPrinted(e.target.checked)}
                    className="mt-0.5 h-3.5 w-3.5 rounded-[3px] border border-[#232329] bg-[#111113] accent-[#FAFAFA]"
                  />
                  <span>I have saved or printed all 36 recovery words offline.</span>
                </label>

                <button
                  type="button"
                  disabled={!mlDownloaded || !slhDownloadedOrPrinted}
                  onClick={handleWipeAndVerify}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-md bg-[#FAFAFA] hover:bg-[#E4E4E7] disabled:opacity-35 text-[#09090B] px-4 py-2.5 text-xs font-medium transition-colors"
                >
                  Wipe Memory & Continue to Verify
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* STEP 3 — Mandatory Proof-of-Backup Gate */}
      {step === 3 && (
        <section className="space-y-8">
          <p className="text-xs text-[#8E8E93] leading-relaxed">
            In-memory keys and recovery words have been cleared. Complete both checks below to unlock
            vault deployment.
          </p>

          {/* Check 1 */}
          <div className="rounded-md border border-[#232329] bg-[#111113] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-[#FAFAFA] uppercase tracking-wider">
                Check 1 · ML-DSA-65 Keystore
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 text-[11px] font-mono ${
                  mlChallengePassed ? 'text-[#22C55E]' : 'text-[#52525B]'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    mlChallengePassed ? 'bg-[#22C55E]' : 'bg-[#52525B]'
                  }`}
                />
                {mlChallengePassed ? 'PASSED' : 'PENDING'}
              </span>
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
              <div className="border-l-2 border-[#EF4444] pl-3 py-0.5 text-xs text-[#EF4444]">
                {mlChallengeError}
              </div>
            )}

            <button
              type="button"
              disabled={mlChallengeBusy || mlChallengePassed}
              onClick={handleVerifyKeystoreChallenge}
              className="w-full rounded-md border border-[#232329] bg-[#09090B] hover:bg-[#18181B] disabled:opacity-50 text-[#FAFAFA] px-4 py-2 text-xs font-medium transition-colors"
            >
              {mlChallengePassed
                ? 'Sign & Verify Passed'
                : mlChallengeBusy
                  ? 'Decrypting & Signing…'
                  : 'Run Local Sign & Verify Challenge'}
            </button>
          </div>

          {/* Check 2 */}
          <div className="rounded-md border border-[#232329] bg-[#111113] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-[#FAFAFA] uppercase tracking-wider">
                Check 2 · 36-Word Spot-Check
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 text-[11px] font-mono ${
                  wordsChallengePassed ? 'text-[#22C55E]' : 'text-[#52525B]'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    wordsChallengePassed ? 'bg-[#22C55E]' : 'bg-[#52525B]'
                  }`}
                />
                {wordsChallengePassed ? 'PASSED' : 'PENDING'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {wordChallenges.map((c, idx) => (
                <div key={c.index1Based}>
                  <label className="block text-[11px] font-mono tabular-nums text-[#8E8E93] mb-1">
                    Word #{c.index1Based} ({c.part})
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
                    placeholder={`#${c.index1Based}`}
                    autoComplete="off"
                    spellCheck={false}
                    className="w-full rounded-md border border-[#232329] bg-[#09090B] px-3 py-2 font-mono text-xs text-[#FAFAFA] placeholder:text-[#52525B] focus:outline-none focus:border-[#8E8E93] disabled:opacity-50"
                  />
                </div>
              ))}
            </div>

            {wordsChallengeError && (
              <div className="border-l-2 border-[#EF4444] pl-3 py-0.5 text-xs text-[#EF4444]">
                {wordsChallengeError}
              </div>
            )}

            <button
              type="button"
              disabled={wordsChallengePassed}
              onClick={handleVerifyRecoveryWords}
              className="w-full rounded-md border border-[#232329] bg-[#09090B] hover:bg-[#18181B] disabled:opacity-50 text-[#FAFAFA] px-4 py-2 text-xs font-medium transition-colors"
            >
              {wordsChallengePassed ? 'Words Verified' : 'Verify 3 Recovery Words'}
            </button>
          </div>

          <button
            type="button"
            disabled={!backupGatePassed}
            onClick={() => setStep(4)}
            className="w-full inline-flex items-center justify-center gap-2 rounded-md bg-[#FAFAFA] hover:bg-[#E4E4E7] disabled:opacity-35 text-[#09090B] px-4 py-2.5 text-xs font-medium transition-colors"
          >
            {backupGatePassed ? 'Continue to Deploy' : 'Complete Both Checks to Continue'}
            {backupGatePassed && <ArrowRight className="h-3.5 w-3.5" />}
          </button>
        </section>
      )}

      {/* STEP 4 — Deploy Vault */}
      {step === 4 && (
        <section className="space-y-6">
          <div className="border-t border-b border-[#232329] divide-y divide-[#232329] text-xs">
            <div className="py-3 flex justify-between gap-4">
              <span className="text-[#8E8E93]">Label</span>
              <span className="text-[#FAFAFA]">{vaultLabel.trim() || 'AEGIS Smart Vault'}</span>
            </div>
            <div className="py-3 flex justify-between gap-4">
              <span className="text-[#8E8E93]">Network</span>
              <span className="font-mono tabular-nums text-[#FAFAFA]">X Layer ({chainId})</span>
            </div>
            <div className="py-3 flex justify-between gap-4">
              <span className="text-[#8E8E93]">ECDSA Limit</span>
              <span className="font-mono tabular-nums text-[#FAFAFA]">
                {ecdsaLimitOkb} OKB (ERC-20: 0)
              </span>
            </div>
            <div className="py-3 flex flex-col gap-1">
              <span className="text-[#8E8E93]">mlDsaPkHash</span>
              <span className="font-mono tabular-nums text-[11px] text-[#FAFAFA] break-all">
                {mlPublicKeyHash}
              </span>
            </div>
            <div className="py-3 flex flex-col gap-1">
              <span className="text-[#8E8E93]">slhDsaPk</span>
              <span className="font-mono tabular-nums text-[11px] text-[#FAFAFA] break-all">
                {slhPublicKeyHex}
              </span>
            </div>
          </div>

          {!isConnected && (
            <div className="border-l-2 border-[#F59E0B] pl-3 py-0.5 text-xs text-[#8E8E93]">
              Connect your wallet in the top bar to deploy.
            </div>
          )}

          {isConnected && walletChainId !== chainId && (
            <div className="flex items-center justify-between gap-3 border-l-2 border-[#F59E0B] pl-3 py-1 text-xs text-[#8E8E93]">
              <span>Wallet on chain {walletChainId}. Switch to X Layer ({chainId}).</span>
              <button
                type="button"
                onClick={() => switchChain({ chainId })}
                className="shrink-0 rounded-md border border-[#232329] bg-[#111113] px-3 py-1 text-xs text-[#FAFAFA] hover:bg-[#18181B]"
              >
                Switch
              </button>
            </div>
          )}

          {deployError && (
            <div className="border-l-2 border-[#EF4444] pl-3 py-0.5 text-xs text-[#EF4444] break-words">
              {deployError}
            </div>
          )}

          {deployedVault ? (
            <div className="rounded-md border border-[#232329] bg-[#111113] p-5 space-y-4">
              <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[#22C55E]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#22C55E]" />
                Vault Deployed
              </div>
              <div className="font-mono tabular-nums text-xs text-[#FAFAFA] break-all">
                {deployedVault}
              </div>
              {deployTxHash && (
                <a
                  href={explorerTxUrl(chainId, deployTxHash)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-[11px] text-[#8E8E93] hover:text-[#FAFAFA]"
                >
                  View transaction on OKLink <ExternalLink className="h-3 w-3" />
                </a>
              )}
              <div className="flex flex-wrap gap-2 pt-2 border-t border-[#232329]">
                <Link
                  href={`/dashboard?vault=${deployedVault}`}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#FAFAFA] hover:bg-[#E4E4E7] text-[#09090B] px-4 py-2 text-xs font-medium"
                >
                  Open Dashboard <ArrowRight className="h-3.5 w-3.5" />
                </Link>
                <Link
                  href={`/vault/${deployedVault}?chain=${chainId}`}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#232329] bg-[#09090B] hover:bg-[#18181B] text-[#FAFAFA] px-4 py-2 text-xs font-medium"
                >
                  Public Trust Page <ExternalLink className="h-3 w-3" />
                </Link>
              </div>
            </div>
          ) : (
            <button
              type="button"
              disabled={!canDeploy}
              onClick={handleDeploy}
              className="w-full inline-flex items-center justify-center rounded-md bg-[#FAFAFA] hover:bg-[#E4E4E7] disabled:opacity-35 text-[#09090B] px-4 py-2.5 text-xs font-medium transition-colors"
            >
              {deployBusy
                ? 'Deploying Vault…'
                : backupGatePassed
                  ? `Deploy Vault on X Layer (${chainId})`
                  : 'Locked — Complete Verification First'}
            </button>
          )}
        </section>
      )}
    </div>
  );
}
