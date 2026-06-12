# Dead Man's Will Contracts

Smart contracts for creating two will-like asset management contracts:

- `Inheritance`: owner creates time-locked inheritance items for an heir.
- `Legacy`: owner tops up assets into a contract, and heir gets access after `heirAccessTime`.
- `DeadMansWillFactory`: creates `Inheritance` and `Legacy` contracts and handles creation fees.

## Mainnet Deployments

Ethereum mainnet deployments:

| Contract              | Address                                      |
| --------------------- | -------------------------------------------- |
| `DeadMansWillFactory` | `0x39b124a39BdEab55Df0b1fD5A2c79F85B62f66b7` |
| `Inheritance`         | `0xf5595fd63e9e233dbD0Bd88b2272de57A570c351` |
| `Legacy`              | `0x1a14C67755e17CC3460a47955a338D3413370Ba0` |

Deployed child contract settings:

| Field                     | Value                                        |
| ------------------------- | -------------------------------------------- |
| Owner                     | `0x56E8AD2da6b13692A132367cABd977bc877Bb02d` |
| Heir                      | `0xDb4CE33fbD72aA160bE47Bc382e53038AD75aFDD` |
| Legacy heir access time   | `1798761600`                                 |

Factory default settings:

| Field                  | Value                                        |
| ---------------------- | -------------------------------------------- |
| Fee token              | `0xdAC17F958D2ee523a2206206994597C13D831ec7` |
| Creation fee           | `100000000`                                  |
| Contracts per payment  | `10`                                         |

## Project Mechanics

The project separates two different will mechanics into two child contracts:

| Contract      | Main idea                                                                 |
| ------------- | -------------------------------------------------------------------------- |
| `Inheritance` | Owner creates separate assets with separate claim times for one heir.       |
| `Legacy`      | Owner deposits general assets, and one heir gets broad access after a time. |

The factory is only a paid creation layer. It creates child contracts and records which contracts a user created. Funds stored inside `Inheritance` or `Legacy` are controlled by those child contracts, not by the factory.

## Contracts

### `DeadMansWillFactory`

Creates `Inheritance` and `Legacy` contracts for users.

Fee behavior:

- Whitelisted users create contracts without paying a fee.
- The deployer is whitelisted by default.
- Non-whitelisted users pay `creationFee` once per `contractsPerPayment` created contracts.
- Fee token can be an ERC20 token or native ETH if `feeToken == address(0)`.
- Default fee token is Ethereum mainnet USDT.
- Default fee is `100000000`, which is `100 USDT` for a 6-decimal token.
- Default `contractsPerPayment` is `10`.

Creation limit mechanic:

1. `paidContractLimit[user]` starts at `0`.
2. If the user is not whitelisted and has created `paidContractLimit[user]` contracts, the next creation requires a new fee payment.
3. After payment, `paidContractLimit[user]` increases by `contractsPerPayment`.
4. The user can create contracts until `userContracts[user].length` reaches the new paid limit.
5. When the limit is reached again, the next creation takes another fee and increases the limit again.

Example with default settings:

| User action          | Created contracts | Paid limit | Fee required |
| -------------------- | ----------------- | ---------- | ------------ |
| Create 1st contract  | `0 -> 1`          | `0 -> 10`  | Yes          |
| Create 2nd-10th      | `1 -> 10`         | `10`       | No           |
| Create 11th contract | `10 -> 11`        | `10 -> 20` | Yes          |

Factory owner controls:

| Function                  | Effect                                                        |
| ------------------------- | ------------------------------------------------------------- |
| `setFeeToken(address)`    | Changes fee asset. `address(0)` means native ETH fee.          |
| `setCreationFee(uint256)` | Changes fee amount in current fee token decimals or wei.       |
| `setContractsPerPayment`  | Changes how many child contracts one fee payment unlocks.      |
| `setWhitelist`            | Adds or removes fee-free users.                                |

Factory read helpers:

| Function                 | Effect                                      |
| ------------------------ | ------------------------------------------- |
| `getUserContracts(user)` | Returns all child contracts created by user. |
| `getUserContractsCount`  | Returns child contract count for user.       |

### `Inheritance`

Owner can create specific inheritance assets with individual claim times. Heir can claim each item after its claim time.

Access model:

| Actor | Can do                                                                 |
| ----- | ---------------------------------------------------------------------- |
| Owner | Change heir, create inheritance assets, delete one or all assets.       |
| Heir  | Claim inheritance assets after their individual `claimTime`.            |
| Other | No privileged actions.                                                  |

Asset creation:

1. Owner calls `createInheritance(token, claimTime, amount)`.
2. `claimTime` must be in the future.
3. `amount` must be greater than zero.
4. For native ETH, `token == address(0)` and `msg.value` must equal `amount`.
5. For ERC20, owner must approve the contract first and must send no native ETH.
6. Contract stores the asset in the `inheritance` array.

Claim mechanic:

1. Heir calls `takeInheritance(index)`.
2. Index must exist.
3. Current block time must be greater than or equal to the asset `claimTime`.
4. Contract removes the asset using swap-with-last and `pop`.
5. Contract transfers the requested amount to the heir.
6. If actual contract balance is below the recorded asset amount, transfer is capped to the existing balance.

