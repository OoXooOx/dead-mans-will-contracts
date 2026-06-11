// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.29;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

contract Inheritance is Ownable {
    using SafeERC20 for IERC20;

    address public heir;

    struct Asset {
        address addr;
        uint96 claimTime;
        uint amount;
    }

    uint256 public constant MAX_INHERITANCE_LENGTH = 100;

    Asset[] inheritance;

    event InheritanceCreated(address token, uint96 claimTime, uint256 amount);
    event InheritanceTaken(address token, address to, uint256 amount);
    event HeirChanged(address oldHeir, address newHeir);
    event Withdrawn(address token, address to, uint256 amount);

    modifier onlyHeir() {
        require(msg.sender == heir, "not heir");
        _;
    }

    /**
     * @dev Initializes the will owner and heir
     * @param _owner Address that controls inheritance creation and deletion
     * @param _heir Address that can claim inheritance assets
     */
    constructor(address _owner, address _heir) {
        require(_owner != address(0), "zero owner");
        require(_heir != address(0), "zero heir");
        _transferOwnership(_owner);
        heir = _heir;
    }

    /**
     * @dev Changes the heir address
     * @param _heir New heir address
     * @notice Only owner can change the heir
     */
    function changeHeir(address _heir) external onlyOwner {
        require(_heir != address(0), "zero heir");
        emit HeirChanged(heir, _heir);
        heir = _heir;
    }

    /**
     * @dev Creates a new inheritance asset and transfers funds into this contract
     * @param _addr Token address, or address(0) for native asset
     * @param _claimTime Timestamp after which heir can claim this asset
     * @param _amount Amount of native asset or ERC20 tokens to lock
     * @notice For ERC20 assets, owner must approve this contract before calling
     */
    function createInheritance(
        address _addr,
        uint96 _claimTime,
        uint _amount
    ) external payable onlyOwner {
        require(inheritance.length < MAX_INHERITANCE_LENGTH, "max inheritance length");
        require(_amount > 0, "zero amount");
        require(_claimTime > block.timestamp, "claim time in past");
        if (_addr == address(0)) {
            require(msg.value == _amount, "invalid native amount");
        } else {
            require(msg.value == 0, "native not allowed");
            IERC20(_addr).safeTransferFrom(msg.sender, address(this), _amount);
        }
        inheritance.push(Asset(_addr, _claimTime, _amount));
        emit InheritanceCreated(_addr, _claimTime, _amount);
    }

    /**
     * @dev Deletes one inheritance asset and withdraws its funds to owner
     * @param _index Index of inheritance asset to delete
     * @notice Uses swap with last element and pop, so array order can change
     */
    function deleteInheritance(uint256 _index) external onlyOwner {
        require(_index < inheritance.length, "invalid index");
        Asset memory asset = inheritance[_index];
        _removeInheritance(_index);
        uint amount = _transferAsset(asset.addr, msg.sender, asset.amount);
        emit Withdrawn(asset.addr, msg.sender, amount);
    }

    /**
     * @dev Deletes all inheritance assets and withdraws funds to owner
     * @notice Amounts with the same asset address are grouped into one transfer
     */
    function deleteAllInheritance() external onlyOwner {
        Asset[] memory assets = inheritance;
        bool[] memory processed = new bool[](assets.length);
        delete inheritance;

        for (uint256 i = 0; i < assets.length; i++) {
            if (processed[i]) {
                continue;
            }

            uint totalAmount = assets[i].amount;
            for (uint256 j = i + 1; j < assets.length; j++) {
                if (assets[j].addr == assets[i].addr) {
                    totalAmount += assets[j].amount;
                    processed[j] = true;
                }
            }

            uint amount = _transferAsset(assets[i].addr, msg.sender, totalAmount);
            emit Withdrawn(assets[i].addr, msg.sender, amount);
        }
    }

    /**
     * @dev Claims one inheritance asset by index
     * @param _index Index of inheritance asset to claim
     * @notice Only heir can claim after the asset claim time
     */
    function takeInheritance(uint256 _index) external onlyHeir {
        require(_index < inheritance.length, "invalid index");
        Asset memory asset = inheritance[_index];
        require(block.timestamp >= asset.claimTime, "too early");
        _removeInheritance(_index);
        uint amount = _transferAsset(asset.addr, msg.sender, asset.amount);
        emit InheritanceTaken(asset.addr, msg.sender, amount);
    }

    /**
     * @dev Returns all inheritance assets
     * @return Array of inheritance assets
     */
    function getInheritance() external view returns (Asset[] memory) {
        return inheritance;
    }

    /**
     * @dev Removes an inheritance asset from the array
     * @param _index Index of inheritance asset to remove
     * @notice Uses swap with last element and pop, so array order can change
     */
    function _removeInheritance(uint256 _index) internal {
        inheritance[_index] = inheritance[inheritance.length - 1];
        inheritance.pop();
    }

    /**
     * @dev Transfers native or ERC20 asset from this contract
     * @param _addr Token address, or address(0) for native asset
     * @param _to Receiver address
     * @param _amount Requested transfer amount
     * @return Actual transferred amount, capped by this contract balance
     */
    function _transferAsset(address _addr, address _to, uint _amount) internal returns (uint) {
        uint amount = _amount;
        if (_addr == address(0)) {
            uint256 balance = address(this).balance;
            if (balance < amount) {
                amount = balance;
            }
            require(amount > 0, "zero balance");
            (bool success, ) = _to.call{ value: amount }("");
            require(success, "transfer native fail");
        } else {
            uint256 balance = IERC20(_addr).balanceOf(address(this));
            if (balance < amount) {
                amount = balance;
            }
            require(amount > 0, "zero balance");
            IERC20(_addr).safeTransfer(_to, amount);
        }
        return amount;
    }

    receive() external payable {}
}
