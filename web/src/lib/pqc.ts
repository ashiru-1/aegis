/**
 * AEGIS client-side post-quantum cryptography helpers.
 *
 * Uses @noble/post-quantum@0.7.1 with API parameter order proven live on X Layer in Gate 1:
 *   - keygen(seed) -> { publicKey, secretKey }
 *   - sign(msg, secretKey) -> signature
 *   - verify(sig, msg, publicKey) -> boolean
 *
 * Memory hygiene: every ephemeral seed and expanded secretKey buffer is zeroed
 * inside a `finally` block. Nothing secret is ever stored or transmitted.
 */
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';
import { hexToBytes, keccak256, toHex, type Hex } from 'viem';

export const ML_DSA_65_SEED_LEN = 32;
export const ML_DSA_65_PK_LEN = 1952;
export const ML_DSA_65_SIG_LEN = 3309;

export const SLH_DSA_128S_SEED_LEN = 48;
export const SLH_DSA_128S_PK_LEN = 32;
export const SLH_DSA_128S_SIG_LEN = 7856;

export function zeroBytes(...buffers: Array<Uint8Array | null | undefined>): void {
  for (const buf of buffers) {
    if (buf) buf.fill(0);
  }
}

function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj || typeof cryptoObj.getRandomValues !== 'function') {
    throw new Error('Secure WebCrypto randomness (crypto.getRandomValues) is unavailable.');
  }
  cryptoObj.getRandomValues(out);
  return out;
}

export function generateMLDSASeed(): Uint8Array {
  return randomBytes(ML_DSA_65_SEED_LEN);
}

export function generateSLHDSASeed(): Uint8Array {
  return randomBytes(SLH_DSA_128S_SEED_LEN);
}

/**
 * Derives ML-DSA-65 public key and its keccak256 hash from a 32-byte seed.
 * Zeroes `secretKey` immediately in `finally`. Does NOT zero the caller's `seed`.
 */
export function deriveMLDSAPublicMaterial(seed: Uint8Array): { publicKey: Uint8Array; publicKeyHex: Hex; publicKeyHash: Hex } {
  if (seed.length !== ML_DSA_65_SEED_LEN) {
    throw new Error(`ML-DSA-65 seed must be ${ML_DSA_65_SEED_LEN} bytes (got ${seed.length}).`);
  }
  const { publicKey, secretKey } = ml_dsa65.keygen(seed);
  try {
    if (publicKey.length !== ML_DSA_65_PK_LEN) {
      throw new Error(`Unexpected ML-DSA-65 public key length: ${publicKey.length}`);
    }
    const pkCopy = Uint8Array.from(publicKey);
    return {
      publicKey: pkCopy,
      publicKeyHex: toHex(pkCopy),
      publicKeyHash: keccak256(pkCopy),
    };
  } finally {
    zeroBytes(secretKey);
  }
}

/**
 * Derives the 32-byte SLH-DSA-SHA2-128s public key from a 48-byte seed.
 * Zeroes `secretKey` immediately in `finally`. Does NOT zero the caller's `seed`.
 */
export function deriveSLHDSAPublicKey(seed: Uint8Array): { publicKey: Uint8Array; publicKeyHex: Hex } {
  if (seed.length !== SLH_DSA_128S_SEED_LEN) {
    throw new Error(`SLH-DSA-SHA2-128s seed must be ${SLH_DSA_128S_SEED_LEN} bytes (got ${seed.length}).`);
  }
  const { publicKey, secretKey } = slh_dsa_sha2_128s.keygen(seed);
  try {
    if (publicKey.length !== SLH_DSA_128S_PK_LEN) {
      throw new Error(`Unexpected SLH-DSA-SHA2-128s public key length: ${publicKey.length}`);
    }
    const pkCopy = Uint8Array.from(publicKey);
    return {
      publicKey: pkCopy,
      publicKeyHex: toHex(pkCopy),
    };
  } finally {
    zeroBytes(secretKey);
  }
}