Owner delete mechanic:

| Function                | Effect                                                                 |
| ----------------------- | ---------------------------------------------------------------------- |
| `deleteInheritance`     | Removes one inheritance item and withdraws that asset amount to owner.  |
| `deleteAllInheritance`  | Removes all items and groups same-token withdrawals into one transfer.  |

Important `Inheritance` notes:

- `MAX_INHERITANCE_LENGTH` is `100`.
- Array order is not stable after deleting or claiming because the contract swaps with the last item.
- `getInheritance()` returns the full current asset list for frontends.
- Direct transfers to the contract can change actual balances. Transfers are capped by real contract balance.

### `Legacy`

Owner can deposit assets without creating individual inheritance entries. Owner can withdraw or execute calldata anytime. Heir can withdraw or execute calldata only after `heirAccessTime`.

Access model:

| Actor | Before `heirAccessTime`                                      | After `heirAccessTime`                                      |
| ----- | ------------------------------------------------------------- | ----------------------------------------------------------- |
| Owner | Top up, withdraw, execute calldata, change heir, call alive.   | Same. Owner keeps access.                                   |
| Heir  | No withdraw or execute access.                                | Can withdraw full balances and execute calldata.            |
| Other | No privileged actions.                                        | No privileged actions.                                      |

Top-up mechanic:

1. Owner calls `topUpLegacy(token, amount)`.
2. `amount` must be greater than zero.
3. For native ETH, `token == address(0)` and `msg.value` must equal `amount`.
4. For ERC20, owner must approve the contract first and must send no native ETH.
5. Contract increases `legacy[token]` accounting and stores the received asset.

Withdraw mechanic:

1. Owner can call `withdraw(token)` anytime.
2. Heir can call `withdraw(token)` only when `block.timestamp >= heirAccessTime`.
3. Withdraw sends the full actual contract balance of the selected token or native ETH.
4. `legacy[token]` accounting is deleted during withdraw.

Alive mechanic:

Owner can call `iamAlive(time)` to extend `heirAccessTime` by `time` seconds. This delays heir access. `time` must be greater than zero.

Execute mechanic:

`execute(target, value, data)` lets the contract call another contract or address:

- Owner can execute anytime.
- Heir can execute only after `heirAccessTime`.
- `target` cannot be `address(0)`.
- Native `value` is sent with the call.
- The event stores only `target` and `value`, not full calldata or result.

This makes `Legacy` useful for more than simple token balances. For example, the owner can transfer an NFT position to `Legacy`; after `heirAccessTime`, the heir can use `execute` to call the external protocol, redeem the NFT position, and send the underlying funds or rewards to the heir.

Important `Legacy` notes:

- Direct ETH or ERC20 transfers can increase actual contract balances without increasing `legacy[token]`.
- `withdraw(token)` sends actual full token balance, not only the stored `legacy[token]` amount.
- `execute` can move assets without updating `legacy[token]` accounting.
- `Legacy` accepts safe ERC721 transfers, safe ERC1155 transfers, and safe ERC1155 batch transfers.
- Because actual balance is what matters for withdraw, frontends should read both contract balances and `legacy[token]` if they want to show full context.

## Common Asset Rules

Both child contracts use these asset conventions:

| Asset type | Address value | Transfer rule                                  |
| ---------- | ------------- | ---------------------------------------------- |
| Native ETH | `address(0)`  | Send ETH with the transaction.                  |
| ERC20      | Token address | Approve first, then call the contract function. |
| ERC721     | Token address | Safe transfer the NFT to `Legacy`.              |
| ERC1155    | Token address | Safe transfer single or batch NFTs to `Legacy`. |

Both child contracts use OpenZeppelin `SafeERC20` for ERC20 transfers.

## Typical User Flows

Create an `Inheritance` contract:

1. User calls factory `createInheritance(heir)`.
2. Factory takes a fee unless the user is whitelisted or still inside paid limit.
3. Factory deploys a new `Inheritance` owned by the user.
4. Owner creates one or more inheritance items.
5. Heir claims each item after its own claim time.

Create a `Legacy` contract:

1. User calls factory `createLegacy(heir, heirAccessTime)`.
2. Factory takes a fee unless the user is whitelisted or still inside paid limit.
3. Factory deploys a new `Legacy` owned by the user.
4. Owner tops up ETH, ERC20 tokens, NFTs, or protocol positions.
5. Owner can keep managing funds while alive.
6. Owner can extend access time with `iamAlive`.
7. After `heirAccessTime`, heir can withdraw balances or execute calls from the contract.

## Security And Operational Notes

- The contracts are owner-controlled until heir access conditions are met.
- `Legacy` intentionally gives broad execution power to owner and later to heir.
- `Inheritance` claim and delete operations remove array entries, so indexes can change.
- Factory fees go to the factory owner immediately.
- If fee token is native ETH, users must send exactly `creationFee`.
- If fee token is ERC20, users must send zero native ETH and approve the factory.
- `receive()` exists on child contracts, so native ETH can be sent directly.
- Contract verification can require the same compiler settings used during deployment.

## Commands

Compile:

```powershell
npm run compile
```

Deploy to Ethereum:

```powershell
npm run deploy:ethereum
```

Verify:

```powershell
npm run verify
```
