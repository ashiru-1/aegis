/**
 * AEGIS — Gate 1 live precompile smoke test.
 *
 * Generates REAL ML-DSA-65 (FIPS 204) and SLH-DSA-SHA2-128s (FIPS 205) keys and
 * signatures with @noble/post-quantum@0.7.1, then verifies them against X Layer's
 * LIVE native precompiles via raw JSON-RPC `eth_call` on Testnet (1952) and
 * Mainnet (196). No mocks, no fallbacks: any unexpected result exits non-zero.
 *
 * Installed API (checked in node_modules/@noble/post-quantum/utils.d.ts, v0.7.1):
 *   keygen(seed?) -> { publicKey, secretKey }
 *   sign(msg, secretKey, opts?) -> signature          // msg FIRST, secretKey SECOND
 *   verify(sig, msg, publicKey, opts?) -> boolean
 *
 * Run: pnpm smoke   (or: node smoke-test-pqc.ts — Node >= 23 strips TS types natively)
 */
import { writeFileSync } from 'node:fs';
import { setDefaultResultOrder } from 'node:dns';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';
import { concat, hexToBigInt, keccak256, toBytes, toHex, type Hex } from 'viem';

// ── Exact X Layer constants (AGENTS.md) ────────────────────────────────────────
const NETWORKS = [
  { name: 'X Layer Testnet', chainId: 1952, rpc: 'https://testrpc.xlayer.tech/terigon' },
  { name: 'X Layer Mainnet', chainId: 196, rpc: 'https://rpc.xlayer.tech' },
] as const;

const ML_DSA_65_PRECOMPILE: Hex = '0x786c617965720000000000000000000000000100';
const SLH_DSA_SHA2_128S_PRECOMPILE: Hex = '0x786c617965720000000000000000000000000101';

const ML_DSA_65 = { seed: 32, pk: 1952, sig: 3309, input: 5293 } as const;
const SLH_DSA_128S = { seed: 48, pk: 32, sig: 7856, input: 7920 } as const;

const ONE: Hex = `0x${'0'.repeat(63)}1`;
const ZERO: Hex = `0x${'0'.repeat(64)}`;

// ── Helpers ────────────────────────────────────────────────────────────────────
let failures = 0;
function check(cond: boolean, label: string): void {
  console.log(`  ${cond ? '✅' : '❌'} ${label}`);
  if (!cond) failures++;
}
function assertLen(bytes: Uint8Array, expected: number, label: string): void {
  check(bytes.length === expected, `${label}.length === ${expected} (got ${bytes.length})`);
}
function flipOneBit(bytes: Uint8Array, byteIndex: number, bit = 0): Uint8Array {
  const out = Uint8Array.from(bytes);
  out[byteIndex] ^= 1 << bit;
  return out;
}

// Prefer IPv4: Node's fetch can stall on IPv6 connects where curl succeeds.
setDefaultResultOrder('ipv4first');

let rpcId = 1;
async function rpc(url: string, method: string, params: unknown[]): Promise<{ raw: string; json: any }> {
  const MAX_ATTEMPTS = 4;
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: rpcId++, method, params }),
        signal: AbortSignal.timeout(30_000),
      });
      const raw = await res.text();
      if (!res.ok) throw new Error(`${method} HTTP ${res.status}: ${raw}`);
      return { raw, json: JSON.parse(raw) };
    } catch (err) {
      // Transport-level retry only; JSON-RPC results (incl. errors) are never retried or altered.
      if (attempt >= MAX_ATTEMPTS) throw err;
      console.log(`    (transport error on ${method}, retry ${attempt}/${MAX_ATTEMPTS - 1}: ${(err as Error).message})`);
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
}

type CallResult = { result: Hex | undefined; gas: bigint | undefined; raw: string };

async function callPrecompile(url: string, to: Hex, data: Hex): Promise<CallResult> {
  const call = await rpc(url, 'eth_call', [{ to, data }, 'latest']);
  const est = await rpc(url, 'eth_estimateGas', [{ to, data }]);
  return {
    result: call.json.result as Hex | undefined,
    gas: est.json.result ? hexToBigInt(est.json.result) : undefined,
    raw: call.raw,
  };
}

