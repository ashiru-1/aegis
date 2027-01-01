// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title XLayerPQC
/// @notice Internal library for verifying ML-DSA-65 (FIPS 204) and SLH-DSA-SHA2-128s (FIPS 205)
///         signatures via X Layer's native post-quantum precompiles.
/// @dev    CRITICAL BYTE-ORDER DIFFERENCE:
///           - ML-DSA-65         (`0x786C...0100`): pk (1952 B) || sig (3309 B) || digest (32 B)
///           - SLH-DSA-SHA2-128s (`0x786C...0101`): pk (32 B)   || digest (32 B) || sig (7856 B)
///         Both precompiles return `uint256(1)` for valid and `uint256(0)` for invalid;
///         they never revert on invalid signatures (only on OOG).
library XLayerPQC {
    address internal constant ML_DSA_65 = 0x786C617965720000000000000000000000000100;
    address internal constant SLH_DSA_128S = 0x786C617965720000000000000000000000000101;

    uint256 internal constant ML_DSA_65_PK_LEN = 1952;
    uint256 internal constant ML_DSA_65_SIG_LEN = 3309;
    uint256 internal constant SLH_DSA_128S_SIG_LEN = 7856;

    /// @notice Verifies an ML-DSA-65 signature over a 32-byte digest.
    /// @param pk     Raw 1,952-byte ML-DSA-65 public key.
    /// @param sig    Raw 3,309-byte ML-DSA-65 signature.
    /// @param digest 32-byte digest that was signed.
    function verifyMLDSA(bytes calldata pk, bytes calldata sig, bytes32 digest) internal view returns (bool) {
        if (pk.length != ML_DSA_65_PK_LEN || sig.length != ML_DSA_65_SIG_LEN) {
            return false;
        }
        (bool ok, bytes memory ret) = ML_DSA_65.staticcall(abi.encodePacked(pk, sig, digest));
        return ok && ret.length == 32 && abi.decode(ret, (uint256)) == 1;
    }

    /// @notice Verifies an SLH-DSA-SHA2-128s signature over a 32-byte digest.
    /// @param pk     32-byte SLH-DSA-SHA2-128s public key.
    /// @param digest 32-byte digest that was signed.
    /// @param sig    Raw 7,856-byte SLH-DSA-SHA2-128s signature.
    function verifySLHDSA(bytes32 pk, bytes32 digest, bytes calldata sig) internal view returns (bool) {
        if (sig.length != SLH_DSA_128S_SIG_LEN) {
            return false;
        }
        (bool ok, bytes memory ret) = SLH_DSA_128S.staticcall(abi.encodePacked(pk, digest, sig));
        return ok && ret.length == 32 && abi.decode(ret, (uint256)) == 1;
    }
}
