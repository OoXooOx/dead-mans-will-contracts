# Dead Mans Will User Flows

## Legacy Review

- All flows are logically possible with the current `Legacy` and factory contracts.
- Flow 9 was clarified because the original text said the heir withdraws funds after `iamAlive`, but did not say that the owner topped up funds first.
- Flows 10 and 21 were near-duplicates, so they are merged into one stronger heir-change flow.
- Flows 15 and 25 were near-duplicates, so they are merged into one execute-before-time flow.
- The final list keeps 99 distinct flows.

## Legacy Flows

1. User buys ability in factory, creates `Legacy`, sets heir, tops up USDT, and owner withdraws USDT before heir access time.

2. User buys ability in factory, creates `Legacy`, sets heir, tops up USDT, time passes, and heir withdraws USDT.

3. User buys ability in factory, creates `Legacy`, sets heir, tops up USDT, time passes, heir withdraws USDT, then owner withdraws USDT and receives zero balance.

4. User buys ability in factory, creates `Legacy`, sets heir, tops up native ETH, and owner withdraws ETH before heir access time.

5. User buys ability in factory, creates `Legacy`, sets heir, tops up native ETH, time passes, and heir withdraws ETH.

6. User buys ability in factory, creates `Legacy`, sets heir, tops up native ETH, and heir tries to withdraw before time and fails.

7. User buys ability in factory, creates `Legacy`, sets heir, tops up USDT, and heir tries to withdraw before time and fails.

8. User buys ability in factory, creates `Legacy`, sets heir, owner tops up funds, owner calls `iamAlive`, heir access time moves forward, and heir still cannot withdraw at the old time.

9. User buys ability in factory, creates `Legacy`, sets heir, owner tops up funds, owner calls `iamAlive`, new time passes, and heir withdraws funds.

10. User buys ability in factory, creates `Legacy`, sets heir A, owner tops up USDT, owner changes heir to heir B before access time, old heir cannot withdraw after time, and new heir can withdraw.

11. User buys ability in factory, creates `Legacy`, sets heir, tops up USDT twice, time passes, and heir withdraws total USDT balance.

12. User buys ability in factory, creates `Legacy`, sets heir, tops up ETH twice, time passes, and heir withdraws total ETH balance.

13. User buys ability in factory, creates `Legacy`, sets heir, tops up USDT and ETH, time passes, and heir withdraws USDT and ETH separately.

14. User buys ability in factory, creates `Legacy`, sets heir, tops up USDT, and owner uses `execute` before heir access time to transfer USDT out.

15. User buys ability in factory, creates `Legacy`, sets heir, tops up USDT, heir tries `execute` before time and fails, then owner executes successfully.

16. User buys ability in factory, creates `Legacy`, sets heir, tops up USDT, time passes, and heir uses `execute` to transfer USDT out.

17. User buys ability in factory, creates `Legacy`, sets heir, tops up ETH, and owner uses `execute` before time to send ETH out.

18. User buys ability in factory, creates `Legacy`, sets heir, tops up ETH, time passes, and heir uses `execute` to send ETH out.

19. Whitelisted owner creates `Legacy` without paying factory fee, tops up USDT, and withdraws USDT.

20. Non-whitelisted user creates first `Legacy`, pays 100 USDT, creates more legacy contracts within paid limit without more fee, then pays again when limit is exceeded.

21. Owner creates `Legacy`, tops up USDT, changes heir multiple times, and only the final heir can withdraw after time.

22. Owner creates `Legacy`, tops up ETH, calls `iamAlive` twice, and heir can withdraw only after the final extended time.

23. Owner creates `Legacy`, tops up USDT, calls `iamAlive`, then owner withdraws before the extended heir time.

24. Owner creates `Legacy`, tops up ETH, heir tries to withdraw before time and fails, owner changes heir, and new heir still must wait.

25. Owner creates `Legacy`, tops up USDT, owner partially drains USDT using `execute`, then heir withdraws remaining USDT after time.

26. Owner creates `Legacy`, tops up ETH, owner partially drains ETH using `execute`, then heir withdraws remaining ETH after time.

