// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.29;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import "@openzeppelin/contracts/token/ERC1155/IERC1155.sol";
import "@openzeppelin/contracts/token/ERC1155/IERC1155Receiver.sol";

contract Inheritance is Ownable, IERC721Receiver, IERC1155Receiver {
    using SafeERC20 for IERC20;

    address public heir;
    address public immutable factory;

    enum NFTType {
        ERC721,
        ERC1155
    }
    enum AssetType {
        Native,
        ERC20,
        ERC721,
        ERC1155
    }

    struct Asset {
        address addr;
        uint96 claimTime;
        uint amount;
        uint256 tokenId;
        AssetType assetType;
    }

    uint256 public constant MAX_INHERITANCE_LENGTH = 100;

    Asset[] inheritance;

    event NFTInheritanceCreated(
        address indexed collection,
        uint256 indexed tokenId,
        NFTType nftType,
        uint96 claimTime,
        uint256 amount
    );

    event InheritanceCreated(address token, uint96 claimTime, uint256 amount);
    event InheritanceTaken(address token, address to, uint256 amount);
    event HeirChanged(address oldHeir, address newHeir);
    event NativeWithdrawn(address indexed to, uint256 amount);
    event ERC20Withdrawn(address indexed token, address indexed to, uint256 amount);
    event ERC721Withdrawn(address indexed collection, address indexed to, uint256 tokenId);
    event ERC1155Withdrawn(address indexed collection, address indexed to, uint256 tokenId, uint256 amount);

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
        factory = msg.sender;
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
        require(_heir != heir, "same heir");
        emit HeirChanged(heir, _heir);
        heir = _heir;
        (bool success, ) = factory.call(abi.encodeWithSignature("syncHeir()"));
        require(success);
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
        inheritance.push(
            Asset(
                _addr,
                _claimTime,
                _amount,
                0,
                _addr == address(0) ? AssetType.Native : AssetType.ERC20
            )
        );
        if (_addr == address(0)) {
            require(msg.value == _amount, "invalid native amount");
        } else {
            require(msg.value == 0, "native not allowed");
            IERC20(_addr).safeTransferFrom(msg.sender, address(this), _amount);
        }
        emit InheritanceCreated(_addr, _claimTime, _amount);
    }

    /// @notice Deposits an NFT with its own claim date. ERC721 = 0; ERC1155 = 1.
    /// @dev Shares the 100-active-entry limit with ETH/ERC20 entries. Approve this contract first.
    function createNFTInheritance(
        address collection,
        uint256 tokenId,
        uint256 amount,
        NFTType nftType,
        uint96 claimTime
    ) external onlyOwner {
        require(inheritance.length < MAX_INHERITANCE_LENGTH, "max inheritance length");
        require(collection != address(0), "zero collection");
        require(claimTime > block.timestamp, "claim time in past");
        require(nftType == NFTType.ERC721 ? amount == 1 : amount > 0, "invalid NFT amount");
        inheritance.push(
            Asset(
                collection,
                claimTime,
                amount,
                tokenId,
                nftType == NFTType.ERC721 ? AssetType.ERC721 : AssetType.ERC1155
            )
        );
        if (nftType == NFTType.ERC721) {
            IERC721(collection).safeTransferFrom(msg.sender, address(this), tokenId);
            require(IERC721(collection).ownerOf(tokenId) == address(this), "NFT not received");
        } else {
            uint256 beforeBalance = IERC1155(collection).balanceOf(address(this), tokenId);
            IERC1155(collection).safeTransferFrom(msg.sender, address(this), tokenId, amount, "");
            require(
                IERC1155(collection).balanceOf(address(this), tokenId) >= beforeBalance + amount,
                "NFT not received"
            );
        }
        emit NFTInheritanceCreated(collection, tokenId, nftType, claimTime, amount);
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
        _transferAsset(asset, msg.sender);
    }

    /**
     * @dev Deletes all inheritance assets and withdraws funds to owner
     * @notice Groups matching asset types, addresses and token IDs; ERC721 items transfer individually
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
                if (
                    assets[i].assetType != AssetType.ERC721 &&
                    assets[j].addr == assets[i].addr &&
                    assets[j].assetType == assets[i].assetType &&
                    assets[j].tokenId == assets[i].tokenId
                ) {
                    totalAmount += assets[j].amount;
                    processed[j] = true;
                }
            }

            assets[i].amount = totalAmount;
            _transferAsset(assets[i], msg.sender);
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
        uint amount = _transferAsset(asset, msg.sender);
        emit InheritanceTaken(asset.addr, msg.sender, amount);
    }

    /**
     * @dev Returns all inheritance assets
     * @return Array of inheritance assets
     */
    function getInheritance() external view returns (Asset[] memory) {
        return inheritance;
    }

    /// @dev Accepts NFT transfers without registering inheritance items.
    function onERC721Received(
        address,
        address,
        uint256,
        bytes calldata
    ) external pure override returns (bytes4) {
        return IERC721Receiver.onERC721Received.selector;
    }

    function onERC1155Received(
        address,
        address,
        uint256,
        uint256,
        bytes calldata
    ) external pure override returns (bytes4) {
        return IERC1155Receiver.onERC1155Received.selector;
    }

    function onERC1155BatchReceived(
        address,
        address,
        uint256[] calldata,
        uint256[] calldata,
        bytes calldata
    ) external pure override returns (bytes4) {
        return IERC1155Receiver.onERC1155BatchReceived.selector;
    }

    function supportsInterface(bytes4 interfaceId) external pure override returns (bool) {
        return
            interfaceId == type(IERC165).interfaceId ||
            interfaceId == type(IERC721Receiver).interfaceId ||
            interfaceId == type(IERC1155Receiver).interfaceId;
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
     * @dev Transfers native, ERC20, ERC721 or ERC1155 assets from this contract
     * @param asset Stored asset, including its type, amount and NFT token ID
     * @param _to Receiver address
     * @return Actual transferred amount; native and ERC20 amounts are capped by the balance
     */
    function _transferAsset(Asset memory asset, address _to) internal returns (uint) {
        uint amount = asset.amount;
        if (asset.assetType == AssetType.ERC721) {
            IERC721(asset.addr).safeTransferFrom(address(this), _to, asset.tokenId);
            emit ERC721Withdrawn(asset.addr, _to, asset.tokenId);
        } else if (asset.assetType == AssetType.ERC1155) {
            IERC1155(asset.addr).safeTransferFrom(address(this), _to, asset.tokenId, amount, "");
            emit ERC1155Withdrawn(asset.addr, _to, asset.tokenId, amount);
        } else if (asset.assetType == AssetType.Native) {
            uint256 balance = address(this).balance;
            if (balance < amount) {
                amount = balance;
            }
            require(amount > 0, "zero balance");
            (bool success, ) = _to.call{ value: amount }("");
            require(success, "transfer native fail");
            emit NativeWithdrawn(_to, amount);
        } else {
            uint256 balance = IERC20(asset.addr).balanceOf(address(this));
            if (balance < amount) {
                amount = balance;
            }
            require(amount > 0, "zero balance");
            IERC20(asset.addr).safeTransfer(_to, amount);
            emit ERC20Withdrawn(asset.addr, _to, amount);
        }
        return amount;
    }

    receive() external payable {}
}
