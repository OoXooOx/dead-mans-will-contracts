// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.29;

import "../Inheritance.sol";
import "../Legacy.sol";

/// @dev Tests that callback failures cannot leave a changed heir behind.
contract RejectingHeirRegistry {
    function createInheritance(address owner, address heir) external returns (Inheritance) {
        return new Inheritance(owner, heir);
    }

    function createLegacy(address owner, address heir, uint256 accessTime) external returns (Legacy) {
        return new Legacy(owner, heir, accessTime);
    }

    function syncHeir() external pure {
        revert("registry unavailable");
    }
}
