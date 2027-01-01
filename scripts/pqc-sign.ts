/**
 * AEGIS — PQC signing CLI (used by Foundry tests via `vm.ffi`, and by integration scripts).
 *
 * Generates REAL ML-DSA-65 / SLH-DSA-SHA2-128s keys & signatures with @noble/post-quantum@0.7.1.
 * Output: a single 0x-prefixed hex string on stdout (Foundry's ffi decodes it to bytes).
 *
 * Usage:
 *   node pqc-sign.ts mldsa-pk   <seed32Hex>
 *   node pqc-sign.ts mldsa-sign <seed32Hex> <digest32Hex>
 *   node pqc-sign.ts slhdsa-pk   <seed48Hex>
 *   node pqc-sign.ts slhdsa-sign <seed48Hex> <digest32Hex>
 *
 * Installed API (v0.7.1): keygen(seed) -> { publicKey, secretKey }; sign(msg, secretKey, opts).
 * Signing is deterministic (extraEntropy: false) so test runs are reproducible.
 */
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';

function hexToBytes(hex: string, expectedLen: number, label: string): Uint8Array {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (!/^[0-9a-fA-F]*$/.test(clean) || clean.length !== expectedLen * 2) {
    throw new Error(`${label}: expected ${expectedLen} bytes of hex, got "${hex}"`);
  }
  return Uint8Array.from(Buffer.from(clean, 'hex'));
}
const toHex = (b: Uint8Array): string => '0x' + Buffer.from(b).toString('hex');

export function mlDsaKeys(seed: Uint8Array) {
  if (seed.length !== 32) throw new Error('ML-DSA-65 seed must be 32 bytes');
  return ml_dsa65.keygen(seed);
}
export function mlDsaSign(secretKey: Uint8Array, digest: Uint8Array): Uint8Array {
  const sig = ml_dsa65.sign(digest, secretKey, { extraEntropy: false }); // sign(msg, secretKey)
  if (sig.length !== 3309) throw new Error(`bad ML-DSA-65 sig length ${sig.length}`);
  return sig;
}
export function slhDsaKeys(seed: Uint8Array) {
  if (seed.length !== 48) throw new Error('SLH-DSA-SHA2-128s seed must be 48 bytes');
  return slh_dsa_sha2_128s.keygen(seed);
}
export function slhDsaSign(secretKey: Uint8Array, digest: Uint8Array): Uint8Array {
  const sig = slh_dsa_sha2_128s.sign(digest, secretKey, { extraEntropy: false }); // sign(msg, secretKey)
  if (sig.length !== 7856) throw new Error(`bad SLH-DSA-SHA2-128s sig length ${sig.length}`);
  return sig;
}

function cli(argv: string[]): string {
  const [cmd, seedHex, digestHex] = argv;
  switch (cmd) {
    case 'mldsa-pk': {
      const { publicKey, secretKey } = mlDsaKeys(hexToBytes(seedHex, 32, 'seed'));
      secretKey.fill(0);
      return toHex(publicKey);
    }
    case 'mldsa-sign': {
      const { secretKey } = mlDsaKeys(hexToBytes(seedHex, 32, 'seed'));
      try {
        return toHex(mlDsaSign(secretKey, hexToBytes(digestHex, 32, 'digest')));
      } finally {
        secretKey.fill(0);
      }
    }
    case 'slhdsa-pk': {
      const { publicKey, secretKey } = slhDsaKeys(hexToBytes(seedHex, 48, 'seed'));
      secretKey.fill(0);
      return toHex(publicKey);
    }
    case 'slhdsa-sign': {
      const { secretKey } = slhDsaKeys(hexToBytes(seedHex, 48, 'seed'));
      try {
        return toHex(slhDsaSign(secretKey, hexToBytes(digestHex, 32, 'digest')));
      } finally {
        secretKey.fill(0);
      }
    }
    default:
      throw new Error(`unknown command "${cmd}"`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    process.stdout.write(cli(process.argv.slice(2)));
  } catch (err) {
    process.stderr.write(`pqc-sign error: ${(err as Error).message}\n`);
    process.exit(1);
  }
}
