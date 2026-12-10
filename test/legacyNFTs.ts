import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox/network-helpers";

describe("Legacy NFT top-ups", function () {
  async function fixture() {
    const [owner, heir, other] = await ethers.getSigners();
    const factory = await ethers.deployContract("DeadMansWillFactory");
    const accessTime = (await time.latest()) + 86400;
    await factory.createLegacy(heir.address, accessTime);
    const [address] = await factory.getUserContracts(owner.address);
    const legacy = await ethers.getContractAt("Legacy", address);
    const erc721 = await ethers.deployContract("NftYieldProject");
    const second721 = await ethers.deployContract("NftYieldProject");
    const erc1155 = await ethers.deployContract("MockERC1155");
    const second1155 = await ethers.deployContract("MockERC1155");
    for (let i = 0; i < 3; i++) await erc721.deposit({ value: 1000n });
    await second721.deposit({ value: 1000n });
    await erc1155.mintBatch(owner.address, [0, 1, 2], [100, 100, 100]);
    await second1155.mint(owner.address, 1, 100);
    return { owner, heir, other, factory, legacy, accessTime, erc721, erc1155, second721, second1155 };
  }

  async function adversarialFixture() {
    const base = await fixture();
    await base.erc721.approve(base.legacy.target, 1);
    await base.legacy.topUpNFT(base.erc721.target, 1, 1, 0);
    const collection = await ethers.deployContract("AdversarialERC1155");
    await collection.mint(base.owner.address, 1, 100);
    await collection.mint(base.legacy.target, 1, 3);
    await collection.setApprovalForAll(base.legacy.target, true);
    return { ...base, collection };
  }

  it("starts empty, exposes public getters, and keeps receiver callbacks pure", async function () {
    const { legacy, heir } = await loadFixture(fixture);
    expect(await legacy.getNFTsCount()).to.equal(0);
    expect(await legacy.connect(heir).getNFTs(0, 10)).to.deep.equal([]);
    for (const name of ["onERC721Received", "onERC1155Received", "onERC1155BatchReceived"] as const) {
      expect(legacy.interface.getFunction(name)!.stateMutability).to.equal("pure");
    }
  });

  it("deposits an individually approved ERC721 and registers its type, collection and ID", async function () {
    const { legacy, owner, erc721, heir } = await loadFixture(fixture);
    await erc721.approve(legacy.target, 1);
    await expect(legacy.topUpNFT(erc721.target, 1, 1, 0))
      .to.emit(legacy, "NFTToppedUp")
      .withArgs(erc721.target, 1, 0, 1);
    expect(await erc721.ownerOf(1)).to.equal(legacy.target);
    expect(await erc721.balanceOf(owner.address)).to.equal(2);
    expect(await legacy.getNFTsCount()).to.equal(1);
    const [asset] = await legacy.connect(heir).getNFTs(0, 10);
    expect([asset.collection, asset.tokenId, asset.nftType]).to.deep.equal([erc721.target, 1n, 0n]);
    expect(await legacy.getTokensCount()).to.equal(0);
  });

  it("uses the same top-up function for ERC1155 quantities, including token ID zero", async function () {
    const { legacy, owner, erc1155 } = await loadFixture(fixture);
    await erc1155.setApprovalForAll(legacy.target, true);
    await expect(legacy.topUpNFT(erc1155.target, 0, 7, 1))
      .to.emit(legacy, "NFTToppedUp")
      .withArgs(erc1155.target, 0, 1, 7);
    expect(await erc1155.balanceOf(legacy.target, 0)).to.equal(7);
    expect(await erc1155.balanceOf(owner.address, 0)).to.equal(93);
    const [asset] = await legacy.getNFTs(0, 10);
    expect([asset.collection, asset.tokenId, asset.nftType]).to.deep.equal([erc1155.target, 0n, 1n]);
    expect(await legacy.getTokensCount()).to.equal(0);
  });

  it("does not duplicate repeated ERC1155 deposits or erase existing balances", async function () {
    const { legacy, erc1155 } = await loadFixture(fixture);
    await erc1155.setApprovalForAll(legacy.target, true);
    await legacy.topUpNFT(erc1155.target, 1, 2, 1);
    await legacy.topUpNFT(erc1155.target, 1, 3, 1);
    expect(await legacy.getNFTsCount()).to.equal(1);
    expect(await erc1155.balanceOf(legacy.target, 1)).to.equal(5);
    await legacy.topUpNFT(erc1155.target, 2, 1, 1);
    expect(await legacy.getNFTsCount()).to.equal(2);
  });

  it("retains one entry after ERC721 withdrawal and redeposit", async function () {
    const { legacy, owner, erc721 } = await loadFixture(fixture);
    await erc721.setApprovalForAll(legacy.target, true);
    await legacy.topUpNFT(erc721.target, 1, 1, 0);
    const data = erc721.interface.encodeFunctionData("safeTransferFrom(address,address,uint256)", [
      legacy.target,
      owner.address,
      1,
    ]);
    await legacy.execute(erc721.target, 0, data);
    expect(await erc721.ownerOf(1)).to.equal(owner.address);
    expect(await legacy.getNFTsCount()).to.equal(1);
    await legacy.topUpNFT(erc721.target, 1, 1, 0);
    expect(await erc721.ownerOf(1)).to.equal(legacy.target);
    expect(await legacy.getNFTsCount()).to.equal(1);
  });

  it("retains the ERC1155 entry after a full withdrawal and redeposit", async function () {
    const { legacy, owner, erc1155 } = await loadFixture(fixture);
    await erc1155.setApprovalForAll(legacy.target, true);
    await legacy.topUpNFT(erc1155.target, 1, 4, 1);
    await legacy.execute(
      erc1155.target,
      0,
      erc1155.interface.encodeFunctionData("safeTransferFrom", [legacy.target, owner.address, 1, 4, "0x"])
    );
    expect(await erc1155.balanceOf(legacy.target, 1)).to.equal(0);
    expect(await legacy.getNFTsCount()).to.equal(1);
    await legacy.topUpNFT(erc1155.target, 1, 2, 1);
    expect(await erc1155.balanceOf(legacy.target, 1)).to.equal(2);
    expect(await legacy.getNFTsCount()).to.equal(1);
  });

  it("keeps burned or redeemed positions in discovery so balances can be checked separately", async function () {
    const { legacy, erc721, owner } = await loadFixture(fixture);
    await erc721.approve(legacy.target, 1);
    await legacy.topUpNFT(erc721.target, 1, 1, 0);
    await legacy.execute(erc721.target, 0, erc721.interface.encodeFunctionData("redeem", [1, owner.address]));
    await expect(erc721.ownerOf(1)).to.be.reverted;
    expect(await legacy.getNFTsCount()).to.equal(1);
    expect((await legacy.getNFTs(0, 1))[0].tokenId).to.equal(1);
  });

  it("rejects missing approvals, missing ownership, and insufficient quantities without registration", async function () {
    const { legacy, owner, other, erc721, erc1155 } = await loadFixture(fixture);
    await expect(legacy.topUpNFT(erc721.target, 1, 1, 0)).to.be.reverted;
    await expect(legacy.topUpNFT(erc1155.target, 1, 1, 1)).to.be.reverted;
    await erc1155.setApprovalForAll(legacy.target, true);
    await expect(legacy.topUpNFT(erc1155.target, 1, 101, 1)).to.be.reverted;
    await erc721.transferFrom(owner.address, other.address, 1);
    await erc721.connect(other).approve(legacy.target, 1);
    await expect(legacy.topUpNFT(erc721.target, 1, 1, 0)).to.be.reverted;
    expect(await erc721.ownerOf(1)).to.equal(other.address);
    expect(await erc1155.balanceOf(owner.address, 1)).to.equal(100);
    expect(await legacy.getNFTsCount()).to.equal(0);
  });

  it("rejects invalid quantities, types, addresses and native value", async function () {
    const { legacy, owner, erc721, erc1155, other } = await loadFixture(fixture);
    await expect(legacy.topUpNFT(ethers.ZeroAddress, 1, 1, 0)).to.be.revertedWith("zero collection");
    for (const amount of [0, 2]) {
      await expect(legacy.topUpNFT(erc721.target, 1, amount, 0)).to.be.revertedWith("invalid ERC721 amount");
    }
    await expect(legacy.topUpNFT(erc1155.target, 1, 0, 1)).to.be.revertedWith("zero amount");
    await expect(legacy.topUpNFT(erc721.target, 1, 1, 2)).to.be.reverted;
    await expect(legacy.topUpNFT(other.address, 1, 1, 0)).to.be.reverted;
    await expect(legacy.topUpNFT(other.address, 1, 1, 1)).to.be.reverted;
    await expect(
      owner.sendTransaction({
        to: legacy.target,
        data: legacy.interface.encodeFunctionData("topUpNFT", [erc721.target, 1, 1, 0]),
        value: 1,
      })
    ).to.be.reverted;
    expect(await legacy.getNFTsCount()).to.equal(0);
  });

  it("rejects transfer calls that return without actually delivering the NFT", async function () {
    const { legacy } = await loadFixture(fixture);
    const fake = await ethers.deployContract("NonTransferringNFT");
    for (const type of [0, 1]) {
      await expect(legacy.topUpNFT(fake.target, 1, 1, type)).to.be.revertedWith("NFT not received");
    }
    expect(await legacy.getNFTsCount()).to.equal(0);
  });

  it("allows only the current owner to top up, even after heir access unlocks", async function () {
    const { legacy, heir, other, erc721, erc1155, accessTime } = await loadFixture(fixture);
    for (const unlocked of [false, true]) {
      if (unlocked) await time.increaseTo(accessTime);
      for (const signer of [heir, other]) {
        await expect(legacy.connect(signer).topUpNFT(erc721.target, 1, 1, 0)).to.be.revertedWith(
          "Ownable: caller is not the owner"
        );
        await expect(legacy.connect(signer).topUpNFT(erc1155.target, 1, 1, 1)).to.be.revertedWith(
          "Ownable: caller is not the owner"
        );
      }
    }
    expect(await legacy.getNFTsCount()).to.equal(0);
  });

  it("does not register spoofed callbacks or direct ERC721/ERC1155 transfers", async function () {
    const { legacy, owner, other, erc721, erc1155 } = await loadFixture(fixture);
    expect(await legacy.connect(other).onERC721Received(other.address, owner.address, 999, "0x")).to.equal(
      "0x150b7a02"
    );
    expect(await legacy.connect(other).onERC1155Received(other.address, owner.address, 999, 10, "0x")).to.equal(
      "0xf23a6e61"
    );
    expect(
      await legacy.connect(other).onERC1155BatchReceived(other.address, owner.address, [998, 999], [1, 1], "0x")
    ).to.equal("0xbc197c81");
    expect(await legacy.getNFTsCount()).to.equal(0);
    await erc721["safeTransferFrom(address,address,uint256)"](owner.address, legacy.target, 1);
    await erc1155.safeTransferFrom(owner.address, legacy.target, 1, 2, "0x");
    await erc1155.safeBatchTransferFrom(owner.address, legacy.target, [0, 2], [1, 1], "0x");
    expect(await legacy.getNFTsCount()).to.equal(0);
    await erc1155.setApprovalForAll(legacy.target, true);
    await legacy.topUpNFT(erc1155.target, 1, 1, 1);
    expect(await legacy.getNFTsCount()).to.equal(1);
    expect(await erc1155.balanceOf(legacy.target, 1)).to.equal(3);
  });

  it("paginates mixed collections and standards without merging identical token IDs", async function () {
    const { legacy, heir, erc721, erc1155, second721, second1155 } = await loadFixture(fixture);
    for (const collection of [erc721, second721, erc1155, second1155]) {
      await collection.setApprovalForAll(legacy.target, true);
    }
    const deposits = [
      [erc721.target, 1n, 0n],
      [erc1155.target, 1n, 1n],
      [erc721.target, 2n, 0n],
      [erc1155.target, 2n, 1n],
      [second721.target, 1n, 0n],
      [second1155.target, 1n, 1n],
    ] as const;
    for (const [collection, tokenId, type] of deposits) await legacy.topUpNFT(collection, tokenId, 1, type);
    expect(await legacy.getNFTsCount()).to.equal(6);
    const result = [];
    for (const offset of [0, 2, 4]) result.push(...(await legacy.connect(heir).getNFTs(offset, 2)));
    expect(result.map((asset) => [asset.collection, asset.tokenId, asset.nftType])).to.deep.equal(deposits);
    expect(await legacy.getNFTs(0, 0)).to.deep.equal([]);
    expect(await legacy.getNFTs(6, 1)).to.deep.equal([]);
    expect(await legacy.getNFTs(ethers.MaxUint256, 1)).to.deep.equal([]);
    expect(await legacy.getNFTs(0, ethers.MaxUint256)).to.have.length(6);
    expect(await legacy.getNFTs(5, ethers.MaxUint256)).to.have.length(1);
  });

  it("lets only the new heir transfer the tracked NFT through execute after access time", async function () {
    const { legacy, heir, other, erc721, accessTime } = await loadFixture(fixture);
    await erc721.approve(legacy.target, 1);
    await legacy.topUpNFT(erc721.target, 1, 1, 0);
    await legacy.changeHeir(other.address);
    const data = erc721.interface.encodeFunctionData("safeTransferFrom(address,address,uint256)", [
      legacy.target,
      other.address,
      1,
    ]);
    await expect(legacy.connect(other).execute(erc721.target, 0, data)).to.be.revertedWith("not allowed");
    await time.increaseTo(accessTime);
    await expect(legacy.connect(heir).execute(erc721.target, 0, data)).to.be.revertedWith("not allowed");
    await legacy.connect(other).execute(erc721.target, 0, data);
    expect(await erc721.ownerOf(1)).to.equal(other.address);
    expect(await legacy.getNFTsCount()).to.equal(1);
  });

  it("uses the new owner's assets after ownership transfer and preserves other Legacy state", async function () {
    const { legacy, owner, other, erc721 } = await loadFixture(fixture);
    await legacy.addNote("NFT position closing instructions");
    await legacy.topUpLegacy(ethers.ZeroAddress, 100, { value: 100 });
    await legacy.transferOwnership(other.address);
    await erc721.connect(other).deposit({ value: 1000 });
    await erc721.connect(other).approve(legacy.target, 4);
    await expect(legacy.connect(owner).topUpNFT(erc721.target, 1, 1, 0)).to.be.revertedWith(
      "Ownable: caller is not the owner"
    );
    await legacy.connect(other).topUpNFT(erc721.target, 4, 1, 0);
    expect(await erc721.ownerOf(4)).to.equal(legacy.target);
    expect(await legacy.getNotes(0, 1)).to.deep.equal(["NFT position closing instructions"]);
    expect(await ethers.provider.getBalance(legacy.target)).to.equal(100);
    expect(await legacy.getTokens(0, 10)).to.deep.equal([ethers.ZeroAddress]);
  });

  it("requires a fresh per-token ERC721 approval after transfer clears the old approval", async function () {
    const { legacy, owner, erc721 } = await loadFixture(fixture);
    await erc721.approve(legacy.target, 1);
    await legacy.topUpNFT(erc721.target, 1, 1, 0);
    await legacy.execute(
      erc721.target,
      0,
      erc721.interface.encodeFunctionData("transferFrom", [legacy.target, owner.address, 1])
    );
    expect(await erc721.getApproved(1)).to.equal(ethers.ZeroAddress);
    await expect(legacy.topUpNFT(erc721.target, 1, 1, 0)).to.be.reverted;
    expect(await erc721.ownerOf(1)).to.equal(owner.address);
    await erc721.approve(legacy.target, 1);
    await legacy.topUpNFT(erc721.target, 1, 1, 0);
    expect(await legacy.getNFTsCount()).to.equal(1);
  });

  it("respects revoked ERC1155 approvals and preserves existing discovery on failed new deposits", async function () {
    const { legacy, erc1155 } = await loadFixture(fixture);
    await erc1155.setApprovalForAll(legacy.target, true);
    await legacy.topUpNFT(erc1155.target, 1, 3, 1);
    await erc1155.setApprovalForAll(legacy.target, false);
    await expect(legacy.topUpNFT(erc1155.target, 2, 1, 1)).to.be.reverted;
    await expect(legacy.topUpNFT(erc1155.target, 1, 1, 1)).to.be.reverted;
    expect(await legacy.getNFTsCount()).to.equal(1);
    expect(await erc1155.balanceOf(legacy.target, 1)).to.equal(3);
    expect(await erc1155.balanceOf(legacy.target, 2)).to.equal(0);
    await erc1155.setApprovalForAll(legacy.target, true);
    await legacy.topUpNFT(erc1155.target, 2, 1, 1);
    expect((await legacy.getNFTs(0, 10)).map((asset) => asset.tokenId)).to.deep.equal([1n, 2n]);
  });

  it("does not register nonexistent ERC721 IDs or duplicate a burned position on a failed redeposit", async function () {
    const { legacy, owner, erc721 } = await loadFixture(fixture);
    await erc721.setApprovalForAll(legacy.target, true);
    await expect(legacy.topUpNFT(erc721.target, 999, 1, 0)).to.be.reverted;
    expect(await legacy.getNFTsCount()).to.equal(0);
    await legacy.topUpNFT(erc721.target, 1, 1, 0);
    await legacy.execute(erc721.target, 0, erc721.interface.encodeFunctionData("redeem", [1, owner.address]));
    await expect(legacy.topUpNFT(erc721.target, 1, 1, 0)).to.be.reverted;
    expect(await legacy.getNFTsCount()).to.equal(1);
    expect((await legacy.getNFTs(0, 1))[0].tokenId).to.equal(1);
  });

  it("rejects mismatched NFT standards, ERC20 contracts and Legacy itself as a collection", async function () {
    const { legacy, erc721, erc1155 } = await loadFixture(fixture);
    const erc20 = await ethers.deployContract("MockERC20");
    await erc721.setApprovalForAll(legacy.target, true);
    await erc1155.setApprovalForAll(legacy.target, true);
    for (const [collection, type] of [
      [erc721.target, 1],
      [erc1155.target, 0],
      [erc20.target, 0],
      [erc20.target, 1],
      [legacy.target, 0],
      [legacy.target, 1],
    ] as const) {
      await expect(legacy.topUpNFT(collection, 1, 1, type)).to.be.reverted;
    }
    expect(await legacy.getNFTsCount()).to.equal(0);
    expect(await erc721.ownerOf(1)).not.to.equal(legacy.target);
    expect(await erc1155.balanceOf(legacy.target, 1)).to.equal(0);
  });

  it("keeps ERC721 token ID zero and maximum uint256 distinct without truncation", async function () {
    const { legacy, owner } = await loadFixture(fixture);
    const collection = await ethers.deployContract("MockERC721");
    await collection.setApprovalForAll(legacy.target, true);
    for (const id of [0n, ethers.MaxUint256]) {
      await collection.mint(owner.address, id);
      await legacy.topUpNFT(collection.target, id, 1, 0);
      expect(await collection.ownerOf(id)).to.equal(legacy.target);
    }
    expect((await legacy.getNFTs(0, 10)).map((asset) => asset.tokenId)).to.deep.equal([0n, ethers.MaxUint256]);
  });

  it("handles maximum ERC1155 IDs and quantities, including redeposit to a near-maximum balance", async function () {
    const { legacy, owner, erc1155 } = await loadFixture(fixture);
    const max = ethers.MaxUint256;
    await erc1155.mint(owner.address, max, max);
    await erc1155.setApprovalForAll(legacy.target, true);
    await legacy.topUpNFT(erc1155.target, max, max, 1);
    expect(await erc1155.balanceOf(legacy.target, max)).to.equal(max);
    expect(await erc1155.balanceOf(owner.address, max)).to.equal(0);
    await legacy.execute(
      erc1155.target,
      0,
      erc1155.interface.encodeFunctionData("safeTransferFrom", [legacy.target, owner.address, max, 1, "0x"])
    );
    await legacy.topUpNFT(erc1155.target, max, 1, 1);
    expect(await erc1155.balanceOf(legacy.target, max)).to.equal(max);
    expect(await legacy.getNFTsCount()).to.equal(1);
    await expect(legacy.topUpNFT(erc1155.target, max, 1, 1)).to.be.reverted;
    expect(await erc1155.balanceOf(legacy.target, max)).to.equal(max);
  });

  it("never pulls ERC1155 tokens from a third party merely because they approved Legacy", async function () {
    const { legacy, owner, other, erc1155 } = await loadFixture(fixture);
    await erc1155.mint(other.address, 42, 10);
    await erc1155.connect(other).setApprovalForAll(legacy.target, true);
    await erc1155.setApprovalForAll(legacy.target, true);
    await expect(legacy.topUpNFT(erc1155.target, 42, 5, 1)).to.be.reverted;
    expect(await erc1155.balanceOf(owner.address, 42)).to.equal(0);
    expect(await erc1155.balanceOf(other.address, 42)).to.equal(10);
    expect(await legacy.getNFTsCount()).to.equal(0);
  });

  for (const [mode, reason] of [
    [1, "NFT not received"],
    [2, "transfer failed after callback"],
    [3, "balance read failed"],
  ] as const) {
    it(`rolls back token balances and discovery when post-transfer processing fails: ${reason}`, async function () {
      const { legacy, owner, erc721, collection } = await loadFixture(adversarialFixture);
      const before = await legacy.getNFTs(0, 10);
      await collection.configure(mode, "0x");
      await expect(legacy.topUpNFT(collection.target, 1, 8, 1, { gasLimit: 1000000 })).to.be.revertedWith(reason);
      expect(await collection.transferCalls()).to.equal(0);
      expect(await collection.balanceOf(owner.address, 1)).to.equal(100);
      expect(await collection.balanceOf(legacy.target, 1)).to.equal(3);
      expect(await legacy.getNFTs(0, 10)).to.deep.equal(before);
      expect(await erc721.ownerOf(1)).to.equal(legacy.target);
      await collection.configure(0, "0x");
      await legacy.topUpNFT(collection.target, 1, 8, 1);
      expect(await collection.balanceOf(legacy.target, 1)).to.equal(11);
      expect(await legacy.getNFTsCount()).to.equal(2);
    });
  }

  it("blocks privileged reentrant calls from a collection and ignores extra receiver callbacks", async function () {
    const { legacy, owner, heir, other, erc721, collection } = await loadFixture(adversarialFixture);
    const attempts = [
      legacy.interface.encodeFunctionData("topUpNFT", [collection.target, 1, 1, 1]),
      legacy.interface.encodeFunctionData("execute", [
        erc721.target,
        0,
        erc721.interface.encodeFunctionData("transferFrom", [legacy.target, other.address, 1]),
      ]),
      legacy.interface.encodeFunctionData("changeHeir", [other.address]),
      legacy.interface.encodeFunctionData("addNote", ["Injected instructions"]),
      legacy.interface.encodeFunctionData("transferOwnership", [other.address]),
    ];
    for (const data of attempts) {
      await collection.configure(4, data);
      await legacy.topUpNFT(collection.target, 1, 1, 1);
      expect(await collection.callbackSucceeded()).to.equal(false);
    }
    await collection.configure(
      4,
      legacy.interface.encodeFunctionData("onERC721Received", [other.address, owner.address, 999, "0x"])
    );
    await legacy.topUpNFT(collection.target, 1, 1, 1);
    expect(await collection.callbackSucceeded()).to.equal(true);
    expect(await collection.balanceOf(legacy.target, 1)).to.equal(9);
    expect(await legacy.getNFTsCount()).to.equal(2);
    expect(await legacy.owner()).to.equal(owner.address);
    expect(await legacy.heir()).to.equal(heir.address);
    expect(await legacy.getNotesCount()).to.equal(0);
    expect(await erc721.ownerOf(1)).to.equal(legacy.target);
  });

  it("tracks both standards separately when collection and token ID are identical", async function () {
    const { legacy, owner } = await loadFixture(fixture);
    const hybrid = await ethers.deployContract("HybridNFT");
    await hybrid.mint721(owner.address, 7);
    await hybrid.mint1155(owner.address, 7, 10);
    await hybrid.setApprovalForAll(legacy.target, true);
    await legacy.topUpNFT(hybrid.target, 7, 1, 0);
    await legacy.topUpNFT(hybrid.target, 7, 3, 1);
    await legacy.topUpNFT(hybrid.target, 7, 2, 1);
    const assets = await legacy.getNFTs(0, 10);
    expect(assets.map((asset) => [asset.collection, asset.tokenId, asset.nftType])).to.deep.equal([
      [hybrid.target, 7n, 0n],
      [hybrid.target, 7n, 1n],
    ]);
    expect(await hybrid.ownerOf(7)).to.equal(legacy.target);
    expect(await hybrid.balanceOf(legacy.target, 7)).to.equal(5);
  });

  it("keeps separate registries for two Legacies even when an NFT moves between them", async function () {
    const { legacy, factory, owner, heir, erc721, erc1155, accessTime } = await loadFixture(fixture);
    await factory.createLegacy(heir.address, accessTime);
    const addresses = await factory.getUserContracts(owner.address);
    const second = await ethers.getContractAt("Legacy", addresses[1]);
    await erc721.approve(legacy.target, 1);
    await legacy.topUpNFT(erc721.target, 1, 1, 0);
    await legacy.execute(
      erc721.target,
      0,
      erc721.interface.encodeFunctionData("safeTransferFrom(address,address,uint256)", [
        legacy.target,
        second.target,
        1,
      ])
    );
    expect(await legacy.getNFTsCount()).to.equal(1);
    expect(await second.getNFTsCount()).to.equal(0);
    await second.execute(
      erc721.target,
      0,
      erc721.interface.encodeFunctionData("transferFrom", [second.target, owner.address, 1])
    );
    await erc721.approve(second.target, 1);
    await second.topUpNFT(erc721.target, 1, 1, 0);
    for (const will of [legacy, second]) {
      await erc1155.setApprovalForAll(will.target, true);
      await will.topUpNFT(erc1155.target, 1, 2, 1);
      expect(await will.getNFTsCount()).to.equal(2);
    }
    expect(await erc721.ownerOf(1)).to.equal(second.target);
    expect(await erc1155.balanceOf(legacy.target, 1)).to.equal(2);
    expect(await erc1155.balanceOf(second.target, 1)).to.equal(2);
  });

  it("preserves registered assets when an outbound safe transfer recipient rejects NFTs", async function () {
    const { legacy, erc721, erc1155 } = await loadFixture(fixture);
    const recipient = await ethers.deployContract("NFTRecipientHarness");
    await recipient.configure(false, false, ethers.ZeroAddress, "0x");
    const rejectingRecipient = recipient.target;
    await erc721.approve(legacy.target, 1);
    await erc1155.setApprovalForAll(legacy.target, true);
    await legacy.topUpNFT(erc721.target, 1, 1, 0);
    await legacy.topUpNFT(erc1155.target, 1, 5, 1);
    const before = await legacy.getNFTs(0, 10);
    await expect(
      legacy.execute(
        erc721.target,
        0,
        erc721.interface.encodeFunctionData("safeTransferFrom(address,address,uint256)", [
          legacy.target,
          rejectingRecipient,
          1,
        ])
      )
    ).to.be.revertedWith("execute failed");
    await expect(
      legacy.execute(
        erc1155.target,
        0,
        erc1155.interface.encodeFunctionData("safeTransferFrom", [legacy.target, rejectingRecipient, 1, 5, "0x"])
      )
    ).to.be.revertedWith("execute failed");
    expect(await erc721.ownerOf(1)).to.equal(legacy.target);
    expect(await erc1155.balanceOf(legacy.target, 1)).to.equal(5);
    expect(await legacy.getNFTs(0, 10)).to.deep.equal(before);
  });

  it("retains heir access to deposited NFTs after ownership is renounced while preventing more top-ups", async function () {
    const { legacy, owner, heir, erc721, erc1155, accessTime } = await loadFixture(fixture);
    await erc721.approve(legacy.target, 1);
    await erc1155.setApprovalForAll(legacy.target, true);
    await legacy.topUpNFT(erc721.target, 1, 1, 0);
    await legacy.topUpNFT(erc1155.target, 1, 5, 1);
    await legacy.renounceOwnership();
    await time.increaseTo(accessTime);
    for (const signer of [owner, heir]) {
      await expect(legacy.connect(signer).topUpNFT(erc1155.target, 2, 1, 1)).to.be.revertedWith(
        "Ownable: caller is not the owner"
      );
    }
    await legacy
      .connect(heir)
      .execute(erc721.target, 0, erc721.interface.encodeFunctionData("transferFrom", [legacy.target, heir.address, 1]));
    await legacy
      .connect(heir)
      .execute(
        erc1155.target,
        0,
        erc1155.interface.encodeFunctionData("safeTransferFrom", [legacy.target, heir.address, 1, 5, "0x"])
      );
    expect(await erc721.ownerOf(1)).to.equal(heir.address);
    expect(await erc1155.balanceOf(heir.address, 1)).to.equal(5);
    expect(await legacy.getNFTsCount()).to.equal(2);
  });

  it("applies the access-time boundary and alive extensions to NFT execution", async function () {
    const { legacy, heir, erc721, accessTime } = await loadFixture(fixture);
    await erc721.approve(legacy.target, 1);
    await legacy.topUpNFT(erc721.target, 1, 1, 0);
    const data = erc721.interface.encodeFunctionData("transferFrom", [legacy.target, heir.address, 1]);
    await time.increaseTo(accessTime - 1);
    await expect(legacy.connect(heir).execute.staticCall(erc721.target, 0, data)).to.be.revertedWith("not allowed");
    await time.increaseTo(accessTime);
    expect(await legacy.connect(heir).execute.staticCall(erc721.target, 0, data)).to.equal("0x");
    await legacy.iamAlive(100);
    await expect(legacy.connect(heir).execute(erc721.target, 0, data)).to.be.revertedWith("not allowed");
    await time.increaseTo(accessTime + 100);
    await legacy.connect(heir).execute(erc721.target, 0, data);
    expect(await erc721.ownerOf(1)).to.equal(heir.address);
  });

  it("paginates 1003 NFTs with no missing IDs, duplicates or phantom entries", async function () {
    const { legacy, owner } = await loadFixture(fixture);
    const collection = await ethers.deployContract("MockERC721");
    await collection.setApprovalForAll(legacy.target, true);
    for (let id = 0; id < 1003; id++) {
      await collection.mint(owner.address, id);
      await legacy.topUpNFT(collection.target, id, 1, 0);
    }
    expect(await legacy.getNFTsCount()).to.equal(1003);
    const first = await legacy.getNFTs(0, 1000);
    const last = await legacy.getNFTs(1000, 1000);
    expect(first).to.have.length(1000);
    expect(last).to.have.length(3);
    const assets = [...first, ...last];
    expect(assets.map((asset) => asset.tokenId)).to.deep.equal(Array.from({ length: 1003 }, (_, i) => BigInt(i)));
    expect(assets.every((asset) => asset.collection === collection.target && asset.nftType === 0n)).to.equal(true);
    expect(await collection.balanceOf(legacy.target)).to.equal(1003);
    expect(await legacy.getNFTs(1003, ethers.MaxUint256)).to.deep.equal([]);
  });

  it("keeps historical NFT pages consistent while new deposits and withdrawals occur", async function () {
    const { legacy, owner, erc721, erc1155 } = await loadFixture(fixture);
    await erc721.setApprovalForAll(legacy.target, true);
    await erc1155.setApprovalForAll(legacy.target, true);
    await legacy.topUpNFT(erc721.target, 1, 1, 0);
    await legacy.topUpNFT(erc1155.target, 1, 2, 1);
    const blockTag = await ethers.provider.getBlockNumber();
    const first = [...(await legacy.getNFTs(0, 1, { blockTag }))];
    const snapshot = await legacy.getNFTs(0, 10, { blockTag });
    await legacy.topUpNFT(erc721.target, 2, 1, 0);
    await legacy.execute(
      erc721.target,
      0,
      erc721.interface.encodeFunctionData("transferFrom", [legacy.target, owner.address, 1])
    );
    expect([...first, ...(await legacy.getNFTs(1, 10, { blockTag }))]).to.deep.equal(snapshot);
    expect(await legacy.getNFTsCount({ blockTag })).to.equal(2);
    expect(await legacy.getNFTsCount()).to.equal(3);
    expect(await erc721.ownerOf(1, { blockTag })).to.equal(legacy.target);
    expect(await erc721.ownerOf(1)).to.equal(owner.address);
  });

  it("matches an independent ERC1155 balance and discovery model across mixed deposit/withdraw cycles", async function () {
    const { legacy, owner, erc1155 } = await loadFixture(fixture);
    for (let id = 3; id < 10; id++) await erc1155.mint(owner.address, id, 100);
    await erc1155.setApprovalForAll(legacy.target, true);
    const balances = Array<bigint>(10).fill(0n);
    const order: bigint[] = [];
    let seed = 271828;
    for (let step = 0; step < 60; step++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const id = (seed >>> 8) % 10;
      const amount = BigInt(1 + (step % 5));
      if (step % 2 === 1 && balances[id] > 0n) {
        const withdrawn = balances[id] < amount ? balances[id] : amount;
        await legacy.execute(
          erc1155.target,
          0,
          erc1155.interface.encodeFunctionData("safeTransferFrom", [legacy.target, owner.address, id, withdrawn, "0x"])
        );
        balances[id] -= withdrawn;
      } else {
        await legacy.topUpNFT(erc1155.target, id, amount, 1);
        balances[id] += amount;
        if (!order.includes(BigInt(id))) order.push(BigInt(id));
      }
      expect(await erc1155.balanceOf(legacy.target, id)).to.equal(balances[id]);
      expect(await erc1155.balanceOf(owner.address, id)).to.equal(100n - balances[id]);
      expect(await legacy.getNFTsCount()).to.equal(order.length);
      const assets = await legacy.getNFTs(0, 100);
      expect(assets.map((asset) => asset.tokenId)).to.deep.equal(order);
      expect(new Set(assets.map((asset) => asset.tokenId)).size).to.equal(order.length);
    }
    for (let id = 0; id < 10; id++) expect(await erc1155.balanceOf(legacy.target, id)).to.equal(balances[id]);
  });
});