27. Owner creates `Legacy`, tops up USDT, heir uses `execute` after time to send part of USDT, then withdraws the rest.

28. Owner creates `Legacy`, tops up ETH, heir uses `execute` after time to send part of ETH, then withdraws the rest.

29. Owner creates `Legacy`, tops up USDT, owner withdraws all USDT, then heir tries to withdraw after time and receives zero transfer event.

30. Owner creates `Legacy`, tops up ETH, owner withdraws all ETH, then heir tries to withdraw after time and receives zero transfer event.

31. Owner creates `Legacy`, tops up USDT, then tops up more USDT after heir access time, and heir withdraws the full total.

32. Owner creates `Legacy`, tops up ETH, then tops up more ETH after heir access time, and heir withdraws the full total.

33. Owner creates `Legacy`, tops up USDT, access time passes, and owner still can withdraw before heir acts.

34. Owner creates `Legacy`, tops up ETH, access time passes, and owner still can execute before heir acts.

35. Owner creates `Legacy`, tops up USDT, heir withdraws after time, then owner tops up again, and heir withdraws the new top-up.

36. Owner creates `Legacy`, tops up ETH, heir withdraws after time, then owner tops up again, and heir withdraws the new top-up.

37. Owner creates `Legacy`, tops up USDT, heir access time passes, owner changes heir, new heir can withdraw, and old heir cannot.

38. Owner creates `Legacy`, tops up ETH and USDT, owner uses `execute` to move USDT, and heir later withdraws ETH only.

39. Owner creates `Legacy`, tops up two ERC20 tokens, USDT and USDC, time passes, and heir withdraws both ERC20 balances separately.

40. Owner creates `Legacy`, tops up USDT, USDC, and ETH, time passes, and heir withdraws all three assets separately.

41. Owner creates `Legacy`, tops up USDT, USDC, and ETH, owner withdraws USDT before time, time passes, and heir withdraws USDC and ETH.

42. Owner creates `Legacy`, tops up USDT and USDC, owner withdraws USDC before time, time passes, and heir withdraws USDT.

43. Owner creates `Legacy`, tops up USDT, USDC, and ETH, owner withdraws ETH before time, time passes, and heir withdraws both ERC20 tokens.

44. Owner creates `Legacy`, tops up USDT and USDC, owner partially drains USDT with `execute`, time passes, and heir withdraws remaining USDT plus full USDC.

45. Owner creates `Legacy`, tops up USDT and USDC, owner partially drains USDC with `execute`, time passes, and heir withdraws full USDT plus remaining USDC.

46. Owner creates `Legacy`, tops up USDT and USDC, time passes, heir uses `execute` to send part of USDT, then withdraws remaining USDT plus full USDC.

47. Owner creates `Legacy`, tops up USDT and USDC, time passes, heir uses `execute` to send part of USDC, then withdraws full USDT plus remaining USDC.

48. Owner creates `Legacy`, tops up USDT, USDC, and ETH, time passes, heir withdraws the assets in reverse order: ETH, USDC, then USDT.

49. Owner creates `Legacy`, tops up USDT and USDC, owner changes heir before access time, old heir cannot withdraw after time, and new heir withdraws both ERC20 tokens.

50. Owner creates `Legacy`, tops up USDT, USDC, and ETH, owner calls `iamAlive`, heir cannot withdraw at the old access time, then heir withdraws all assets after the extended time.

51. Owner creates `Legacy`, tops up USDT before access time, time passes, owner tops up USDC after access time, and heir withdraws both ERC20 balances.

52. Owner creates `Legacy`, tops up USDT and USDC, owner withdraws both ERC20 tokens before time, time passes, and heir receives zero transfer events for both tokens.

53. Owner creates `Legacy`, tops up USDT and USDC, owner uses `execute` to move all USDT before time, time passes, and heir receives zero USDT plus full USDC.

54. Owner creates `Legacy`, tops up USDT and USDC, owner uses `execute` to move all USDC before time, time passes, and heir receives full USDT plus zero USDC.

