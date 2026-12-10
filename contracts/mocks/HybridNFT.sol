// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.29;

import "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import "@openzeppelin/contracts/token/ERC1155/IERC1155Receiver.sol";

/// @dev Test-only dual-standard collection: one address/ID can represent two distinct assets.
contract HybridNFT {
    mapping(uint256 => address) private owners;
    mapping(uint256 => mapping(address => uint256)) private balances;
    mapping(address => mapping(address => bool)) public isApprovedForAll;

    function mint721(address to, uint256 id) external {
        require(owners[id] == address(0), "already minted");
        owners[id] = to;
    }

    function mint1155(address to, uint256 id, uint256 amount) external {
        balances[id][to] += amount;
    }

    function setApprovalForAll(address operator, bool approved) external {
        isApprovedForAll[msg.sender][operator] = approved;
    }

    function ownerOf(uint256 id) external view returns (address) {
        return owners[id];
    }

    function balanceOf(address account, uint256 id) external view returns (uint256) {
        return balances[id][account];
    }

    function safeTransferFrom(address from, address to, uint256 id) external {
        require(msg.sender == from || isApprovedForAll[from][msg.sender], "not approved");
        require(owners[id] == from && from != address(0), "not owner");
        owners[id] = to;
        if (to.code.length > 0) {
            require(IERC721Receiver(to).onERC721Received(msg.sender, from, id, "") == IERC721Receiver.onERC721Received.selector);
        }
    }

    function safeTransferFrom(address from, address to, uint256 id, uint256 amount, bytes calldata data) external {
        require(msg.sender == from || isApprovedForAll[from][msg.sender], "not approved");
        balances[id][from] -= amount;
        balances[id][to] += amount;
        if (to.code.length > 0) {
            require(IERC1155Receiver(to).onERC1155Received(msg.sender, from, id, amount, data) == IERC1155Receiver.onERC1155Received.selector);
        }
    }
}
