// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {XLayerPQC} from "./XLayerPQC.sol";

/// @title HybridPQVault
/// @notice Non-custodial, immutable per-user Hybrid Post-Quantum Smart Vault on X Layer.
///         Combines everyday ECDSA limits + instant Quantum Freeze with native ML-DSA-65
///         (FIPS 204) high-value authorization and SLH-DSA-SHA2-128s (FIPS 205) cold recovery
///         and emergency withdrawal.
/// @dev    Zero admin keys, zero factory override, zero upgrade proxies, zero protocol fees.
contract HybridPQVault is ReentrancyGuard {
    using SafeERC20 for IERC20;

    // -------------------------------------------------------------------------
    // State Variables
    // -------------------------------------------------------------------------

    address public ecdsaOwner;
    bytes32 public mlDsaPkHash;
    bytes32 public slhDsaPk;
    uint256 public ecdsaLimit;
    mapping(address => uint256) public erc20EcdsaLimit;
    uint256 public nonce;
    bool public ecdsaFrozen;
    uint256 public pqTxCount;
    string public label;

    // -------------------------------------------------------------------------
    // Events
    // -------------------------------------------------------------------------

    event Deposited(address indexed from, address indexed token, uint256 amount);
    event RoutineSpent(address indexed token, address indexed to, uint256 amount);
    event PQSpent(
        address indexed token, address indexed to, uint256 amount, uint256 nonce, address indexed relayer
    );
    event LimitsUpdated(uint256 newOkbLimit, address indexed token, uint256 newTokenLimit, uint256 nonce);
    event QuantumFrozen(address indexed triggeredBy, bool viaMLDSA, uint256 nonce);
    event VaultRecovered(
        address indexed newEcdsaOwner, bytes32 newMlDsaPkHash, uint256 nonce, address indexed relayer
    );
    event EmergencyWithdrawn(
        address indexed token, address indexed to, uint256 amount, uint256 nonce, address indexed relayer
    );

    // -------------------------------------------------------------------------
    // Custom Errors
    // -------------------------------------------------------------------------

    error ZeroAddress();
    error ZeroCommitment();
    error Unauthorized();
    error VaultFrozen();
    error ExceedsEcdsaLimit();
    error DeadlineExpired();
    error InvalidMLDSAPublicKey();
    error InvalidMLDSASignature();
    error InvalidSLHDSASignature();
    error NativeTransferFailed();

    // -------------------------------------------------------------------------
    // Constructor & Deposits
    // -------------------------------------------------------------------------

    constructor(
        address _ecdsaOwner,
        bytes32 _mlDsaPkHash,
        bytes32 _slhDsaPk,
        uint256 _ecdsaLimit,
        string memory _label
    ) {
        if (_ecdsaOwner == address(0)) revert ZeroAddress();
        if (_mlDsaPkHash == bytes32(0) || _slhDsaPk == bytes32(0)) revert ZeroCommitment();

        ecdsaOwner = _ecdsaOwner;
        mlDsaPkHash = _mlDsaPkHash;
        slhDsaPk = _slhDsaPk;
        ecdsaLimit = _ecdsaLimit;
        label = _label;
    }

    receive() external payable {
        emit Deposited(msg.sender, address(0), msg.value);
    }

    // -------------------------------------------------------------------------
    // Routine ECDSA Spends (Blocked when Frozen)
    // -------------------------------------------------------------------------

    /// @notice Sends native OKB up to `ecdsaLimit` using the ECDSA owner wallet alone.
    function spendRoutine(address payable to, uint256 amount) external nonReentrant {
        if (msg.sender != ecdsaOwner) revert Unauthorized();
        if (ecdsaFrozen) revert VaultFrozen();
        if (to == address(0)) revert ZeroAddress();
        if (amount > ecdsaLimit) revert ExceedsEcdsaLimit();

        emit RoutineSpent(address(0), to, amount);
        _transferAsset(address(0), to, amount);
    }

    /// @notice Sends ERC-20 tokens up to `erc20EcdsaLimit[token]` using the ECDSA owner wallet alone.
    function spendERC20Routine(address token, address to, uint256 amount) external nonReentrant {
        if (msg.sender != ecdsaOwner) revert Unauthorized();
        if (ecdsaFrozen) revert VaultFrozen();
        if (token == address(0) || to == address(0)) revert ZeroAddress();
        if (amount > erc20EcdsaLimit[token]) revert ExceedsEcdsaLimit();

        emit RoutineSpent(token, to, amount);
        IERC20(token).safeTransfer(to, amount);
    }

    // -------------------------------------------------------------------------
    // ML-DSA-65 Authorized Operations
    // -------------------------------------------------------------------------

    /// @notice Transfers native OKB (`token == address(0)`) or ERC-20 authorized by ML-DSA-65.
    ///         When unfrozen, requires `msg.sender == ecdsaOwner` (Hybrid Mode).
    ///         When frozen, any relayer wallet may submit (PQ-Only Escape Mode).
    function spendWithMLDSA(
        address token,
        address payable to,
        uint256 amount,
        uint256 deadline,
        bytes calldata mlDsaPk,
        bytes calldata mlDsaSig
    ) external nonReentrant {
        if (block.timestamp > deadline) revert DeadlineExpired();
        if (to == address(0)) revert ZeroAddress();
        if (!ecdsaFrozen && msg.sender != ecdsaOwner) revert Unauthorized();
        if (keccak256(mlDsaPk) != mlDsaPkHash) revert InvalidMLDSAPublicKey();

        uint256 currentNonce = nonce;
        bytes32 digest = keccak256(
            abi.encode(block.chainid, address(this), currentNonce, "AEGIS_SPEND", token, to, amount, deadline)
        );
        if (!XLayerPQC.verifyMLDSA(mlDsaPk, mlDsaSig, digest)) revert InvalidMLDSASignature();

        unchecked {
            nonce = currentNonce + 1;
            pqTxCount += 1;
        }

        emit PQSpent(token, to, amount, currentNonce, msg.sender);
        _transferAsset(token, to, amount);
    }

    /// @notice Updates the per-tx routine OKB limit and optionally an ERC-20 routine limit.
    ///         When unfrozen, requires `msg.sender == ecdsaOwner`.
    function updateLimitsWithMLDSA(
        uint256 newOkbLimit,
        address token,
        uint256 newTokenLimit,
        uint256 deadline,
        bytes calldata mlDsaPk,
        bytes calldata mlDsaSig
    ) external nonReentrant {
        if (block.timestamp > deadline) revert DeadlineExpired();
        if (!ecdsaFrozen && msg.sender != ecdsaOwner) revert Unauthorized();
        if (keccak256(mlDsaPk) != mlDsaPkHash) revert InvalidMLDSAPublicKey();

        uint256 currentNonce = nonce;
        bytes32 digest = keccak256(
            abi.encode(
                block.chainid,
                address(this),
                currentNonce,
                "AEGIS_LIMIT",
                newOkbLimit,
                token,
                newTokenLimit,
                deadline
            )
        );
        if (!XLayerPQC.verifyMLDSA(mlDsaPk, mlDsaSig, digest)) revert InvalidMLDSASignature();

        unchecked {
            nonce = currentNonce + 1;
            pqTxCount += 1;
        }
        ecdsaLimit = newOkbLimit;
        if (token != address(0)) {
            erc20EcdsaLimit[token] = newTokenLimit;
        }

        emit LimitsUpdated(newOkbLimit, token, newTokenLimit, currentNonce);
    }

    /// @notice Immediately freezes all routine ECDSA spending.
    ///         Fast path: callable directly by `ecdsaOwner`.
    ///         Relayer path: callable by any wallet with a valid ML-DSA-65 signature.
    function triggerQuantumFreeze(uint256 deadline, bytes calldata mlDsaPk, bytes calldata mlDsaSig)
        external
        nonReentrant
    {
        if (msg.sender == ecdsaOwner) {
            ecdsaFrozen = true;
            emit QuantumFrozen(msg.sender, false, nonce);
            return;
        }

        if (block.timestamp > deadline) revert DeadlineExpired();
        if (keccak256(mlDsaPk) != mlDsaPkHash) revert InvalidMLDSAPublicKey();

        uint256 currentNonce = nonce;
        bytes32 digest = keccak256(
            abi.encode(block.chainid, address(this), currentNonce, "AEGIS_FREEZE", deadline)
        );
        if (!XLayerPQC.verifyMLDSA(mlDsaPk, mlDsaSig, digest)) revert InvalidMLDSASignature();

        unchecked {
            nonce = currentNonce + 1;
            pqTxCount += 1;
        }
        ecdsaFrozen = true;

        emit QuantumFrozen(msg.sender, true, currentNonce);
    }

    // -------------------------------------------------------------------------
    // SLH-DSA-SHA2-128s Cold Recovery & Emergency Withdrawal
    // -------------------------------------------------------------------------

    /// @notice Rotates `ecdsaOwner` and `mlDsaPkHash` and unfreezes the vault using the
    ///         independent hash-based SLH-DSA-SHA2-128s cold recovery key.
    ///         Callable by any relayer wallet.
    function recoverWithSLHDSA(
        address newEcdsaOwner,
        bytes32 newMlDsaPkHash,
        uint256 deadline,
        bytes calldata slhDsaSig
    ) external nonReentrant {
        if (block.timestamp > deadline) revert DeadlineExpired();
        if (newEcdsaOwner == address(0)) revert ZeroAddress();
        if (newMlDsaPkHash == bytes32(0)) revert ZeroCommitment();

        uint256 currentNonce = nonce;
        bytes32 digest = keccak256(
            abi.encode(
                block.chainid,
                address(this),
                currentNonce,
                "AEGIS_RECOVER",
                newEcdsaOwner,
                newMlDsaPkHash,
                deadline
            )
        );
        if (!XLayerPQC.verifySLHDSA(slhDsaPk, digest, slhDsaSig)) revert InvalidSLHDSASignature();

        unchecked {
            nonce = currentNonce + 1;
            pqTxCount += 1;
        }
        ecdsaOwner = newEcdsaOwner;
        mlDsaPkHash = newMlDsaPkHash;
        ecdsaFrozen = false;

        emit VaultRecovered(newEcdsaOwner, newMlDsaPkHash, currentNonce, msg.sender);
    }

    /// @notice Direct hash-based escape hatch transferring native OKB or ERC-20 without
    ///         depending on ECDSA or ML-DSA keys. Callable by any relayer wallet.
    function emergencyWithdrawWithSLHDSA(
        address token,
        address payable to,
        uint256 amount,
        uint256 deadline,
        bytes calldata slhDsaSig
    ) external nonReentrant {
        if (block.timestamp > deadline) revert DeadlineExpired();
        if (to == address(0)) revert ZeroAddress();

        uint256 currentNonce = nonce;
        bytes32 digest = keccak256(
            abi.encode(
                block.chainid,
                address(this),
                currentNonce,
                "AEGIS_EMERGENCY_WITHDRAW",
                token,
                to,
                amount,
                deadline
            )
        );
        if (!XLayerPQC.verifySLHDSA(slhDsaPk, digest, slhDsaSig)) revert InvalidSLHDSASignature();

        unchecked {
            nonce = currentNonce + 1;
            pqTxCount += 1;
        }

        emit EmergencyWithdrawn(token, to, amount, currentNonce, msg.sender);
        _transferAsset(token, to, amount);
    }

    // -------------------------------------------------------------------------
    // Internal Helpers
    // -------------------------------------------------------------------------

    function _transferAsset(address token, address payable to, uint256 amount) private {
        if (token == address(0)) {
            (bool ok,) = to.call{value: amount}("");
            if (!ok) revert NativeTransferFailed();
        } else {
            IERC20(token).safeTransfer(to, amount);
        }
    }
}