55. Owner creates `Legacy`, tops up USDT and USDC, time passes, heir withdraws USDT, owner tops up more USDC, and heir withdraws total USDC.

56. Owner creates `Legacy`, tops up USDT, USDC, and ETH, access time passes, owner changes heir before any withdrawal, and new heir withdraws all assets.

57. Owner creates `Legacy`, tops up USDT, USDC, and ETH, time passes, heir uses `execute` to send ETH, then withdraws both ERC20 tokens.

58. Owner creates `Legacy`, tops up USDT, USDC, and ETH, owner uses `execute` to move USDT and withdraws USDC before time, then heir withdraws ETH only after time.

59. Owner creates `Legacy`, tops up USDT, sends extra USDT directly to the contract without `topUpLegacy`, time passes, and heir withdraws the full USDT token balance.

60. Owner creates `Legacy`, tops up ETH, someone sends extra ETH directly to the contract, time passes, and heir withdraws the full ETH balance.

61. Random third party sends ETH directly to `Legacy`, heir cannot withdraw before access time, then heir withdraws the ETH after access time.

62. Owner creates `Legacy`, tops up USDT, random third party tries to withdraw before and after heir access time, and both attempts fail.

63. Owner creates `Legacy`, tops up USDT, owner changes heir, old heir tries to execute after access time and fails.

64. Owner creates `Legacy`, tops up USDT and USDC, heir withdraws USDT after time, owner changes heir, and new heir withdraws USDC.

65. Owner creates `Legacy`, tops up USDT and USDC, heir withdraws USDT after time, then owner withdraws remaining USDC.

66. Owner creates `Legacy`, tops up USDT, access time passes, owner calls `iamAlive`, and heir must wait for the extended time before withdrawing.

67. Owner creates `Legacy`, tops up USDT, heir withdraws after time, owner calls `iamAlive`, owner tops up USDT again, and heir must wait for the new extended time before withdrawing.

68. Owner creates `Legacy`, tops up USDT, transfers ownership to a new owner, and the new owner withdraws USDT.

69. Owner creates `Legacy`, tops up USDT, transfers ownership to a new owner, and the old owner can no longer top up, withdraw, execute, or change heir.

70. Owner creates `Legacy`, tops up USDT, renounces ownership, heir cannot withdraw before access time, then heir withdraws after access time.

71. Owner creates `Legacy` with an heir contract address that rejects native ETH, tops up USDT and ETH, ERC20 withdraw works for the heir contract, but native ETH withdraw fails.

72. Owner creates `Legacy`, tops up USDT, owner moves part of USDT out with `execute`, the stored legacy amount remains higher than actual token balance, and heir withdraws only the remaining actual balance.

73. Owner creates `Legacy`, tops up USDT, owner calls `execute` against a reverting target, and USDT balance plus legacy accounting remain unchanged.

74. Owner creates `Legacy`, tops up ETH, owner tries to `execute` with more ETH than the contract balance and the call fails.

75. Owner creates `Legacy`, tops up USDT, owner tries to `execute` an ERC20 transfer larger than the contract balance and the call fails.

76. Owner creates `Legacy`, heir tries to call `topUpLegacy` with USDT, and the call fails because only the owner can top up.

77. Owner creates `Legacy`, owner tries to top up USDT while sending native value, and the call fails with `native not allowed`.

78. Owner creates `Legacy`, owner tries to top up native ETH with a wrong `msg.value`, and the call fails with `invalid native amount`.

79. Owner creates `Legacy`, deposits native funds into an external project and receives an NFT position, transfers the NFT to `Legacy`, time passes, and heir uses the NFT through `Legacy` to redeem underlying funds plus rewards to the heir address.

80. Owner creates `Legacy`, safely transfers one ERC721 NFT to `Legacy`, time passes, and heir uses `execute` to transfer the ERC721 NFT from `Legacy` to the heir address.

81. Owner creates `Legacy`, safely transfers one ERC721 NFT to `Legacy`, and owner uses `execute` before heir access time to transfer the ERC721 NFT back to the owner.

82. Owner creates `Legacy`, safely transfers one ERC721 NFT to `Legacy`, heir tries to use `execute` before heir access time to transfer the NFT, and the call fails.