function report(label: string, r: CallResult, expected: Hex): void {
  console.log(`    ↳ ${label}`);
  console.log(`      eth_call raw response : ${r.raw}`);
  console.log(`      eth_estimateGas       : ${r.gas ?? 'n/a'}`);
  check(r.result?.toLowerCase() === expected, `${label} returned uint256(${expected === ONE ? 1 : 0})`);
}

// ── Main ───────────────────────────────────────────────────────────────────────
async function main(): Promise<void> {
  console.log('AEGIS Gate 1 — live X Layer PQC precompile smoke test');
  console.log(`Timestamp: ${new Date().toISOString()}\n`);

  // Domain-tagged 32-byte keccak256 digest
  const message = `AEGIS_GATE1_SMOKE_TEST|${new Date().toISOString()}`;
  const digest = keccak256(toBytes(message), 'bytes');
  assertLen(digest, 32, 'digest');
  console.log(`Message : ${message}`);
  console.log(`Digest  : ${toHex(digest)}\n`);

  // ── ML-DSA-65 ──
  console.log('== ML-DSA-65 (FIPS 204) keygen + sign ==');
  const mlSeed = new Uint8Array(randomBytes(ML_DSA_65.seed));
  assertLen(mlSeed, 32, 'mlDsaSeed');
  const ml = ml_dsa65.keygen(mlSeed);
  const mlSig = ml_dsa65.sign(digest, ml.secretKey); // sign(msg, secretKey)
  assertLen(ml.publicKey, ML_DSA_65.pk, 'mlDsa.pk');
  assertLen(mlSig, ML_DSA_65.sig, 'mlDsa.sig');
  check(ml_dsa65.verify(mlSig, digest, ml.publicKey), 'local noble verify(sig, digest, pk) === true');
  const mlSigTampered = flipOneBit(mlSig, 0);
  check(!ml_dsa65.verify(mlSigTampered, digest, ml.publicKey), 'local noble verify(tampered) === false');

  // Layout: pk (1952) || sig (3309) || msg (32)
  const mlInput = concat([ml.publicKey, mlSig, digest]);
  const mlInputTampered = concat([ml.publicKey, mlSigTampered, digest]);
  assertLen(mlInput, ML_DSA_65.input, 'mlDsa precompile input');
  const mlInputHex = toHex(mlInput);
  console.log(`  pk      : ${toHex(ml.publicKey).slice(0, 42)}… (keccak ${keccak256(ml.publicKey)})`);
  console.log(`  sig     : ${toHex(mlSig).slice(0, 42)}…`);
  console.log(`  tamper  : sig[0] ${mlSig[0]} -> ${mlSigTampered[0]} (bit 0 flipped)\n`);

  // ── SLH-DSA-SHA2-128s ──
  console.log('== SLH-DSA-SHA2-128s (FIPS 205) keygen + sign ==');
  const slhSeed = new Uint8Array(randomBytes(SLH_DSA_128S.seed));
  assertLen(slhSeed, 48, 'slhDsaSeed');
  const slh = slh_dsa_sha2_128s.keygen(slhSeed);
  const slhSig = slh_dsa_sha2_128s.sign(digest, slh.secretKey); // sign(msg, secretKey)
  assertLen(slh.publicKey, SLH_DSA_128S.pk, 'slhDsa.pk');
  assertLen(slhSig, SLH_DSA_128S.sig, 'slhDsa.sig');
  check(slh_dsa_sha2_128s.verify(slhSig, digest, slh.publicKey), 'local noble verify(sig, digest, pk) === true');
  const slhSigTampered = flipOneBit(slhSig, 0);
  check(!slh_dsa_sha2_128s.verify(slhSigTampered, digest, slh.publicKey), 'local noble verify(tampered) === false');

  // Layout: pk (32) || msg (32) || sig (7856)   ← OPPOSITE order vs ML-DSA
  const slhInput = concat([slh.publicKey, digest, slhSig]);
  const slhInputTampered = concat([slh.publicKey, digest, slhSigTampered]);
  assertLen(slhInput, SLH_DSA_128S.input, 'slhDsa precompile input');
  const slhInputHex = toHex(slhInput);
  console.log(`  pk      : ${toHex(slh.publicKey)}`);
  console.log(`  sig     : ${toHex(slhSig).slice(0, 42)}…`);
  console.log(`  tamper  : sig[0] ${slhSig[0]} -> ${slhSigTampered[0]} (bit 0 flipped)\n`);

  // ── Live eth_call on both networks ──
  const gas: Record<string, Record<string, string>> = {};
  for (const net of NETWORKS) {
    console.log(`== ${net.name} (${net.rpc}) ==`);
    const chain = await rpc(net.rpc, 'eth_chainId', []);
    const block = await rpc(net.rpc, 'eth_blockNumber', []);
    const chainId = Number(hexToBigInt(chain.json.result));
    check(chainId === net.chainId, `eth_chainId === ${net.chainId} (got ${chainId})`);
    console.log(`  latest block: ${Number(hexToBigInt(block.json.result))}`);

    console.log(`  ML-DSA-65 precompile ${ML_DSA_65_PRECOMPILE}`);
    const mlValid = await callPrecompile(net.rpc, ML_DSA_65_PRECOMPILE, mlInputHex);
    report('valid    pk||sig||digest', mlValid, ONE);
    const mlBad = await callPrecompile(net.rpc, ML_DSA_65_PRECOMPILE, toHex(mlInputTampered));
    report('tampered pk||sig*||digest', mlBad, ZERO);

    console.log(`  SLH-DSA-SHA2-128s precompile ${SLH_DSA_SHA2_128S_PRECOMPILE}`);
    const slhValid = await callPrecompile(net.rpc, SLH_DSA_SHA2_128S_PRECOMPILE, slhInputHex);
    report('valid    pk||digest||sig', slhValid, ONE);
    const slhBad = await callPrecompile(net.rpc, SLH_DSA_SHA2_128S_PRECOMPILE, toHex(slhInputTampered));
    report('tampered pk||digest||sig*', slhBad, ZERO);

    gas[`${net.chainId}`] = {
      mlDsa65Valid: `${mlValid.gas}`,
      mlDsa65Tampered: `${mlBad.gas}`,
      slhDsaSha2128sValid: `${slhValid.gas}`,
      slhDsaSha2128sTampered: `${slhBad.gas}`,
    };
    console.log('');
  }

  if (failures > 0) {
    console.error(`❌ Gate 1 FAILED: ${failures} check(s) failed. Test vectors NOT written.`);
    process.exit(1);
  }

  // ── Persist public test vectors for Gate 2 (NO secret keys or seeds) ──
  const vectors = {
    description: 'AEGIS Gate 1 — real PQC vectors verified live on X Layer Testnet (1952) and Mainnet (196)',
    generatedAt: new Date().toISOString(),
    library: '@noble/post-quantum@0.7.1',
    message,
    digest: toHex(digest),
    estimatedGas: gas,
    mlDsa65: {
      precompile: ML_DSA_65_PRECOMPILE,
      layout: 'pk (1952) || sig (3309) || msg (32)',
      publicKey: toHex(ml.publicKey),
      publicKeyHash: keccak256(ml.publicKey),
      signature: toHex(mlSig),
      precompileInput: mlInputHex,
      expected: ONE,
    },
    slhDsaSha2128s: {
      precompile: SLH_DSA_SHA2_128S_PRECOMPILE,
      layout: 'pk (32) || msg (32) || sig (7856)',
      publicKey: toHex(slh.publicKey),
      signature: toHex(slhSig),
      precompileInput: slhInputHex,
      expected: ONE,
    },
  };
  const out = join(dirname(fileURLToPath(import.meta.url)), 'pqc-test-vectors.json');
  writeFileSync(out, JSON.stringify(vectors, null, 2) + '\n');

  // Memory hygiene: wipe secret material
  mlSeed.fill(0); slhSeed.fill(0); ml.secretKey.fill(0); slh.secretKey.fill(0);

  console.log('✅ Gate 1 PASSED — all checks green on Testnet (1952) and Mainnet (196).');
  console.log(`Vectors written to ${out}`);
}

main().catch((err) => {
  console.error('❌ Fatal:', err);
  process.exit(1);
});
