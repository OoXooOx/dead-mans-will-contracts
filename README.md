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

The factory creates child contracts and records their creators and current heirs. Funds stored inside `Inheritance` or `Legacy` are controlled by those child contracts, not by the factory.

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

#### Heir registry

Both will types are registered immediately on factory creation, including empty wills and wills whose assets are still locked. A static app can query the connected wallet directly without scanning blocks:

- `getHeirWillsCount(heir)` returns the number of wills currently assigned to that heir.
- `getHeirWills(heir, offset, limit)` returns their addresses. There is no fixed page-size cap; the result is limited to the remaining entries. A zero limit or an offset at/beyond the end returns an empty array.
- `registeredHeir(will)` returns the recorded heir; zero means this factory did not create the will.

Each will stores its deploying factory in `address public immutable factory`, assigned from `msg.sender` in its constructor. After `changeHeir` sets the new heir, both will types call `factory.call(abi.encodeWithSignature("syncHeir()"))` and require success. The factory accepts only its own registered children, uses `msg.sender` as the will address, and reads the new heir from the child's `heir()` getter. There is no public registration function. If synchronization fails, the entire heir change reverts.

Each heir's wills are stored in an OpenZeppelin `EnumerableSet.AddressSet`. Updates use `remove()` and `add()` in constant time, without a separate index mapping. Pagination uses `length()` and `at()`. Removal uses swap-and-pop, so list order may change. Read the count and every page at the same block number. Withdrawal, claims, and ownership changes do not remove wills from the current heir's list. Creator lists remain unchanged by heir changes.

This registry applies only to new deployments. Existing deployed factories and wills are unchanged and are not imported. The child constructor signatures are `Inheritance(owner, heir)` and `Legacy(owner, heir, heirAccessTime)`. Wills must be created through the factory. Each will automatically records its deploying factory as its immutable registry, and every heir change must synchronize with that registry. There is no optional registry parameter or callback bypass. The mainnet addresses and verification arguments above/in `scripts/verify.ts` refer to the older deployments, not this version.

Run the local registry tests without an external RPC using `npm run test:registry`.

### `Inheritance`

Owner can create specific inheritance assets with individual claim times. Heir can claim each item after its claim time.

ETH, ERC20, ERC721 and ERC1155 share one `Asset` structure and one `inheritance` array. Each item contains `addr`, `claimTime`, `amount`, `tokenId` and `assetType` (`0` = native, `1` = ERC20, `2` = ERC721, `3` = ERC1155). Native and ERC20 items use `tokenId = 0`. `getInheritance()`, `takeInheritance(index)`, `deleteInheritance(index)` and `deleteAllInheritance()` work for every asset type. There are no separate NFT lists, getters, claims or delete functions.

The shared `_transferAsset` helper emits `NativeWithdrawn(to, amount)`, `ERC20Withdrawn(token, to, amount)`, `ERC721Withdrawn(collection, to, tokenId)` or `ERC1155Withdrawn(collection, to, tokenId, amount)` after a successful transfer. These events apply to owner deletions and heir claims. ETH/ERC20 events report the actual transferred amount after balance capping. Heir claims additionally emit `InheritanceTaken`.

Deposit NFTs through `createNFTInheritance(collection, tokenId, amount, nftType, claimTime)`, after approving the will. The deposit parameter `nftType` uses `0` for ERC721 and `1` for ERC1155. ERC721 requires amount `1`; ERC1155 requires a positive quantity. Each deposit has its own future claim date, including separate quantities of the same ERC1155 ID. Receipt is verified before the transaction completes. NFT receiver callbacks accept direct safe transfers and batches but never create inheritance items. Only `createNFTInheritance` registers NFTs with a claim date. NFTs sent directly, including plain ERC721 `transferFrom`, remain unregistered and cannot be claimed or deleted through inheritance functions. Notes remain exclusive to Legacy.

The expanded `getInheritance()` tuple applies to new deployments and requires an updated frontend ABI. Existing deployed wills retain their original three-field tuple. Run `npm run test:inheritance-nfts` for local tests of the shared list, NFT deposits, claims, deletion and transfer rollback.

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
6. For ETH and ERC20 only, if actual contract balance is below the recorded asset amount, transfer is capped to the existing balance. NFT transfers must deliver the full recorded quantity or revert.

Owner delete mechanic:

| Function                | Effect                                                                 |
| ----------------------- | ---------------------------------------------------------------------- |
| `deleteInheritance`     | Removes one inheritance item and withdraws that asset amount to owner.  |
| `deleteAllInheritance`  | Removes all items and groups same-token withdrawals into one transfer.  |

Important `Inheritance` notes:

