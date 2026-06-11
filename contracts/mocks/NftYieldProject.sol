// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.29;

import "@openzeppelin/contracts/token/ERC721/ERC721.sol";

contract NftYieldProject is ERC721 {
    uint256 public nextTokenId;

    mapping(uint256 => uint256) public principal;
    mapping(uint256 => uint256) public rewards;

    event PositionCreated(address indexed owner, uint256 indexed tokenId, uint256 amount);
    event RewardAdded(uint256 indexed tokenId, uint256 amount);
    event PositionRedeemed(
        address indexed caller,
        address indexed recipient,
        uint256 indexed tokenId,
        uint256 principalAmount,
        uint256 rewardAmount
    );

    constructor() ERC721("NFT Yield Project", "NYP") {}

    function deposit() external payable returns (uint256) {
        require(msg.value > 0, "zero amount");

        uint256 tokenId = ++nextTokenId;
        principal[tokenId] = msg.value;
        _mint(msg.sender, tokenId);

        emit PositionCreated(msg.sender, tokenId, msg.value);
        return tokenId;
    }

    function addReward(uint256 _tokenId) external payable {
        require(_exists(_tokenId), "invalid token");
        require(msg.value > 0, "zero amount");

        rewards[_tokenId] += msg.value;
        emit RewardAdded(_tokenId, msg.value);
    }

    function redeem(uint256 _tokenId, address payable _recipient) external {
        require(ownerOf(_tokenId) == msg.sender, "not position owner");
        require(_recipient != address(0), "zero recipient");

        uint256 principalAmount = principal[_tokenId];
        uint256 rewardAmount = rewards[_tokenId];
        uint256 amount = principalAmount + rewardAmount;

        delete principal[_tokenId];
        delete rewards[_tokenId];
        _burn(_tokenId);

        (bool success, ) = _recipient.call{ value: amount }("");
        require(success, "transfer failed");

        emit PositionRedeemed(msg.sender, _recipient, _tokenId, principalAmount, rewardAmount);
    }
}