83. Owner creates `Legacy`, safely transfers one ERC721 NFT to `Legacy`, owner changes heir before access time, old heir cannot move the NFT after time, and new heir uses `execute` to transfer the NFT.

84. Owner creates `Legacy`, receives two ERC721 NFTs from the same collection, time passes, and heir uses `execute` twice to transfer both NFTs to the heir address.

85. Owner creates `Legacy`, receives ERC721 NFTs from two different collections, time passes, and heir uses `execute` to transfer each NFT collection item separately.

86. Owner creates `Legacy`, receives an ERC721 NFT directly by safe transfer from a third party, time passes, and heir uses `execute` to transfer the NFT to the heir address.

87. Owner creates `Legacy`, receives an ERC721 NFT, owner calls `iamAlive`, heir cannot move the NFT at the old access time, and heir can move it only after the extended access time.

88. Owner creates `Legacy`, receives an ERC721 NFT, owner transfers ownership to a new owner, and the new owner uses `execute` before heir access time to transfer the NFT.

89. Owner creates `Legacy`, receives an ERC721 NFT, owner renounces ownership, heir cannot move the NFT before access time, and heir uses `execute` after access time to transfer the NFT.

90. Owner creates `Legacy`, safely transfers one ERC1155 token id amount to `Legacy`, time passes, and heir uses `execute` to transfer that ERC1155 amount to the heir address.

91. Owner creates `Legacy`, safely transfers one ERC1155 token id amount to `Legacy`, and owner uses `execute` before heir access time to transfer that ERC1155 amount back to the owner.

92. Owner creates `Legacy`, safely transfers one ERC1155 token id amount to `Legacy`, heir tries to use `execute` before heir access time to transfer the ERC1155 token, and the call fails.

93. Owner creates `Legacy`, safely batch transfers multiple ERC1155 token ids to `Legacy`, time passes, and heir uses `execute` to batch transfer all received ids to the heir address.

94. Owner creates `Legacy`, safely transfers ERC1155 token ids from two different collections to `Legacy`, time passes, and heir uses `execute` to transfer each collection separately.

95. Owner creates `Legacy`, receives an ERC1155 token from a third party by safe transfer, time passes, and heir uses `execute` to transfer the token to the heir address.

96. Owner creates `Legacy`, receives an ERC1155 batch transfer from a third party, time passes, and heir uses `execute` to batch transfer the tokens to the heir address.

97. Owner creates `Legacy`, receives an ERC1155 token, owner changes heir before access time, old heir cannot move the token after time, and new heir uses `execute` to transfer the token.

98. Owner creates `Legacy`, receives ERC20, ETH, one ERC721 NFT, and one ERC1155 token, time passes, and heir withdraws ERC20 plus ETH and uses `execute` to transfer both NFT assets.

99. Owner creates `Legacy`, receives one ERC721 NFT and one ERC1155 token, access time passes, owner still uses `execute` before heir acts to transfer both NFT assets out.

## Inheritance Review

- These flows are for the current `Inheritance` contract and factory behavior.
- `Inheritance` assets are claimed one asset at a time by array index.
- Deleting one asset uses swap-with-last and pop, so item order can change.
- `deleteAllInheritance` groups assets with the same token address into one owner transfer.
- `Inheritance` has no arbitrary `execute`, so NFTs or external project positions sent to it cannot be used by the heir.
- Directly sent ETH or ERC20 tokens are not added to the inheritance array, so they are not automatically assigned to any heir claim.
- The final list keeps 100 distinct inheritance flows.

## Inheritance Flows

1. User buys ability in factory, creates `Inheritance`, sets heir, creates one USDT inheritance, time passes, and heir claims USDT.

2. User buys ability in factory, creates `Inheritance`, sets heir, creates one native ETH inheritance, time passes, and heir claims ETH.

3. User buys ability in factory, creates `Inheritance`, sets heir, creates one USDT inheritance, and heir tries to claim before claim time and fails.

4. User buys ability in factory, creates `Inheritance`, sets heir, creates one ETH inheritance, and heir tries to claim before claim time and fails.

