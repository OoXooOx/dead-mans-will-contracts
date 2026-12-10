// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.29;

import "@openzeppelin/contracts/token/ERC1155/ERC1155.sol";

/// @dev Exercises failures after token balances and receiver callbacks have been processed.
contract AdversarialERC1155 is ERC1155 {
    enum Behavior { Normal, ShortTransfer, RevertAfterTransfer, RevertBalanceAfterTransfer, Callback }

    Behavior public behavior;
    uint256 public transferCalls;
    bytes private callbackData;
    bool public callbackSucceeded;

    constructor() ERC1155("") {}

    function mint(address to, uint256 id, uint256 amount) external {
        _mint(to, id, amount, "");
    }

    function configure(Behavior next, bytes calldata data) external {
        behavior = next;
        callbackData = data;
    }

    function balanceOf(address account, uint256 id) public view override returns (uint256) {
        require(behavior != Behavior.RevertBalanceAfterTransfer || transferCalls == 0, "balance read failed");
        return super.balanceOf(account, id);
    }

    function safeTransferFrom(address from, address to, uint256 id, uint256 amount, bytes memory data) public override {
        transferCalls++;
        uint256 delivered = behavior == Behavior.ShortTransfer ? amount / 2 : amount;
        super.safeTransferFrom(from, to, id, delivered, data);
        require(behavior != Behavior.RevertAfterTransfer, "transfer failed after callback");
        if (behavior == Behavior.Callback) {
            (callbackSucceeded, ) = to.call(callbackData);
        }
    }
}
