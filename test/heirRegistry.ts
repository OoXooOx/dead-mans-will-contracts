import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox/network-helpers";

describe("Factory heir registry", function () {
  async function fixture() {
    const [owner, oldHeir, newHeir, other] = await ethers.getSigners();
    const factory = await ethers.deployContract("DeadMansWillFactory");
    await factory.waitForDeployment();
    const accessTime = (await time.latest()) + 86400;
    await factory.createInheritance(oldHeir.address);
    await factory.createLegacy(oldHeir.address, accessTime);
    const [inheritanceAddress, legacyAddress] = await factory.getUserContracts(owner.address);
    const inheritance = await ethers.getContractAt("Inheritance", inheritanceAddress);
    const legacy = await ethers.getContractAt("Legacy", legacyAddress);
    return { owner, oldHeir, newHeir, other, factory, inheritance, legacy, accessTime };
  }

  it("registers both will types immediately, including empty and locked wills", async function () {
    const { factory, inheritance, legacy, oldHeir, newHeir, other } = await loadFixture(fixture);
    expect(await factory.getHeirWillsCount(oldHeir.address)).to.equal(2);
    expect(await factory.connect(other).getHeirWills(oldHeir.address, 0, 1000)).to.deep.equal([
      inheritance.target,
      legacy.target,
    ]);
    expect(await factory.getHeirWillsCount(newHeir.address)).to.equal(0);
    for (const will of [inheritance, legacy]) {
      expect(await will.factory()).to.equal(factory.target);
      expect(await factory.registeredHeir(will.target)).to.equal(oldHeir.address);
    }
  });

  for (const type of ["Inheritance", "Legacy"] as const) {
    it(`${type}: removes the old heir and registers the new heir in the same transaction`, async function () {
      const { factory, inheritance, legacy, oldHeir, newHeir, owner } = await loadFixture(fixture);
      const will = type === "Inheritance" ? inheritance : legacy;
      const unchanged = type === "Inheritance" ? legacy : inheritance;
      await expect(will.changeHeir(newHeir.address))
        .to.emit(factory, "HeirWillMoved")
        .withArgs(will.target, oldHeir.address, newHeir.address);
      expect(await will.heir()).to.equal(newHeir.address);
      expect(await factory.registeredHeir(will.target)).to.equal(newHeir.address);
      expect(await factory.getHeirWills(oldHeir.address, 0, 1000)).to.deep.equal([unchanged.target]);
      expect(await factory.getHeirWillsCount(oldHeir.address)).to.equal(1);
      expect(await factory.getHeirWills(newHeir.address, 0, 1000)).to.deep.equal([will.target]);
      expect(await factory.getHeirWillsCount(newHeir.address)).to.equal(1);
      expect(await factory.getUserContracts(owner.address)).to.deep.equal([inheritance.target, legacy.target]);
    });

    it(`${type}: rejects unauthorized or zero-heir changes without altering either list`, async function () {
      const { factory, inheritance, legacy, oldHeir, newHeir, other } = await loadFixture(fixture);
      const will = type === "Inheritance" ? inheritance : legacy;
      await expect(will.connect(other).changeHeir(newHeir.address)).to.be.revertedWith(
        "Ownable: caller is not the owner"
      );
      await expect(will.changeHeir(ethers.ZeroAddress)).to.be.revertedWith("zero heir");
      expect(await will.heir()).to.equal(oldHeir.address);
      expect(await factory.getHeirWills(oldHeir.address, 0, 1000)).to.deep.equal([inheritance.target, legacy.target]);
      expect(await factory.getHeirWills(newHeir.address, 0, 1000)).to.deep.equal([]);
    });

    it(`${type}: old heir loses asset access and new heir gains it after changing heir`, async function () {
      const { factory, inheritance, legacy, oldHeir, newHeir, accessTime } = await loadFixture(fixture);
      const amount = ethers.parseEther("0.1");
      if (type === "Inheritance") {
        await inheritance.createInheritance(ethers.ZeroAddress, accessTime, amount, { value: amount });
        await inheritance.changeHeir(newHeir.address);
        await time.increaseTo(accessTime);
        await expect(inheritance.connect(oldHeir).takeInheritance(0)).to.be.revertedWith("not heir");
        await expect(inheritance.connect(newHeir).takeInheritance(0)).to.changeEtherBalances(
          [inheritance, newHeir],
          [-amount, amount]
        );
      } else {
        await legacy.topUpLegacy(ethers.ZeroAddress, amount, { value: amount });
        await legacy.changeHeir(newHeir.address);
        await time.increaseTo(accessTime);
        await expect(legacy.connect(oldHeir).withdraw(ethers.ZeroAddress)).to.be.revertedWith("not allowed");
        await expect(legacy.connect(newHeir).withdraw(ethers.ZeroAddress)).to.changeEtherBalances(
          [legacy, newHeir],
          [-amount, amount]
        );
      }
      const will = type === "Inheritance" ? inheritance : legacy;
      expect(await factory.getHeirWills(oldHeir.address, 0, 1000)).not.to.include(will.target);
      expect(await factory.getHeirWills(newHeir.address, 0, 1000)).to.deep.equal([will.target]);
    });

    it(`${type}: rolls back the heir when registry synchronization fails`, async function () {
      const { owner, oldHeir, newHeir, accessTime } = await loadFixture(fixture);
      const registry = await ethers.deployContract("RejectingHeirRegistry");
      await registry.waitForDeployment();
      const address = ethers.getCreateAddress({ from: await registry.getAddress(), nonce: 1 });
      if (type === "Inheritance") {
        await registry.createInheritance(owner.address, oldHeir.address);
      } else {
        await registry.createLegacy(owner.address, oldHeir.address, accessTime);
      }
      const will = await ethers.getContractAt(type, address);
      await expect(will.changeHeir(newHeir.address)).to.be.revertedWithoutReason();
      expect(await will.heir()).to.equal(oldHeir.address);
    });
  }

  it("handles same-heir changes, repeated moves, and swap-and-pop index updates without duplicates", async function () {
    const { factory, inheritance, legacy, oldHeir, newHeir, other } = await loadFixture(fixture);
    await expect(inheritance.changeHeir(oldHeir.address)).to.be.revertedWith("same heir");
    await expect(legacy.changeHeir(oldHeir.address)).to.be.revertedWith("same heir");
    expect(await factory.getHeirWillsCount(oldHeir.address)).to.equal(2);
    // Move the first entry, then the entry swapped into its position.
    await inheritance.changeHeir(newHeir.address);
    await legacy.changeHeir(newHeir.address);
    expect(await factory.getHeirWillsCount(oldHeir.address)).to.equal(0);
    expect(await factory.getHeirWills(newHeir.address, 0, 1000)).to.deep.equal([inheritance.target, legacy.target]);
    await inheritance.changeHeir(other.address);
    await legacy.changeHeir(oldHeir.address);
    await inheritance.changeHeir(oldHeir.address);
    expect(await factory.getHeirWillsCount(newHeir.address)).to.equal(0);
    expect(await factory.getHeirWillsCount(other.address)).to.equal(0);
    expect(await factory.getHeirWills(oldHeir.address, 0, 1000)).to.deep.equal([legacy.target, inheritance.target]);
  });

  it("does not change the heir registry when ownership transfers or is renounced", async function () {
    const { factory, inheritance, legacy, oldHeir, newHeir, other } = await loadFixture(fixture);
    await inheritance.transferOwnership(other.address);
    await expect(inheritance.changeHeir(newHeir.address)).to.be.revertedWith("Ownable: caller is not the owner");
    await inheritance.connect(other).changeHeir(newHeir.address);
    await legacy.renounceOwnership();
    expect(await factory.getHeirWills(oldHeir.address, 0, 1000)).to.deep.equal([legacy.target]);
    expect(await factory.getHeirWills(newHeir.address, 0, 1000)).to.deep.equal([inheritance.target]);
  });

  it("rejects wallet callers and wills from another factory", async function () {
    const { factory, owner, oldHeir, accessTime } = await loadFixture(fixture);
    await expect(factory.syncHeir()).to.be.revertedWith("unknown will");
    const otherFactory = await ethers.deployContract("DeadMansWillFactory");
    await otherFactory.createLegacy(oldHeir.address, accessTime);
    const [otherAddress] = await otherFactory.getUserContracts(owner.address);
    const foreignWill = await ethers.getContractAt("Legacy", otherAddress);
    const callback = factory.interface.encodeFunctionData("syncHeir");
    await expect(foreignWill.execute(factory.target, 0, callback)).to.be.revertedWith("execute failed");
    expect(await factory.registeredHeir(foreignWill.target)).to.equal(ethers.ZeroAddress);
    expect(await factory.getHeirWillsCount(oldHeir.address)).to.equal(2);
  });

  it("handles page boundaries, empty lists and maximum offsets", async function () {
    const { factory, inheritance, legacy, oldHeir } = await loadFixture(fixture);
    expect(await factory.getHeirWills(oldHeir.address, 0, 1)).to.deep.equal([inheritance.target]);
    expect(await factory.getHeirWills(oldHeir.address, 1, 1000)).to.deep.equal([legacy.target]);
    expect(await factory.getHeirWills(oldHeir.address, 0, 0)).to.deep.equal([]);
    expect(await factory.getHeirWills(oldHeir.address, 2, 1)).to.deep.equal([]);
    expect(await factory.getHeirWills(oldHeir.address, ethers.MaxUint256, 1000)).to.deep.equal([]);
    expect(await factory.getHeirWills(ethers.ZeroAddress, 0, 1000)).to.deep.equal([]);
  });

  it("paginates over 1000 mixed wills and keeps pagination correct after removal", async function () {
    const { owner, factory, oldHeir, newHeir, accessTime } = await loadFixture(fixture);
    for (let i = 2; i < 1003; i++) {
      if (i % 2 === 0) await factory.createInheritance(oldHeir.address);
      else await factory.createLegacy(oldHeir.address, accessTime);
    }
    const expected = [...(await factory.getUserContracts(owner.address))];
    const page = [...(await factory.getHeirWills(oldHeir.address, 0, 1000))];
    const last = [...(await factory.getHeirWills(oldHeir.address, 1000, 1000))];
    expect(page).to.have.length(1000);
    expect(last).to.have.length(3);
    expect([...page, ...last]).to.deep.equal(expected);
    expect(await factory.getHeirWillsCount(oldHeir.address)).to.equal(1003);
    const removed = await ethers.getContractAt("Inheritance", expected[500]);
    await removed.changeHeir(newHeir.address);
    expected[500] = expected.pop()!;
    expect([
      ...(await factory.getHeirWills(oldHeir.address, 0, 1000)),
      ...(await factory.getHeirWills(oldHeir.address, 1000, 1000)),
    ]).to.deep.equal(expected);
    expect(await factory.getHeirWillsCount(oldHeir.address)).to.equal(1002);
    expect(await factory.getHeirWills(newHeir.address, 0, 1000)).to.deep.equal([removed.target]);
  });

  it("combines different creators' wills for one heir without mixing up creator lists", async function () {
    const { factory, owner, oldHeir, newHeir, other, inheritance, legacy, accessTime } = await loadFixture(fixture);
    await factory.setWhitelist(other.address, true);
    await factory.connect(other).createInheritance(oldHeir.address);
    await factory.connect(other).createLegacy(oldHeir.address, accessTime);
    const otherWills = [...(await factory.getUserContracts(other.address))];
    expect([...(await factory.getHeirWills(oldHeir.address, 0, 10))]).to.have.members([
      inheritance.target,
      legacy.target,
      ...otherWills,
    ]);
    const otherInheritance = await ethers.getContractAt("Inheritance", otherWills[0]);
    await otherInheritance.connect(other).changeHeir(newHeir.address);
    await legacy.changeHeir(newHeir.address);
    expect([...(await factory.getHeirWills(oldHeir.address, 0, 10))]).to.have.members([
      inheritance.target,
      otherWills[1],
    ]);
    expect([...(await factory.getHeirWills(newHeir.address, 0, 10))]).to.have.members([otherWills[0], legacy.target]);
    expect(await factory.getUserContracts(owner.address)).to.deep.equal([inheritance.target, legacy.target]);
    expect(await factory.getUserContracts(other.address)).to.deep.equal(otherWills);
    expect(await factory.getUserContractsCount(owner.address)).to.equal(2);
    expect(await factory.getUserContractsCount(other.address)).to.equal(2);
  });

  it("repeated callbacks from a registered Legacy cannot duplicate or lose either will", async function () {
    const { factory, legacy, inheritance, oldHeir, newHeir, accessTime } = await loadFixture(fixture);
    const callback = factory.interface.encodeFunctionData("syncHeir");
    for (let i = 0; i < 5; i++) await legacy.execute(factory.target, 0, callback);
    expect(await factory.getHeirWillsCount(oldHeir.address)).to.equal(2);
    expect([...(await factory.getHeirWills(oldHeir.address, 0, 10))]).to.have.members([
      inheritance.target,
      legacy.target,
    ]);
    await legacy.changeHeir(newHeir.address);
    await time.increaseTo(accessTime);
    for (let i = 0; i < 5; i++) await legacy.connect(newHeir).execute(factory.target, 0, callback);
    expect(await factory.getHeirWillsCount(oldHeir.address)).to.equal(1);
    expect(await factory.getHeirWills(oldHeir.address, 0, 10)).to.deep.equal([inheritance.target]);
    expect(await factory.getHeirWillsCount(newHeir.address)).to.equal(1);
    expect(await factory.getHeirWills(newHeir.address, 0, 10)).to.deep.equal([legacy.target]);
    expect(await factory.registeredHeir(legacy.target)).to.equal(newHeir.address);
    await legacy.changeHeir(oldHeir.address);
    expect(await factory.getHeirWillsCount(newHeir.address)).to.equal(0);
    expect([...(await factory.getHeirWills(oldHeir.address, 0, 10))]).to.have.members([
      inheritance.target,
      legacy.target,
    ]);
  });

  it("keeps two factories' registries isolated while both will types change heirs", async function () {
    const { factory, owner, oldHeir, newHeir, inheritance, legacy, accessTime } = await loadFixture(fixture);
    const secondFactory = await ethers.deployContract("DeadMansWillFactory");
    await secondFactory.createInheritance(oldHeir.address);
    await secondFactory.createLegacy(oldHeir.address, accessTime);
    const addresses = [...(await secondFactory.getUserContracts(owner.address))];
    const secondInheritance = await ethers.getContractAt("Inheritance", addresses[0]);
    const secondLegacy = await ethers.getContractAt("Legacy", addresses[1]);
    await secondInheritance.changeHeir(newHeir.address);
    await secondLegacy.changeHeir(newHeir.address);
    expect(await secondFactory.getHeirWillsCount(oldHeir.address)).to.equal(0);
    expect([...(await secondFactory.getHeirWills(newHeir.address, 0, 10))]).to.have.members(addresses);
    expect([...(await factory.getHeirWills(oldHeir.address, 0, 10))]).to.have.members([
      inheritance.target,
      legacy.target,
    ]);
    expect(await factory.getHeirWillsCount(newHeir.address)).to.equal(0);
    await inheritance.changeHeir(newHeir.address);
    await legacy.changeHeir(newHeir.address);
    for (const address of addresses) expect(await factory.registeredHeir(address)).to.equal(ethers.ZeroAddress);
    for (const address of [inheritance.target, legacy.target])
      expect(await secondFactory.registeredHeir(address)).to.equal(ethers.ZeroAddress);
    expect([...(await factory.getHeirWills(newHeir.address, 0, 10))]).to.have.members([
      inheritance.target,
      legacy.target,
    ]);
    expect([...(await secondFactory.getHeirWills(newHeir.address, 0, 10))]).to.have.members(addresses);
  });

  it("failed creation leaves heir membership, creator history and paid credits unchanged", async function () {
    const { factory, oldHeir, other } = await loadFixture(fixture);
    await factory.setFeeToken(ethers.ZeroAddress);
    await factory.setCreationFee(1n);
    const existing = [...(await factory.getHeirWills(oldHeir.address, 0, 10))];
    await expect(factory.connect(other).createInheritance(ethers.ZeroAddress, { value: 1n })).to.be.revertedWith(
      "zero heir"
    );
    await expect(
      factory.connect(other).createLegacy(oldHeir.address, await time.latest(), { value: 1n })
    ).to.be.revertedWith("heirAccessTime time in past");
    expect(await factory.paidContractLimit(other.address)).to.equal(0);
    expect(await factory.getUserContractsCount(other.address)).to.equal(0);
    expect(await factory.getUserContracts(other.address)).to.deep.equal([]);
    expect(await factory.getHeirWills(ethers.ZeroAddress, 0, 10)).to.deep.equal([]);
    expect(await factory.getHeirWills(oldHeir.address, 0, 10)).to.deep.equal(existing);
  });

  it("matches an independent membership model through repeated mixed-will moves and pagination", async function () {
    const { factory, owner, oldHeir, newHeir, other, accessTime } = await loadFixture(fixture);
    const heirs = [oldHeir.address, newHeir.address, other.address, owner.address];
    const model = new Map<string, string>();
    const kinds: ("Inheritance" | "Legacy")[] = ["Inheritance", "Legacy"];
    const initial = [...(await factory.getUserContracts(owner.address))];
    for (const address of initial) model.set(address, oldHeir.address);
    for (let i = 2; i < 14; i++) {
      const heir = heirs[i % heirs.length];
      if (i % 2 === 0) await factory.createInheritance(heir);
      else await factory.createLegacy(heir, accessTime);
      const addresses = await factory.getUserContracts(owner.address);
      model.set(addresses[addresses.length - 1], heir);
    }
    const addresses = [...model.keys()];
    const wills = await Promise.all(addresses.map((address, i) => ethers.getContractAt(kinds[i % 2], address)));
    let seed = 314159;
    for (let step = 0; step < 48; step++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const index = seed % wills.length;
      const previous = model.get(addresses[index])!;
      const next = heirs[(heirs.indexOf(previous) + 1 + (step % (heirs.length - 1))) % heirs.length];
      await wills[index].changeHeir(next);
      model.set(addresses[index], next);
      const allSeen: string[] = [];
      for (const heir of heirs) {
        const expected = addresses.filter((address) => model.get(address) === heir);
        const count = Number(await factory.getHeirWillsCount(heir));
        expect(count).to.equal(expected.length);
        const pageSize = 1 + (step % 4);
        const collected: string[] = [];
        for (let offset = 0; offset < count; offset += pageSize) {
          collected.push(...(await factory.getHeirWills(heir, offset, pageSize)));
        }
        expect(new Set(collected).size).to.equal(count);
        expect(collected).to.have.members(expected);
        expect(await factory.getHeirWills(heir, count, pageSize)).to.deep.equal([]);
        allSeen.push(...collected);
      }
      expect(allSeen).to.have.members(addresses);
      expect(new Set(allSeen).size).to.equal(addresses.length);
      expect(await factory.registeredHeir(addresses[index])).to.equal(next);
      expect(await wills[index].heir()).to.equal(next);
    }
    expect(await factory.getUserContracts(owner.address)).to.deep.equal(addresses);
  });

  it("supports consistent historical pagination while current membership changes", async function () {
    const { factory, owner, oldHeir, newHeir, inheritance, legacy } = await loadFixture(fixture);
    await factory.createInheritance(oldHeir.address);
    const expected = [...(await factory.getUserContracts(owner.address))];
    const blockTag = await ethers.provider.getBlockNumber();
    const firstPage = [...(await factory.getHeirWills(oldHeir.address, 0, 1, { blockTag }))];
    await inheritance.changeHeir(newHeir.address);
    await legacy.changeHeir(newHeir.address);
    expect(await factory.getHeirWillsCount(oldHeir.address)).to.equal(1);
    expect(await factory.getHeirWillsCount(oldHeir.address, { blockTag })).to.equal(3);
    const rest = [...(await factory.getHeirWills(oldHeir.address, 1, 10, { blockTag }))];
    expect([...firstPage, ...rest]).to.deep.equal(expected);
    expect(await factory.getHeirWills(newHeir.address, 0, 10, { blockTag })).to.deep.equal([]);
    expect([...(await factory.getHeirWills(newHeir.address, 0, 10))]).to.have.members([
      inheritance.target,
      legacy.target,
    ]);
  });
});
