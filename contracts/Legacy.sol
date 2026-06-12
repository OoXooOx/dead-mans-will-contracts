// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.29;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import "@openzeppelin/contracts/token/ERC1155/IERC1155Receiver.sol";
import "@openzeppelin/contracts/utils/introspection/IERC165.sol";

contract Legacy is Ownable, IERC721Receiver, IERC1155Receiver {
    using SafeERC20 for IERC20;

    address public heir;
    uint public heirAccessTime;
    mapping(address => uint) public legacy;

    event LegacyToppedUp(address token, uint256 amount);
    event HeirChanged(address oldHeir, address newHeir);
    event HeirAccessTimeChanged(uint256 heirAccessTime);
    event IamAlive(uint256 extendedBy, uint256 heirAccessTime);
    event Executed(address target, uint256 value);
    event Withdrawn(address token, address to, uint256 amount);

    modifier onlyOwnerOrHeirAfterAccessTime() {
        require(
            msg.sender == owner() ||
                (msg.sender == heir && block.timestamp >= heirAccessTime),
            "not allowed"
        );
        _;
    }

    /**
     * @dev Initializes the legacy owner, heir, and heir access time
     * @param _owner Address that controls legacy funds before heir access time
     * @param _heir Address that can access legacy funds after heir access time
     * @param _heirAccessTime Timestamp after which heir can withdraw and execute calldata
     */
    constructor(address _owner, address _heir, uint _heirAccessTime) {
        require(_owner != address(0), "zero owner");
        require(_heir != address(0), "zero heir");
        require(
            _heirAccessTime > block.timestamp,
            "heirAccessTime time in past"
        );
        _transferOwnership(_owner);
        heir = _heir;
        heirAccessTime = _heirAccessTime;
        emit HeirAccessTimeChanged(_heirAccessTime);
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
     * @dev Extends heir access time by a selected duration
     * @param _time Amount of seconds to add to heirAccessTime
     * @notice Only owner can prove they are alive and delay heir access
     */
    function iamAlive(uint _time) external onlyOwner {
        require(_time > 0, "zero time");
        heirAccessTime += _time;
        emit IamAlive(_time, heirAccessTime);
    }

    /**
     * @dev Tops up legacy balance
     * @param _addr Token address, or address(0) for native asset
     * @param _amount Amount of native asset or ERC20 tokens to add
     * @notice For ERC20 assets, owner must approve this contract before calling
     */
    function topUpLegacy(
        address _addr,
        uint _amount
    ) external payable onlyOwner {
        require(_amount > 0, "zero amount");
        if (_addr == address(0)) {
            require(msg.value == _amount, "invalid native amount");
        } else {
            require(msg.value == 0, "native not allowed");
            IERC20(_addr).safeTransferFrom(msg.sender, address(this), _amount);
        }
        legacy[_addr] += _amount;
        emit LegacyToppedUp(_addr, _amount);
    }

    /**
     * @dev Withdraws the full balance of a native or ERC20 asset
     * @param _token Token address, or address(0) for native asset
     * @notice Owner can withdraw anytime, heir can withdraw after heirAccessTime
     */
    function withdraw(address _token) external onlyOwnerOrHeirAfterAccessTime {
        delete legacy[_token];
        if (_token == address(0)) {
            uint256 amount = address(this).balance;
            (bool success, ) = msg.sender.call{value: amount}("");
            require(success);
            emit Withdrawn(address(0), msg.sender, amount);
        } else {
            uint256 amount = IERC20(_token).balanceOf(address(this));
            IERC20(_token).safeTransfer(msg.sender, amount);
            emit Withdrawn(_token, msg.sender, amount);
        }
    }

    /**
     * @dev Executes arbitrary calldata from this contract
     * @param _target Address to call
     * @param _value Native value to send with the call
     * @param _data Calldata to execute on target
     * @notice Owner can execute anytime, heir can execute after heirAccessTime
     */
    function execute(
        address _target,
        uint256 _value,
        bytes calldata _data
    ) external onlyOwnerOrHeirAfterAccessTime returns (bytes memory) {
        require(_target != address(0), "zero target");
        (bool success, bytes memory result) = _target.call{value: _value}(
            _data
        );
        require(success, "execute failed");
        emit Executed(_target, _value);
        return result;
    }

    /**
     * @dev Accepts safe ERC721 transfers into this legacy contract
     */
    function onERC721Received(
        address,
        address,
        uint256,
        bytes calldata
    ) external pure override returns (bytes4) {
        return IERC721Receiver.onERC721Received.selector;
    }

    /**
     * @dev Accepts safe ERC1155 transfers into this legacy contract
     */
    function onERC1155Received(
        address,
        address,
        uint256,
        uint256,
        bytes calldata
    ) external pure override returns (bytes4) {
        return IERC1155Receiver.onERC1155Received.selector;
    }

    /**
     * @dev Accepts safe ERC1155 batch transfers into this legacy contract
     */
    function onERC1155BatchReceived(
        address,
        address,
        uint256[] calldata,
        uint256[] calldata,
        bytes calldata
    ) external pure override returns (bytes4) {
        return IERC1155Receiver.onERC1155BatchReceived.selector;
    }

    /**
     * @dev Reports supported NFT receiver interfaces
     */
    function supportsInterface(
        bytes4 interfaceId
    ) external pure override returns (bool) {
        return
            interfaceId == type(IERC165).interfaceId ||
            interfaceId == type(IERC721Receiver).interfaceId ||
            interfaceId == type(IERC1155Receiver).interfaceId;
    }

    receive() external payable {}
}
