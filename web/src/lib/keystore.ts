/**
 * AEGIS client-side keystore encryption & 36-word BIP-39 SLH-DSA recovery encoding.
 *
 * Keystore format (matches PRD.md Section 4.1):
 *   - KDF: PBKDF2-SHA256, 600,000 iterations, 32-byte random salt
 *   - Cipher: AES-256-GCM, 12-byte random IV
 *   - Plaintext metadata: `publicKeyHash`, `publicKeyHex` (verified BEFORE decrypting!)
 *
 * 36-word SLH-DSA recovery phrase (matches .agents/rules/frontend-custody.md):
 *   - Bytes 0..23  (24 bytes / 192 bits) -> Part A (18 BIP-39 English words, 6-bit checksum)
 *   - Bytes 24..47 (24 bytes / 192 bits) -> Part B (18 BIP-39 English words, 6-bit checksum)
 *
 * Zero storage: nothing secret is ever written to localStorage, sessionStorage, IndexedDB, or cookies.
 */
import { entropyToMnemonic, mnemonicToEntropy, validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english';
import { bytesToHex, hexToBytes, keccak256, type Hex } from 'viem';
import {
  ML_DSA_65_PK_LEN,
  ML_DSA_65_SEED_LEN,
  SLH_DSA_128S_PK_LEN,
  SLH_DSA_128S_SEED_LEN,
  zeroBytes,
} from './pqc';

export const PBKDF2_ITERATIONS = 600_000;
export const MIN_PASSPHRASE_LENGTH = 12;

export type KeystoreScheme = 'ML-DSA-65' | 'SLH-DSA-SHA2-128s';

export interface AegisKeystoreV1 {
  version: 1;
  scheme: KeystoreScheme;
  publicKeyHash: Hex;
  publicKeyHex: Hex;
  crypto: {
    kdf: 'pbkdf2';
    kdfParams: {
      iterations: number;
      hash: 'SHA-256';
      salt: string; // hex without 0x
    };
    cipher: 'AES-256-GCM';
    iv: string; // hex without 0x
    ciphertext: string; // hex without 0x
  };
}

function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('WebCrypto SubtleCrypto API is unavailable in this browser.');
  }
  return subtle;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function bytesToPlainHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function plainHexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (!/^[0-9a-fA-F]*$/.test(clean) || clean.length % 2 !== 0) {
    throw new Error('Invalid hex string in keystore file.');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function deriveAesKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const subtle = getSubtle();
  const encoder = new TextEncoder();
  const passBytes = encoder.encode(passphrase);
  try {
    const keyMaterial = await subtle.importKey('raw', toArrayBuffer(passBytes), 'PBKDF2', false, ['deriveKey']);
    return await subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: toArrayBuffer(salt),
        iterations,
        hash: 'SHA-256',
      },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    );
  } finally {
    zeroBytes(passBytes);
  }
}

/**
 * Encrypts a raw PQ seed (32 B ML-DSA-65 or 48 B SLH-DSA-SHA2-128s) into an AegisKeystoreV1 JSON object.
 * Caller retains responsibility for zeroing `seed` if reused, or `encryptKeystore` leaves it intact.
 */
export async function encryptKeystore(params: {
  scheme: KeystoreScheme;
  seed: Uint8Array;
  publicKeyHex: Hex;
  passphrase: string;
}): Promise<AegisKeystoreV1> {
  if (params.passphrase.length < MIN_PASSPHRASE_LENGTH) {
    throw new Error(`Passphrase must be at least ${MIN_PASSPHRASE_LENGTH} characters.`);
  }
  const expectedSeedLen = params.scheme === 'ML-DSA-65' ? ML_DSA_65_SEED_LEN : SLH_DSA_128S_SEED_LEN;
  if (params.seed.length !== expectedSeedLen) {
    throw new Error(`${params.scheme} seed must be ${expectedSeedLen} bytes.`);
  }
  const pkBytes = hexToBytes(params.publicKeyHex);
  const expectedPkLen = params.scheme === 'ML-DSA-65' ? ML_DSA_65_PK_LEN : SLH_DSA_128S_PK_LEN;
  if (pkBytes.length !== expectedPkLen) {
    throw new Error(`${params.scheme} publicKey must be ${expectedPkLen} bytes.`);
  }

  const salt = new Uint8Array(32);
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(salt);
  globalThis.crypto.getRandomValues(iv);

  const key = await deriveAesKey(params.passphrase, salt, PBKDF2_ITERATIONS);
  const encrypted = new Uint8Array(
    await getSubtle().encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      key,
      toArrayBuffer(params.seed),
    ),
  );

  return {
    version: 1,
    scheme: params.scheme,
    publicKeyHash: keccak256(pkBytes),
    publicKeyHex: bytesToHex(pkBytes),
    crypto: {
      kdf: 'pbkdf2',
      kdfParams: {
        iterations: PBKDF2_ITERATIONS,
        hash: 'SHA-256',
        salt: bytesToPlainHex(salt),
      },
      cipher: 'AES-256-GCM',
      iv: bytesToPlainHex(iv),
      ciphertext: bytesToPlainHex(encrypted),
    },
  };
}