5. User buys ability in factory, creates `Inheritance`, sets heir, creates one USDT inheritance, and random third party tries to claim after claim time and fails.

6. User buys ability in factory, creates `Inheritance`, sets heir, creates one ETH inheritance, and random third party tries to claim after claim time and fails.

7. Owner creates `Inheritance`, tops up USDT inheritance, then owner deletes it before claim time and receives USDT back.

8. Owner creates `Inheritance`, tops up ETH inheritance, then owner deletes it before claim time and receives ETH back.

9. Owner creates `Inheritance`, tops up USDT inheritance, claim time passes, owner still deletes it before heir claims, and owner receives USDT back.

10. Owner creates `Inheritance`, tops up ETH inheritance, claim time passes, owner still deletes it before heir claims, and owner receives ETH back.

11. Owner creates `Inheritance`, tops up USDT inheritance, heir claims after time, then owner tries to delete the old index and fails because it no longer exists.

12. Owner creates `Inheritance`, tops up ETH inheritance, heir claims after time, then owner tries to delete the old index and fails because it no longer exists.

13. Owner creates `Inheritance`, creates two USDT inheritances with different claim times, first time passes, and heir claims only the matured USDT asset.

14. Owner creates `Inheritance`, creates two ETH inheritances with different claim times, first time passes, and heir claims only the matured ETH asset.

15. Owner creates `Inheritance`, creates USDT and ETH inheritances, time passes, and heir claims both assets separately.

16. Owner creates `Inheritance`, creates USDT and USDC inheritances, time passes, and heir claims both ERC20 assets separately.

17. Owner creates `Inheritance`, creates USDT, USDC, and ETH inheritances, time passes, and heir claims all three assets separately.

18. Owner creates `Inheritance`, creates two USDT inheritances, then owner calls `deleteAllInheritance` before claim time and receives one grouped USDT transfer.

19. Owner creates `Inheritance`, creates two ETH inheritances, then owner calls `deleteAllInheritance` before claim time and receives one grouped ETH transfer.

20. Owner creates `Inheritance`, creates USDT and USDC inheritances, then owner calls `deleteAllInheritance` and receives separate transfers for each token.

21. Owner creates `Inheritance`, creates USDT, USDC, and ETH inheritances, then owner calls `deleteAllInheritance` and receives all assets back.

22. Owner creates `Inheritance`, creates USDT inheritance, then owner creates another USDT inheritance after time passes but before the first claim.

23. Owner creates `Inheritance`, creates ETH inheritance, then owner creates another ETH inheritance after time passes but before the first claim.

24. Owner creates `Inheritance`, creates one USDT inheritance, then owner creates one ETH inheritance with a later claim time.

25. Owner creates `Inheritance`, creates one ETH inheritance, then owner creates one USDT inheritance with a later claim time.

26. Owner creates `Inheritance`, creates two assets, deletes the first index, and the last asset moves into that index.

27. Owner creates `Inheritance`, creates three assets, deletes the middle index, and the last asset moves into that index.

28. Owner creates `Inheritance`, creates two assets, heir claims the first index, and the last asset moves into that index.

29. Owner creates `Inheritance`, creates three assets, heir claims the middle index, and the last asset moves into that index.

30. Owner creates `Inheritance`, creates one USDT inheritance, then owner changes heir before claim time, old heir cannot claim, and new heir can claim after time.

31. Owner creates `Inheritance`, creates one ETH inheritance, then owner changes heir before claim time, old heir cannot claim, and new heir can claim after time.

32. Owner creates `Inheritance`, creates USDT and ETH inheritances, changes heir, and new heir claims both after their claim times.

33. Owner creates `Inheritance`, changes heir multiple times before claim time, and only the final heir can claim.

34. Owner creates `Inheritance`, creates USDT inheritance, then tries to change heir to zero address and fails.

35. Non-owner tries to change heir and fails.

36. Owner creates `Inheritance`, then owner transfers ownership to a new owner, and new owner creates a USDT inheritance.

