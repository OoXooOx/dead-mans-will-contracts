import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox/network-helpers";

describe("Legacy position notes", function () {
  async function fixture() {
    const [owner, heir, other] = await ethers.getSigners();
    const factory = await ethers.deployContract("DeadMansWillFactory");
    await factory.waitForDeployment();
    const accessTime = (await time.latest()) + 86400;
    await factory.createLegacy(heir.address, accessTime);
    const [address] = await factory.getUserContracts(owner.address);
    const legacy = await ethers.getContractAt("Legacy", address);
    return { owner, heir, other, factory, legacy, accessTime };
  }

  it("starts empty and allows anyone to read while heir access is locked", async function () {
    const { legacy, heir, other, accessTime } = await loadFixture(fixture);
    expect(await time.latest()).to.be.lessThan(accessTime);
    expect(await legacy.getNotesCount()).to.equal(0);
    expect(await legacy.connect(heir).getNotes(0, 10)).to.deep.equal([]);
    expect(await legacy.connect(other).getNotesCount()).to.equal(0);
  });

  it("stores protocol instructions and emits add events with the current index", async function () {
    const { legacy, heir } = await loadFixture(fixture);
    const instructions =
      "Protocol: Morpho\nMarket: 0x1234\nPosition owner: Legacy\nRepay debt, then withdraw collateral.\nNotes: résumé 📝";
    expect(await legacy.addNote.staticCall(instructions)).to.equal(0);
    await expect(legacy.addNote(instructions)).to.emit(legacy, "NoteAdded").withArgs(0, instructions);
    await expect(legacy.addNote("Pool: Curve; redeem LP tokens using execute."))
      .to.emit(legacy, "NoteAdded")
      .withArgs(1, "Pool: Curve; redeem LP tokens using execute.");
    expect(await legacy.getNotesCount()).to.equal(2);
    expect(await legacy.connect(heir).getNotes(0, 1)).to.deep.equal([instructions]);
  });

  it("updates text without changing the note index, count or neighboring notes", async function () {
    const { legacy } = await loadFixture(fixture);
    await legacy.addNote("Aave position");
    await legacy.addNote("Old closing instructions");
    await legacy.addNote("Curve position");
    await expect(legacy.updateNote(1, "Repay debt before withdrawing collateral."))
      .to.emit(legacy, "NoteUpdated")
      .withArgs(1, "Repay debt before withdrawing collateral.");
    expect(await legacy.getNotesCount()).to.equal(3);
    expect(await legacy.getNotes(0, 10)).to.deep.equal([
      "Aave position",
      "Repay debt before withdrawing collateral.",
      "Curve position",
    ]);
  });

  it("deletes by swapping the final note and can reuse the freed index", async function () {
    const { legacy } = await loadFixture(fixture);
    for (const note of ["A", "B", "C", "D"]) await legacy.addNote(note);
    await expect(legacy.deleteNote(1)).to.emit(legacy, "NoteDeleted").withArgs(1);
    expect(await legacy.getNotes(0, 10)).to.deep.equal(["A", "D", "C"]);
    await legacy.updateNote(1, "Moved D");
    await legacy.deleteNote(2);
    await legacy.deleteNote(0);
    expect(await legacy.getNotes(0, 10)).to.deep.equal(["Moved D"]);
    await legacy.deleteNote(0);
    expect(await legacy.getNotesCount()).to.equal(0);
    expect(await legacy.getNotes(0, 10)).to.deep.equal([]);
    await expect(legacy.addNote("New position")).to.emit(legacy, "NoteAdded").withArgs(0, "New position");
    expect(await legacy.getNotes(0, 10)).to.deep.equal(["New position"]);
  });

  it("rejects empty text and invalid mutation indexes without changing notes", async function () {
    const { legacy } = await loadFixture(fixture);
    await expect(legacy.addNote("")).to.be.revertedWith("empty note");
    await expect(legacy.updateNote(0, "text")).to.be.revertedWith("invalid index");
    await expect(legacy.deleteNote(0)).to.be.revertedWith("invalid index");
    await legacy.addNote("Keep this note");
    await expect(legacy.updateNote(0, "")).to.be.revertedWith("empty note");
    for (const index of [1n, ethers.MaxUint256]) {
      await expect(legacy.updateNote(index, "text")).to.be.revertedWith("invalid index");
      await expect(legacy.deleteNote(index)).to.be.revertedWith("invalid index");
    }
    expect(await legacy.getNotesCount()).to.equal(1);
    expect(await legacy.getNotes(0, 10)).to.deep.equal(["Keep this note"]);
  });

  it("paginates exact, partial and empty pages without overflowing offsets or limits", async function () {
    const { legacy } = await loadFixture(fixture);
    const notes = Array.from({ length: 7 }, (_, i) => `Position ${i}`);
    for (const note of notes) await legacy.addNote(note);
    expect(await legacy.getNotes(0, 3)).to.deep.equal(notes.slice(0, 3));
    expect(await legacy.getNotes(3, 3)).to.deep.equal(notes.slice(3, 6));
    expect(await legacy.getNotes(6, 3)).to.deep.equal(notes.slice(6));
    expect(await legacy.getNotes(0, 0)).to.deep.equal([]);
    expect(await legacy.getNotes(7, 1)).to.deep.equal([]);
    expect(await legacy.getNotes(ethers.MaxUint256, 1)).to.deep.equal([]);
    expect(await legacy.getNotes(0, ethers.MaxUint256)).to.deep.equal(notes);
    expect(await legacy.getNotes(6, ethers.MaxUint256)).to.deep.equal([notes[6]]);
  });

  it("only allows the owner to manage notes before and after heir access", async function () {
    const { legacy, heir, other, accessTime } = await loadFixture(fixture);
    await legacy.addNote("Owner instructions");
    for (const unlocked of [false, true]) {
      if (unlocked) await time.increaseTo(accessTime);
      for (const signer of [heir, other]) {
        await expect(legacy.connect(signer).addNote("Fake position")).to.be.revertedWith(
          "Ownable: caller is not the owner"
        );
        await expect(legacy.connect(signer).updateNote(0, "Changed instructions")).to.be.revertedWith(
          "Ownable: caller is not the owner"
        );
        await expect(legacy.connect(signer).deleteNote(0)).to.be.revertedWith("Ownable: caller is not the owner");
        expect(await legacy.connect(signer).getNotes(0, 10)).to.deep.equal(["Owner instructions"]);
      }
    }
    await legacy.updateNote(0, "Updated by owner after unlock");
    expect(await legacy.connect(heir).getNotes(0, 10)).to.deep.equal(["Updated by owner after unlock"]);
  });

  it("does not allow an unlocked heir to bypass note permissions through execute", async function () {
    const { legacy, heir, accessTime } = await loadFixture(fixture);
    await legacy.addNote("Original instructions");
    await time.increaseTo(accessTime);
    for (const data of [
      legacy.interface.encodeFunctionData("addNote", ["Injected note"]),
      legacy.interface.encodeFunctionData("updateNote", [0, "Injected instructions"]),
      legacy.interface.encodeFunctionData("deleteNote", [0]),
    ]) {
      await expect(legacy.connect(heir).execute(legacy.target, 0, data)).to.be.revertedWith("execute failed");
    }
    expect(await legacy.getNotes(0, 10)).to.deep.equal(["Original instructions"]);
  });

  it("moves editing rights to the new owner and preserves notes when the heir changes", async function () {
    const { legacy, owner, heir, other, factory } = await loadFixture(fixture);
    await legacy.addNote("Initial instructions");
    await legacy.changeHeir(other.address);
    expect(await factory.getHeirWillsCount(heir.address)).to.equal(0);
    expect(await factory.getHeirWills(other.address, 0, 10)).to.deep.equal([legacy.target]);
    await legacy.transferOwnership(other.address);
    await expect(legacy.connect(owner).updateNote(0, "Old owner's update")).to.be.revertedWith(
      "Ownable: caller is not the owner"
    );
    await legacy.connect(other).updateNote(0, "New owner's instructions");
    await legacy.connect(other).addNote("Second position");
    await legacy.connect(other).deleteNote(1);
    expect(await legacy.getNotes(0, 10)).to.deep.equal(["New owner's instructions"]);
    expect(await legacy.factory()).to.equal(factory.target);
  });

  it("preserves public notes after ownership is renounced", async function () {
    const { legacy, owner, heir, accessTime } = await loadFixture(fixture);
    await legacy.addNote("Instructions remain readable");
    await legacy.renounceOwnership();
    await time.increaseTo(accessTime);
    for (const signer of [owner, heir]) {
      await expect(legacy.connect(signer).addNote("New note")).to.be.revertedWith("Ownable: caller is not the owner");
    }
    expect(await legacy.connect(heir).getNotes(0, 10)).to.deep.equal(["Instructions remain readable"]);
  });

  it("correctly replaces short and long UTF-8 text and clears deleted string storage", async function () {
    const { legacy } = await loadFixture(fixture);
    const long = "Position details 📝\n".repeat(40);
    for (const text of ["x", "a".repeat(31), "b".repeat(32), "c".repeat(33), long]) {
      await legacy.addNote(text);
    }
    await legacy.updateNote(0, long);
    await legacy.updateNote(4, "Short");
    expect(await legacy.getNotes(0, 1)).to.deep.equal([long]);
    expect(await legacy.getNotes(4, 1)).to.deep.equal(["Short"]);
    await legacy.deleteNote(0);
    expect(await legacy.getNotes(0, 1)).to.deep.equal(["Short"]);
    await legacy.addNote("Replacement");
    expect(await legacy.getNotes(4, 1)).to.deep.equal(["Replacement"]);
  });

  it("supports historical pagination and leaves asset balances and token discovery unchanged", async function () {
    const { legacy, heir } = await loadFixture(fixture);
    const amount = ethers.parseEther("0.1");
    await legacy.topUpLegacy(ethers.ZeroAddress, amount, { value: amount });
    for (const note of ["Aave", "Morpho", "Curve"]) await legacy.addNote(note);
    const blockTag = await ethers.provider.getBlockNumber();
    const first = [...(await legacy.connect(heir).getNotes(0, 1, { blockTag }))];
    await legacy.deleteNote(0);
    await legacy.updateNote(0, "Closed Curve position");
    expect([...first, ...(await legacy.getNotes(1, 10, { blockTag }))]).to.deep.equal(["Aave", "Morpho", "Curve"]);
    expect(await legacy.getNotesCount({ blockTag })).to.equal(3);
    expect(await legacy.getNotes(0, 10)).to.deep.equal(["Closed Curve position", "Morpho"]);
    expect(await ethers.provider.getBalance(legacy.target)).to.equal(amount);
    expect(await legacy.legacy(ethers.ZeroAddress)).to.equal(amount);
    expect(await legacy.getTokens(0, 10)).to.deep.equal([ethers.ZeroAddress]);
  });
});
