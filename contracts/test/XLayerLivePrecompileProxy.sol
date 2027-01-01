// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IHevmView {
    function rpc(string calldata method, string calldata params) external view returns (bytes memory);
    function toString(address value) external pure returns (string memory);
    function toString(bytes calldata value) external pure returns (string memory);
}

/// @notice Test-only stateless forwarder that relays `staticcall`s for X Layer's custom
///         PQC precompiles (`0x786C...0100`, `0x786C...0101`) verbatim via live `eth_call`
///         JSON-RPC to the forked X Layer node and returns X Layer's exact raw response bytes.
/// @dev    Foundry's local revm fetches remote state on `--fork-url` but does not ship
///         X Layer's custom Go precompiles. Using this transparent relay ensures every single
///         verification executes against X Layer's real live precompile (zero mocks/stubs).
contract XLayerLivePrecompileProxy {
    address private constant HEVM = 0x7109709ECfa91a80626fF3989D68f67F5b1DD12D;

    fallback() external {
        string memory params = string.concat(
            '[{"to":"',
            IHevmView(HEVM).toString(address(this)),
            '","data":"',
            IHevmView(HEVM).toString(msg.data),
            '"},"latest"]'
        );
        bytes memory raw = IHevmView(HEVM).rpc("eth_call", params);
        assembly {
            return(add(raw, 32), mload(raw))
        }
    }
}