37. Owner creates `Inheritance`, transfers ownership to a new owner, and old owner can no longer create inheritance.

38. Owner creates `Inheritance`, transfers ownership to a new owner, and new owner deletes an existing inheritance asset.

39. Owner creates `Inheritance`, transfers ownership to a new owner, and old owner can no longer delete inheritance.

40. Owner creates `Inheritance`, renounces ownership after creating USDT inheritance, heir still claims after claim time.

41. Owner creates `Inheritance`, renounces ownership before deleting, and no owner can delete the inheritance asset.

42. Owner creates `Inheritance`, tries to create USDT inheritance with zero amount and fails.

43. Owner creates `Inheritance`, tries to create ETH inheritance with zero amount and fails.

44. Owner creates `Inheritance`, tries to create USDT inheritance with native value attached and fails.

45. Owner creates `Inheritance`, tries to create ETH inheritance with wrong `msg.value` and fails.

46. Owner creates `Inheritance`, tries to create USDT inheritance without enough ERC20 allowance and fails.

47. Owner creates `Inheritance`, tries to create USDT inheritance without enough ERC20 balance and fails.

48. Owner creates `Inheritance`, tries to create inheritance with claim time equal to current block time and fails.

49. Owner creates `Inheritance`, tries to create inheritance with claim time in the past and fails.

50. Owner creates `Inheritance`, creates inheritance with claim time in the future and succeeds.

51. Owner creates `Inheritance`, creates exactly 100 inheritance assets and reaches maximum length.

52. Owner creates `Inheritance`, tries to create the 101st inheritance asset and fails with max length.

53. Owner creates `Inheritance`, creates 100 assets, deletes one asset, then creates another asset successfully.

54. Owner creates `Inheritance`, creates 100 assets, heir claims one matured asset, then owner creates another asset successfully.

55. Owner creates `Inheritance`, calls `getInheritance` before creating assets and receives an empty array.

56. Owner creates `Inheritance`, creates one USDT inheritance, calls `getInheritance`, and sees token address, claim time, and amount.

57. Owner creates `Inheritance`, creates USDT and ETH inheritances, calls `getInheritance`, and sees both assets.

58. Owner creates `Inheritance`, creates USDT and USDC inheritances, deletes one, calls `getInheritance`, and sees one remaining asset.

59. Owner creates `Inheritance`, creates USDT inheritance, heir claims it, calls `getInheritance`, and sees the array length reduced.

60. Owner creates `Inheritance`, creates USDT inheritance, owner deletes it, calls `getInheritance`, and sees the array length reduced.

61. Owner creates `Inheritance`, creates USDT inheritance, owner directly sends extra USDT to the contract, time passes, and heir claims only the inheritance amount, leaving extra USDT in the contract.

62. Owner creates `Inheritance`, creates ETH inheritance, someone directly sends extra ETH to the contract, time passes, and heir claims only the inheritance amount, leaving extra ETH in the contract.

63. Random third party sends ETH directly to empty `Inheritance`, and heir has no inheritance index to claim.

64. Random third party sends USDT directly to empty `Inheritance`, and heir has no inheritance index to claim.

65. Owner creates `Inheritance`, creates USDT inheritance, contract token balance is externally reduced below the recorded amount, time passes, and heir claims only the actual remaining balance.

66. Owner creates `Inheritance`, creates ETH inheritance, contract ETH balance is externally reduced below the recorded amount, time passes, and heir claims only the actual remaining balance.

67. Owner creates `Inheritance`, creates USDT inheritance, contract token balance becomes zero before claim, time passes, and heir claim fails with zero balance.

68. Owner creates `Inheritance`, creates ETH inheritance, contract ETH balance becomes zero before claim, time passes, and heir claim fails with zero balance.

69. Owner creates `Inheritance`, creates USDT inheritance, then owner deletes it after contract token balance is reduced below recorded amount and receives only actual remaining balance.

70. Owner creates `Inheritance`, creates ETH inheritance, then owner deletes it after contract ETH balance is reduced below recorded amount and receives only actual remaining balance.

