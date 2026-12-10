// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.29;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/token/ERC721/IERC721Receiver.sol";
import "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import "@openzeppelin/contracts/token/ERC1155/IERC1155Receiver.sol";
import "@openzeppelin/contracts/token/ERC1155/IERC1155.sol";
import "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import "@openzeppelin/contracts/utils/structs/EnumerableSet.sol";

contract Legacy is Ownable, IERC721Receiver, IERC1155Receiver {
    using SafeERC20 for IERC20;
    using EnumerableSet for EnumerableSet.Bytes32Set;

    enum NFTType { ERC721, ERC1155 }

    struct NFTAsset {
        address collection;
        uint256 tokenId;
        NFTType nftType;
    }

    address public heir;
    address public immutable factory;
    uint public heirAccessTime;
    mapping(address => uint) public legacy;

    address[] private tokens;
    mapping(address => bool) private tokenRegistered;
    string[] private notes;
    EnumerableSet.Bytes32Set private nfts;
    mapping(bytes32 => NFTAsset) private nftDetails;

    event NFTToppedUp(address indexed collection, uint256 indexed tokenId, NFTType indexed nftType, uint256 amount);
    event NoteAdded(uint256 indexed index, string note);
    event NoteUpdated(uint256 indexed index, string note);
    event NoteDeleted(uint256 indexed index);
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
        factory = msg.sender;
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
        require(_heir != heir, "same heir");
        emit HeirChanged(heir, _heir);
        heir = _heir;
        (bool success, ) = factory.call(abi.encodeWithSignature("syncHeir()"));
        require(success);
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
        if (!tokenRegistered[_addr]) {
            tokenRegistered[_addr] = true;
            tokens.push(_addr);
        }
        emit LegacyToppedUp(_addr, _amount);
    }

    /**
     * @notice Deposits and registers an ERC721 or ERC1155 asset from the owner.
     * @param collection NFT contract approved to transfer from the owner to this Legacy
     * @param tokenId NFT identifier
     * @param amount Must be 1 for ERC721, or a positive quantity for ERC1155
     * @param nftType ERC721 = 0, ERC1155 = 1
     * @dev Receiver callbacks only accept transfers; they never register assets.
     */
    function topUpNFT(address collection, uint256 tokenId, uint256 amount, NFTType nftType) external onlyOwner {
        require(collection != address(0), "zero collection");
        if (nftType == NFTType.ERC721) {
            require(amount == 1, "invalid ERC721 amount");
            IERC721(collection).safeTransferFrom(msg.sender, address(this), tokenId);
            require(IERC721(collection).ownerOf(tokenId) == address(this), "NFT not received");
        } else {
            require(amount > 0, "zero amount");
            uint256 balanceBefore = IERC1155(collection).balanceOf(address(this), tokenId);
            IERC1155(collection).safeTransferFrom(msg.sender, address(this), tokenId, amount, "");
            require(IERC1155(collection).balanceOf(address(this), tokenId) >= balanceBefore + amount, "NFT not received");
        }
        bytes32 key = keccak256(abi.encode(collection, tokenId, nftType));
        if (nfts.add(key)) {
            nftDetails[key] = NFTAsset(collection, tokenId, nftType);
        }
        emit NFTToppedUp(collection, tokenId, nftType, amount);
    }

    /// @notice Number of unique NFT assets deposited through topUpNFT.
    function getNFTsCount() external view returns (uint256) {
        return nfts.length();
    }

    /// @notice Returns registered NFTs in first-deposit order, without a fixed page-size cap.
    /// @dev Entries remain after transfers or burns. Read current ownership/balances separately.
    function getNFTs(uint256 offset, uint256 limit) external view returns (NFTAsset[] memory page) {
        uint256 count = nfts.length();
        if (offset >= count || limit == 0) {
            return new NFTAsset[](0);
        }
        uint256 remaining = count - offset;
        uint256 length = limit < remaining ? limit : remaining;
        page = new NFTAsset[](length);
        for (uint256 i = 0; i < length; i++) {
            page[i] = nftDetails[nfts.at(offset + i)];
        }
    }

    /**
     * @notice Returns the number of unique assets successfully deposited through topUpLegacy
     * @dev Includes address(0) for native ETH. Entries remain after withdrawals or execution.
     * Direct transfers and received NFTs do not register assets in this list.
     */
    function getTokensCount() external view returns (uint256) {
        return tokens.length;
    }

    /**
     * @notice Returns a page of deposited asset addresses in first-deposit order
     * @param offset Zero-based starting index
     * @param limit Maximum addresses to return, bounded by the remaining entries
     * @return page Asset addresses; empty for a zero limit or an offset beyond the list
     * @dev The list is append-only. Read actual balances separately; listed assets may be empty.
     */
    function getTokens(uint256 offset, uint256 limit) external view returns (address[] memory page) {
        uint256 count = tokens.length;
        if (offset >= count || limit == 0) {
            return new address[](0);
        }
        uint256 remaining = count - offset;
        uint256 length = limit < remaining ? limit : remaining;
        page = new address[](length);
        for (uint256 i = 0; i < length; i++) {
            page[i] = tokens[offset + i];
        }
    }

    /// @notice Adds public instructions or position details. Never store secrets here.
    /// @return index Current array index; indexes can change after a deletion.
    function addNote(string calldata note) external onlyOwner returns (uint256 index) {
        require(bytes(note).length > 0, "empty note");
        index = notes.length;
        notes.push(note);
        emit NoteAdded(index, note);
    }

    /// @notice Updates a note at its current index. Only the owner can edit notes.
    function updateNote(uint256 index, string calldata note) external onlyOwner {
        require(index < notes.length, "invalid index");
        require(bytes(note).length > 0, "empty note");
        notes[index] = note;
        emit NoteUpdated(index, note);
    }

    /// @notice Removes a note by swapping in the last note. Refresh indexes after deletion.
    /// @dev Deleted and edited text remains visible in blockchain history.
    function deleteNote(uint256 index) external onlyOwner {
        require(index < notes.length, "invalid index");
        notes[index] = notes[notes.length - 1];
        notes.pop();
        emit NoteDeleted(index);
    }

    /// @notice Returns the current number of public notes.
    function getNotesCount() external view returns (uint256) {
        return notes.length;
    }

    /// @notice Returns public notes, readable before and after heir access time.
    /// @dev No fixed page-size cap. Read pages at the same block; note indexes can change.
    function getNotes(uint256 offset, uint256 limit) external view returns (string[] memory page) {
        uint256 count = notes.length;
        if (offset >= count || limit == 0) {
            return new string[](0);
        }
        uint256 remaining = count - offset;
        uint256 length = limit < remaining ? limit : remaining;
        page = new string[](length);
        for (uint256 i = 0; i < length; i++) {
            page[i] = notes[offset + i];
        }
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
