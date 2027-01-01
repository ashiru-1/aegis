# AEGIS

Self custody smart vaults on X Layer using native ML-DSA-65 and SLH-DSA verification, with daily spending limits to block wallet drainers, a Quantum Freeze switch, cold recovery, and public vault trust pages.

## Overview

AEGIS gives X Layer holders and token treasuries everyday anti-drainer security backed by live onchain post-quantum cryptography:

* **Routine Spending Limits:** Everyday transfers under your set limit work with your regular wallet.
* **ML-DSA-65 Authorization:** Transfers above your limit (or after a freeze) require a native post-quantum ML-DSA-65 signature verified onchain.
* **Quantum Freeze:** Instantly locks out ECDSA spending if your regular wallet is compromised.
* **SLH-DSA Cold Recovery:** Independent hash-based recovery key to rotate keys or rescue funds directly.
* **Public Trust Pages (`/vault/0x...`):** Read-only verification links showing live balances, spending caps, post-quantum key commitments, and verified onchain executions.

## Repository Structure

* `/contracts` — Solidity smart contracts (`XLayerPQC`, `HybridPQVault`, `PQVaultFactory`) and Foundry fork tests.
* `/scripts` — X Layer precompile verification and deployment scripts.
* `/web` — Next.js web application, client-side encrypted keystore handling, and public vault trust pages.

## Networks

* **X Layer Mainnet:** Chain ID `196`
* **X Layer Testnet:** Chain ID `1952`