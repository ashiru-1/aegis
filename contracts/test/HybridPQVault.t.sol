// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {XLayerPQC} from "../src/XLayerPQC.sol";
import {HybridPQVault} from "../src/HybridPQVault.sol";
import {PQVaultFactory} from "../src/PQVaultFactory.sol";
import {XLayerLivePrecompileProxy} from "./XLayerLivePrecompileProxy.sol";

contract TestERC20 is ERC20 {
    constructor() ERC20("Test USDT", "tUSDT") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

contract ReentrantReceiver {
    HybridPQVault public immutable VAULT;
    bool public attackAttempted;
    bool public reenterSucceeded;

    constructor(HybridPQVault _vault) {
        VAULT = _vault;
    }

    receive() external payable {
        if (!attackAttempted) {
            attackAttempted = true;
            try VAULT.spendRoutine(payable(address(this)), msg.value) {
                reenterSucceeded = true;
            } catch {
                reenterSucceeded = false;
            }
        }
    }
}

/// @notice Full AEGIS vault test suite executing against a live X Layer Testnet fork (1952).
/// @dev    Every ML-DSA-65 and SLH-DSA-SHA2-128s verification is relayed verbatim to X Layer's
///         real native precompiles via `XLayerLivePrecompileProxy` (ZERO `vm.mockCall`).
/// @dev    Every key and signature is freshly generated via noble post-quantum v0.7.1.
contract HybridPQVaultTest is Test {
    bytes32 private constant ML_SEED_1 = keccak256("AEGIS_TEST_ML_DSA_SEED_1");
    bytes32 private constant ML_SEED_2 = keccak256("AEGIS_TEST_ML_DSA_SEED_2");
    bytes private constant SLH_SEED =
        hex"111111111111111111111111111111112222222222222222222222222222222233333333333333333333333333333333";

    uint256 private constant INITIAL_OKB = 10 ether;
    uint256 private constant INITIAL_ERC20 = 1_000 ether;
    uint256 private constant INITIAL_LIMIT = 1 ether;

    PQVaultFactory private factory;
    HybridPQVault private vault;
    TestERC20 private token;

    address private owner = makeAddr("owner");
    address private newOwner = makeAddr("newOwner");
    address private recipient = makeAddr("recipient");
    address private relayer = makeAddr("relayer");
    address private attacker = makeAddr("attacker");

    bytes private mlPk1;
    bytes32 private mlPkHash1;
    bytes private mlPk2;
    bytes32 private mlPkHash2;
    bytes32 private slhPk;

    function setUp() public {
        assertEq(block.chainid, 1952, "must fork X Layer Testnet (1952)");

        // Transparently forward PQC precompile staticcalls verbatim to the live Testnet RPC.
        bytes memory proxyCode = type(XLayerLivePrecompileProxy).runtimeCode;
        vm.etch(XLayerPQC.ML_DSA_65, proxyCode);
        vm.etch(XLayerPQC.SLH_DSA_128S, proxyCode);
        vm.allowCheatcodes(XLayerPQC.ML_DSA_65);
        vm.allowCheatcodes(XLayerPQC.SLH_DSA_128S);

        // Derive real PQ keys via @noble/post-quantum@0.7.1.
        mlPk1 = _ffiPk("mldsa-pk", abi.encodePacked(ML_SEED_1));
        assertEq(mlPk1.length, 1952);
        mlPkHash1 = keccak256(mlPk1);

        mlPk2 = _ffiPk("mldsa-pk", abi.encodePacked(ML_SEED_2));
        assertEq(mlPk2.length, 1952);
        mlPkHash2 = keccak256(mlPk2);

        bytes memory slhPkBytes = _ffiPk("slhdsa-pk", SLH_SEED);
        assertEq(slhPkBytes.length, 32);
        slhPk = bytes32(slhPkBytes);

        // Deploy factory, vault, and test ERC-20.
        factory = new PQVaultFactory();
        address vaultAddr = factory.createVault(owner, mlPkHash1, slhPk, INITIAL_LIMIT, "AEGIS Test Treasury");
        vault = HybridPQVault(payable(vaultAddr));
        token = new TestERC20();

        // Fund vault with OKB and ERC-20.
        vm.deal(address(this), INITIAL_OKB);
        (bool ok,) = address(vault).call{value: INITIAL_OKB}("");
        assertTrue(ok);
        token.mint(address(vault), INITIAL_ERC20);
    }

    // -------------------------------------------------------------------------
    // FFI PQC Helpers (@noble/post-quantum@0.7.1)
    // -------------------------------------------------------------------------

    function _ffiPk(string memory cmd, bytes memory seed) private returns (bytes memory) {
        string[] memory args = new string[](4);
        args[0] = "node";
        args[1] = "../scripts/pqc-sign.ts";
        args[2] = cmd;
        args[3] = vm.toString(seed);
        return vm.ffi(args);
    }

    function _signMLDSA(bytes32 seed, bytes32 digest) private returns (bytes memory sig) {
        string[] memory args = new string[](5);
        args[0] = "node";
        args[1] = "../scripts/pqc-sign.ts";
        args[2] = "mldsa-sign";
        args[3] = vm.toString(abi.encodePacked(seed));
        args[4] = vm.toString(digest);
        sig = vm.ffi(args);
        assertEq(sig.length, 3309);
    }

    function _signSLHDSA(bytes32 digest) private returns (bytes memory sig) {
        string[] memory args = new string[](5);
        args[0] = "node";
        args[1] = "../scripts/pqc-sign.ts";
        args[2] = "slhdsa-sign";
        args[3] = vm.toString(SLH_SEED);
        args[4] = vm.toString(digest);
        sig = vm.ffi(args);
        assertEq(sig.length, 7856);
    }

    function _flipOneBit(bytes memory data, uint256 index) private pure returns (bytes memory copy) {
        copy = new bytes(data.length);
        for (uint256 i = 0; i < data.length; i++) {
            copy[i] = data[i];
        }
        copy[index] = bytes1(uint8(copy[index]) ^ 1);
    }

    function _spendDigest(uint256 n, address tkn, address to, uint256 amount, uint256 deadline)
        private
        view
        returns (bytes32)
    {
        return keccak256(abi.encode(block.chainid, address(vault), n, "AEGIS_SPEND", tkn, to, amount, deadline));
    }

    function _limitDigest(uint256 n, uint256 newOkbLimit, address tkn, uint256 newTokenLimit, uint256 deadline)
        private
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(block.chainid, address(vault), n, "AEGIS_LIMIT", newOkbLimit, tkn, newTokenLimit, deadline)
        );
    }

    function _freezeDigest(uint256 n, uint256 deadline) private view returns (bytes32) {
        return keccak256(abi.encode(block.chainid, address(vault), n, "AEGIS_FREEZE", deadline));
    }

    function _recoverDigest(uint256 n, address nextOwner, bytes32 nextMlHash, uint256 deadline)
        private
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(block.chainid, address(vault), n, "AEGIS_RECOVER", nextOwner, nextMlHash, deadline)
        );
    }

    function _emergencyDigest(uint256 n, address tkn, address to, uint256 amount, uint256 deadline)
        private
        view
        returns (bytes32)
    {
        return keccak256(
            abi.encode(
                block.chainid, address(vault), n, "AEGIS_EMERGENCY_WITHDRAW", tkn, to, amount, deadline
            )
        );
    }

    // -------------------------------------------------------------------------
    // Factory, Constructor & Deposits
    // -------------------------------------------------------------------------

    function test_FactoryRegistryAndDeposit() public {
        assertTrue(factory.isAegisVault(address(vault)));
        assertFalse(factory.isAegisVault(address(0xBEEF)));
        assertEq(factory.totalVaults(), 1);
        assertEq(factory.allVaults(0), address(vault));

        address[] memory owned = factory.getVaultsByOwner(owner);
        assertEq(owned.length, 1);
        assertEq(owned[0], address(vault));

        assertEq(vault.ecdsaOwner(), owner);
        assertEq(vault.mlDsaPkHash(), mlPkHash1);
        assertEq(vault.slhDsaPk(), slhPk);
        assertEq(vault.ecdsaLimit(), INITIAL_LIMIT);
        assertEq(vault.erc20EcdsaLimit(address(token)), 0);
        assertEq(vault.nonce(), 0);
        assertFalse(vault.ecdsaFrozen());
        assertEq(vault.pqTxCount(), 0);
        assertEq(vault.label(), "AEGIS Test Treasury");

        vm.deal(attacker, 1 ether);
        vm.expectEmit(true, true, false, true, address(vault));
        emit HybridPQVault.Deposited(attacker, address(0), 0.25 ether);
        vm.prank(attacker);
        (bool ok,) = address(vault).call{value: 0.25 ether}("");
        assertTrue(ok);
        assertEq(address(vault).balance, INITIAL_OKB + 0.25 ether);
    }

    function test_ConstructorRejectsZeroValues() public {
        vm.expectRevert(HybridPQVault.ZeroAddress.selector);
        factory.createVault(address(0), mlPkHash1, slhPk, INITIAL_LIMIT, "bad");

        vm.expectRevert(HybridPQVault.ZeroCommitment.selector);
        factory.createVault(owner, bytes32(0), slhPk, INITIAL_LIMIT, "bad");

        vm.expectRevert(HybridPQVault.ZeroCommitment.selector);
        factory.createVault(owner, mlPkHash1, bytes32(0), INITIAL_LIMIT, "bad");
    }

    // -------------------------------------------------------------------------
    // Routine ECDSA Spends
    // -------------------------------------------------------------------------

    function test_SpendRoutineOKB() public {
        vm.prank(owner);
        vault.spendRoutine(payable(recipient), 0.6 ether);
        assertEq(recipient.balance, 0.6 ether);

        // Exact limit succeeds.
        vm.prank(owner);
        vault.spendRoutine(payable(recipient), INITIAL_LIMIT);
        assertEq(recipient.balance, 1.6 ether);

        // Over limit reverts.
        vm.prank(owner);
        vm.expectRevert(HybridPQVault.ExceedsEcdsaLimit.selector);
        vault.spendRoutine(payable(recipient), INITIAL_LIMIT + 1);

        // Non-owner reverts.
        vm.prank(attacker);
        vm.expectRevert(HybridPQVault.Unauthorized.selector);
        vault.spendRoutine(payable(recipient), 0.1 ether);

        // Zero recipient reverts.
        vm.prank(owner);
        vm.expectRevert(HybridPQVault.ZeroAddress.selector);
        vault.spendRoutine(payable(address(0)), 0.1 ether);
    }

    function test_SpendRoutineERC20AndUpdateLimitsWithMLDSA() public {
        // Default ERC-20 limit is 0.
        vm.prank(owner);
        vm.expectRevert(HybridPQVault.ExceedsEcdsaLimit.selector);
        vault.spendERC20Routine(address(token), recipient, 1);

        uint256 deadline = block.timestamp + 1 hours;
        uint256 newOkbLimit = 2 ether;
        uint256 newTokenLimit = 50 ether;
        bytes32 digest = _limitDigest(0, newOkbLimit, address(token), newTokenLimit, deadline);
        bytes memory sig = _signMLDSA(ML_SEED_1, digest);

        // Wrong relayer reverts while unfrozen.
        vm.prank(relayer);
        vm.expectRevert(HybridPQVault.Unauthorized.selector);
        vault.updateLimitsWithMLDSA(newOkbLimit, address(token), newTokenLimit, deadline, mlPk1, sig);

        // Tampered sig reverts.
        vm.prank(owner);
        vm.expectRevert(HybridPQVault.InvalidMLDSASignature.selector);
        vault.updateLimitsWithMLDSA(
            newOkbLimit, address(token), newTokenLimit, deadline, mlPk1, _flipOneBit(sig, 0)
        );

        // Expired deadline reverts.
        vm.prank(owner);
        vm.expectRevert(HybridPQVault.DeadlineExpired.selector);
        vault.updateLimitsWithMLDSA(newOkbLimit, address(token), newTokenLimit, block.timestamp - 1, mlPk1, sig);

        // Valid update succeeds.
        vm.prank(owner);
        vault.updateLimitsWithMLDSA(newOkbLimit, address(token), newTokenLimit, deadline, mlPk1, sig);

        assertEq(vault.ecdsaLimit(), newOkbLimit);
        assertEq(vault.erc20EcdsaLimit(address(token)), newTokenLimit);
        assertEq(vault.nonce(), 1);
        assertEq(vault.pqTxCount(), 1);

        // Routine ERC-20 spend within new limit passes; over limit reverts.
        vm.prank(owner);
        vault.spendERC20Routine(address(token), recipient, 50 ether);
        assertEq(token.balanceOf(recipient), 50 ether);

        vm.prank(owner);
        vm.expectRevert(HybridPQVault.ExceedsEcdsaLimit.selector);
        vault.spendERC20Routine(address(token), recipient, 50 ether + 1);
    }

    // -------------------------------------------------------------------------
    // Hybrid ML-DSA-65 Spend (Unfrozen)
    // -------------------------------------------------------------------------

    function test_SpendWithMLDSAAboveLimitAndFailures() public {
        uint256 amount = 3 ether; // above 1 ether limit
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 digest = _spendDigest(0, address(0), recipient, amount, deadline);
        bytes memory sig = _signMLDSA(ML_SEED_1, digest);

        // Wrong relayer while unfrozen reverts.
        vm.prank(relayer);
        vm.expectRevert(HybridPQVault.Unauthorized.selector);
        vault.spendWithMLDSA(address(0), payable(recipient), amount, deadline, mlPk1, sig);

        // Wrong public key reverts.
        vm.prank(owner);
        vm.expectRevert(HybridPQVault.InvalidMLDSAPublicKey.selector);
        vault.spendWithMLDSA(address(0), payable(recipient), amount, deadline, mlPk2, sig);

        // Tampered signature (1 bit flipped) reverts via live X Layer precompile returning 0.
        vm.prank(owner);
        vm.expectRevert(HybridPQVault.InvalidMLDSASignature.selector);
        vault.spendWithMLDSA(address(0), payable(recipient), amount, deadline, mlPk1, _flipOneBit(sig, 0));

        // Expired deadline reverts.
        vm.prank(owner);
        vm.expectRevert(HybridPQVault.DeadlineExpired.selector);
        vault.spendWithMLDSA(address(0), payable(recipient), amount, block.timestamp - 1, mlPk1, sig);

        // Valid hybrid spend succeeds.
        vm.prank(owner);
        vault.spendWithMLDSA(address(0), payable(recipient), amount, deadline, mlPk1, sig);
        assertEq(recipient.balance, amount);
        assertEq(vault.nonce(), 1);
        assertEq(vault.pqTxCount(), 1);

        // Replay of the exact same signature fails because nonce incremented.
        vm.prank(owner);
        vm.expectRevert(HybridPQVault.InvalidMLDSASignature.selector);
        vault.spendWithMLDSA(address(0), payable(recipient), amount, deadline, mlPk1, sig);

        // ERC-20 ML-DSA spend above limit (0) succeeds.
        uint256 tokenAmount = 250 ether;
        bytes32 ercDigest = _spendDigest(1, address(token), recipient, tokenAmount, deadline);
        bytes memory ercSig = _signMLDSA(ML_SEED_1, ercDigest);
        vm.prank(owner);
        vault.spendWithMLDSA(address(token), payable(recipient), tokenAmount, deadline, mlPk1, ercSig);
        assertEq(token.balanceOf(recipient), tokenAmount);
        assertEq(vault.nonce(), 2);
        assertEq(vault.pqTxCount(), 2);
    }

    // -------------------------------------------------------------------------
    // Quantum Freeze + Post-Freeze PQ-Only Escape Mode
    // -------------------------------------------------------------------------

    function test_QuantumFreezeOwnerPathBlocksRoutineAndAllowsRelayerMLDSA() public {
        // Owner fast-freeze does not require ML-DSA signature or increment nonce/pqTxCount.
        vm.prank(owner);
        vault.triggerQuantumFreeze(0, "", "");
        assertTrue(vault.ecdsaFrozen());
        assertEq(vault.nonce(), 0);
        assertEq(vault.pqTxCount(), 0);

        // Routine OKB and ERC-20 spends immediately revert.
        vm.prank(owner);
        vm.expectRevert(HybridPQVault.VaultFrozen.selector);
        vault.spendRoutine(payable(recipient), 0.1 ether);

        vm.prank(owner);
        vm.expectRevert(HybridPQVault.VaultFrozen.selector);
        vault.spendERC20Routine(address(token), recipient, 1);

        // Brand-new relayer EOA can now submit ML-DSA-65 spend for OKB.
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 okbDigest = _spendDigest(0, address(0), recipient, 4 ether, deadline);
        bytes memory okbSig = _signMLDSA(ML_SEED_1, okbDigest);
        vm.prank(relayer);
        vault.spendWithMLDSA(address(0), payable(recipient), 4 ether, deadline, mlPk1, okbSig);
        assertEq(recipient.balance, 4 ether);
        assertEq(vault.nonce(), 1);
        assertEq(vault.pqTxCount(), 1);

        // Brand-new relayer EOA can also submit ML-DSA-65 spend for ERC-20.
        bytes32 ercDigest = _spendDigest(1, address(token), recipient, 300 ether, deadline);
        bytes memory ercSig = _signMLDSA(ML_SEED_1, ercDigest);
        vm.prank(relayer);
        vault.spendWithMLDSA(address(token), payable(recipient), 300 ether, deadline, mlPk1, ercSig);
        assertEq(token.balanceOf(recipient), 300 ether);
        assertEq(vault.nonce(), 2);
        assertEq(vault.pqTxCount(), 2);
    }

    function test_QuantumFreezeMLDSARelayerPath() public {
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 digest = _freezeDigest(0, deadline);
        bytes memory sig = _signMLDSA(ML_SEED_1, digest);

        // Tampered sig reverts.
        vm.prank(relayer);
        vm.expectRevert(HybridPQVault.InvalidMLDSASignature.selector);
        vault.triggerQuantumFreeze(deadline, mlPk1, _flipOneBit(sig, 0));
        assertFalse(vault.ecdsaFrozen());

        // Valid ML-DSA freeze from arbitrary relayer succeeds.
        vm.prank(relayer);
        vault.triggerQuantumFreeze(deadline, mlPk1, sig);
        assertTrue(vault.ecdsaFrozen());
        assertEq(vault.nonce(), 1);
        assertEq(vault.pqTxCount(), 1);

        // Routine ECDSA spend immediately blocked.
        vm.prank(owner);
        vm.expectRevert(HybridPQVault.VaultFrozen.selector);
        vault.spendRoutine(payable(recipient), 0.1 ether);
    }

    // -------------------------------------------------------------------------
    // SLH-DSA-SHA2-128s Cold Recovery & Emergency Withdraw
    // -------------------------------------------------------------------------

    function test_RecoverWithSLHDSARotatesKeysAndUnfreezes() public {
        // Freeze first.
        vm.prank(owner);
        vault.triggerQuantumFreeze(0, "", "");
        assertTrue(vault.ecdsaFrozen());

        uint256 deadline = block.timestamp + 1 hours;
        bytes32 digest = _recoverDigest(0, newOwner, mlPkHash2, deadline);
        bytes memory sig = _signSLHDSA(digest);

        // Reject zero inputs and tampered sig.
        vm.prank(relayer);
        vm.expectRevert(HybridPQVault.ZeroAddress.selector);
        vault.recoverWithSLHDSA(address(0), mlPkHash2, deadline, sig);

        vm.prank(relayer);
        vm.expectRevert(HybridPQVault.ZeroCommitment.selector);
        vault.recoverWithSLHDSA(newOwner, bytes32(0), deadline, sig);

        vm.prank(relayer);
        vm.expectRevert(HybridPQVault.InvalidSLHDSASignature.selector);
        vault.recoverWithSLHDSA(newOwner, mlPkHash2, deadline, _flipOneBit(sig, 0));

        // Valid recovery by arbitrary relayer rotates owner + mlDsaPkHash and unfreezes.
        vm.prank(relayer);
        vault.recoverWithSLHDSA(newOwner, mlPkHash2, deadline, sig);

        assertEq(vault.ecdsaOwner(), newOwner);
        assertEq(vault.mlDsaPkHash(), mlPkHash2);
        assertFalse(vault.ecdsaFrozen());
        assertEq(vault.nonce(), 1);
        assertEq(vault.pqTxCount(), 1);

        // Replay fails.
        vm.prank(relayer);
        vm.expectRevert(HybridPQVault.InvalidSLHDSASignature.selector);
        vault.recoverWithSLHDSA(newOwner, mlPkHash2, deadline, sig);

        // Old owner is rejected; new owner can execute routine spend.
        vm.prank(owner);
        vm.expectRevert(HybridPQVault.Unauthorized.selector);
        vault.spendRoutine(payable(recipient), 0.1 ether);

        vm.prank(newOwner);
        vault.spendRoutine(payable(recipient), 0.5 ether);
        assertEq(recipient.balance, 0.5 ether);

        // Old ML-DSA key is rejected; new ML-DSA key works.
        bytes32 spendDigest = _spendDigest(1, address(0), recipient, 2 ether, deadline);
        bytes memory newMlSig = _signMLDSA(ML_SEED_2, spendDigest);

        vm.prank(newOwner);
        vm.expectRevert(HybridPQVault.InvalidMLDSAPublicKey.selector);
        vault.spendWithMLDSA(address(0), payable(recipient), 2 ether, deadline, mlPk1, newMlSig);

        vm.prank(newOwner);
        vault.spendWithMLDSA(address(0), payable(recipient), 2 ether, deadline, mlPk2, newMlSig);
        assertEq(recipient.balance, 2.5 ether);
        assertEq(vault.nonce(), 2);
        assertEq(vault.pqTxCount(), 2);
    }

    function test_EmergencyWithdrawWithSLHDSAOKBAndERC20() public {
        uint256 deadline = block.timestamp + 1 hours;

        // Rescue native OKB directly while unfrozen via arbitrary relayer.
        bytes32 okbDigest = _emergencyDigest(0, address(0), recipient, INITIAL_OKB, deadline);
        bytes memory okbSig = _signSLHDSA(okbDigest);

        vm.prank(relayer);
        vm.expectRevert(HybridPQVault.InvalidSLHDSASignature.selector);
        vault.emergencyWithdrawWithSLHDSA(
            address(0), payable(recipient), INITIAL_OKB, deadline, _flipOneBit(okbSig, 0)
        );

        vm.prank(relayer);
        vault.emergencyWithdrawWithSLHDSA(address(0), payable(recipient), INITIAL_OKB, deadline, okbSig);
        assertEq(address(vault).balance, 0);
        assertEq(recipient.balance, INITIAL_OKB);
        assertEq(vault.nonce(), 1);
        assertEq(vault.pqTxCount(), 1);

        // Freeze vault and rescue all ERC-20 tokens via arbitrary relayer.
        vm.prank(owner);
        vault.triggerQuantumFreeze(0, "", "");

        bytes32 ercDigest = _emergencyDigest(1, address(token), recipient, INITIAL_ERC20, deadline);
        bytes memory ercSig = _signSLHDSA(ercDigest);

        vm.prank(relayer);
        vault.emergencyWithdrawWithSLHDSA(
            address(token), payable(recipient), INITIAL_ERC20, deadline, ercSig
        );
        assertEq(token.balanceOf(address(vault)), 0);
        assertEq(token.balanceOf(recipient), INITIAL_ERC20);
        assertEq(vault.nonce(), 2);
        assertEq(vault.pqTxCount(), 2);
    }

    // -------------------------------------------------------------------------
    // Reentrancy Protection
    // -------------------------------------------------------------------------

    function test_ReentrancyBlockedOnRoutineSpend() public {
        address placeholderOwner = makeAddr("placeholderOwner");
        address evilVaultAddr =
            factory.createVault(placeholderOwner, mlPkHash1, slhPk, INITIAL_LIMIT, "Reentrancy");
        HybridPQVault evilVault = HybridPQVault(payable(evilVaultAddr));
        ReentrantReceiver evilWithTarget = new ReentrantReceiver(evilVault);

        vm.deal(address(this), 2 ether);
        (bool funded,) = address(evilVault).call{value: 2 ether}("");
        assertTrue(funded);

        // Transfer ownership to `evilWithTarget` via SLH-DSA recovery digest signed for `evilVault`.
        uint256 deadline = block.timestamp + 1 hours;
        bytes32 recDigest = keccak256(
            abi.encode(
                block.chainid,
                address(evilVault),
                uint256(0),
                "AEGIS_RECOVER",
                address(evilWithTarget),
                mlPkHash1,
                deadline
            )
        );
        bytes memory recSig = _signSLHDSA(recDigest);
        evilVault.recoverWithSLHDSA(address(evilWithTarget), mlPkHash1, deadline, recSig);

        vm.prank(address(evilWithTarget));
        evilVault.spendRoutine(payable(address(evilWithTarget)), 0.5 ether);

        assertTrue(evilWithTarget.attackAttempted(), "receive should attempt reentry");
        assertFalse(evilWithTarget.reenterSucceeded(), "ReentrancyGuard must block reentry");
        assertEq(address(evilVault).balance, 1.5 ether);
    }
}
