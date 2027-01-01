// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {PQVaultFactory} from "../src/PQVaultFactory.sol";

/// @title DeployAegis
/// @notice Deploys the permissionless `PQVaultFactory` contract to X Layer.
/// @dev    Reads `DEPLOYER_PRIVATE_KEY` from the environment; never logs secret material.
contract DeployAegis is Script {
    function run() external returns (PQVaultFactory factory) {
        uint256 deployerPrivateKey = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address deployer = vm.addr(deployerPrivateKey);

        console.log("Deploying PQVaultFactory on chain ID:", block.chainid);
        console.log("Deployer:", deployer);

        vm.startBroadcast(deployerPrivateKey);
        factory = new PQVaultFactory();
        vm.stopBroadcast();

        console.log("PQVaultFactory deployed at:", address(factory));
    }
}
