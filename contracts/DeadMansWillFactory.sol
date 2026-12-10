// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.29;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/structs/EnumerableSet.sol";

import "./Inheritance.sol";
import "./Legacy.sol";

contract DeadMansWillFactory is Ownable {
    using SafeERC20 for IERC20;
    using EnumerableSet for EnumerableSet.AddressSet;

    address public feeToken;
    uint256 public creationFee;
    uint256 public contractsPerPayment;

    mapping(address => address[]) private userContracts;
    mapping(address => uint256) public paidContractLimit;
    mapping(address => bool) public whitelist;

    mapping(address => EnumerableSet.AddressSet) private heirWills;
    // A nonzero entry also proves this factory created the calling will.
    mapping(address => address) public registeredHeir;

    event HeirWillRegistered(address indexed will, address indexed heir);
    event HeirWillMoved(address indexed will, address indexed oldHeir, address indexed newHeir);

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
        _registerHeir(will, _heir);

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
        _registerHeir(will, _heir);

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

    /// @notice Number of factory-created wills currently assigned to an heir, of either type.
    function getHeirWillsCount(address _heir) external view returns (uint256) {
        return heirWills[_heir].length();
    }

    /// @notice Returns a page of wills currently assigned to an heir.
    /// @dev Removal uses swap-and-pop, so order can change. Read all pages at one block.
    function getHeirWills(address _heir, uint256 offset, uint256 limit) external view returns (address[] memory page) {
        uint256 count = heirWills[_heir].length();
        if (offset >= count || limit == 0) {
            return new address[](0);
        }
        uint256 remaining = count - offset;
        uint256 length = limit < remaining ? limit : remaining;
        page = new address[](length);
        for (uint256 i = 0; i < length; i++) {
            page[i] = heirWills[_heir].at(offset + i);
        }
    }

    /// @notice Synchronizes the calling will after its owner changes its heir.
    /// @dev Only known children can call. Neither the will address nor the heir is caller-supplied.
    function syncHeir() external {
        address will = msg.sender;
        address oldHeir = registeredHeir[will];
        require(oldHeir != address(0), "unknown will");
        (bool success, bytes memory response) = will.staticcall(
            abi.encodeWithSignature("heir()")
        );
        require(success);
        address newHeir = abi.decode(response, (address));

        heirWills[oldHeir].remove(will);

        registeredHeir[will] = newHeir;
        heirWills[newHeir].add(will);
        emit HeirWillMoved(will, oldHeir, newHeir);
    }

    function _registerHeir(address will, address _heir) private {
        registeredHeir[will] = _heir;
        heirWills[_heir].add(will);
        emit HeirWillRegistered(will, _heir);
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
