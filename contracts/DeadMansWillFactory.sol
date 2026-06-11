// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.29;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

import "./Inheritance.sol";
import "./Legacy.sol";

contract DeadMansWillFactory is Ownable {
    using SafeERC20 for IERC20;

    address public feeToken;
    uint256 public creationFee;
    uint256 public contractsPerPayment;

    mapping(address => address[]) private userContracts;
    mapping(address => uint256) public paidContractLimit;
    mapping(address => bool) public whitelist;

    event InheritanceCreated(address indexed user, address indexed will);
    event LegacyCreated(address indexed user, address indexed will);
    event ContractLimitIncreased(address indexed user, uint256 limit);
    event FeeTokenChanged(address oldFeeToken, address newFeeToken);
    event CreationFeeChanged(uint256 oldCreationFee, uint256 newCreationFee);
    event WhitelistChanged(address indexed user, bool isWhitelisted);
    event ContractsPerPaymentChanged(
        uint256 oldContractsPerPayment,
        uint256 newContractsPerPayment
    );

    constructor() {
        feeToken = 0xdAC17F958D2ee523a2206206994597C13D831ec7;
        creationFee = 100 * 10 ** 6;
        contractsPerPayment = 10;
        whitelist[msg.sender] = true;
        emit WhitelistChanged(msg.sender, true);
    }

    /**
     * @dev Changes token used for creation fee
     * @param _feeToken New ERC20 fee token address, or address(0) for native asset
     * @notice Only owner can change fee token
     */
    function setFeeToken(address _feeToken) external onlyOwner {
        emit FeeTokenChanged(feeToken, _feeToken);
        feeToken = _feeToken;
    }

    /**
     * @dev Changes fee amount for each 10 contract creations
     * @param _creationFee New fee amount in fee token decimals
     * @notice Only owner can change creation fee
     */
    function setCreationFee(uint256 _creationFee) external onlyOwner {
        emit CreationFeeChanged(creationFee, _creationFee);
        creationFee = _creationFee;
    }

    /**
     * @dev Changes amount of contracts granted per fee payment
     * @param _contractsPerPayment New amount of contracts per payment
     * @notice Only owner can change contracts per payment
     */
    function setContractsPerPayment(uint256 _contractsPerPayment) external onlyOwner {
        require(_contractsPerPayment > 0, "zero contracts");
        emit ContractsPerPaymentChanged(contractsPerPayment, _contractsPerPayment);
        contractsPerPayment = _contractsPerPayment;
    }

    /**
     * @dev Changes whitelist status for a user
     * @param _user User address
     * @param _isWhitelisted New whitelist status
     * @notice Whitelisted users do not pay creation fee
     */
    function setWhitelist(address _user, bool _isWhitelisted) external onlyOwner {
        whitelist[_user] = _isWhitelisted;
        emit WhitelistChanged(_user, _isWhitelisted);
    }

    /**
     * @dev Creates an inheritance contract for sender
     * @param _heir Address that can claim inheritance assets
     * @notice Sender pays creationFee in feeToken, or native asset if feeToken is address(0)
     */
    function createInheritance(address _heir) external payable returns (address) {
        _takeFeeAndCheckLimit(msg.sender);

        address will = address(new Inheritance(msg.sender, _heir));
        userContracts[msg.sender].push(will);

        emit InheritanceCreated(msg.sender, will);
        return will;
    }

    /**
     * @dev Creates a legacy contract for sender
     * @param _heir Address that can access legacy funds after heir access time
     * @param _heirAccessTime Timestamp after which heir can withdraw and execute calldata
     * @notice Sender pays creationFee in feeToken, or native asset if feeToken is address(0)
     */
    function createLegacy(address _heir, uint _heirAccessTime) external payable returns (address) {
        _takeFeeAndCheckLimit(msg.sender);

        address will = address(new Legacy(msg.sender, _heir, _heirAccessTime));
        userContracts[msg.sender].push(will);

        emit LegacyCreated(msg.sender, will);
        return will;
    }

    /**
     * @dev Returns all contracts created by a user
     * @param _user User address
     * @return Array of created contract addresses
     */
    function getUserContracts(address _user) external view returns (address[] memory) {
        return userContracts[_user];
    }

    /**
     * @dev Returns amount of contracts created by a user
     * @param _user User address
     * @return Amount of created contracts
     */
    function getUserContractsCount(address _user) external view returns (uint256) {
        return userContracts[_user].length;
    }

    function _takeFeeAndCheckLimit(address _user) internal {
        if (whitelist[_user]) {
            require(msg.value == 0, "native not allowed");
            return;
        }

        if (userContracts[_user].length >= paidContractLimit[_user]) {
            paidContractLimit[_user] += contractsPerPayment;
            if (feeToken == address(0)) {
                require(msg.value == creationFee, "invalid native fee");
                (bool success, ) = owner().call{ value: creationFee }("");
                require(success, "native fee transfer failed");
            } else {
                require(msg.value == 0, "native not allowed");
                IERC20(feeToken).safeTransferFrom(_user, owner(), creationFee);
            }
            emit ContractLimitIncreased(_user, paidContractLimit[_user]);
        } else {
            require(msg.value == 0, "native not allowed");
        }
    }
}
