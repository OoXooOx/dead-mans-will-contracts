// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.29;

/// @dev Simulates NFT contracts whose transfer calls return without transferring assets.
contract NonTransferringNFT {
    address private immutable holder = msg.sender;

    function safeTransferFrom(address, address, uint256) external pure {}
    function safeTransferFrom(address, address, uint256, uint256, bytes calldata) external pure {}

    function ownerOf(uint256) external view returns (address) {
        return holder;
    }

    function balanceOf(address, uint256) external pure returns (uint256) {
        return 0;
    }
}