/**
 * Parses and validates an uploaded keystore JSON BEFORE attempting decryption.
 * Checks schema, key lengths, and verifies `keccak256(publicKeyHex) === publicKeyHash`.
 */
export function parseKeystoreJson(rawJson: string, expectedScheme?: KeystoreScheme): AegisKeystoreV1 {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('File is not valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid keystore format.');
  }
  const ks = parsed as Partial<AegisKeystoreV1>;
  if (ks.version !== 1) throw new Error(`Unsupported keystore version: ${String(ks.version)}.`);
  if (ks.scheme !== 'ML-DSA-65' && ks.scheme !== 'SLH-DSA-SHA2-128s') {
    throw new Error(`Unsupported keystore scheme: ${String(ks.scheme)}.`);
  }
  if (expectedScheme && ks.scheme !== expectedScheme) {
    throw new Error(`Expected ${expectedScheme} keystore, got ${ks.scheme}.`);
  }
  if (typeof ks.publicKeyHex !== 'string' || !/^0x[0-9a-fA-F]+$/.test(ks.publicKeyHex)) {
    throw new Error('Keystore missing valid publicKeyHex.');
  }
  if (typeof ks.publicKeyHash !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(ks.publicKeyHash)) {
    throw new Error('Keystore missing valid publicKeyHash.');
  }

  const pkBytes = hexToBytes(ks.publicKeyHex as Hex);
  const expectedPkLen = ks.scheme === 'ML-DSA-65' ? ML_DSA_65_PK_LEN : SLH_DSA_128S_PK_LEN;
  if (pkBytes.length !== expectedPkLen) {
    throw new Error(`Invalid publicKey length (${pkBytes.length} bytes; expected ${expectedPkLen}).`);
  }
  const derivedHash = keccak256(pkBytes);
  if (derivedHash.toLowerCase() !== ks.publicKeyHash.toLowerCase()) {
    throw new Error('Keystore integrity error: keccak256(publicKeyHex) does not match publicKeyHash.');
  }

  const c = ks.crypto;
  if (!c || c.kdf !== 'pbkdf2' || c.cipher !== 'AES-256-GCM') {
    throw new Error('Unsupported keystore cipher or KDF.');
  }
  if (
    !c.kdfParams ||
    c.kdfParams.hash !== 'SHA-256' ||
    typeof c.kdfParams.iterations !== 'number' ||
    c.kdfParams.iterations < 100_000 ||
    typeof c.kdfParams.salt !== 'string' ||
    typeof c.iv !== 'string' ||
    typeof c.ciphertext !== 'string'
  ) {
    throw new Error('Keystore crypto parameters are incomplete or invalid.');
  }

  return ks as AegisKeystoreV1;
}

/**
 * Decrypts a validated keystore into its ephemeral raw seed Uint8Array.
 * Caller MUST zero the returned buffer inside a `finally` block.
 */
export async function decryptKeystore(keystore: AegisKeystoreV1, passphrase: string): Promise<Uint8Array> {
  if (!passphrase) {
    throw new Error('Please enter your keystore passphrase.');
  }
  const salt = plainHexToBytes(keystore.crypto.kdfParams.salt);
  const iv = plainHexToBytes(keystore.crypto.iv);
  const ciphertext = plainHexToBytes(keystore.crypto.ciphertext);
  if (iv.length !== 12) {
    throw new Error('Invalid AES-GCM IV length in keystore.');
  }

  const key = await deriveAesKey(passphrase, salt, keystore.crypto.kdfParams.iterations);
  let plaintext: ArrayBuffer;
  try {
    plaintext = await getSubtle().decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      key,
      toArrayBuffer(ciphertext),
    );
  } catch {
    throw new Error('Incorrect passphrase or corrupted keystore file.');
  }

  const seed = new Uint8Array(plaintext);
  const expectedSeedLen = keystore.scheme === 'ML-DSA-65' ? ML_DSA_65_SEED_LEN : SLH_DSA_128S_SEED_LEN;
  if (seed.length !== expectedSeedLen) {
    zeroBytes(seed);
    throw new Error(`Decrypted seed length mismatch (${seed.length} bytes; expected ${expectedSeedLen}).`);
  }
  return seed;
}

