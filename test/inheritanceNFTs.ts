import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox/network-helpers";

describe("Timed NFT inheritance", function () {
  async function fixture() {
    const [owner, heir, other] = await ethers.getSigners();
    const factory = await ethers.deployContract("DeadMansWillFactory");
    await factory.createInheritance(heir.address);
    const [address] = await factory.getUserContracts(owner.address);
    const will = await ethers.getContractAt("Inheritance", address);
    const erc721 = await ethers.deployContract("MockERC721");
    const erc1155 = await ethers.deployContract("MockERC1155");
    const token = await ethers.deployContract("MockERC20");
    for (const id of [0n, 1n, 2n, 3n, ethers.MaxUint256]) await erc721.mint(owner.address, id);
    await erc1155.mintBatch(owner.address, [0, 1], [100, 100]);
    await erc721.setApprovalForAll(will.target, true);
    await erc1155.setApprovalForAll(will.target, true);
    await token.approve(will.target, ethers.MaxUint256);
    const claimTime = (await time.latest()) + 1000;
    return { owner, heir, other, factory, will, erc721, erc1155, token, claimTime };
  }

  it("starts with one empty asset list and advertises NFT receiver interfaces", async function () {
    const { will, other } = await loadFixture(fixture);
    expect(await will.connect(other).getInheritance()).to.deep.equal([]);
    for (const id of ["0x01ffc9a7", "0x150b7a02", "0x4e2312e0"])
      expect(await will.supportsInterface(id)).to.equal(true);
    expect(await will.supportsInterface("0xffffffff")).to.equal(false);
    expect(
      will.interface.fragments.some(
        (fragment) => fragment.type === "function" && "name" in fragment && fragment.name === "addNote"
      )
    ).to.equal(false);
    for (const removed of ["getNFTInheritance", "takeNFTInheritance", "deleteNFTInheritance", "deleteAllNFTInheritance"])
      expect(will.interface.fragments.some(fragment => fragment.type === "function" && "name" in fragment && fragment.name === removed)).to.equal(false);
  });

  it("escrows ERC721 and exposes its claim date, amount, collection and type", async function () {
    const { will, erc721, heir, claimTime } = await loadFixture(fixture);
    await expect(will.createNFTInheritance(erc721.target, 1, 1, 0, claimTime))
      .to.emit(will, "NFTInheritanceCreated")
      .withArgs(erc721.target, 1, 0, claimTime, 1);
    expect(await erc721.ownerOf(1)).to.equal(will.target);
    const [asset] = await will.connect(heir).getInheritance();
    expect([asset.addr, asset.tokenId, asset.amount, asset.assetType, asset.claimTime]).to.deep.equal([
      erc721.target,
      1n,
      1n,
      2n,
      BigInt(claimTime),
    ]);
    expect(await will.getInheritance()).to.have.length(1);
  });

  it("separately locks ERC1155 quantities of the same ID under different dates", async function () {
    const { will, erc1155, heir, claimTime } = await loadFixture(fixture);
    await will.createNFTInheritance(erc1155.target, 1, 3, 1, claimTime);
    await will.createNFTInheritance(erc1155.target, 1, 7, 1, claimTime + 500);
    expect(await erc1155.balanceOf(will.target, 1)).to.equal(10);
    await expect(will.connect(heir).takeInheritance(0)).to.be.revertedWith("too early");
    await time.increaseTo(claimTime);
    await expect(will.connect(heir).takeInheritance(0))
      .to.emit(will, "InheritanceTaken")
      .withArgs(erc1155.target, heir.address, 3);
    expect(await erc1155.balanceOf(heir.address, 1)).to.equal(3);
    expect(await erc1155.balanceOf(will.target, 1)).to.equal(7);
    expect((await will.getInheritance())[0].claimTime).to.equal(claimTime + 500);
    await expect(will.connect(heir).takeInheritance(0)).to.be.revertedWith("too early");
    await time.increaseTo(claimTime + 500);
    await will.connect(heir).takeInheritance(0);
    expect(await erc1155.balanceOf(heir.address, 1)).to.equal(10);
    expect(await will.getInheritance()).to.deep.equal([]);
  });

  it("enforces the ERC721 claim boundary and rejects a second claim after removal", async function () {
    const { will, erc721, heir, owner, claimTime } = await loadFixture(fixture);
    await will.createNFTInheritance(erc721.target, 1, 1, 0, claimTime);
    await time.increaseTo(claimTime - 1);
    await expect(will.connect(heir).takeInheritance.staticCall(0)).to.be.revertedWith("too early");
    await time.increaseTo(claimTime);
    await will.connect(heir).takeInheritance.staticCall(0);
    expect(await erc721.ownerOf(1)).to.equal(will.target);
    await will.connect(heir).takeInheritance(0);
    expect(await erc721.ownerOf(1)).to.equal(heir.address);
    await expect(will.connect(heir).takeInheritance(0)).to.be.revertedWith("invalid index");
    await expect(will.connect(owner).takeInheritance(0)).to.be.revertedWith("not heir");
  });

  it("rejects unauthorized creation/deletion and non-heir claims before and after maturity", async function () {
    const { will, erc721, owner, heir, other, claimTime } = await loadFixture(fixture);
    await will.createNFTInheritance(erc721.target, 1, 1, 0, claimTime);
    for (const matured of [false, true]) {
      if (matured) await time.increaseTo(claimTime);
      for (const signer of [heir, other]) {
        await expect(
          will.connect(signer).createNFTInheritance(erc721.target, 2, 1, 0, claimTime + 500)
        ).to.be.revertedWith("Ownable: caller is not the owner");
        await expect(will.connect(signer).deleteInheritance(0)).to.be.revertedWith(
          "Ownable: caller is not the owner"
        );
        await expect(will.connect(signer).deleteAllInheritance()).to.be.revertedWith(
          "Ownable: caller is not the owner"
        );
      }
      for (const signer of [owner, other])
        await expect(will.connect(signer).takeInheritance(0)).to.be.revertedWith("not heir");
    }
    expect(await erc721.ownerOf(1)).to.equal(will.target);
    expect(await will.getInheritance()).to.have.length(1);
  });

  it("rejects invalid addresses, amounts, standards, dates and attached native value", async function () {
    const { will, owner, other, erc721, erc1155, token, claimTime } = await loadFixture(fixture);
    await expect(will.createNFTInheritance(ethers.ZeroAddress, 1, 1, 0, claimTime)).to.be.revertedWith(
      "zero collection"
    );
    for (const amount of [0, 2])
      await expect(will.createNFTInheritance(erc721.target, 1, amount, 0, claimTime)).to.be.revertedWith(
        "invalid NFT amount"
      );
    await expect(will.createNFTInheritance(erc1155.target, 1, 0, 1, claimTime)).to.be.revertedWith(
      "invalid NFT amount"
    );
    await expect(will.createNFTInheritance(erc721.target, 1, 1, 0, await time.latest())).to.be.revertedWith(
      "claim time in past"
    );
    for (const [collection, type] of [
      [erc721.target, 2],
      [erc721.target, 1],
      [erc1155.target, 0],
      [other.address, 0],
      [token.target, 1],
    ] as const) {
      await expect(will.createNFTInheritance(collection, 1, 1, type, claimTime)).to.be.reverted;
    }
    await expect(
      owner.sendTransaction({
        to: will.target,
        value: 1,
        data: will.interface.encodeFunctionData("createNFTInheritance", [erc721.target, 1, 1, 0, claimTime]),
      })
    ).to.be.reverted;
    expect(await will.getInheritance()).to.deep.equal([]);
    expect(await erc721.ownerOf(1)).to.equal(owner.address);
  });

  it("does not leave ghost entries after missing approvals, ownership or token balances", async function () {
    const { will, owner, other, erc721, erc1155, claimTime } = await loadFixture(fixture);
    await erc721.setApprovalForAll(will.target, false);
    await erc1155.setApprovalForAll(will.target, false);
    await expect(will.createNFTInheritance(erc721.target, 1, 1, 0, claimTime)).to.be.reverted;
    await expect(will.createNFTInheritance(erc1155.target, 1, 1, 1, claimTime)).to.be.reverted;
    await erc1155.setApprovalForAll(will.target, true);
    await expect(will.createNFTInheritance(erc1155.target, 1, 101, 1, claimTime)).to.be.reverted;
    await erc721.transferFrom(owner.address, other.address, 1);
    await erc721.connect(other).approve(will.target, 1);
    await expect(will.createNFTInheritance(erc721.target, 1, 1, 0, claimTime)).to.be.reverted;
    expect(await will.getInheritance()).to.deep.equal([]);
    await will.createNFTInheritance(erc1155.target, 1, 1, 1, claimTime);
    expect(await will.getInheritance()).to.have.length(1);
  });

  it("rejects no-op transfers and permits a valid deposit after failure", async function () {
    const { will, erc721, claimTime } = await loadFixture(fixture);
    const fake = await ethers.deployContract("NonTransferringNFT");
    for (const type of [0, 1])
      await expect(will.createNFTInheritance(fake.target, 1, 1, type, claimTime)).to.be.revertedWith(
        "NFT not received"
      );
    expect(await will.getInheritance()).to.deep.equal([]);
    await will.createNFTInheritance(erc721.target, 1, 1, 0, claimTime);
    expect(await erc721.ownerOf(1)).to.equal(will.target);
  });

  for (const [mode, reason] of [
    [1, "NFT not received"],
    [2, "transfer failed after callback"],
    [3, "balance read failed"],
  ] as const) {
    it(`rolls back NFT entries and token balances on ${reason}`, async function () {
      const { will, owner, erc721, claimTime } = await loadFixture(fixture);
      await will.createNFTInheritance(erc721.target, 1, 1, 0, claimTime);
      const before = await will.getInheritance();
      const collection = await ethers.deployContract("AdversarialERC1155");
      await collection.mint(owner.address, 1, 100);
      await collection.setApprovalForAll(will.target, true);
      await collection.configure(mode, "0x");
      await expect(
        will.createNFTInheritance(collection.target, 1, 8, 1, claimTime, { gasLimit: 1000000 })
      ).to.be.revertedWith(reason);
      expect(await will.getInheritance()).to.deep.equal(before);
      expect(await collection.transferCalls()).to.equal(0);
      expect(await collection.balanceOf(owner.address, 1)).to.equal(100);
      expect(await collection.balanceOf(will.target, 1)).to.equal(0);
      await collection.configure(0, "0x");
      await will.createNFTInheritance(collection.target, 1, 8, 1, claimTime);
      expect(await collection.balanceOf(will.target, 1)).to.equal(8);
      expect(await will.getInheritance()).to.have.length(2);
    });
  }

  it("accepts direct safe transfers, batches and arbitrary callbacks without registering items", async function () {
    const { will, owner, heir, erc721, erc1155, claimTime } = await loadFixture(fixture);
    await erc721["safeTransferFrom(address,address,uint256)"](owner.address, will.target, 1);
    await erc1155.safeTransferFrom(owner.address, will.target, 1, 1, "0x");
    await erc1155.safeBatchTransferFrom(owner.address, will.target, [0, 1], [1, 1], "0x");
    expect(await erc721.ownerOf(1)).to.equal(will.target);
    expect(await erc1155.balanceOf(will.target, 0)).to.equal(1);
    expect(await erc1155.balanceOf(will.target, 1)).to.equal(2);
    expect(await will.onERC721Received(owner.address, heir.address, 999, "0x")).to.equal("0x150b7a02");
    expect(await will.onERC1155Received(owner.address, heir.address, 999, 999, "0x")).to.equal("0xf23a6e61");
    expect(await will.onERC1155BatchReceived(owner.address, heir.address, [999], [999], "0x")).to.equal("0xbc197c81");
    expect(await will.getInheritance()).to.deep.equal([]);
    await expect(will.connect(heir).takeInheritance(0)).to.be.revertedWith("invalid index");
    await will.deleteAllInheritance();
    expect(await erc721.ownerOf(1)).to.equal(will.target);
    expect(await erc1155.balanceOf(will.target, 1)).to.equal(2);
    await will.createNFTInheritance(erc1155.target, 1, 3, 1, claimTime);
    expect(await will.getInheritance()).to.have.length(1);
    await time.increaseTo(claimTime);
    await will.connect(heir).takeInheritance(0);
    expect(await erc1155.balanceOf(heir.address, 1)).to.equal(3);
    expect(await erc1155.balanceOf(will.target, 1)).to.equal(2);
  });

  it("does not create extra entries when a selected collection spoofs another receiver callback", async function () {
    const { will, owner, claimTime } = await loadFixture(fixture);
    const collection = await ethers.deployContract("AdversarialERC1155");
    await collection.mint(owner.address, 1, 10);
    await collection.setApprovalForAll(will.target, true);
    await collection.configure(
      4,
      will.interface.encodeFunctionData("onERC721Received", [will.target, owner.address, 999, "0x"])
    );
    await will.createNFTInheritance(collection.target, 1, 2, 1, claimTime);
    expect(await collection.callbackSucceeded()).to.equal(true);
    const assets = await will.getInheritance();
    expect(assets).to.have.length(1);
    expect([assets[0].tokenId, assets[0].amount, assets[0].assetType]).to.deep.equal([1n, 2n, 3n]);
  });

  it("moves claim rights to the new heir without changing dates or ownership rights", async function () {
    const { will, heir, other, factory, erc721, claimTime } = await loadFixture(fixture);
    await will.createNFTInheritance(erc721.target, 1, 1, 0, claimTime);
    await will.changeHeir(other.address);
    expect(await factory.getHeirWillsCount(heir.address)).to.equal(0);
    expect(await factory.getHeirWills(other.address, 0, 10)).to.deep.equal([will.target]);
    await time.increaseTo(claimTime);
    await expect(will.connect(heir).takeInheritance(0)).to.be.revertedWith("not heir");
    await will.connect(other).takeInheritance(0);
    expect(await erc721.ownerOf(1)).to.equal(other.address);
    expect(await will.getInheritance()).to.deep.equal([]);
  });

  it("returns deleted NFTs to the current owner even after the claim date", async function () {
    const { will, owner, other, erc721, claimTime } = await loadFixture(fixture);
    await will.createNFTInheritance(erc721.target, 1, 1, 0, claimTime);
    await will.transferOwnership(other.address);
    await time.increaseTo(claimTime);
    await expect(will.connect(owner).deleteInheritance(0)).to.be.revertedWith("Ownable: caller is not the owner");
    await expect(will.connect(other).deleteInheritance(0))
      .to.emit(will, "ERC721Withdrawn")
      .withArgs(erc721.target, other.address, 1);
    expect(await erc721.ownerOf(1)).to.equal(other.address);
    expect(await will.getInheritance()).to.deep.equal([]);
  });

  it("handles deletion reindexing and lets the heir claim the remaining NFT", async function () {
    const { will, owner, heir, erc721, claimTime } = await loadFixture(fixture);
    for (const id of [0, 1, 2, 3]) await will.createNFTInheritance(erc721.target, id, 1, 0, claimTime);
    await will.deleteInheritance(1);
    expect((await will.getInheritance()).map((asset) => asset.tokenId)).to.deep.equal([0n, 3n, 2n]);
    expect(await erc721.ownerOf(1)).to.equal(owner.address);
    await will.deleteInheritance(2);
    await will.deleteInheritance(0);
    expect((await will.getInheritance()).map((asset) => asset.tokenId)).to.deep.equal([3n]);
    await time.increaseTo(claimTime);
    await will.connect(heir).takeInheritance(0);
    expect(await erc721.ownerOf(3)).to.equal(heir.address);
    expect(await will.getInheritance()).to.deep.equal([]);
    await expect(will.deleteInheritance(ethers.MaxUint256)).to.be.revertedWith("invalid index");
  });

  it("deleteAllInheritance returns all four asset types and clears the shared list", async function () {
    const { will, owner, erc721, erc1155, token, claimTime } = await loadFixture(fixture);
    const tokenBalance = await token.balanceOf(owner.address);
    await will.createInheritance(ethers.ZeroAddress, claimTime, 7, { value: 7 });
    await will.createInheritance(token.target, claimTime, 11);
    await will.createNFTInheritance(erc721.target, 1, 1, 0, claimTime);
    await will.createNFTInheritance(erc1155.target, 1, 5, 1, claimTime);
    const assets = await will.getInheritance();
    expect(assets.map(asset => asset.assetType)).to.deep.equal([0n, 1n, 2n, 3n]);
    expect(assets.map(asset => asset.tokenId)).to.deep.equal([0n, 0n, 1n, 1n]);
    await will.deleteAllInheritance();
    expect(await will.getInheritance()).to.deep.equal([]);
    expect(await ethers.provider.getBalance(will.target)).to.equal(0);
    expect(await token.balanceOf(owner.address)).to.equal(tokenBalance);
    expect(await erc721.ownerOf(1)).to.equal(owner.address);
    expect(await erc1155.balanceOf(owner.address, 1)).to.equal(100);
  });

  it("uses shared indexes when deleting an NFT and claiming the swapped fungible item", async function () {
    const { will, owner, heir, token, erc721, claimTime } = await loadFixture(fixture);
    await will.createInheritance(ethers.ZeroAddress, claimTime, 7, { value: 7 });
    await will.createNFTInheritance(erc721.target, 1, 1, 0, claimTime + 500);
    await will.createInheritance(token.target, claimTime, 11);
    await will.deleteInheritance(1);
    expect(await erc721.ownerOf(1)).to.equal(owner.address);
    const assets = await will.getInheritance();
    expect(assets.map(asset => asset.assetType)).to.deep.equal([0n, 1n]);
    expect(assets[1].addr).to.equal(token.target);
    await time.increaseTo(claimTime);
    await expect(will.connect(heir).takeInheritance(1)).to.changeTokenBalances(token, [will, heir], [-11, 11]);
    expect(await will.getInheritance()).to.have.length(1);
    await expect(will.connect(heir).takeInheritance(0)).to.changeEtherBalances([will, heir], [-7, 7]);
    expect(await will.getInheritance()).to.deep.equal([]);
  });

  it("emits the matching withdrawal event from the shared transfer helper for owner deletes and heir claims", async function () {
    const eventNames = ["NativeWithdrawn", "ERC20Withdrawn", "ERC721Withdrawn", "ERC1155Withdrawn"];
    for (const claiming of [false, true]) {
      const { will, owner, heir, token, erc721, erc1155, claimTime } = await loadFixture(fixture);
      await will.createInheritance(ethers.ZeroAddress, claimTime, 7, { value: 7 });
      await will.createInheritance(token.target, claimTime, 11);
      await will.createNFTInheritance(erc721.target, 1, 1, 0, claimTime);
      await will.createNFTInheritance(erc1155.target, 1, 5, 1, claimTime);
      if (claiming) await time.increaseTo(claimTime);
      const to = claiming ? heir.address : owner.address;
      const expectedArgs = [[to, 7n], [token.target, to, 11n], [erc721.target, to, 1n], [erc1155.target, to, 1n, 5n]];
      // Remove from the end so each original index still identifies its asset type.
      for (let index = 3; index >= 0; index--) {
        const tx = claiming ? await will.connect(heir).takeInheritance(index) : await will.deleteInheritance(index);
        const receipt = await tx.wait();
        const withdrawals = receipt!.logs.flatMap(log => {
          if (log.address.toLowerCase() !== String(will.target).toLowerCase()) return [];
          const parsed = will.interface.parseLog(log);
          return parsed && eventNames.includes(parsed.name) ? [parsed] : [];
        });
        expect(withdrawals).to.have.length(1);
        expect(withdrawals[0].name).to.equal(eventNames[index]);
        expect([...withdrawals[0].args]).to.deep.equal(expectedArgs[index]);
      }
    }
  });

  it("bulk deletion separates token IDs and standards while grouping matching ERC1155 items", async function () {
    const { will, owner, erc721, erc1155, claimTime } = await loadFixture(fixture);
    const hybrid = await ethers.deployContract("HybridNFT");
    await hybrid.mint721(owner.address, 0);
    await hybrid.mint1155(owner.address, 0, 10);
    await hybrid.setApprovalForAll(will.target, true);
    await will.createNFTInheritance(hybrid.target, 0, 1, 0, claimTime);
    await will.createNFTInheritance(hybrid.target, 0, 3, 1, claimTime);
    await will.createNFTInheritance(hybrid.target, 0, 2, 1, claimTime + 100);
    for (const id of [0, 1]) {
      await will.createNFTInheritance(erc721.target, id, 1, 0, claimTime);
      await will.createNFTInheritance(erc1155.target, id, 4, 1, claimTime);
    }
    await expect(will.deleteAllInheritance()).to.emit(will, "ERC1155Withdrawn").withArgs(hybrid.target, owner.address, 0, 5);
    expect(await hybrid.ownerOf(0)).to.equal(owner.address);
    expect(await hybrid.balanceOf(owner.address, 0)).to.equal(10);
    for (const id of [0, 1]) {
      expect(await erc721.ownerOf(id)).to.equal(owner.address);
      expect(await erc1155.balanceOf(owner.address, id)).to.equal(100);
    }
    expect(await will.getInheritance()).to.deep.equal([]);
    await will.deleteAllInheritance();
  });

  it("rolls back an NFT claim when a smart-contract heir rejects receipt", async function () {
    const { will, erc721, claimTime } = await loadFixture(fixture);
    const recipient = await ethers.deployContract("NFTRecipientHarness");
    await recipient.configure(false, true, ethers.ZeroAddress, "0x");
    await will.changeHeir(recipient.target);
    await will.createNFTInheritance(erc721.target, 1, 1, 0, claimTime);
    await time.increaseTo(claimTime);
    await expect(
      recipient.callTarget(will.target, will.interface.encodeFunctionData("takeInheritance", [0]))
    ).to.be.revertedWith("call failed");
    expect(await will.getInheritance()).to.have.length(1);
    expect(await erc721.ownerOf(1)).to.equal(will.target);
    await recipient.configure(true, true, ethers.ZeroAddress, "0x");
    await recipient.callTarget(will.target, will.interface.encodeFunctionData("takeInheritance", [0]));
    expect(await erc721.ownerOf(1)).to.equal(recipient.target);
  });

  it("atomically rolls back bulk deletion if a later NFT transfer fails", async function () {
    const { will, erc721, erc1155, token, claimTime } = await loadFixture(fixture);
    await will.createInheritance(ethers.ZeroAddress, claimTime, 7, { value: 7 });
    await will.createInheritance(token.target, claimTime, 11);
    await will.createNFTInheritance(erc721.target, 1, 1, 0, claimTime);
    await will.createNFTInheritance(erc1155.target, 1, 5, 1, claimTime);
    const recipient = await ethers.deployContract("NFTRecipientHarness");
    await recipient.configure(true, false, ethers.ZeroAddress, "0x");
    await will.transferOwnership(recipient.target);
    const assets = await will.getInheritance();
    await expect(
      recipient.callTarget(will.target, will.interface.encodeFunctionData("deleteAllInheritance"))
    ).to.be.revertedWith("call failed");
    expect(await will.getInheritance()).to.deep.equal(assets);
    expect(await ethers.provider.getBalance(will.target)).to.equal(7);
    expect(await ethers.provider.getBalance(recipient.target)).to.equal(0);
    expect(await token.balanceOf(will.target)).to.equal(11);
    expect(await token.balanceOf(recipient.target)).to.equal(0);
    expect(await erc721.ownerOf(1)).to.equal(will.target);
    expect(await erc1155.balanceOf(will.target, 1)).to.equal(5);
    await recipient.configure(true, true, ethers.ZeroAddress, "0x");
    await recipient.callTarget(will.target, will.interface.encodeFunctionData("deleteAllInheritance"));
    expect(await ethers.provider.getBalance(recipient.target)).to.equal(7);
    expect(await token.balanceOf(recipient.target)).to.equal(11);
    expect(await erc721.ownerOf(1)).to.equal(recipient.target);
    expect(await will.getInheritance()).to.deep.equal([]);
  });

  it("allows a receiving heir to claim another mature NFT without claiming either twice", async function () {
    const { will, erc721, claimTime } = await loadFixture(fixture);
    const recipient = await ethers.deployContract("NFTRecipientHarness");
    await will.changeHeir(recipient.target);
    for (const id of [1, 2]) await will.createNFTInheritance(erc721.target, id, 1, 0, claimTime);
    const claim = will.interface.encodeFunctionData("takeInheritance", [0]);
    await recipient.configure(true, true, will.target, claim);
    await time.increaseTo(claimTime);
    await recipient.callTarget(will.target, claim);
    expect(await recipient.callbackSucceeded()).to.equal(true);
    expect(await erc721.ownerOf(1)).to.equal(recipient.target);
    expect(await erc721.ownerOf(2)).to.equal(recipient.target);
    expect(await will.getInheritance()).to.deep.equal([]);
    await expect(recipient.callTarget(will.target, claim)).to.be.revertedWith("call failed");
  });

  it("does not let a recipient callback claim the removed item or a remaining locked item", async function () {
    for (const hasLockedItem of [false, true]) {
      const { will, erc721, claimTime } = await loadFixture(fixture);
      const recipient = await ethers.deployContract("NFTRecipientHarness");
      await will.changeHeir(recipient.target);
      await will.createNFTInheritance(erc721.target, 1, 1, 0, claimTime);
      if (hasLockedItem) await will.createNFTInheritance(erc721.target, 2, 1, 0, claimTime + 500);
      const claim = will.interface.encodeFunctionData("takeInheritance", [0]);
      await recipient.configure(true, true, will.target, claim);
      await time.increaseTo(claimTime);
      await recipient.callTarget(will.target, claim);
      expect(await recipient.callbackSucceeded()).to.equal(false);
      expect(await erc721.ownerOf(1)).to.equal(recipient.target);
      expect(await will.getInheritance()).to.have.length(hasLockedItem ? 1 : 0);
      if (hasLockedItem) {
        expect(await erc721.ownerOf(2)).to.equal(will.target);
        expect((await will.getInheritance())[0].claimTime).to.equal(claimTime + 500);
        await expect(recipient.callTarget(will.target, claim)).to.be.revertedWith("call failed");
      }
    }
  });

  it("clears all items before bulk deletion callbacks can try to withdraw them again", async function () {
    const { will, erc721, erc1155, claimTime } = await loadFixture(fixture);
    await will.createNFTInheritance(erc721.target, 1, 1, 0, claimTime);
    await will.createNFTInheritance(erc1155.target, 1, 5, 1, claimTime);
    const recipient = await ethers.deployContract("NFTRecipientHarness");
    await will.transferOwnership(recipient.target);
    await recipient.configure(true, true, will.target, will.interface.encodeFunctionData("deleteInheritance", [0]));
    await recipient.callTarget(will.target, will.interface.encodeFunctionData("deleteAllInheritance"));
    expect(await recipient.callbackSucceeded()).to.equal(false);
    expect(await erc721.ownerOf(1)).to.equal(recipient.target);
    expect(await erc1155.balanceOf(recipient.target, 1)).to.equal(5);
    expect(await erc1155.balanceOf(will.target, 1)).to.equal(0);
    expect(await will.getInheritance()).to.deep.equal([]);
  });

  it("shares the 100-active-entry cap across NFT and fungible entries and frees capacity on deletion", async function () {
    const { will, erc721, erc1155, token, claimTime } = await loadFixture(fixture);
    await will.createInheritance(ethers.ZeroAddress, claimTime, 1, { value: 1 });
    for (let i = 0; i < 99; i++) await will.createNFTInheritance(erc1155.target, 1, 1, 1, claimTime);
    await expect(will.createNFTInheritance(erc721.target, 1, 1, 0, claimTime)).to.be.revertedWith(
      "max inheritance length"
    );
    await expect(will.createInheritance(token.target, claimTime, 1)).to.be.revertedWith("max inheritance length");
    await will.deleteInheritance(1);
    await will.createInheritance(token.target, claimTime, 1);
    expect(await will.getInheritance()).to.have.length(100);
    await will.deleteAllInheritance();
    await will.createNFTInheritance(erc721.target, 1, 1, 0, claimTime);
    expect(await will.getInheritance()).to.have.length(1);
  });

  it("supports maximum NFT identifiers/quantities and separate standards under one hybrid collection", async function () {
    const { will, owner, heir, erc721, erc1155, claimTime } = await loadFixture(fixture);
    const max = ethers.MaxUint256;
    await erc1155.mint(owner.address, max, max);
    await will.createNFTInheritance(erc721.target, max, 1, 0, claimTime);
    await will.createNFTInheritance(erc1155.target, max, max, 1, claimTime);
    const hybrid = await ethers.deployContract("HybridNFT");
    await hybrid.mint721(owner.address, 0);
    await hybrid.mint1155(owner.address, 0, 10);
    await hybrid.setApprovalForAll(will.target, true);
    await will.createNFTInheritance(hybrid.target, 0, 1, 0, claimTime);
    await will.createNFTInheritance(hybrid.target, 0, 3, 1, claimTime);
    expect(await will.getInheritance()).to.have.length(4);
    await time.increaseTo(claimTime);
    while ((await will.getInheritance()).length) await will.connect(heir).takeInheritance(0);
    expect(await erc721.ownerOf(max)).to.equal(heir.address);
    expect(await erc1155.balanceOf(heir.address, max)).to.equal(max);
    expect(await hybrid.ownerOf(0)).to.equal(heir.address);
    expect(await hybrid.balanceOf(heir.address, 0)).to.equal(3);
  });

  it("preserves heir claims after owner renouncement", async function () {
    const { will, owner, heir, erc721, claimTime } = await loadFixture(fixture);
    await will.createNFTInheritance(erc721.target, 1, 1, 0, claimTime);
    await will.renounceOwnership();
    await expect(will.connect(owner).deleteInheritance(0)).to.be.revertedWith("Ownable: caller is not the owner");
    await time.increaseTo(claimTime);
    await will.connect(heir).takeInheritance(0);
    expect(await erc721.ownerOf(1)).to.equal(heir.address);
  });

  it("returns historical NFT entries consistently after current entries are deleted or claimed", async function () {
    const { will, heir, erc721, erc1155, claimTime } = await loadFixture(fixture);
    await will.createNFTInheritance(erc721.target, 1, 1, 0, claimTime);
    await will.createNFTInheritance(erc1155.target, 1, 5, 1, claimTime);
    const blockTag = await ethers.provider.getBlockNumber();
    const snapshot = await will.getInheritance({ blockTag });
    await will.deleteInheritance(0);
    await time.increaseTo(claimTime);
    await will.connect(heir).takeInheritance(0);
    expect(await will.getInheritance()).to.deep.equal([]);
    expect(await will.getInheritance({ blockTag })).to.deep.equal(snapshot);
  });
});
