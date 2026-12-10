import { expect } from "chai";
import { ethers, network } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox/network-helpers";

describe("Legacy token discovery", function () {
  async function fixture() {
    // Normalize only this disposable Hardhat fixture before deploying test contracts.
    await network.provider.send("hardhat_setNextBlockBaseFeePerGas", ["0x0"]);
    const [owner, heir, other] = await ethers.getSigners();
    const factory = await ethers.deployContract("DeadMansWillFactory");
    await factory.waitForDeployment();
    await factory.createLegacy(heir.address, (await time.latest()) + 86400);
    const [legacyAddress] = await factory.getUserContracts(owner.address);
    const legacy = await ethers.getContractAt("Legacy", legacyAddress);
    const Token = await ethers.getContractFactory("MockERC20");
    const first = await Token.deploy();
    const second = await Token.deploy();
    await first.waitForDeployment();
    await second.waitForDeployment();
    const amount = ethers.parseEther("10");
    await first.approve(legacy.target, amount * 10n);
    await second.approve(legacy.target, amount * 10n);
    return { owner, heir, other, legacy, first, second, amount, Token };
  }

  it("starts empty and exposes read-only pagination to any caller", async function () {
    const { legacy, other } = await loadFixture(fixture);
    expect(await legacy.getTokensCount()).to.equal(0);
    expect(await legacy.connect(other).getTokens(0, 100)).to.deep.equal([]);
    expect(await legacy.getTokens(ethers.MaxUint256, 1)).to.deep.equal([]);
  });

  it("registers repeated ERC20 and native top-ups once in first-deposit order", async function () {
    const { legacy, first, second, amount } = await loadFixture(fixture);
    await legacy.topUpLegacy(first.target, amount);
    await legacy.topUpLegacy(ethers.ZeroAddress, amount, { value: amount });
    await legacy.topUpLegacy(second.target, amount);
    await legacy.topUpLegacy(first.target, amount);
    await legacy.topUpLegacy(ethers.ZeroAddress, amount, { value: amount });
    expect(await legacy.getTokensCount()).to.equal(3);
    expect(await legacy.getTokens(0, 100)).to.deep.equal([first.target, ethers.ZeroAddress, second.target]);
    expect(await legacy.legacy(first.target)).to.equal(amount * 2n);
    expect(await legacy.legacy(ethers.ZeroAddress)).to.equal(amount * 2n);
  });

  it("returns exact pages, truncated final pages, and empty pages without offset overflow", async function () {
    const { legacy, first, second, amount } = await loadFixture(fixture);
    await legacy.topUpLegacy(first.target, amount);
    await legacy.topUpLegacy(second.target, amount);
    await legacy.topUpLegacy(ethers.ZeroAddress, amount, { value: amount });
    expect(await legacy.getTokens(0, 2)).to.deep.equal([first.target, second.target]);
    expect(await legacy.getTokens(2, 2)).to.deep.equal([ethers.ZeroAddress]);
    expect(await legacy.getTokens(1, 100)).to.deep.equal([second.target, ethers.ZeroAddress]);
    expect(await legacy.getTokens(0, 0)).to.deep.equal([]);
    expect(await legacy.getTokens(3, 1)).to.deep.equal([]);
    expect(await legacy.getTokens(4, 100)).to.deep.equal([]);
    expect(await legacy.getTokens(ethers.MaxUint256, 100)).to.deep.equal([]);
    expect(await legacy.getTokens(0, ethers.MaxUint256)).to.deep.equal([first.target, second.target, ethers.ZeroAddress]);
  });

  it("paginates more than 1000 unique tokens without omissions or duplicates", async function () {
    const { legacy, Token, amount } = await loadFixture(fixture);
    const expected: string[] = [];
    for (let index = 0; index < 1003; index++) {
      const token = await Token.deploy();
      await token.waitForDeployment();
      await token.approve(legacy.target, amount);
      await legacy.topUpLegacy(token.target, amount);
      expected.push(await token.getAddress());
    }
    expect(await legacy.getTokensCount()).to.equal(1003);
    expect(await legacy.getTokens(0, 1003)).to.deep.equal(expected);
    const firstPage = await legacy.getTokens(0, 1000);
    const lastPage = await legacy.getTokens(1000, 1000);
    expect(firstPage).to.have.length(1000);
    expect(lastPage).to.have.length(3);
    expect([...firstPage, ...lastPage]).to.deep.equal(expected);
    expect(new Set([...firstPage, ...lastPage]).size).to.equal(1003);
  });

  it("does not register rejected deposits or unapproved token transfers", async function () {
    const { legacy, first, amount, heir, Token } = await loadFixture(fixture);
    const unapproved = await Token.deploy();
    await unapproved.waitForDeployment();
    await expect(legacy.topUpLegacy(unapproved.target, amount)).to.be.reverted;
    await expect(legacy.topUpLegacy(first.target, 0)).to.be.revertedWith("zero amount");
    await expect(legacy.topUpLegacy(ethers.ZeroAddress, amount, { value: amount - 1n })).to.be.revertedWith(
      "invalid native amount"
    );
    await expect(legacy.topUpLegacy(first.target, amount, { value: 1 })).to.be.revertedWith("native not allowed");
    await expect(legacy.connect(heir).topUpLegacy(first.target, amount)).to.be.revertedWith(
      "Ownable: caller is not the owner"
    );
    expect(await legacy.getTokensCount()).to.equal(0);
    expect(await legacy.getTokens(0, 100)).to.deep.equal([]);
  });

  it("retains stable entries after full withdrawals and does not duplicate redeposits", async function () {
    const { legacy, first, amount } = await loadFixture(fixture);
    await legacy.topUpLegacy(first.target, amount);
    await legacy.topUpLegacy(ethers.ZeroAddress, amount, { value: amount });
    await legacy.withdraw(first.target);
    await legacy.withdraw(ethers.ZeroAddress);
    expect(await first.balanceOf(legacy.target)).to.equal(0);
    expect(await ethers.provider.getBalance(legacy.target)).to.equal(0);
    expect(await legacy.legacy(first.target)).to.equal(0);
    expect(await legacy.getTokens(0, 100)).to.deep.equal([first.target, ethers.ZeroAddress]);
    await legacy.topUpLegacy(first.target, amount);
    await legacy.topUpLegacy(ethers.ZeroAddress, amount, { value: amount });
    expect(await legacy.getTokensCount()).to.equal(2);
    expect(await legacy.getTokens(0, 100)).to.deep.equal([first.target, ethers.ZeroAddress]);
  });

  it("keeps the discovery list when execute changes actual balances", async function () {
    const { legacy, first, amount, other } = await loadFixture(fixture);
    await legacy.topUpLegacy(first.target, amount);
    const data = first.interface.encodeFunctionData("transfer", [other.address, amount]);
    await legacy.execute(first.target, 0, data);
    expect(await first.balanceOf(legacy.target)).to.equal(0);
    expect(await legacy.legacy(first.target)).to.equal(amount);
    expect(await legacy.getTokens(0, 100)).to.deep.equal([first.target]);
  });

  it("does not claim to discover direct transfers, but includes their balance after a later top-up", async function () {
    const { legacy, first, amount, owner } = await loadFixture(fixture);
    await first.transfer(legacy.target, amount);
    await owner.sendTransaction({ to: legacy.target, value: amount });
    expect(await legacy.getTokensCount()).to.equal(0);
    await legacy.topUpLegacy(first.target, amount);
    expect(await legacy.getTokens(0, 100)).to.deep.equal([first.target]);
    expect(await first.balanceOf(legacy.target)).to.equal(amount * 2n);
    expect(await legacy.legacy(first.target)).to.equal(amount);
  });

  it("makes the getters available on new factory-created Legacy contracts", async function () {
    const { owner, heir, other, amount } = await loadFixture(fixture);
    const Factory = await ethers.getContractFactory("DeadMansWillFactory");
    const factory = await Factory.deploy();
    await factory.waitForDeployment();
    const accessTime = (await time.latest()) + 86400;
    await factory.createLegacy(heir.address, accessTime);
    const [address] = await factory.getUserContracts(owner.address);
    const legacy = await ethers.getContractAt("Legacy", address);
    await legacy.topUpLegacy(ethers.ZeroAddress, amount, { value: amount });
    expect(await legacy.connect(other).getTokensCount()).to.equal(1);
    expect(await legacy.connect(heir).getTokens(0, 100)).to.deep.equal([ethers.ZeroAddress]);
    await time.increaseTo(accessTime);
    await legacy.connect(heir).withdraw(ethers.ZeroAddress);
    expect(await ethers.provider.getBalance(address)).to.equal(0);
    expect(await legacy.getTokens(0, 100)).to.deep.equal([ethers.ZeroAddress]);
  });
});