/** Triggers a local browser file download for an exported keystore JSON. */
export function downloadJsonFile(filename: string, data: object): void {
  const blob = new Blob([JSON.stringify(data, null, 2) + '\n'], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// -----------------------------------------------------------------------------
// Two-Part 36-Word BIP-39 SLH-DSA-SHA2-128s Recovery Phrase
// -----------------------------------------------------------------------------

export function normalizeMnemonic(input: string): string {
  return input.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function encodeSLHDSASeedTo36Words(seed48: Uint8Array): {
  partA: string[];
  partB: string[];
  partAMnemonic: string;
  partBMnemonic: string;
} {
  if (seed48.length !== SLH_DSA_128S_SEED_LEN) {
    throw new Error(`SLH-DSA seed must be ${SLH_DSA_128S_SEED_LEN} bytes (got ${seed48.length}).`);
  }
  const chunkA = seed48.slice(0, 24);
  const chunkB = seed48.slice(24, 48);
  try {
    const partAMnemonic = entropyToMnemonic(chunkA, wordlist);
    const partBMnemonic = entropyToMnemonic(chunkB, wordlist);
    const partA = partAMnemonic.split(' ');
    const partB = partBMnemonic.split(' ');
    if (partA.length !== 18 || partB.length !== 18) {
      throw new Error('Unexpected BIP-39 word count while encoding 48-byte SLH-DSA seed.');
    }
    return { partA, partB, partAMnemonic, partBMnemonic };
  } finally {
    zeroBytes(chunkA, chunkB);
  }
}

export interface PartValidation {
  wordCount: number;
  valid: boolean;
  error: string | null;
}

export function validateSingle18WordPart(input: string, label: string): PartValidation {
  const normalized = normalizeMnemonic(input);
  if (!normalized) {
    return { wordCount: 0, valid: false, error: `${label} is empty.` };
  }
  const words = normalized.split(' ');
  if (words.length !== 18) {
    return { wordCount: words.length, valid: false, error: `${label} must be 18 words (currently ${words.length}).` };
  }
  const unknownIndex = words.findIndex((w) => !wordlist.includes(w));
  if (unknownIndex !== -1) {
    return {
      wordCount: 18,
      valid: false,
      error: `${label} word #${unknownIndex + 1} ("${words[unknownIndex]}") is not in the BIP-39 English wordlist.`,
    };
  }
  if (!validateMnemonic(normalized, wordlist)) {
    return {
      wordCount: 18,
      valid: false,
      error: `${label} BIP-39 checksum failed — check word spelling or order.`,
    };
  }
  return { wordCount: 18, valid: true, error: null };
}

export function validate36WordParts(partAInput: string, partBInput: string): {
  partA: PartValidation;
  partB: PartValidation;
  allValid: boolean;
} {
  const partA = validateSingle18WordPart(partAInput, 'Part A (Words 1–18)');
  const partB = validateSingle18WordPart(partBInput, 'Part B (Words 19–36)');
  return { partA, partB, allValid: partA.valid && partB.valid };
}

/**
 * Decodes Part A (18 words) + Part B (18 words) back into the exact 48-byte SLH-DSA seed.
 * Caller MUST zero the returned buffer inside a `finally` block.
 */
export function decode36WordsToSLHDSASeed(partAInput: string, partBInput: string): Uint8Array {
  const check = validate36WordParts(partAInput, partBInput);
  if (!check.allValid) {
    throw new Error(check.partA.error || check.partB.error || 'Invalid 36-word recovery phrase.');
  }
  const entA = mnemonicToEntropy(normalizeMnemonic(partAInput), wordlist);
  const entB = mnemonicToEntropy(normalizeMnemonic(partBInput), wordlist);
  try {
    if (entA.length !== 24 || entB.length !== 24) {
      throw new Error('Decoded recovery phrase halves must be 24 bytes each.');
    }
    const seed = new Uint8Array(48);
    seed.set(entA, 0);
    seed.set(entB, 24);
    return seed;
  } finally {
    zeroBytes(entA, entB);
  }
}

/** SHA-256 hex hash of a normalized word — used for Proof-of-Backup check after wiping plaintext words. */
export async function sha256Word(word: string): Promise<string> {
  const bytes = new TextEncoder().encode(word.trim().toLowerCase());
  try {
    const digest = new Uint8Array(await getSubtle().digest('SHA-256', toArrayBuffer(bytes)));
    return bytesToPlainHex(digest);
  } finally {
    zeroBytes(bytes);
  }
}