/**
 * Signs a 32-byte digest with ML-DSA-65 and ALWAYS zeroes both `seed` and `secretKey` in `finally`.
 */
export function signWithMLDSASeed(
  seed: Uint8Array,
  digestHex: Hex,
): { publicKeyHex: Hex; publicKeyHash: Hex; signatureHex: Hex } {
  if (seed.length !== ML_DSA_65_SEED_LEN) {
    zeroBytes(seed);
    throw new Error(`ML-DSA-65 seed must be ${ML_DSA_65_SEED_LEN} bytes.`);
  }
  const digest = hexToBytes(digestHex);
  if (digest.length !== 32) {
    zeroBytes(seed);
    throw new Error(`Digest must be 32 bytes (got ${digest.length}).`);
  }
  let secretKey: Uint8Array | null = null;
  try {
    const keys = ml_dsa65.keygen(seed);
    secretKey = keys.secretKey;
    const sig = ml_dsa65.sign(digest, secretKey); // sign(msg, secretKey)
    if (sig.length !== ML_DSA_65_SIG_LEN) {
      throw new Error(`Unexpected ML-DSA-65 signature length: ${sig.length}`);
    }
    const pkCopy = Uint8Array.from(keys.publicKey);
    return {
      publicKeyHex: toHex(pkCopy),
      publicKeyHash: keccak256(pkCopy),
      signatureHex: toHex(sig),
    };
  } finally {
    zeroBytes(secretKey, seed);
  }
}

/**
 * Signs a 32-byte digest with SLH-DSA-SHA2-128s and ALWAYS zeroes both `seed` and `secretKey` in `finally`.
 */
export function signWithSLHDSASeed(
  seed: Uint8Array,
  digestHex: Hex,
): { publicKeyHex: Hex; signatureHex: Hex } {
  if (seed.length !== SLH_DSA_128S_SEED_LEN) {
    zeroBytes(seed);
    throw new Error(`SLH-DSA-SHA2-128s seed must be ${SLH_DSA_128S_SEED_LEN} bytes.`);
  }
  const digest = hexToBytes(digestHex);
  if (digest.length !== 32) {
    zeroBytes(seed);
    throw new Error(`Digest must be 32 bytes (got ${digest.length}).`);
  }
  let secretKey: Uint8Array | null = null;
  try {
    const keys = slh_dsa_sha2_128s.keygen(seed);
    secretKey = keys.secretKey;
    const sig = slh_dsa_sha2_128s.sign(digest, secretKey); // sign(msg, secretKey)
    if (sig.length !== SLH_DSA_128S_SIG_LEN) {
      throw new Error(`Unexpected SLH-DSA-SHA2-128s signature length: ${sig.length}`);
    }
    const pkCopy = Uint8Array.from(keys.publicKey);
    return {
      publicKeyHex: toHex(pkCopy),
      signatureHex: toHex(sig),
    };
  } finally {
    zeroBytes(secretKey, seed);
  }
}

/**
 * Proof-of-Backup challenge: signs a fresh random 32-byte message with the decrypted ML-DSA-65 seed,
 * verifies locally against the expected `publicKeyHash`, and zeroes all secret buffers in `finally`.
 */
export function verifyMLDSAChallenge(seed: Uint8Array, expectedPublicKeyHash: Hex): boolean {
  const challenge = randomBytes(32);
  let secretKey: Uint8Array | null = null;
  try {
    const keys = ml_dsa65.keygen(seed);
    secretKey = keys.secretKey;
    const derivedHash = keccak256(keys.publicKey);
    if (derivedHash.toLowerCase() !== expectedPublicKeyHash.toLowerCase()) {
      return false;
    }
    const sig = ml_dsa65.sign(challenge, secretKey);
    return ml_dsa65.verify(sig, challenge, keys.publicKey);
  } finally {
    zeroBytes(secretKey, seed);
  }
}
