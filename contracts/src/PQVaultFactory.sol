// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {HybridPQVault} from "./HybridPQVault.sol";

/// @title PQVaultFactory
/// @notice Permissionless factory deploying standalone, immutable `HybridPQVault` instances
///         and indexing authentic AEGIS vaults for the Public Trust Page.
/// @dev    Zero admin privileges, zero upgradeability, zero protocol fees.
contract PQVaultFactory {
    mapping(address => address[]) public vaultsByOwner;
    mapping(address => bool) public isAegisVault;
    address[] public allVaults;

    event VaultCreated(
        address indexed vault,
        address indexed ecdsaOwner,
        bytes32 mlDsaPkHash,
        bytes32 slhDsaPk,
        uint256 ecdsaLimit,
        string label
    );

    /// @notice Deploys a new standalone `HybridPQVault` and registers it as authentic.
    function createVault(
        address ecdsaOwner,
        bytes32 mlDsaPkHash,
        bytes32 slhDsaPk,
        uint256 ecdsaLimit,
        string calldata label
    ) external returns (address vault) {
        HybridPQVault deployed = new HybridPQVault(ecdsaOwner, mlDsaPkHash, slhDsaPk, ecdsaLimit, label);
        vault = address(deployed);

        isAegisVault[vault] = true;
        vaultsByOwner[ecdsaOwner].push(vault);
        allVaults.push(vault);

        emit VaultCreated(vault, ecdsaOwner, mlDsaPkHash, slhDsaPk, ecdsaLimit, label);
    }

    function getVaultsByOwner(address owner) external view returns (address[] memory) {
        return vaultsByOwner[owner];
    }

    function totalVaults() external view returns (uint256) {
        return allVaults.length;
    }
}