71. Owner creates `Inheritance`, creates USDT inheritance, then owner deletes it after contract token balance is zero and deletion fails with zero balance.

72. Owner creates `Inheritance`, creates ETH inheritance, then owner deletes it after contract ETH balance is zero and deletion fails with zero balance.

73. Owner creates `Inheritance`, creates USDT inheritance, then owner calls `deleteAllInheritance` after USDT balance is reduced below recorded amount and receives only actual remaining balance.

74. Owner creates `Inheritance`, creates ETH inheritance, then owner calls `deleteAllInheritance` after ETH balance is reduced below recorded amount and receives only actual remaining balance.

75. Owner creates `Inheritance`, creates multiple USDT inheritances, token balance is lower than total recorded amount, and `deleteAllInheritance` transfers only actual token balance once.

76. Owner creates `Inheritance`, creates multiple ETH inheritances, ETH balance is lower than total recorded amount, and `deleteAllInheritance` transfers only actual ETH balance once.

77. Owner creates `Inheritance`, creates USDT and ETH inheritances, USDT balance is zero, then `deleteAllInheritance` fails before completing all withdrawals.

78. Owner creates `Inheritance`, creates ETH and USDT inheritances, ETH balance is zero, then `deleteAllInheritance` fails before completing all withdrawals.

79. Owner creates `Inheritance` with an heir contract address that rejects native ETH, creates USDT and ETH inheritances, ERC20 claim works for the heir contract, but native ETH claim fails.

80. Owner creates `Inheritance` with an heir contract address that rejects native ETH, creates ETH inheritance, and owner delete fails when refunding native ETH to a rejecting owner contract.

81. Owner creates `Inheritance`, creates USDT inheritance, non-owner tries to delete it and fails.

82. Owner creates `Inheritance`, creates ETH inheritance, non-owner tries to delete it and fails.

83. Owner creates `Inheritance`, creates USDT inheritance, non-owner tries to call `deleteAllInheritance` and fails.

84. Owner creates `Inheritance`, creates ETH inheritance, non-owner tries to call `deleteAllInheritance` and fails.

85. Owner creates `Inheritance`, creates USDT inheritance, heir tries to delete it and fails because heir is not owner.

86. Owner creates `Inheritance`, creates ETH inheritance, heir tries to delete it and fails because heir is not owner.

87. Owner creates `Inheritance`, creates USDT inheritance, owner tries to delete an invalid index and fails.

88. Owner creates `Inheritance`, creates ETH inheritance, heir tries to claim an invalid index and fails.

89. Owner creates `Inheritance`, creates USDT inheritance, heir claims it once after time, then a second claim using the same old index fails.

90. Owner creates `Inheritance`, creates ETH inheritance, heir claims it once after time, then a second claim using the same old index fails.

91. Owner creates `Inheritance`, creates two USDT inheritances with the same claim time, time passes, and heir claims both by updated indexes.

92. Owner creates `Inheritance`, creates two ETH inheritances with the same claim time, time passes, and heir claims both by updated indexes.

93. Owner creates `Inheritance`, creates USDT inheritance for a far future claim time, owner changes heir now, and new heir waits until that same claim time.

94. Owner creates `Inheritance`, creates ETH inheritance for a far future claim time, owner deletes it before claim time, and heir can never claim it.

95. Owner creates `Inheritance`, creates USDT inheritance, then creates USDC inheritance, heir claims USDC first by its index after time.

96. Owner creates `Inheritance`, creates ETH inheritance, then creates USDT inheritance, heir claims USDT first by its index after time.

97. Owner creates `Inheritance`, creates USDT, USDC, and ETH inheritances, owner deletes one ERC20 asset, and heir later claims the remaining assets.

98. Owner creates `Inheritance`, creates USDT, USDC, and ETH inheritances, heir claims one ERC20 asset, and owner later deletes the remaining assets.

99. Whitelisted owner creates `Inheritance` through factory without paying fee, creates USDT inheritance, time passes, and heir claims USDT.

100. Non-whitelisted user creates `Inheritance` through factory, pays creation fee for the first slot bundle, creates USDT inheritance, time passes, and heir claims USDT.