- `MAX_INHERITANCE_LENGTH` is `100` across all four asset types.
- Array order is not stable after deleting or claiming because the contract swaps with the last item.
- `getInheritance()` returns the full current asset list for frontends.
- Direct ETH/ERC20 transfers can change actual balances. ETH/ERC20 withdrawals are capped by real contract balance.
- Bulk deletion clears the complete list before transfers. Matching types, addresses and token IDs are grouped; ERC721 items transfer individually. A failed transfer reverts the entire deletion.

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

Token discovery (new deployments):

- Each successful `topUpLegacy` adds the asset address once, in first-deposit order. Native ETH uses `address(0)`.
- `getTokensCount()` returns the total number of registered asset addresses.
- `getTokens(offset, limit)` returns a page without a fixed page-size cap, bounded by the remaining entries and available execution gas. A zero limit or offset at/beyond the end returns an empty array. RPC providers may impose additional limits on read calls.
- Entries remain after withdrawals and execution, including when balances become zero. Depositing the same asset again does not create another entry.
- Read `balanceOf(legacyAddress)` for each ERC20 and the native balance separately. This is a discovery list, not a list of current nonzero balances.
- Direct transfers, NFTs, and assets received through `execute` are not automatically registered. A later successful top-up of that asset registers it.
- These getters are public read helpers. For a consistent multi-page result, read the count and pages at the same block.
- Existing mainnet contracts remain unchanged. A newly deployed factory will deploy the updated Legacy implementation.

Run `npm run test:tokens` to test uniqueness, pagination across 1,003 tokens, failed deposits, withdrawal/redeposit behavior, and factory-created Legacy instances on a local Hardhat network without a fork.

NFT top-ups and discovery (new Legacy deployments):

- `topUpNFT(collection, tokenId, amount, nftType)` is one owner-only deposit function for both standards: `nftType = 0` for ERC721, `1` for ERC1155.
- Approve Legacy first, using ERC721 `approve`/`setApprovalForAll`, or ERC1155 `setApprovalForAll`. ERC721 amount must be `1`; ERC1155 amount must be positive. The function does not accept native ETH.
- Legacy safely transfers from the current owner and checks receipt: ERC721 ownership must become Legacy; ERC1155 balance must increase by at least the requested amount. Only then is the asset registered.
- A unique `EnumerableSet` key combines collection, token ID and NFT type. `NFTToppedUp` records every successful deposit; repeated deposits of the same asset do not duplicate its registry entry.
- `getNFTsCount()` returns the count; `getNFTs(offset, limit)` returns structs containing `collection`, `tokenId` and `nftType`, in first-deposit order. There is no fixed page-size cap; zero limit or an offset at/beyond the end returns an empty array.
- Entries remain after withdrawals, transfers or burns. Read ERC721 `ownerOf` (which may revert for a burned ID) or ERC1155 `balanceOf` to find current holdings. The heir uses `execute` to transfer or redeem NFTs after heir access time.
- All receiver callbacks remain `pure`, so direct transfers and arbitrary callback invocations do not register assets. Only `topUpNFT` registers them. Directly transferred ERC721 assets can be sent back through `execute` and deposited through `topUpNFT` if discovery is needed; there is no separate manual registration function.
- NFT discovery is separate from ERC20/native token discovery. It reflects the owner's chosen collection contracts, not a guarantee that an arbitrary collection is trustworthy. For consistent pagination, read all pages at one block.

Run `npm run test:nfts` for combined deposits, authorization, failed/fake transfers, uniqueness, direct-callback behavior, pagination, and heir execution tests.

Position notes (new Legacy deployments):

- The owner can store free-text protocol, pool/market, position, contract-address and closing instructions with `addNote(text)`, `updateNote(index, text)` and `deleteNote(index)`.
- `getNotesCount()` returns the current count; `getNotes(offset, limit)` returns a page of strings. There is no fixed page-size cap. A zero limit or an offset at/beyond the end returns an empty array.
- Text must not be empty. Notes are informational: they do not create positions, grant permissions or automatically execute instructions.
- Anyone, including the heir, can read notes before and after `heirAccessTime`. Only the current owner can add, edit or delete them, even after heir access begins.
- **All text is public, and old text remains in blockchain history after editing or deletion. Never store seed phrases, private keys or passwords.**
- Deletion swaps the last note into the removed index. Refresh the list before another edit or deletion; read all pages at the same block for a consistent snapshot.
- `NoteAdded`, `NoteUpdated` and `NoteDeleted` events identify the affected index; add/update events include the text.

Run `npm run test:notes` to test note management, public reads, permissions, ownership changes and pagination without an external RPC.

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
