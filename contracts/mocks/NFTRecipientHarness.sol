// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.29;

import "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import "@openzeppelin/contracts/token/ERC1155/IERC1155Receiver.sol";

/// @dev Test-only smart-contract owner/heir that can reject NFTs or try callback reentry.
contract NFTRecipientHarness is IERC721Receiver, IERC1155Receiver {
    bool private accept721 = true;
    bool private accept1155 = true;
    address private callbackTarget;
    bytes private callbackData;
    bool public callbackSucceeded;

    function configure(bool erc721, bool erc1155, address target, bytes calldata data) external {
        accept721 = erc721;
        accept1155 = erc1155;
        callbackTarget = target;
        callbackData = data;
    }

    function callTarget(address target, bytes calldata data) external returns (bytes memory) {
        (bool success, bytes memory result) = target.call(data);
        require(success, "call failed");
        return result;
    }

    function _callback() private {
        if (callbackTarget != address(0)) {
            (callbackSucceeded, ) = callbackTarget.call(callbackData);
        }
    }

    function onERC721Received(address, address, uint256, bytes calldata) external override returns (bytes4) {
        require(accept721, "recipient rejected");
        _callback();
        return IERC721Receiver.onERC721Received.selector;
    }

    function onERC1155Received(address, address, uint256, uint256, bytes calldata) external override returns (bytes4) {
        require(accept1155, "recipient rejected");
        _callback();
        return IERC1155Receiver.onERC1155Received.selector;
    }

    function onERC1155BatchReceived(address, address, uint256[] calldata, uint256[] calldata, bytes calldata) external override returns (bytes4) {
        require(accept1155, "recipient rejected");
        _callback();
        return IERC1155Receiver.onERC1155BatchReceived.selector;
    }

    function supportsInterface(bytes4 interfaceId) external pure override returns (bool) {
        return interfaceId == type(IERC165).interfaceId || interfaceId == type(IERC721Receiver).interfaceId || interfaceId == type(IERC1155Receiver).interfaceId;
    }

    receive() external payable {}
}
