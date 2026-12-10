import { expect } from "chai";
import { ethers, network } from "hardhat";
import { Addressable, Signer } from "ethers";
import { impersonateAccount, time } from "@nomicfoundation/hardhat-toolbox/network-helpers";

type SignerWithAddress = Signer & { address: string };

//$env:FORK_BLOCK_NUMBER=23314876; npx hardhat test test/deadMansWillFork.ts
describe("DeadMansWill ethereum fork", function () {
  let owner: SignerWithAddress;
  let alice: SignerWithAddress;
  let bob: SignerWithAddress;
  let heir: SignerWithAddress;
  let factory: any;
  let usdt: any;
  let usdc: any;

  const USDT_ADDRESS = "0xdAC17F958D2ee523a2206206994597C13D831ec7";
  const USDT_WHALE = "0xF977814e90dA44bFA03b6295A0616a897441aceC";
  const USDC_ADDRESS = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
  const USDC_WHALE = "0x28C6c06298d514Db089934071355E5743bf21d60";
  const CREATION_FEE = 100n * 10n ** 6n;
  const CONTRACTS_PER_PAYMENT = 10n;
  const NATIVE_CURRENCY = ethers.ZeroAddress;

  async function setNativeBalance(address: string, amount: bigint) {
    await network.provider.send("hardhat_setBalance", [address, ethers.toBeHex(amount)]);
  }

  async function deployFactory() {
    const DeadMansWillFactory = await ethers.getContractFactory("DeadMansWillFactory");
    factory = await DeadMansWillFactory.deploy();
    await factory.waitForDeployment();
  }

  async function deployLocalFactory() {
    const DeadMansWillFactory = await ethers.getContractFactory("DeadMansWillFactory");
    const localFactory = await DeadMansWillFactory.deploy();
    await localFactory.waitForDeployment();
    return localFactory;
  }

  async function deployInheritance(ownerAddress: string, heirAddress: string) {
    const localFactory = await deployLocalFactory();
    await localFactory.setWhitelist(ownerAddress, true);
    await localFactory.connect(await ethers.getSigner(ownerAddress)).createInheritance(heirAddress);
    const [address] = await localFactory.getUserContracts(ownerAddress);
    return ethers.getContractAt("Inheritance", address);
  }

  async function deployLegacy(ownerAddress: string, heirAddress: string, heirAccessTime: bigint) {
    const localFactory = await deployLocalFactory();
    await localFactory.setWhitelist(ownerAddress, true);
    await localFactory.connect(await ethers.getSigner(ownerAddress)).createLegacy(heirAddress, heirAccessTime);
    const [address] = await localFactory.getUserContracts(ownerAddress);
    return ethers.getContractAt("Legacy", address);
  }

  async function fundUsdt(target: string | Addressable, amount: bigint) {
    await setNativeBalance(USDT_WHALE, ethers.parseEther("10"));
    await impersonateAccount(USDT_WHALE);
    const whale = await ethers.getSigner(USDT_WHALE);
    await usdt.connect(whale).transfer(target, amount);
  }

  async function fundUsdc(target: string | Addressable, amount: bigint) {
    await setNativeBalance(USDC_WHALE, ethers.parseEther("10"));
    await impersonateAccount(USDC_WHALE);
    const whale = await ethers.getSigner(USDC_WHALE);
    await usdc.connect(whale).transfer(target, amount);
  }

  async function maxApprove(signer: SignerWithAddress, spenderAddress: string, erc20tokens: string[]) {
    for (const token of erc20tokens) {
      const erc20 = (await ethers.getContractAt("IERC20", token)) as any;
      await erc20.connect(signer).approve(spenderAddress, ethers.MaxUint256);
    }
  }

  async function findBalanceStorageSlot(tokenAddress: string, holder: string, expectedBalance: bigint) {
    for (let slot = 0; slot < 50; slot++) {
      const storageKey = ethers.keccak256(
        ethers.AbiCoder.defaultAbiCoder().encode(["address", "uint256"], [holder, slot])
      );
      const storageValue = await ethers.provider.getStorage(tokenAddress, storageKey);
      if (BigInt(storageValue) === expectedBalance) {
        return storageKey;
      }
    }

    throw new Error("balance storage slot not found");
  }

  async function setTokenBalance(tokenAddress: string, holder: string, balance: bigint) {
    const erc20 = (await ethers.getContractAt("IERC20", tokenAddress)) as any;
    const storageKey = await findBalanceStorageSlot(tokenAddress, holder, await erc20.balanceOf(holder));
    await network.provider.send("hardhat_setStorageAt", [
      tokenAddress,
      storageKey,
      ethers.zeroPadValue(ethers.toBeHex(balance), 32),
    ]);
  }

  async function createInheritanceThroughFactory(creator: SignerWithAddress, heirAddress: string) {
    const localFactory = await deployLocalFactory();
    await maxApprove(creator, localFactory.target.toString(), [USDT_ADDRESS]);
    await localFactory.connect(creator).createInheritance(heirAddress);
    const userContracts = await localFactory.getUserContracts(creator.address);
    const inheritance = await ethers.getContractAt("Inheritance", userContracts[userContracts.length - 1]);
    return { localFactory, inheritance };
  }

  async function createLegacyThroughFactory(creator: SignerWithAddress, heirAddress: string, heirAccessTime?: bigint) {
    const accessTime = heirAccessTime ?? BigInt(await time.latest()) + 60n;
    const localFactory = await deployLocalFactory();
    await maxApprove(creator, localFactory.target.toString(), [USDT_ADDRESS]);
    await localFactory.connect(creator).createLegacy(heirAddress, accessTime);
    const userContracts = await localFactory.getUserContracts(creator.address);
    const legacy = await ethers.getContractAt("Legacy", userContracts[userContracts.length - 1]);
    return { localFactory, legacy, heirAccessTime: accessTime };
  }

  before(async function () {
    [owner, alice, bob, heir] = await ethers.getSigners();
    usdt = await ethers.getContractAt("IERC20", USDT_ADDRESS);
    usdc = await ethers.getContractAt("IERC20", USDC_ADDRESS);
    await deployFactory();
    await fundUsdt(alice.address, 100_000n * 10n ** 6n);
    await fundUsdc(alice.address, 1_000n * 10n ** 6n);
    await setTokenBalance(USDC_ADDRESS, alice.address, 100_000n * 10n ** 6n);
    await maxApprove(alice, factory.target.toString(), [USDT_ADDRESS]);
  });

  describe("Factory fees and creation", function () {
    it("should set default ethereum USDT fee settings", async function () {
      expect(await factory.feeToken()).to.equal(USDT_ADDRESS);
      expect(await factory.creationFee()).to.equal(CREATION_FEE);
      expect(await factory.contractsPerPayment()).to.equal(CONTRACTS_PER_PAYMENT);
      expect(await factory.whitelist(owner.address)).to.equal(true);
    });

    it("should create inheritance and charge first 100 USDT payment for 10 slots", async function () {
      const ownerBalanceBefore = await usdt.balanceOf(owner.address);

      await expect(factory.connect(alice).createInheritance(heir.address))
        .to.emit(factory, "ContractLimitIncreased")
        .withArgs(alice.address, CONTRACTS_PER_PAYMENT)
        .and.to.emit(factory, "InheritanceCreated");

      expect(await usdt.balanceOf(owner.address)).to.equal(ownerBalanceBefore + CREATION_FEE);
      expect(await factory.paidContractLimit(alice.address)).to.equal(CONTRACTS_PER_PAYMENT);
      expect(await factory.getUserContractsCount(alice.address)).to.equal(1);

      const userContracts = await factory.getUserContracts(alice.address);
      const inheritance = await ethers.getContractAt("Inheritance", userContracts[0]);
      expect(await inheritance.owner()).to.equal(alice.address);
      expect(await inheritance.heir()).to.equal(heir.address);
    });

    it("should create remaining contracts in paid limit without extra fee", async function () {
      const ownerBalanceBefore = await usdt.balanceOf(owner.address);

      for (let i = 1; i < Number(CONTRACTS_PER_PAYMENT); i++) {
        await factory.connect(alice).createInheritance(heir.address);
      }

      expect(await factory.getUserContractsCount(alice.address)).to.equal(CONTRACTS_PER_PAYMENT);
      expect(await usdt.balanceOf(owner.address)).to.equal(ownerBalanceBefore);
    });

    it("should charge one more payment for contract 11", async function () {
      const ownerBalanceBefore = await usdt.balanceOf(owner.address);
      const heirAccessTime = BigInt(await time.latest()) + 7n * 24n * 60n * 60n;

      await expect(factory.connect(alice).createLegacy(heir.address, heirAccessTime))
        .to.emit(factory, "ContractLimitIncreased")
        .withArgs(alice.address, CONTRACTS_PER_PAYMENT * 2n)
        .and.to.emit(factory, "LegacyCreated");

      expect(await usdt.balanceOf(owner.address)).to.equal(ownerBalanceBefore + CREATION_FEE);
      expect(await factory.paidContractLimit(alice.address)).to.equal(CONTRACTS_PER_PAYMENT * 2n);
      expect(await factory.getUserContractsCount(alice.address)).to.equal(CONTRACTS_PER_PAYMENT + 1n);
    });

    it("should not charge whitelisted users", async function () {
      await expect(factory.connect(owner).createInheritance(heir.address)).to.emit(factory, "InheritanceCreated");

      expect(await factory.paidContractLimit(owner.address)).to.equal(0);
      expect(await factory.getUserContractsCount(owner.address)).to.equal(1);

      await expect(factory.connect(owner).createInheritance(heir.address, { value: 1n })).to.be.revertedWith(
        "native not allowed"
      );
    });

    it("should support native fee mode", async function () {
      await factory.connect(owner).setFeeToken(NATIVE_CURRENCY);
      await factory.connect(owner).setCreationFee(ethers.parseEther("0.01"));

      const ownerBalanceBefore = await ethers.provider.getBalance(owner.address);
      const tx = await factory.connect(bob).createInheritance(heir.address, {
        value: ethers.parseEther("0.01"),
      });
      const receipt = await tx.wait();
      const gasCost = receipt ? BigInt(receipt.gasUsed.toString()) * BigInt(receipt.gasPrice.toString()) : 0n;
      const ownerBalanceAfter = await ethers.provider.getBalance(owner.address);

      expect(ownerBalanceAfter + gasCost).to.be.gte(ownerBalanceBefore + ethers.parseEther("0.01"));
      expect(await factory.paidContractLimit(bob.address)).to.equal(CONTRACTS_PER_PAYMENT);
    });

    it("should update factory settings and reject invalid settings", async function () {
      await expect(factory.connect(alice).setFeeToken(NATIVE_CURRENCY)).to.be.revertedWith(
        "Ownable: caller is not the owner"
      );
      await expect(factory.connect(alice).setCreationFee(1)).to.be.revertedWith("Ownable: caller is not the owner");
      await expect(factory.connect(alice).setContractsPerPayment(1)).to.be.revertedWith(
        "Ownable: caller is not the owner"
      );
      await expect(factory.connect(alice).setWhitelist(alice.address, true)).to.be.revertedWith(
        "Ownable: caller is not the owner"
      );
      await expect(factory.connect(owner).setContractsPerPayment(0)).to.be.revertedWith("zero contracts");

      await expect(factory.connect(owner).setContractsPerPayment(5))
        .to.emit(factory, "ContractsPerPaymentChanged")
        .withArgs(CONTRACTS_PER_PAYMENT, 5);
      expect(await factory.contractsPerPayment()).to.equal(5);

      await expect(factory.connect(owner).setWhitelist(alice.address, true))
        .to.emit(factory, "WhitelistChanged")
        .withArgs(alice.address, true);
      expect(await factory.whitelist(alice.address)).to.equal(true);

      await expect(factory.connect(owner).setWhitelist(alice.address, false))
        .to.emit(factory, "WhitelistChanged")
        .withArgs(alice.address, false);
      expect(await factory.whitelist(alice.address)).to.equal(false);
    });

    it("should reject native value when ERC20 fee is active or no fee is due", async function () {
      const DeadMansWillFactory = await ethers.getContractFactory("DeadMansWillFactory");
      const localFactory = await DeadMansWillFactory.deploy();
      await localFactory.waitForDeployment();
      await fundUsdt(bob.address, 200n * 10n ** 6n);
      await maxApprove(bob, localFactory.target.toString(), [USDT_ADDRESS]);

      await expect(localFactory.connect(bob).createInheritance(heir.address, { value: 1n })).to.be.revertedWith(
        "native not allowed"
      );

      await localFactory.connect(bob).createInheritance(heir.address);
      await expect(localFactory.connect(bob).createInheritance(heir.address, { value: 1n })).to.be.revertedWith(
        "native not allowed"
      );
    });

    it("should reject invalid native fee amount", async function () {
      const DeadMansWillFactory = await ethers.getContractFactory("DeadMansWillFactory");
      const localFactory = await DeadMansWillFactory.deploy();
      await localFactory.waitForDeployment();
      await localFactory.connect(owner).setFeeToken(NATIVE_CURRENCY);
      await localFactory.connect(owner).setCreationFee(ethers.parseEther("0.01"));

      await expect(
        localFactory.connect(bob).createInheritance(heir.address, { value: ethers.parseEther("0.02") })
      ).to.be.revertedWith("invalid native fee");
    });

    it("should revert if native fee transfer to owner fails", async function () {
      const DeadMansWillFactory = await ethers.getContractFactory("DeadMansWillFactory");
      const localFactory = await DeadMansWillFactory.deploy();
      await localFactory.waitForDeployment();
      await localFactory.connect(owner).setFeeToken(NATIVE_CURRENCY);
      await localFactory.connect(owner).setCreationFee(1);
      await localFactory.connect(owner).transferOwnership(USDT_ADDRESS);

      await expect(localFactory.connect(bob).createInheritance(heir.address, { value: 1n })).to.be.revertedWith(
        "native fee transfer failed"
      );
    });
  });

  describe("Inheritance contract", function () {
    it("should reject invalid constructor and heir changes", async function () {
      const Inheritance = await ethers.getContractFactory("Inheritance");
      await expect(Inheritance.deploy(NATIVE_CURRENCY, heir.address)).to.be.revertedWith("zero owner");
      await expect(Inheritance.deploy(alice.address, NATIVE_CURRENCY)).to.be.revertedWith("zero heir");

      const inheritance = await deployInheritance(alice.address, heir.address);
      await expect(inheritance.connect(alice).changeHeir(NATIVE_CURRENCY)).to.be.revertedWith("zero heir");
      await expect(inheritance.connect(bob).changeHeir(bob.address)).to.be.revertedWith(
        "Ownable: caller is not the owner"
      );
      await expect(inheritance.connect(alice).changeHeir(bob.address))
        .to.emit(inheritance, "HeirChanged")
        .withArgs(heir.address, bob.address);
      expect(await inheritance.heir()).to.equal(bob.address);
    });

    it("should create, read, and claim native inheritance", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const amount = ethers.parseEther("1");
      const claimTime = BigInt(await time.latest()) + 60n;

      await expect(
        inheritance.connect(bob).createInheritance(NATIVE_CURRENCY, claimTime, amount, { value: amount })
      ).to.be.revertedWith("Ownable: caller is not the owner");
      await expect(
        inheritance.connect(alice).createInheritance(NATIVE_CURRENCY, claimTime, amount, { value: amount - 1n })
      ).to.be.revertedWith("invalid native amount");

      await expect(inheritance.connect(alice).createInheritance(NATIVE_CURRENCY, claimTime, amount, { value: amount }))
        .to.emit(inheritance, "InheritanceCreated")
        .withArgs(NATIVE_CURRENCY, claimTime, amount);

      const assets = await inheritance.getInheritance();
      expect(assets.length).to.equal(1);
      expect(assets[0].addr).to.equal(NATIVE_CURRENCY);
      expect(assets[0].amount).to.equal(amount);

      await expect(inheritance.connect(bob).takeInheritance(0)).to.be.revertedWith("not heir");
      await expect(inheritance.connect(heir).takeInheritance(1)).to.be.revertedWith("invalid index");
      await expect(inheritance.connect(heir).takeInheritance(0)).to.be.revertedWith("too early");

      await time.increaseTo(claimTime);
      await expect(inheritance.connect(heir).takeInheritance(0))
        .to.emit(inheritance, "InheritanceTaken")
        .withArgs(NATIVE_CURRENCY, heir.address, amount);

      expect((await inheritance.getInheritance()).length).to.equal(0);
    });

    it("should create and delete ERC20 inheritance", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const amount = 25n * 10n ** 6n;
      const claimTime = BigInt(await time.latest()) + 60n;
      await usdt.connect(alice).approve(inheritance.target, ethers.MaxUint256);

      await expect(
        inheritance.connect(alice).createInheritance(USDT_ADDRESS, claimTime, amount, { value: 1n })
      ).to.be.revertedWith("native not allowed");

      await expect(inheritance.connect(alice).createInheritance(USDT_ADDRESS, claimTime, 0)).to.be.revertedWith(
        "zero amount"
      );
      await expect(
        inheritance.connect(alice).createInheritance(USDT_ADDRESS, BigInt(await time.latest()), amount)
      ).to.be.revertedWith("claim time in past");

      await inheritance.connect(alice).createInheritance(USDT_ADDRESS, claimTime, amount);
      const aliceBalanceBefore = await usdt.balanceOf(alice.address);

      await expect(inheritance.connect(bob).deleteInheritance(0)).to.be.revertedWith(
        "Ownable: caller is not the owner"
      );
      await expect(inheritance.connect(alice).deleteInheritance(1)).to.be.revertedWith("invalid index");
      await expect(inheritance.connect(alice).deleteInheritance(0))
        .to.emit(inheritance, "ERC20Withdrawn")
        .withArgs(USDT_ADDRESS, alice.address, amount);

      expect(await usdt.balanceOf(alice.address)).to.equal(aliceBalanceBefore + amount);
      expect((await inheritance.getInheritance()).length).to.equal(0);
    });

    it("should delete all inheritance assets and group same token transfers", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = BigInt(await time.latest()) + 60n;
      await usdt.connect(alice).approve(inheritance.target, ethers.MaxUint256);

      await inheritance
        .connect(alice)
        .createInheritance(NATIVE_CURRENCY, claimTime, ethers.parseEther("0.1"), { value: ethers.parseEther("0.1") });
      await inheritance.connect(alice).createInheritance(USDT_ADDRESS, claimTime, 10n * 10n ** 6n);
      await inheritance.connect(alice).createInheritance(USDT_ADDRESS, claimTime, 15n * 10n ** 6n);

      await expect(inheritance.connect(bob).deleteAllInheritance()).to.be.revertedWith(
        "Ownable: caller is not the owner"
      );

      const aliceUsdtBefore = await usdt.balanceOf(alice.address);
      await inheritance.connect(alice).deleteAllInheritance();

      expect(await usdt.balanceOf(alice.address)).to.equal(aliceUsdtBefore + 25n * 10n ** 6n);
      expect((await inheritance.getInheritance()).length).to.equal(0);
    });

    it("should enforce max inheritance length", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = BigInt(await time.latest()) + 7n * 24n * 60n * 60n;

      for (let i = 0; i < 100; i++) {
        await inheritance.connect(alice).createInheritance(NATIVE_CURRENCY, claimTime, 1n, { value: 1n });
      }

      await expect(
        inheritance.connect(alice).createInheritance(NATIVE_CURRENCY, claimTime, 1n, { value: 1n })
      ).to.be.revertedWith("max inheritance length");
    });

    it("should cap native inheritance transfer to current balance", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const amount = ethers.parseEther("1");
      const availableAmount = ethers.parseEther("0.4");
      const claimTime = BigInt(await time.latest()) + 60n;

      await inheritance.connect(alice).createInheritance(NATIVE_CURRENCY, claimTime, amount, { value: amount });
      await setNativeBalance(inheritance.target.toString(), availableAmount);
      await time.increaseTo(claimTime);

      await expect(inheritance.connect(heir).takeInheritance(0))
        .to.emit(inheritance, "InheritanceTaken")
        .withArgs(NATIVE_CURRENCY, heir.address, availableAmount);
    });

    it("should cap ERC20 inheritance transfer to current balance", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const amount = 50n * 10n ** 6n;
      const availableAmount = 20n * 10n ** 6n;
      const claimTime = BigInt(await time.latest()) + 60n;
      await usdt.connect(alice).approve(inheritance.target, ethers.MaxUint256);

      await inheritance.connect(alice).createInheritance(USDT_ADDRESS, claimTime, amount);
      await setTokenBalance(USDT_ADDRESS, inheritance.target.toString(), availableAmount);

      await expect(inheritance.connect(alice).deleteInheritance(0))
        .to.emit(inheritance, "ERC20Withdrawn")
        .withArgs(USDT_ADDRESS, alice.address, availableAmount);
    });

    it("should revert native inheritance transfer with zero current balance", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = BigInt(await time.latest()) + 60n;

      await inheritance.connect(alice).createInheritance(NATIVE_CURRENCY, claimTime, 1n, { value: 1n });
      await setNativeBalance(inheritance.target.toString(), 0n);
      await time.increaseTo(claimTime);

      await expect(inheritance.connect(heir).takeInheritance(0)).to.be.revertedWith("zero balance");
    });

    it("should revert ERC20 inheritance transfer with zero current balance", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const amount = 10n * 10n ** 6n;
      const claimTime = BigInt(await time.latest()) + 60n;
      await usdt.connect(alice).approve(inheritance.target, ethers.MaxUint256);

      await inheritance.connect(alice).createInheritance(USDT_ADDRESS, claimTime, amount);
      await setTokenBalance(USDT_ADDRESS, inheritance.target.toString(), 0n);

      await expect(inheritance.connect(alice).deleteInheritance(0)).to.be.revertedWith("zero balance");
    });

    it("should revert when native inheritance recipient rejects transfer", async function () {
      await setNativeBalance(USDT_ADDRESS, ethers.parseEther("1"));
      await impersonateAccount(USDT_ADDRESS);
      const usdtSigner = await ethers.getSigner(USDT_ADDRESS);
      const inheritance = await deployInheritance(alice.address, USDT_ADDRESS);
      const claimTime = BigInt(await time.latest()) + 60n;

      await inheritance.connect(alice).createInheritance(NATIVE_CURRENCY, claimTime, 1n, { value: 1n });
      await time.increaseTo(claimTime);

      await expect(inheritance.connect(usdtSigner).takeInheritance(0)).to.be.revertedWith("transfer native fail");
    });
  });

  describe("Inheritance user flows", function () {
    async function nextClaimTime(offset = 60n) {
      return BigInt(await time.latest()) + offset;
    }

    async function createUsdtInheritance(inheritance: any, amount: bigint, claimTime?: bigint) {
      const assetClaimTime = claimTime ?? (await nextClaimTime());
      await usdt.connect(alice).approve(inheritance.target, 0);
      await usdt.connect(alice).approve(inheritance.target, ethers.MaxUint256);
      await inheritance.connect(alice).createInheritance(USDT_ADDRESS, assetClaimTime, amount);
      return assetClaimTime;
    }

    async function createUsdcInheritance(inheritance: any, amount: bigint, claimTime?: bigint) {
      const assetClaimTime = claimTime ?? (await nextClaimTime());
      await usdc.connect(alice).approve(inheritance.target, ethers.MaxUint256);
      await inheritance.connect(alice).createInheritance(USDC_ADDRESS, assetClaimTime, amount);
      return assetClaimTime;
    }

    async function createNativeInheritance(inheritance: any, amount: bigint, claimTime?: bigint) {
      const assetClaimTime = claimTime ?? (await nextClaimTime());
      await inheritance.connect(alice).createInheritance(NATIVE_CURRENCY, assetClaimTime, amount, { value: amount });
      return assetClaimTime;
    }

    it("Flow 1: user buys ability, creates Inheritance, tops up USDT, and heir claims USDT", async function () {
      const { inheritance } = await createInheritanceThroughFactory(alice, heir.address);
      const amount = 10n * 10n ** 6n;
      const claimTime = await createUsdtInheritance(inheritance, amount);

      await time.increaseTo(claimTime);
      await expect(inheritance.connect(heir).takeInheritance(0))
        .to.emit(inheritance, "InheritanceTaken")
        .withArgs(USDT_ADDRESS, heir.address, amount);
    });

    it("Flow 2: user buys ability, creates Inheritance, tops up ETH, and heir claims ETH", async function () {
      const { inheritance } = await createInheritanceThroughFactory(alice, heir.address);
      const amount = ethers.parseEther("0.01");
      const claimTime = await createNativeInheritance(inheritance, amount);

      await time.increaseTo(claimTime);
      await expect(inheritance.connect(heir).takeInheritance(0))
        .to.emit(inheritance, "InheritanceTaken")
        .withArgs(NATIVE_CURRENCY, heir.address, amount);
    });

    it("Flow 3: heir cannot claim USDT before claim time", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      await createUsdtInheritance(inheritance, 11n * 10n ** 6n);

      await expect(inheritance.connect(heir).takeInheritance(0)).to.be.revertedWith("too early");
    });

    it("Flow 4: heir cannot claim ETH before claim time", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      await createNativeInheritance(inheritance, ethers.parseEther("0.011"));

      await expect(inheritance.connect(heir).takeInheritance(0)).to.be.revertedWith("too early");
    });

    it("Flow 5: random third party cannot claim USDT after claim time", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await createUsdtInheritance(inheritance, 12n * 10n ** 6n);

      await time.increaseTo(claimTime);
      await expect(inheritance.connect(bob).takeInheritance(0)).to.be.revertedWith("not heir");
    });

    it("Flow 6: random third party cannot claim ETH after claim time", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await createNativeInheritance(inheritance, ethers.parseEther("0.012"));

      await time.increaseTo(claimTime);
      await expect(inheritance.connect(bob).takeInheritance(0)).to.be.revertedWith("not heir");
    });

    it("Flow 7: owner deletes USDT inheritance before claim time and receives USDT back", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const amount = 13n * 10n ** 6n;
      await createUsdtInheritance(inheritance, amount);

      await expect(inheritance.connect(alice).deleteInheritance(0))
        .to.emit(inheritance, "ERC20Withdrawn")
        .withArgs(USDT_ADDRESS, alice.address, amount);
    });

    it("Flow 8: owner deletes ETH inheritance before claim time and receives ETH back", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const amount = ethers.parseEther("0.013");
      await createNativeInheritance(inheritance, amount);

      await expect(inheritance.connect(alice).deleteInheritance(0))
        .to.emit(inheritance, "NativeWithdrawn")
        .withArgs(alice.address, amount);
    });

    it("Flow 9: owner deletes matured USDT inheritance before heir claims", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const amount = 14n * 10n ** 6n;
      const claimTime = await createUsdtInheritance(inheritance, amount);

      await time.increaseTo(claimTime);
      await expect(inheritance.connect(alice).deleteInheritance(0))
        .to.emit(inheritance, "ERC20Withdrawn")
        .withArgs(USDT_ADDRESS, alice.address, amount);
    });

    it("Flow 10: owner deletes matured ETH inheritance before heir claims", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const amount = ethers.parseEther("0.014");
      const claimTime = await createNativeInheritance(inheritance, amount);

      await time.increaseTo(claimTime);
      await expect(inheritance.connect(alice).deleteInheritance(0))
        .to.emit(inheritance, "NativeWithdrawn")
        .withArgs(alice.address, amount);
    });

    it("Flow 11: owner cannot delete old USDT index after heir claimed it", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await createUsdtInheritance(inheritance, 15n * 10n ** 6n);

      await time.increaseTo(claimTime);
      await inheritance.connect(heir).takeInheritance(0);
      await expect(inheritance.connect(alice).deleteInheritance(0)).to.be.revertedWith("invalid index");
    });

    it("Flow 12: owner cannot delete old ETH index after heir claimed it", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await createNativeInheritance(inheritance, ethers.parseEther("0.015"));

      await time.increaseTo(claimTime);
      await inheritance.connect(heir).takeInheritance(0);
      await expect(inheritance.connect(alice).deleteInheritance(0)).to.be.revertedWith("invalid index");
    });

    it("Flow 13: heir claims only first matured USDT asset when second is not mature", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const firstClaimTime = await nextClaimTime();
      const secondClaimTime = firstClaimTime + 100n;
      await createUsdtInheritance(inheritance, 16n * 10n ** 6n, firstClaimTime);
      await createUsdtInheritance(inheritance, 17n * 10n ** 6n, secondClaimTime);

      await time.increaseTo(firstClaimTime);
      await inheritance.connect(heir).takeInheritance(0);
      await expect(inheritance.connect(heir).takeInheritance(0)).to.be.revertedWith("too early");
    });

    it("Flow 14: heir claims only first matured ETH asset when second is not mature", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const firstClaimTime = await nextClaimTime();
      const secondClaimTime = firstClaimTime + 100n;
      await createNativeInheritance(inheritance, ethers.parseEther("0.016"), firstClaimTime);
      await createNativeInheritance(inheritance, ethers.parseEther("0.017"), secondClaimTime);

      await time.increaseTo(firstClaimTime);
      await inheritance.connect(heir).takeInheritance(0);
      await expect(inheritance.connect(heir).takeInheritance(0)).to.be.revertedWith("too early");
    });

    it("Flow 15: heir claims USDT and ETH separately", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await nextClaimTime();
      const usdtAmount = 18n * 10n ** 6n;
      const nativeAmount = ethers.parseEther("0.018");
      await createUsdtInheritance(inheritance, usdtAmount, claimTime);
      await createNativeInheritance(inheritance, nativeAmount, claimTime);

      await time.increaseTo(claimTime);
      await expect(inheritance.connect(heir).takeInheritance(0))
        .to.emit(inheritance, "InheritanceTaken")
        .withArgs(USDT_ADDRESS, heir.address, usdtAmount);
      await expect(inheritance.connect(heir).takeInheritance(0))
        .to.emit(inheritance, "InheritanceTaken")
        .withArgs(NATIVE_CURRENCY, heir.address, nativeAmount);
    });

    it("Flow 16: heir claims USDT and USDC ERC20 assets separately", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await nextClaimTime();
      const usdtAmount = 19n * 10n ** 6n;
      const usdcAmount = 20n * 10n ** 6n;
      await createUsdtInheritance(inheritance, usdtAmount, claimTime);
      await createUsdcInheritance(inheritance, usdcAmount, claimTime);

      await time.increaseTo(claimTime);
      await expect(inheritance.connect(heir).takeInheritance(0))
        .to.emit(inheritance, "InheritanceTaken")
        .withArgs(USDT_ADDRESS, heir.address, usdtAmount);
      await expect(inheritance.connect(heir).takeInheritance(0))
        .to.emit(inheritance, "InheritanceTaken")
        .withArgs(USDC_ADDRESS, heir.address, usdcAmount);
    });

    it("Flow 17: heir claims USDT, USDC, and ETH separately", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await nextClaimTime();
      const usdtAmount = 21n * 10n ** 6n;
      const usdcAmount = 22n * 10n ** 6n;
      const nativeAmount = ethers.parseEther("0.019");
      await createUsdtInheritance(inheritance, usdtAmount, claimTime);
      await createUsdcInheritance(inheritance, usdcAmount, claimTime);
      await createNativeInheritance(inheritance, nativeAmount, claimTime);

      await time.increaseTo(claimTime);
      await expect(inheritance.connect(heir).takeInheritance(0))
        .to.emit(inheritance, "InheritanceTaken")
        .withArgs(USDT_ADDRESS, heir.address, usdtAmount);
      await expect(inheritance.connect(heir).takeInheritance(0))
        .to.emit(inheritance, "InheritanceTaken")
        .withArgs(NATIVE_CURRENCY, heir.address, nativeAmount);
      await expect(inheritance.connect(heir).takeInheritance(0))
        .to.emit(inheritance, "InheritanceTaken")
        .withArgs(USDC_ADDRESS, heir.address, usdcAmount);
    });

    it("Flow 18: deleteAll groups two USDT inheritances into one transfer", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await nextClaimTime();
      await createUsdtInheritance(inheritance, 22n * 10n ** 6n, claimTime);
      await createUsdtInheritance(inheritance, 23n * 10n ** 6n, claimTime);

      await expect(inheritance.connect(alice).deleteAllInheritance())
        .to.emit(inheritance, "ERC20Withdrawn")
        .withArgs(USDT_ADDRESS, alice.address, 45n * 10n ** 6n);
    });

    it("Flow 19: deleteAll groups two ETH inheritances into one transfer", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await nextClaimTime();
      const firstAmount = ethers.parseEther("0.02");
      const secondAmount = ethers.parseEther("0.021");
      await createNativeInheritance(inheritance, firstAmount, claimTime);
      await createNativeInheritance(inheritance, secondAmount, claimTime);

      await expect(inheritance.connect(alice).deleteAllInheritance())
        .to.emit(inheritance, "NativeWithdrawn")
        .withArgs(alice.address, firstAmount + secondAmount);
    });

    it("Flow 20: deleteAll returns USDT and USDC as separate transfers", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await nextClaimTime();
      const usdtAmount = 24n * 10n ** 6n;
      const usdcAmount = 25n * 10n ** 6n;
      await createUsdtInheritance(inheritance, usdtAmount, claimTime);
      await createUsdcInheritance(inheritance, usdcAmount, claimTime);

      await expect(inheritance.connect(alice).deleteAllInheritance())
        .to.emit(inheritance, "ERC20Withdrawn")
        .withArgs(USDT_ADDRESS, alice.address, usdtAmount)
        .and.to.emit(inheritance, "ERC20Withdrawn")
        .withArgs(USDC_ADDRESS, alice.address, usdcAmount);
    });

    it("Flow 21: deleteAll returns USDT, USDC, and ETH", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await nextClaimTime();
      await createUsdtInheritance(inheritance, 26n * 10n ** 6n, claimTime);
      await createUsdcInheritance(inheritance, 27n * 10n ** 6n, claimTime);
      await createNativeInheritance(inheritance, ethers.parseEther("0.022"), claimTime);

      await inheritance.connect(alice).deleteAllInheritance();
      expect((await inheritance.getInheritance()).length).to.equal(0);
    });

    it("Flow 22: owner creates another USDT inheritance after time passes", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const firstClaimTime = await createUsdtInheritance(inheritance, 28n * 10n ** 6n);

      await time.increaseTo(firstClaimTime);
      await createUsdtInheritance(inheritance, 29n * 10n ** 6n);
      expect((await inheritance.getInheritance()).length).to.equal(2);
    });

    it("Flow 23: owner creates another ETH inheritance after time passes", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const firstClaimTime = await createNativeInheritance(inheritance, ethers.parseEther("0.023"));

      await time.increaseTo(firstClaimTime);
      await createNativeInheritance(inheritance, ethers.parseEther("0.024"));
      expect((await inheritance.getInheritance()).length).to.equal(2);
    });

    it("Flow 24: owner creates USDT then later ETH inheritance", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const firstClaimTime = await nextClaimTime();
      await createUsdtInheritance(inheritance, 30n * 10n ** 6n, firstClaimTime);
      await createNativeInheritance(inheritance, ethers.parseEther("0.025"), firstClaimTime + 100n);

      expect((await inheritance.getInheritance()).length).to.equal(2);
    });

    it("Flow 25: owner creates ETH then later USDT inheritance", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const firstClaimTime = await nextClaimTime();
      await createNativeInheritance(inheritance, ethers.parseEther("0.026"), firstClaimTime);
      await createUsdtInheritance(inheritance, 31n * 10n ** 6n, firstClaimTime + 100n);

      expect((await inheritance.getInheritance()).length).to.equal(2);
    });

    it("Flow 26: deleting first index moves last asset into that index", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await nextClaimTime();
      await createUsdtInheritance(inheritance, 32n * 10n ** 6n, claimTime);
      await createUsdcInheritance(inheritance, 33n * 10n ** 6n, claimTime);

      await inheritance.connect(alice).deleteInheritance(0);
      const assets = await inheritance.getInheritance();
      expect(assets.length).to.equal(1);
      expect(assets[0].addr).to.equal(USDC_ADDRESS);
    });

    it("Flow 27: deleting middle index moves last asset into that index", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await nextClaimTime();
      await createUsdtInheritance(inheritance, 34n * 10n ** 6n, claimTime);
      await createNativeInheritance(inheritance, ethers.parseEther("0.027"), claimTime);
      await createUsdcInheritance(inheritance, 35n * 10n ** 6n, claimTime);

      await inheritance.connect(alice).deleteInheritance(1);
      const assets = await inheritance.getInheritance();
      expect(assets[1].addr).to.equal(USDC_ADDRESS);
    });

    it("Flow 28: claiming first index moves last asset into that index", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await nextClaimTime();
      await createUsdtInheritance(inheritance, 36n * 10n ** 6n, claimTime);
      await createUsdcInheritance(inheritance, 37n * 10n ** 6n, claimTime);

      await time.increaseTo(claimTime);
      await inheritance.connect(heir).takeInheritance(0);
      const assets = await inheritance.getInheritance();
      expect(assets[0].addr).to.equal(USDC_ADDRESS);
    });

    it("Flow 29: claiming middle index moves last asset into that index", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await nextClaimTime();
      await createUsdtInheritance(inheritance, 38n * 10n ** 6n, claimTime);
      await createNativeInheritance(inheritance, ethers.parseEther("0.028"), claimTime);
      await createUsdcInheritance(inheritance, 39n * 10n ** 6n, claimTime);

      await time.increaseTo(claimTime);
      await inheritance.connect(heir).takeInheritance(1);
      const assets = await inheritance.getInheritance();
      expect(assets[1].addr).to.equal(USDC_ADDRESS);
    });

    it("Flow 30: old heir cannot claim USDT after owner changes heir", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const amount = 40n * 10n ** 6n;
      const claimTime = await createUsdtInheritance(inheritance, amount);
      await inheritance.connect(alice).changeHeir(bob.address);

      await time.increaseTo(claimTime);
      await expect(inheritance.connect(heir).takeInheritance(0)).to.be.revertedWith("not heir");
      await expect(inheritance.connect(bob).takeInheritance(0))
        .to.emit(inheritance, "InheritanceTaken")
        .withArgs(USDT_ADDRESS, bob.address, amount);
    });

    it("Flow 31: old heir cannot claim ETH after owner changes heir", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const amount = ethers.parseEther("0.029");
      const claimTime = await createNativeInheritance(inheritance, amount);
      await inheritance.connect(alice).changeHeir(bob.address);

      await time.increaseTo(claimTime);
      await expect(inheritance.connect(heir).takeInheritance(0)).to.be.revertedWith("not heir");
      await expect(inheritance.connect(bob).takeInheritance(0))
        .to.emit(inheritance, "InheritanceTaken")
        .withArgs(NATIVE_CURRENCY, bob.address, amount);
    });

    it("Flow 32: new heir claims USDT and ETH after owner changes heir", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await nextClaimTime();
      await createUsdtInheritance(inheritance, 41n * 10n ** 6n, claimTime);
      await createNativeInheritance(inheritance, ethers.parseEther("0.03"), claimTime);
      await inheritance.connect(alice).changeHeir(bob.address);

      await time.increaseTo(claimTime);
      await inheritance.connect(bob).takeInheritance(0);
      await inheritance.connect(bob).takeInheritance(0);
      expect((await inheritance.getInheritance()).length).to.equal(0);
    });

    it("Flow 33: only final heir can claim after multiple heir changes", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await createUsdtInheritance(inheritance, 42n * 10n ** 6n);
      await inheritance.connect(alice).changeHeir(bob.address);
      await inheritance.connect(alice).changeHeir(owner.address);

      await time.increaseTo(claimTime);
      await expect(inheritance.connect(bob).takeInheritance(0)).to.be.revertedWith("not heir");
      await inheritance.connect(owner).takeInheritance(0);
    });

    it("Flow 34: owner cannot change heir to zero address", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);

      await expect(inheritance.connect(alice).changeHeir(NATIVE_CURRENCY)).to.be.revertedWith("zero heir");
    });

    it("Flow 35: non-owner cannot change heir", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);

      await expect(inheritance.connect(bob).changeHeir(bob.address)).to.be.revertedWith(
        "Ownable: caller is not the owner"
      );
    });

    it("Flow 36: new owner creates USDT inheritance after ownership transfer", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      await inheritance.connect(alice).transferOwnership(bob.address);
      await fundUsdt(bob.address, 43n * 10n ** 6n);
      await usdt.connect(bob).approve(inheritance.target, ethers.MaxUint256);
      const claimTime = await nextClaimTime();

      await expect(inheritance.connect(bob).createInheritance(USDT_ADDRESS, claimTime, 43n * 10n ** 6n))
        .to.emit(inheritance, "InheritanceCreated")
        .withArgs(USDT_ADDRESS, claimTime, 43n * 10n ** 6n);
    });

    it("Flow 37: old owner cannot create inheritance after ownership transfer", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      await inheritance.connect(alice).transferOwnership(bob.address);

      await expect(
        inheritance.connect(alice).createInheritance(USDT_ADDRESS, await nextClaimTime(), 1n)
      ).to.be.revertedWith("Ownable: caller is not the owner");
    });

    it("Flow 38: new owner deletes existing inheritance after ownership transfer", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const amount = 44n * 10n ** 6n;
      await createUsdtInheritance(inheritance, amount);
      await inheritance.connect(alice).transferOwnership(bob.address);

      await expect(inheritance.connect(bob).deleteInheritance(0))
        .to.emit(inheritance, "ERC20Withdrawn")
        .withArgs(USDT_ADDRESS, bob.address, amount);
    });

    it("Flow 39: old owner cannot delete inheritance after ownership transfer", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      await createUsdtInheritance(inheritance, 45n * 10n ** 6n);
      await inheritance.connect(alice).transferOwnership(bob.address);

      await expect(inheritance.connect(alice).deleteInheritance(0)).to.be.revertedWith(
        "Ownable: caller is not the owner"
      );
    });

    it("Flow 40: heir still claims USDT after owner renounces ownership", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const amount = 46n * 10n ** 6n;
      const claimTime = await createUsdtInheritance(inheritance, amount);
      await inheritance.connect(alice).renounceOwnership();

      await time.increaseTo(claimTime);
      await expect(inheritance.connect(heir).takeInheritance(0))
        .to.emit(inheritance, "InheritanceTaken")
        .withArgs(USDT_ADDRESS, heir.address, amount);
    });

    it("Flow 41: no owner can delete after ownership is renounced", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      await createUsdtInheritance(inheritance, 47n * 10n ** 6n);
      await inheritance.connect(alice).renounceOwnership();

      await expect(inheritance.connect(alice).deleteInheritance(0)).to.be.revertedWith(
        "Ownable: caller is not the owner"
      );
    });

    it("Flow 42: USDT inheritance with zero amount fails", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);

      await expect(
        inheritance.connect(alice).createInheritance(USDT_ADDRESS, await nextClaimTime(), 0)
      ).to.be.revertedWith("zero amount");
    });

    it("Flow 43: ETH inheritance with zero amount fails", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);

      await expect(
        inheritance.connect(alice).createInheritance(NATIVE_CURRENCY, await nextClaimTime(), 0, { value: 0 })
      ).to.be.revertedWith("zero amount");
    });

    it("Flow 44: USDT inheritance rejects native value", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);

      await expect(
        inheritance.connect(alice).createInheritance(USDT_ADDRESS, await nextClaimTime(), 1n, { value: 1n })
      ).to.be.revertedWith("native not allowed");
    });

    it("Flow 45: ETH inheritance rejects wrong msg.value", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const amount = ethers.parseEther("0.031");

      await expect(
        inheritance.connect(alice).createInheritance(NATIVE_CURRENCY, await nextClaimTime(), amount, {
          value: amount - 1n,
        })
      ).to.be.revertedWith("invalid native amount");
    });

    it("Flow 46: USDT inheritance without allowance fails", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);

      await usdt.connect(alice).approve(inheritance.target, 0);
      await expect(
        inheritance.connect(alice).createInheritance(USDT_ADDRESS, await nextClaimTime(), 48n * 10n ** 6n)
      ).to.be.revertedWith("SafeERC20: low-level call failed");
    });

    it("Flow 47: USDT inheritance without enough balance fails", async function () {
      const inheritance = await deployInheritance(bob.address, heir.address);
      await usdt.connect(bob).approve(inheritance.target, ethers.MaxUint256);

      await expect(
        inheritance.connect(bob).createInheritance(USDT_ADDRESS, await nextClaimTime(), 10_000_000n * 10n ** 6n)
      ).to.be.revertedWith("SafeERC20: low-level call failed");
    });

    it("Flow 48: claim time equal to current block time fails", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);

      await expect(
        inheritance.connect(alice).createInheritance(USDT_ADDRESS, BigInt(await time.latest()), 1n)
      ).to.be.revertedWith("claim time in past");
    });

    it("Flow 49: claim time in the past fails", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);

      await expect(
        inheritance.connect(alice).createInheritance(USDT_ADDRESS, BigInt(await time.latest()) - 1n, 1n)
      ).to.be.revertedWith("claim time in past");
    });

    it("Flow 50: future claim time succeeds", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const amount = 49n * 10n ** 6n;
      const claimTime = await nextClaimTime();
      await usdt.connect(alice).approve(inheritance.target, ethers.MaxUint256);

      await expect(inheritance.connect(alice).createInheritance(USDT_ADDRESS, claimTime, amount))
        .to.emit(inheritance, "InheritanceCreated")
        .withArgs(USDT_ADDRESS, claimTime, amount);
    });

    it("Flow 51: owner creates exactly 100 inheritance assets", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await nextClaimTime(3600n);

      for (let i = 0; i < 100; i++) {
        await inheritance.connect(alice).createInheritance(NATIVE_CURRENCY, claimTime, 1n, { value: 1n });
      }
      expect((await inheritance.getInheritance()).length).to.equal(100);
    });

    it("Flow 52: creating 101st inheritance asset fails", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await nextClaimTime(3600n);

      for (let i = 0; i < 100; i++) {
        await inheritance.connect(alice).createInheritance(NATIVE_CURRENCY, claimTime, 1n, { value: 1n });
      }
      await expect(
        inheritance.connect(alice).createInheritance(NATIVE_CURRENCY, claimTime, 1n, { value: 1n })
      ).to.be.revertedWith("max inheritance length");
    });

    it("Flow 53: owner can create another asset after deleting one from 100 assets", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await nextClaimTime(3600n);

      for (let i = 0; i < 100; i++) {
        await inheritance.connect(alice).createInheritance(NATIVE_CURRENCY, claimTime, 1n, { value: 1n });
      }
      await inheritance.connect(alice).deleteInheritance(0);
      await inheritance.connect(alice).createInheritance(NATIVE_CURRENCY, claimTime, 1n, { value: 1n });
      expect((await inheritance.getInheritance()).length).to.equal(100);
    });

    it("Flow 54: owner can create another asset after heir claims one from 100 assets", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await nextClaimTime(3600n);

      for (let i = 0; i < 100; i++) {
        await inheritance.connect(alice).createInheritance(NATIVE_CURRENCY, claimTime, 1n, { value: 1n });
      }
      await time.increaseTo(claimTime);
      await inheritance.connect(heir).takeInheritance(0);
      await inheritance.connect(alice).createInheritance(NATIVE_CURRENCY, await nextClaimTime(), 1n, { value: 1n });
      expect((await inheritance.getInheritance()).length).to.equal(100);
    });

    it("Flow 55: getInheritance returns empty array before assets", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);

      expect((await inheritance.getInheritance()).length).to.equal(0);
    });

    it("Flow 56: getInheritance returns USDT asset fields", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const amount = 50n * 10n ** 6n;
      const claimTime = await createUsdtInheritance(inheritance, amount);
      const assets = await inheritance.getInheritance();

      expect(assets[0].addr).to.equal(USDT_ADDRESS);
      expect(assets[0].claimTime).to.equal(claimTime);
      expect(assets[0].amount).to.equal(amount);
    });

    it("Flow 57: getInheritance returns USDT and ETH assets", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await nextClaimTime();
      await createUsdtInheritance(inheritance, 51n * 10n ** 6n, claimTime);
      await createNativeInheritance(inheritance, ethers.parseEther("0.032"), claimTime);

      expect((await inheritance.getInheritance()).length).to.equal(2);
    });

    it("Flow 58: getInheritance shows one asset after deleting one of two ERC20 assets", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await nextClaimTime();
      await createUsdtInheritance(inheritance, 52n * 10n ** 6n, claimTime);
      await createUsdcInheritance(inheritance, 53n * 10n ** 6n, claimTime);

      await inheritance.connect(alice).deleteInheritance(0);
      expect((await inheritance.getInheritance()).length).to.equal(1);
    });

    it("Flow 59: getInheritance length reduces after heir claims USDT", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await createUsdtInheritance(inheritance, 54n * 10n ** 6n);

      await time.increaseTo(claimTime);
      await inheritance.connect(heir).takeInheritance(0);
      expect((await inheritance.getInheritance()).length).to.equal(0);
    });

    it("Flow 60: getInheritance length reduces after owner deletes USDT", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      await createUsdtInheritance(inheritance, 55n * 10n ** 6n);

      await inheritance.connect(alice).deleteInheritance(0);
      expect((await inheritance.getInheritance()).length).to.equal(0);
    });

    it("Flow 61: directly sent extra USDT remains after heir claims recorded amount", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const amount = 56n * 10n ** 6n;
      const extraAmount = 5n * 10n ** 6n;
      const claimTime = await createUsdtInheritance(inheritance, amount);
      await usdt.connect(alice).transfer(inheritance.target, extraAmount);

      await time.increaseTo(claimTime);
      await inheritance.connect(heir).takeInheritance(0);
      expect(await usdt.balanceOf(inheritance.target)).to.equal(extraAmount);
    });

    it("Flow 62: directly sent extra ETH remains after heir claims recorded amount", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const amount = ethers.parseEther("0.033");
      const extraAmount = ethers.parseEther("0.004");
      const claimTime = await createNativeInheritance(inheritance, amount);
      await alice.sendTransaction({ to: inheritance.target, value: extraAmount });

      await time.increaseTo(claimTime);
      await inheritance.connect(heir).takeInheritance(0);
      expect(await ethers.provider.getBalance(inheritance.target)).to.equal(extraAmount);
    });

    it("Flow 63: direct ETH to empty Inheritance creates no claimable index", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      await bob.sendTransaction({ to: inheritance.target, value: ethers.parseEther("0.001") });

      await expect(inheritance.connect(heir).takeInheritance(0)).to.be.revertedWith("invalid index");
    });

    it("Flow 64: direct USDT to empty Inheritance creates no claimable index", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      await usdt.connect(alice).transfer(inheritance.target, 57n * 10n ** 6n);

      await expect(inheritance.connect(heir).takeInheritance(0)).to.be.revertedWith("invalid index");
    });

    it("Flow 65: heir claims only actual remaining USDT when balance is reduced", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await createUsdtInheritance(inheritance, 58n * 10n ** 6n);
      const availableAmount = 20n * 10n ** 6n;
      await setTokenBalance(USDT_ADDRESS, inheritance.target.toString(), availableAmount);

      await time.increaseTo(claimTime);
      await expect(inheritance.connect(heir).takeInheritance(0))
        .to.emit(inheritance, "InheritanceTaken")
        .withArgs(USDT_ADDRESS, heir.address, availableAmount);
    });

    it("Flow 66: heir claims only actual remaining ETH when balance is reduced", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await createNativeInheritance(inheritance, ethers.parseEther("0.034"));
      const availableAmount = ethers.parseEther("0.01");
      await setNativeBalance(inheritance.target.toString(), availableAmount);

      await time.increaseTo(claimTime);
      await expect(inheritance.connect(heir).takeInheritance(0))
        .to.emit(inheritance, "InheritanceTaken")
        .withArgs(NATIVE_CURRENCY, heir.address, availableAmount);
    });

    it("Flow 67: heir claim fails when USDT balance is zero", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await createUsdtInheritance(inheritance, 59n * 10n ** 6n);
      await setTokenBalance(USDT_ADDRESS, inheritance.target.toString(), 0n);

      await time.increaseTo(claimTime);
      await expect(inheritance.connect(heir).takeInheritance(0)).to.be.revertedWith("zero balance");
    });

    it("Flow 68: heir claim fails when ETH balance is zero", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await createNativeInheritance(inheritance, ethers.parseEther("0.035"));
      await setNativeBalance(inheritance.target.toString(), 0n);

      await time.increaseTo(claimTime);
      await expect(inheritance.connect(heir).takeInheritance(0)).to.be.revertedWith("zero balance");
    });

    it("Flow 69: owner delete sends only actual remaining USDT when balance is reduced", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      await createUsdtInheritance(inheritance, 60n * 10n ** 6n);
      const availableAmount = 21n * 10n ** 6n;
      await setTokenBalance(USDT_ADDRESS, inheritance.target.toString(), availableAmount);

      await expect(inheritance.connect(alice).deleteInheritance(0))
        .to.emit(inheritance, "ERC20Withdrawn")
        .withArgs(USDT_ADDRESS, alice.address, availableAmount);
    });

    it("Flow 70: owner delete sends only actual remaining ETH when balance is reduced", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      await createNativeInheritance(inheritance, ethers.parseEther("0.036"));
      const availableAmount = ethers.parseEther("0.011");
      await setNativeBalance(inheritance.target.toString(), availableAmount);

      await expect(inheritance.connect(alice).deleteInheritance(0))
        .to.emit(inheritance, "NativeWithdrawn")
        .withArgs(alice.address, availableAmount);
    });

    it("Flow 71: owner delete fails when USDT balance is zero", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      await createUsdtInheritance(inheritance, 61n * 10n ** 6n);
      await setTokenBalance(USDT_ADDRESS, inheritance.target.toString(), 0n);

      await expect(inheritance.connect(alice).deleteInheritance(0)).to.be.revertedWith("zero balance");
    });

    it("Flow 72: owner delete fails when ETH balance is zero", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      await createNativeInheritance(inheritance, ethers.parseEther("0.037"));
      await setNativeBalance(inheritance.target.toString(), 0n);

      await expect(inheritance.connect(alice).deleteInheritance(0)).to.be.revertedWith("zero balance");
    });

    it("Flow 73: deleteAll sends only actual remaining USDT when balance is reduced", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      await createUsdtInheritance(inheritance, 62n * 10n ** 6n);
      const availableAmount = 22n * 10n ** 6n;
      await setTokenBalance(USDT_ADDRESS, inheritance.target.toString(), availableAmount);

      await expect(inheritance.connect(alice).deleteAllInheritance())
        .to.emit(inheritance, "ERC20Withdrawn")
        .withArgs(USDT_ADDRESS, alice.address, availableAmount);
    });

    it("Flow 74: deleteAll sends only actual remaining ETH when balance is reduced", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      await createNativeInheritance(inheritance, ethers.parseEther("0.038"));
      const availableAmount = ethers.parseEther("0.012");
      await setNativeBalance(inheritance.target.toString(), availableAmount);

      await expect(inheritance.connect(alice).deleteAllInheritance())
        .to.emit(inheritance, "NativeWithdrawn")
        .withArgs(alice.address, availableAmount);
    });

    it("Flow 75: deleteAll transfers only actual token balance once for grouped USDT", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await nextClaimTime();
      const availableAmount = 23n * 10n ** 6n;
      await createUsdtInheritance(inheritance, 63n * 10n ** 6n, claimTime);
      await createUsdtInheritance(inheritance, 64n * 10n ** 6n, claimTime);
      await setTokenBalance(USDT_ADDRESS, inheritance.target.toString(), availableAmount);

      await expect(inheritance.connect(alice).deleteAllInheritance())
        .to.emit(inheritance, "ERC20Withdrawn")
        .withArgs(USDT_ADDRESS, alice.address, availableAmount);
    });

    it("Flow 76: deleteAll transfers only actual ETH balance once for grouped ETH", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await nextClaimTime();
      const availableAmount = ethers.parseEther("0.013");
      await createNativeInheritance(inheritance, ethers.parseEther("0.039"), claimTime);
      await createNativeInheritance(inheritance, ethers.parseEther("0.04"), claimTime);
      await setNativeBalance(inheritance.target.toString(), availableAmount);

      await expect(inheritance.connect(alice).deleteAllInheritance())
        .to.emit(inheritance, "NativeWithdrawn")
        .withArgs(alice.address, availableAmount);
    });

    it("Flow 77: deleteAll fails before completing when first USDT balance is zero", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await nextClaimTime();
      await createUsdtInheritance(inheritance, 65n * 10n ** 6n, claimTime);
      await createNativeInheritance(inheritance, ethers.parseEther("0.041"), claimTime);
      await setTokenBalance(USDT_ADDRESS, inheritance.target.toString(), 0n);

      await expect(inheritance.connect(alice).deleteAllInheritance()).to.be.revertedWith("zero balance");
    });

    it("Flow 78: deleteAll fails before completing when first ETH balance is zero", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await nextClaimTime();
      await createNativeInheritance(inheritance, ethers.parseEther("0.042"), claimTime);
      await createUsdtInheritance(inheritance, 66n * 10n ** 6n, claimTime);
      await setNativeBalance(inheritance.target.toString(), 0n);

      await expect(inheritance.connect(alice).deleteAllInheritance()).to.be.revertedWith("zero balance");
    });

    it("Flow 79: contract heir claims ERC20 but rejects native ETH", async function () {
      await setNativeBalance(USDT_ADDRESS, ethers.parseEther("1"));
      await impersonateAccount(USDT_ADDRESS);
      const contractHeir = await ethers.getSigner(USDT_ADDRESS);
      const inheritance = await deployInheritance(alice.address, USDT_ADDRESS);
      const claimTime = await nextClaimTime();
      const usdtAmount = 67n * 10n ** 6n;
      await createUsdtInheritance(inheritance, usdtAmount, claimTime);
      await createNativeInheritance(inheritance, ethers.parseEther("0.043"), claimTime);

      await time.increaseTo(claimTime);
      await expect(inheritance.connect(contractHeir).takeInheritance(0))
        .to.emit(inheritance, "InheritanceTaken")
        .withArgs(USDT_ADDRESS, USDT_ADDRESS, usdtAmount);
      await expect(inheritance.connect(contractHeir).takeInheritance(0)).to.be.revertedWith("transfer native fail");
    });

    it("Flow 80: owner contract that rejects ETH cannot delete native inheritance", async function () {
      await setNativeBalance(USDT_ADDRESS, ethers.parseEther("1"));
      await impersonateAccount(USDT_ADDRESS);
      const contractOwner = await ethers.getSigner(USDT_ADDRESS);
      const inheritance = await deployInheritance(USDT_ADDRESS, heir.address);

      await inheritance.connect(contractOwner).createInheritance(NATIVE_CURRENCY, await nextClaimTime(), 1n, {
        value: 1n,
      });
      await expect(inheritance.connect(contractOwner).deleteInheritance(0)).to.be.revertedWith("transfer native fail");
    });

    it("Flow 81: non-owner cannot delete USDT inheritance", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      await createUsdtInheritance(inheritance, 68n * 10n ** 6n);

      await expect(inheritance.connect(bob).deleteInheritance(0)).to.be.revertedWith(
        "Ownable: caller is not the owner"
      );
    });

    it("Flow 82: non-owner cannot delete ETH inheritance", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      await createNativeInheritance(inheritance, ethers.parseEther("0.044"));

      await expect(inheritance.connect(bob).deleteInheritance(0)).to.be.revertedWith(
        "Ownable: caller is not the owner"
      );
    });

    it("Flow 83: non-owner cannot call deleteAll for USDT inheritance", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      await createUsdtInheritance(inheritance, 69n * 10n ** 6n);

      await expect(inheritance.connect(bob).deleteAllInheritance()).to.be.revertedWith(
        "Ownable: caller is not the owner"
      );
    });

    it("Flow 84: non-owner cannot call deleteAll for ETH inheritance", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      await createNativeInheritance(inheritance, ethers.parseEther("0.045"));

      await expect(inheritance.connect(bob).deleteAllInheritance()).to.be.revertedWith(
        "Ownable: caller is not the owner"
      );
    });

    it("Flow 85: heir cannot delete USDT inheritance", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      await createUsdtInheritance(inheritance, 70n * 10n ** 6n);

      await expect(inheritance.connect(heir).deleteInheritance(0)).to.be.revertedWith(
        "Ownable: caller is not the owner"
      );
    });

    it("Flow 86: heir cannot delete ETH inheritance", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      await createNativeInheritance(inheritance, ethers.parseEther("0.046"));

      await expect(inheritance.connect(heir).deleteInheritance(0)).to.be.revertedWith(
        "Ownable: caller is not the owner"
      );
    });

    it("Flow 87: owner cannot delete invalid index", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      await createUsdtInheritance(inheritance, 71n * 10n ** 6n);

      await expect(inheritance.connect(alice).deleteInheritance(1)).to.be.revertedWith("invalid index");
    });

    it("Flow 88: heir cannot claim invalid index", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      await createNativeInheritance(inheritance, ethers.parseEther("0.047"));

      await expect(inheritance.connect(heir).takeInheritance(1)).to.be.revertedWith("invalid index");
    });

    it("Flow 89: second USDT claim using old index fails", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await createUsdtInheritance(inheritance, 72n * 10n ** 6n);

      await time.increaseTo(claimTime);
      await inheritance.connect(heir).takeInheritance(0);
      await expect(inheritance.connect(heir).takeInheritance(0)).to.be.revertedWith("invalid index");
    });

    it("Flow 90: second ETH claim using old index fails", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await createNativeInheritance(inheritance, ethers.parseEther("0.048"));

      await time.increaseTo(claimTime);
      await inheritance.connect(heir).takeInheritance(0);
      await expect(inheritance.connect(heir).takeInheritance(0)).to.be.revertedWith("invalid index");
    });

    it("Flow 91: heir claims two USDT inheritances with same claim time by updated indexes", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await nextClaimTime();
      await createUsdtInheritance(inheritance, 73n * 10n ** 6n, claimTime);
      await createUsdtInheritance(inheritance, 74n * 10n ** 6n, claimTime);

      await time.increaseTo(claimTime);
      await inheritance.connect(heir).takeInheritance(0);
      await inheritance.connect(heir).takeInheritance(0);
      expect((await inheritance.getInheritance()).length).to.equal(0);
    });

    it("Flow 92: heir claims two ETH inheritances with same claim time by updated indexes", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await nextClaimTime();
      await createNativeInheritance(inheritance, ethers.parseEther("0.049"), claimTime);
      await createNativeInheritance(inheritance, ethers.parseEther("0.05"), claimTime);

      await time.increaseTo(claimTime);
      await inheritance.connect(heir).takeInheritance(0);
      await inheritance.connect(heir).takeInheritance(0);
      expect((await inheritance.getInheritance()).length).to.equal(0);
    });

    it("Flow 93: new heir waits until same far future USDT claim time", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await nextClaimTime(3600n);
      await createUsdtInheritance(inheritance, 75n * 10n ** 6n, claimTime);
      await inheritance.connect(alice).changeHeir(bob.address);

      await expect(inheritance.connect(bob).takeInheritance(0)).to.be.revertedWith("too early");
    });

    it("Flow 94: owner deletes far future ETH inheritance before heir can claim", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await nextClaimTime(3600n);
      const amount = ethers.parseEther("0.051");
      await createNativeInheritance(inheritance, amount, claimTime);

      await inheritance.connect(alice).deleteInheritance(0);
      await expect(inheritance.connect(heir).takeInheritance(0)).to.be.revertedWith("invalid index");
    });

    it("Flow 95: heir claims USDC first by its index", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await nextClaimTime();
      const usdcAmount = 76n * 10n ** 6n;
      await createUsdtInheritance(inheritance, 77n * 10n ** 6n, claimTime);
      await createUsdcInheritance(inheritance, usdcAmount, claimTime);

      await time.increaseTo(claimTime);
      await expect(inheritance.connect(heir).takeInheritance(1))
        .to.emit(inheritance, "InheritanceTaken")
        .withArgs(USDC_ADDRESS, heir.address, usdcAmount);
    });

    it("Flow 96: heir claims USDT first by its index after ETH was created first", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await nextClaimTime();
      const usdtAmount = 78n * 10n ** 6n;
      await createNativeInheritance(inheritance, ethers.parseEther("0.052"), claimTime);
      await createUsdtInheritance(inheritance, usdtAmount, claimTime);

      await time.increaseTo(claimTime);
      await expect(inheritance.connect(heir).takeInheritance(1))
        .to.emit(inheritance, "InheritanceTaken")
        .withArgs(USDT_ADDRESS, heir.address, usdtAmount);
    });

    it("Flow 97: owner deletes one ERC20 asset and heir claims remaining assets", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await nextClaimTime();
      await createUsdtInheritance(inheritance, 79n * 10n ** 6n, claimTime);
      await createUsdcInheritance(inheritance, 80n * 10n ** 6n, claimTime);
      await createNativeInheritance(inheritance, ethers.parseEther("0.053"), claimTime);

      await inheritance.connect(alice).deleteInheritance(1);
      await time.increaseTo(claimTime);
      await inheritance.connect(heir).takeInheritance(0);
      await inheritance.connect(heir).takeInheritance(0);
      expect((await inheritance.getInheritance()).length).to.equal(0);
    });

    it("Flow 98: heir claims one ERC20 asset and owner deletes the remaining assets", async function () {
      const inheritance = await deployInheritance(alice.address, heir.address);
      const claimTime = await nextClaimTime();
      await createUsdtInheritance(inheritance, 81n * 10n ** 6n, claimTime);
      await createUsdcInheritance(inheritance, 82n * 10n ** 6n, claimTime);
      await createNativeInheritance(inheritance, ethers.parseEther("0.054"), claimTime);

      await time.increaseTo(claimTime);
      await inheritance.connect(heir).takeInheritance(0);
      await inheritance.connect(alice).deleteAllInheritance();
      expect((await inheritance.getInheritance()).length).to.equal(0);
    });

    it("Flow 99: whitelisted owner creates Inheritance through factory and heir claims USDT", async function () {
      const { localFactory, inheritance } = await createInheritanceThroughFactory(owner, heir.address);
      const amount = 83n * 10n ** 6n;
      await fundUsdt(owner.address, amount);
      await usdt.connect(owner).approve(inheritance.target, ethers.MaxUint256);
      const claimTime = await nextClaimTime();

      expect(await localFactory.paidContractLimit(owner.address)).to.equal(0);
      await inheritance.connect(owner).createInheritance(USDT_ADDRESS, claimTime, amount);
      await time.increaseTo(claimTime);
      await expect(inheritance.connect(heir).takeInheritance(0))
        .to.emit(inheritance, "InheritanceTaken")
        .withArgs(USDT_ADDRESS, heir.address, amount);
    });

    it("Flow 100: non-whitelisted user pays factory fee, creates Inheritance, and heir claims USDT", async function () {
      const { localFactory, inheritance } = await createInheritanceThroughFactory(alice, heir.address);
      const amount = 84n * 10n ** 6n;
      const claimTime = await createUsdtInheritance(inheritance, amount);

      expect(await localFactory.paidContractLimit(alice.address)).to.equal(CONTRACTS_PER_PAYMENT);
      await time.increaseTo(claimTime);
      await expect(inheritance.connect(heir).takeInheritance(0))
        .to.emit(inheritance, "InheritanceTaken")
        .withArgs(USDT_ADDRESS, heir.address, amount);
    });
  });

  describe("Legacy contract", function () {
    it("should reject invalid constructor and heir changes", async function () {
      const Legacy = await ethers.getContractFactory("Legacy");
      const heirAccessTime = BigInt(await time.latest()) + 60n;
      await expect(Legacy.deploy(NATIVE_CURRENCY, heir.address, heirAccessTime)).to.be.revertedWith("zero owner");
      await expect(Legacy.deploy(alice.address, NATIVE_CURRENCY, heirAccessTime)).to.be.revertedWith("zero heir");
      await expect(Legacy.deploy(alice.address, heir.address, BigInt(await time.latest()))).to.be.revertedWith(
        "heirAccessTime time in past"
      );

      const legacy = await deployLegacy(alice.address, heir.address, heirAccessTime);
      await expect(legacy.connect(bob).changeHeir(bob.address)).to.be.revertedWith("Ownable: caller is not the owner");
      await expect(legacy.connect(alice).changeHeir(NATIVE_CURRENCY)).to.be.revertedWith("zero heir");
      await expect(legacy.connect(alice).changeHeir(bob.address))
        .to.emit(legacy, "HeirChanged")
        .withArgs(heir.address, bob.address);
      expect(await legacy.heir()).to.equal(bob.address);
    });

    it("should top up and withdraw native legacy funds", async function () {
      const heirAccessTime = BigInt(await time.latest()) + 60n;
      const legacy = await deployLegacy(alice.address, heir.address, heirAccessTime);
      const amount = ethers.parseEther("0.2");

      await expect(legacy.connect(bob).topUpLegacy(NATIVE_CURRENCY, amount, { value: amount })).to.be.revertedWith(
        "Ownable: caller is not the owner"
      );
      await expect(legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, 0, { value: 0 })).to.be.revertedWith(
        "zero amount"
      );
      await expect(
        legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, amount, { value: amount - 1n })
      ).to.be.revertedWith("invalid native amount");

      await expect(legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, amount, { value: amount }))
        .to.emit(legacy, "LegacyToppedUp")
        .withArgs(NATIVE_CURRENCY, amount);
      expect(await legacy.legacy(NATIVE_CURRENCY)).to.equal(amount);

      await expect(legacy.connect(heir).withdraw(NATIVE_CURRENCY)).to.be.revertedWith("not allowed");
      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).withdraw(NATIVE_CURRENCY))
        .to.emit(legacy, "Withdrawn")
        .withArgs(NATIVE_CURRENCY, heir.address, amount);
      expect(await legacy.legacy(NATIVE_CURRENCY)).to.equal(0);
    });

    it("should top up and withdraw ERC20 legacy funds", async function () {
      const heirAccessTime = BigInt(await time.latest()) + 60n;
      const legacy = await deployLegacy(alice.address, heir.address, heirAccessTime);
      const amount = 40n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await expect(legacy.connect(alice).topUpLegacy(USDT_ADDRESS, amount, { value: 1n })).to.be.revertedWith(
        "native not allowed"
      );

      await expect(legacy.connect(alice).topUpLegacy(USDT_ADDRESS, amount))
        .to.emit(legacy, "LegacyToppedUp")
        .withArgs(USDT_ADDRESS, amount);
      expect(await legacy.legacy(USDT_ADDRESS)).to.equal(amount);

      const aliceBalanceBefore = await usdt.balanceOf(alice.address);
      await expect(legacy.connect(alice).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, alice.address, amount);
      expect(await usdt.balanceOf(alice.address)).to.equal(aliceBalanceBefore + amount);
    });

    it("should extend heir access time and execute calldata", async function () {
      const heirAccessTime = BigInt(await time.latest()) + 60n;
      const legacy = await deployLegacy(alice.address, heir.address, heirAccessTime);
      const amount = ethers.parseEther("0.1");

      await expect(legacy.connect(bob).iamAlive(60)).to.be.revertedWith("Ownable: caller is not the owner");
      await expect(legacy.connect(alice).iamAlive(0)).to.be.revertedWith("zero time");
      await expect(legacy.connect(alice).iamAlive(60))
        .to.emit(legacy, "IamAlive")
        .withArgs(60, heirAccessTime + 60n);

      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, amount, { value: amount });
      await expect(legacy.connect(heir).execute(bob.address, 0, "0x")).to.be.revertedWith("not allowed");
      await expect(legacy.connect(alice).execute(NATIVE_CURRENCY, 0, "0x")).to.be.revertedWith("zero target");

      await expect(legacy.connect(alice).execute(bob.address, 1n, "0x"))
        .to.emit(legacy, "Executed")
        .withArgs(bob.address, 1n);

      const nestedExecuteData = legacy.interface.encodeFunctionData("execute", [NATIVE_CURRENCY, 0, "0x"]);
      await expect(legacy.connect(alice).execute(legacy.target, 0, nestedExecuteData)).to.be.revertedWith(
        "execute failed"
      );
    });

    it("should revert when native legacy withdraw recipient rejects transfer", async function () {
      await setNativeBalance(USDT_ADDRESS, ethers.parseEther("1"));
      await impersonateAccount(USDT_ADDRESS);
      const usdtSigner = await ethers.getSigner(USDT_ADDRESS);
      const heirAccessTime = BigInt(await time.latest()) + 60n;
      const legacy = await deployLegacy(alice.address, USDT_ADDRESS, heirAccessTime);

      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, 1n, { value: 1n });
      await time.increaseTo(heirAccessTime);

      await expect(legacy.connect(usdtSigner).withdraw(NATIVE_CURRENCY)).to.be.revertedWithoutReason();
    });

    it("should report and enforce ERC721 and ERC1155 receiver interfaces", async function () {
      const heirAccessTime = BigInt(await time.latest()) + 60n;
      const legacy = await deployLegacy(alice.address, heir.address, heirAccessTime);
      const inheritance = await deployInheritance(alice.address, heir.address);
      const NftYieldProject = await ethers.getContractFactory("NftYieldProject");
      const nft = (await NftYieldProject.connect(alice).deploy()) as any;
      await nft.waitForDeployment();
      const MockERC1155 = await ethers.getContractFactory("MockERC1155");
      const erc1155 = (await MockERC1155.connect(alice).deploy()) as any;
      await erc1155.waitForDeployment();
      const erc721ReceiverId = "0x150b7a02";
      const erc1155ReceiverId = "0x4e2312e0";
      const erc165Id = "0x01ffc9a7";
      const unknownId = "0xffffffff";

      expect(await legacy.supportsInterface(erc165Id)).to.equal(true);
      expect(await legacy.supportsInterface(erc721ReceiverId)).to.equal(true);
      expect(await legacy.supportsInterface(erc1155ReceiverId)).to.equal(true);
      expect(await legacy.supportsInterface(unknownId)).to.equal(false);
      expect(await inheritance.supportsInterface(erc165Id)).to.equal(true);
      expect(await inheritance.supportsInterface(erc721ReceiverId)).to.equal(true);
      expect(await inheritance.supportsInterface(erc1155ReceiverId)).to.equal(true);

      await nft.connect(alice).deposit({ value: ethers.parseEther("0.001") });
      await nft.connect(alice)["safeTransferFrom(address,address,uint256)"](alice.address, inheritance.target, 1n);
      expect(await nft.ownerOf(1n)).to.equal(inheritance.target);
      expect(await inheritance.getInheritance()).to.deep.equal([]);
      await nft.connect(alice).deposit({ value: ethers.parseEther("0.001") });
      await nft.connect(alice)["safeTransferFrom(address,address,uint256)"](alice.address, legacy.target, 2n);
      expect(await nft.ownerOf(2n)).to.equal(legacy.target);

      await erc1155.connect(alice).mint(alice.address, 1n, 4n);
      await erc1155.connect(alice).safeTransferFrom(alice.address, inheritance.target, 1n, 1n, "0x");
      expect(await erc1155.balanceOf(inheritance.target, 1n)).to.equal(1n);
      await erc1155.connect(alice).safeTransferFrom(alice.address, legacy.target, 1n, 3n, "0x");
      expect(await erc1155.balanceOf(legacy.target, 1n)).to.equal(3n);
    });
  });

  describe("Legacy user flows", function () {
    it("Flow 1: user buys ability, creates Legacy, tops up USDT, and owner withdraws before heir access time", async function () {
      const { legacy } = await createLegacyThroughFactory(alice, heir.address);
      const amount = 100n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, amount);
      const aliceBalanceBefore = await usdt.balanceOf(alice.address);

      await expect(legacy.connect(alice).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, alice.address, amount);
      expect(await usdt.balanceOf(alice.address)).to.equal(aliceBalanceBefore + amount);
      expect(await legacy.legacy(USDT_ADDRESS)).to.equal(0);
    });

    it("Flow 2: user buys ability, creates Legacy, tops up USDT, time passes, and heir withdraws", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const amount = 100n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, amount);
      await time.increaseTo(heirAccessTime);

      const heirBalanceBefore = await usdt.balanceOf(heir.address);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, amount);
      expect(await usdt.balanceOf(heir.address)).to.equal(heirBalanceBefore + amount);
    });

    it("Flow 3: heir withdraws USDT after time, then owner withdraws zero balance", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const amount = 75n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, amount);
      await time.increaseTo(heirAccessTime);
      await legacy.connect(heir).withdraw(USDT_ADDRESS);

      await expect(legacy.connect(alice).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, alice.address, 0);
    });

    it("Flow 4: user buys ability, creates Legacy, tops up native ETH, and owner withdraws before heir access time", async function () {
      const { legacy } = await createLegacyThroughFactory(alice, heir.address);
      const amount = ethers.parseEther("0.1");

      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, amount, { value: amount });
      await expect(legacy.connect(alice).withdraw(NATIVE_CURRENCY))
        .to.emit(legacy, "Withdrawn")
        .withArgs(NATIVE_CURRENCY, alice.address, amount);
    });

    it("Flow 5: user buys ability, creates Legacy, tops up native ETH, time passes, and heir withdraws", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const amount = ethers.parseEther("0.1");

      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, amount, { value: amount });
      await expect(legacy.connect(heir).withdraw(NATIVE_CURRENCY)).to.be.revertedWith("not allowed");
      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).withdraw(NATIVE_CURRENCY))
        .to.emit(legacy, "Withdrawn")
        .withArgs(NATIVE_CURRENCY, heir.address, amount);
    });

    it("Flow 6: user buys ability, creates Legacy, tops up native ETH, and heir withdraw before time fails", async function () {
      const { legacy } = await createLegacyThroughFactory(alice, heir.address);
      const amount = ethers.parseEther("0.04");

      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, amount, { value: amount });
      await expect(legacy.connect(heir).withdraw(NATIVE_CURRENCY)).to.be.revertedWith("not allowed");
    });

    it("Flow 7: user buys ability, creates Legacy, tops up USDT, and heir withdraw before time fails", async function () {
      const { legacy } = await createLegacyThroughFactory(alice, heir.address);
      const amount = 23n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, amount);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS)).to.be.revertedWith("not allowed");
    });

    it("Flow 8: user buys ability, creates Legacy, owner calls iamAlive, and heir cannot withdraw at old time", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const amount = 24n * 10n ** 6n;
      const extension = 60n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, amount);
      await legacy.connect(alice).iamAlive(extension);
      await time.increaseTo(heirAccessTime);

      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS)).to.be.revertedWith("not allowed");
    });

    it("Flow 9: user buys ability, creates Legacy, owner calls iamAlive, new time passes, and heir withdraws", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const amount = 60n * 10n ** 6n;
      const extension = 60n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, amount);
      await legacy.connect(alice).iamAlive(extension);
      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS)).to.be.revertedWith("not allowed");

      await time.increaseTo(heirAccessTime + extension);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, amount);
    });

    it("Flow 10: owner changes heir before access time, old heir cannot withdraw, and new heir can withdraw", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const amount = 50n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, amount);
      await legacy.connect(alice).changeHeir(bob.address);
      await time.increaseTo(heirAccessTime);

      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS)).to.be.revertedWith("not allowed");
      await expect(legacy.connect(bob).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, bob.address, amount);
    });

    it("Flow 11: user buys ability, creates Legacy, tops up USDT twice, and heir withdraws total balance", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const firstAmount = 20n * 10n ** 6n;
      const secondAmount = 30n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, firstAmount);
      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, secondAmount);
      expect(await legacy.legacy(USDT_ADDRESS)).to.equal(firstAmount + secondAmount);

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, firstAmount + secondAmount);
    });

    it("Flow 12: user buys ability, creates Legacy, tops up ETH twice, and heir withdraws total balance", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const firstAmount = ethers.parseEther("0.03");
      const secondAmount = ethers.parseEther("0.04");

      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, firstAmount, { value: firstAmount });
      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, secondAmount, { value: secondAmount });
      expect(await legacy.legacy(NATIVE_CURRENCY)).to.equal(firstAmount + secondAmount);

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).withdraw(NATIVE_CURRENCY))
        .to.emit(legacy, "Withdrawn")
        .withArgs(NATIVE_CURRENCY, heir.address, firstAmount + secondAmount);
    });

    it("Flow 13: user buys ability, creates Legacy, tops up USDT and ETH, and heir withdraws both separately", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const usdtAmount = 35n * 10n ** 6n;
      const nativeAmount = ethers.parseEther("0.05");
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, usdtAmount);
      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, nativeAmount, { value: nativeAmount });
      await time.increaseTo(heirAccessTime);

      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, usdtAmount);
      await expect(legacy.connect(heir).withdraw(NATIVE_CURRENCY))
        .to.emit(legacy, "Withdrawn")
        .withArgs(NATIVE_CURRENCY, heir.address, nativeAmount);
    });

    it("Flow 14: owner uses execute before heir access time to transfer USDT out", async function () {
      const { legacy } = await createLegacyThroughFactory(alice, heir.address);
      const amount = 45n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, amount);

      const transferData = usdt.interface.encodeFunctionData("transfer", [bob.address, amount]);
      await expect(legacy.connect(alice).execute(USDT_ADDRESS, 0, transferData))
        .to.emit(legacy, "Executed")
        .withArgs(USDT_ADDRESS, 0);
      expect(await usdt.balanceOf(legacy.target)).to.equal(0);
    });

    it("Flow 15: heir tries execute before time and fails, then owner executes successfully", async function () {
      const { legacy } = await createLegacyThroughFactory(alice, heir.address);
      const amount = 13n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, amount);
      const transferData = usdt.interface.encodeFunctionData("transfer", [bob.address, amount]);

      await expect(legacy.connect(heir).execute(USDT_ADDRESS, 0, transferData)).to.be.revertedWith("not allowed");
      await expect(legacy.connect(alice).execute(USDT_ADDRESS, 0, transferData))
        .to.emit(legacy, "Executed")
        .withArgs(USDT_ADDRESS, 0);
    });

    it("Flow 16: heir uses execute after access time to transfer USDT out", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const amount = 45n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, amount);

      const transferData = usdt.interface.encodeFunctionData("transfer", [bob.address, amount]);
      await expect(legacy.connect(heir).execute(USDT_ADDRESS, 0, transferData)).to.be.revertedWith("not allowed");
      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).execute(USDT_ADDRESS, 0, transferData))
        .to.emit(legacy, "Executed")
        .withArgs(USDT_ADDRESS, 0);
    });

    it("Flow 17: owner uses execute before heir access time to send ETH out", async function () {
      const { legacy } = await createLegacyThroughFactory(alice, heir.address);
      const amount = ethers.parseEther("0.05");

      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, amount, { value: amount });
      await expect(legacy.connect(alice).execute(bob.address, amount, "0x"))
        .to.emit(legacy, "Executed")
        .withArgs(bob.address, amount);
      expect(await ethers.provider.getBalance(legacy.target)).to.equal(0);
    });

    it("Flow 18: heir uses execute after access time to send ETH out", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const amount = ethers.parseEther("0.05");

      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, amount, { value: amount });
      await expect(legacy.connect(heir).execute(bob.address, amount, "0x")).to.be.revertedWith("not allowed");
      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).execute(bob.address, amount, "0x"))
        .to.emit(legacy, "Executed")
        .withArgs(bob.address, amount);
    });

    it("Flow 19: whitelisted owner creates Legacy without factory fee, tops up USDT, and withdraws", async function () {
      const { legacy, localFactory } = await createLegacyThroughFactory(owner, heir.address);
      const amount = 25n * 10n ** 6n;
      await fundUsdt(owner.address, amount);
      await usdt.connect(owner).approve(legacy.target, ethers.MaxUint256);

      expect(await localFactory.paidContractLimit(owner.address)).to.equal(0);
      await legacy.connect(owner).topUpLegacy(USDT_ADDRESS, amount);
      await expect(legacy.connect(owner).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, owner.address, amount);
    });

    it("Flow 20: non-whitelisted user pays once for 10 Legacy contracts and pays again on the 11th", async function () {
      const localFactory = await deployLocalFactory();
      await maxApprove(alice, localFactory.target.toString(), [USDT_ADDRESS]);
      const ownerBalanceBefore = await usdt.balanceOf(owner.address);
      const heirAccessTime = BigInt(await time.latest()) + 60n;

      for (let i = 0; i < 10; i++) {
        await localFactory.connect(alice).createLegacy(heir.address, heirAccessTime);
      }

      expect(await localFactory.getUserContractsCount(alice.address)).to.equal(10);
      expect(await usdt.balanceOf(owner.address)).to.equal(ownerBalanceBefore + CREATION_FEE);

      await localFactory.connect(alice).createLegacy(heir.address, heirAccessTime);
      expect(await localFactory.getUserContractsCount(alice.address)).to.equal(11);
      expect(await usdt.balanceOf(owner.address)).to.equal(ownerBalanceBefore + CREATION_FEE * 2n);
    });
  });

  describe("Legacy additional user flows", function () {
    it("Flow 21: owner changes heir multiple times and only the final heir can withdraw USDT", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const amount = 11n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, amount);
      await legacy.connect(alice).changeHeir(bob.address);
      await legacy.connect(alice).changeHeir(owner.address);

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(bob).withdraw(USDT_ADDRESS)).to.be.revertedWith("not allowed");
      await expect(legacy.connect(owner).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, owner.address, amount);
    });

    it("Flow 22: owner tops up ETH, calls iamAlive twice, and heir withdraws after final extended time", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const amount = ethers.parseEther("0.02");
      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, amount, { value: amount });
      await legacy.connect(alice).iamAlive(30);
      await legacy.connect(alice).iamAlive(40);

      await time.increaseTo(heirAccessTime + 30n);
      await expect(legacy.connect(heir).withdraw(NATIVE_CURRENCY)).to.be.revertedWith("not allowed");
      await time.increaseTo(heirAccessTime + 70n);
      await expect(legacy.connect(heir).withdraw(NATIVE_CURRENCY))
        .to.emit(legacy, "Withdrawn")
        .withArgs(NATIVE_CURRENCY, heir.address, amount);
    });

    it("Flow 23: owner tops up USDT, calls iamAlive, and owner withdraws before extended heir time", async function () {
      const { legacy } = await createLegacyThroughFactory(alice, heir.address);
      const amount = 12n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, amount);
      await legacy.connect(alice).iamAlive(120);

      await expect(legacy.connect(alice).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, alice.address, amount);
    });

    it("Flow 24: heir tries to withdraw ETH before time, owner changes heir, and new heir still must wait", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const amount = ethers.parseEther("0.021");
      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, amount, { value: amount });
      await legacy.connect(alice).changeHeir(bob.address);

      await expect(legacy.connect(bob).withdraw(NATIVE_CURRENCY)).to.be.revertedWith("not allowed");
      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(bob).withdraw(NATIVE_CURRENCY))
        .to.emit(legacy, "Withdrawn")
        .withArgs(NATIVE_CURRENCY, bob.address, amount);
    });

    it("Flow 25: owner partially drains USDT with execute and heir withdraws remaining USDT after time", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const totalAmount = 30n * 10n ** 6n;
      const partialAmount = 10n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, totalAmount);
      const transferData = usdt.interface.encodeFunctionData("transfer", [bob.address, partialAmount]);
      await legacy.connect(alice).execute(USDT_ADDRESS, 0, transferData);

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, totalAmount - partialAmount);
    });

    it("Flow 26: owner partially drains ETH with execute and heir withdraws remaining ETH after time", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const totalAmount = ethers.parseEther("0.03");
      const partialAmount = ethers.parseEther("0.01");
      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, totalAmount, { value: totalAmount });
      await legacy.connect(alice).execute(bob.address, partialAmount, "0x");

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).withdraw(NATIVE_CURRENCY))
        .to.emit(legacy, "Withdrawn")
        .withArgs(NATIVE_CURRENCY, heir.address, totalAmount - partialAmount);
    });

    it("Flow 27: heir uses execute after time to send part of USDT and then withdraws the rest", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const totalAmount = 31n * 10n ** 6n;
      const partialAmount = 12n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, totalAmount);
      const transferData = usdt.interface.encodeFunctionData("transfer", [bob.address, partialAmount]);

      await time.increaseTo(heirAccessTime);
      await legacy.connect(heir).execute(USDT_ADDRESS, 0, transferData);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, totalAmount - partialAmount);
    });

    it("Flow 28: heir uses execute after time to send part of ETH and then withdraws the rest", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const totalAmount = ethers.parseEther("0.033");
      const partialAmount = ethers.parseEther("0.011");
      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, totalAmount, { value: totalAmount });

      await time.increaseTo(heirAccessTime);
      await legacy.connect(heir).execute(bob.address, partialAmount, "0x");
      await expect(legacy.connect(heir).withdraw(NATIVE_CURRENCY))
        .to.emit(legacy, "Withdrawn")
        .withArgs(NATIVE_CURRENCY, heir.address, totalAmount - partialAmount);
    });

    it("Flow 29: owner withdraws all USDT and heir later receives zero USDT", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const amount = 14n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, amount);
      await legacy.connect(alice).withdraw(USDT_ADDRESS);

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, 0);
    });

    it("Flow 30: owner withdraws all ETH and heir later receives zero ETH", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const amount = ethers.parseEther("0.022");
      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, amount, { value: amount });
      await legacy.connect(alice).withdraw(NATIVE_CURRENCY);

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).withdraw(NATIVE_CURRENCY))
        .to.emit(legacy, "Withdrawn")
        .withArgs(NATIVE_CURRENCY, heir.address, 0);
    });

    it("Flow 31: owner tops up more USDT after heir access time and heir withdraws full total", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const firstAmount = 15n * 10n ** 6n;
      const secondAmount = 16n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, firstAmount);
      await time.increaseTo(heirAccessTime);
      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, secondAmount);

      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, firstAmount + secondAmount);
    });

    it("Flow 32: owner tops up more ETH after heir access time and heir withdraws full total", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const firstAmount = ethers.parseEther("0.012");
      const secondAmount = ethers.parseEther("0.013");
      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, firstAmount, { value: firstAmount });
      await time.increaseTo(heirAccessTime);
      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, secondAmount, { value: secondAmount });

      await expect(legacy.connect(heir).withdraw(NATIVE_CURRENCY))
        .to.emit(legacy, "Withdrawn")
        .withArgs(NATIVE_CURRENCY, heir.address, firstAmount + secondAmount);
    });

    it("Flow 33: owner still can withdraw USDT after access time before heir acts", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const amount = 17n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, amount);
      await time.increaseTo(heirAccessTime);

      await expect(legacy.connect(alice).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, alice.address, amount);
    });

    it("Flow 34: owner still can execute ETH transfer after access time before heir acts", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const amount = ethers.parseEther("0.023");
      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, amount, { value: amount });
      await time.increaseTo(heirAccessTime);

      await expect(legacy.connect(alice).execute(bob.address, amount, "0x"))
        .to.emit(legacy, "Executed")
        .withArgs(bob.address, amount);
    });

    it("Flow 35: heir withdraws USDT, owner tops up again, and heir withdraws new USDT", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const firstAmount = 18n * 10n ** 6n;
      const secondAmount = 19n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, firstAmount);
      await time.increaseTo(heirAccessTime);
      await legacy.connect(heir).withdraw(USDT_ADDRESS);
      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, secondAmount);

      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, secondAmount);
    });

    it("Flow 36: heir withdraws ETH, owner tops up again, and heir withdraws new ETH", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const firstAmount = ethers.parseEther("0.014");
      const secondAmount = ethers.parseEther("0.015");
      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, firstAmount, { value: firstAmount });
      await time.increaseTo(heirAccessTime);
      await legacy.connect(heir).withdraw(NATIVE_CURRENCY);
      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, secondAmount, { value: secondAmount });

      await expect(legacy.connect(heir).withdraw(NATIVE_CURRENCY))
        .to.emit(legacy, "Withdrawn")
        .withArgs(NATIVE_CURRENCY, heir.address, secondAmount);
    });

    it("Flow 37: after access time owner changes heir and only new heir can withdraw USDT", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const amount = 21n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, amount);
      await time.increaseTo(heirAccessTime);
      await legacy.connect(alice).changeHeir(bob.address);

      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS)).to.be.revertedWith("not allowed");
      await expect(legacy.connect(bob).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, bob.address, amount);
    });

    it("Flow 38: owner moves USDT with execute and heir later withdraws only ETH", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const usdtAmount = 22n * 10n ** 6n;
      const nativeAmount = ethers.parseEther("0.024");
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, usdtAmount);
      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, nativeAmount, { value: nativeAmount });
      const transferData = usdt.interface.encodeFunctionData("transfer", [bob.address, usdtAmount]);
      await legacy.connect(alice).execute(USDT_ADDRESS, 0, transferData);

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).withdraw(NATIVE_CURRENCY))
        .to.emit(legacy, "Withdrawn")
        .withArgs(NATIVE_CURRENCY, heir.address, nativeAmount);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, 0);
    });

    it("Flow 39: heir withdraws two ERC20 balances, USDT and USDC, separately after time", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const usdtAmount = 23n * 10n ** 6n;
      const usdcAmount = 24n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await usdc.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, usdtAmount);
      await legacy.connect(alice).topUpLegacy(USDC_ADDRESS, usdcAmount);
      expect(await legacy.legacy(USDT_ADDRESS)).to.equal(usdtAmount);
      expect(await legacy.legacy(USDC_ADDRESS)).to.equal(usdcAmount);

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, usdtAmount);
      await expect(legacy.connect(heir).withdraw(USDC_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDC_ADDRESS, heir.address, usdcAmount);
    });

    it("Flow 40: heir withdraws USDT, USDC, and ETH separately after time", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const usdtAmount = 24n * 10n ** 6n;
      const usdcAmount = 25n * 10n ** 6n;
      const nativeAmount = ethers.parseEther("0.016");
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await usdc.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, usdtAmount);
      await legacy.connect(alice).topUpLegacy(USDC_ADDRESS, usdcAmount);
      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, nativeAmount, { value: nativeAmount });

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, usdtAmount);
      await expect(legacy.connect(heir).withdraw(USDC_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDC_ADDRESS, heir.address, usdcAmount);
      await expect(legacy.connect(heir).withdraw(NATIVE_CURRENCY))
        .to.emit(legacy, "Withdrawn")
        .withArgs(NATIVE_CURRENCY, heir.address, nativeAmount);
    });

    it("Flow 41: owner withdraws USDT before time and heir later withdraws USDC and ETH", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const usdtAmount = 25n * 10n ** 6n;
      const usdcAmount = 26n * 10n ** 6n;
      const nativeAmount = ethers.parseEther("0.017");
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await usdc.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, usdtAmount);
      await legacy.connect(alice).topUpLegacy(USDC_ADDRESS, usdcAmount);
      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, nativeAmount, { value: nativeAmount });
      await legacy.connect(alice).withdraw(USDT_ADDRESS);

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).withdraw(USDC_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDC_ADDRESS, heir.address, usdcAmount);
      await expect(legacy.connect(heir).withdraw(NATIVE_CURRENCY))
        .to.emit(legacy, "Withdrawn")
        .withArgs(NATIVE_CURRENCY, heir.address, nativeAmount);
    });

    it("Flow 42: owner withdraws USDC before time and heir later withdraws USDT", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const usdtAmount = 26n * 10n ** 6n;
      const usdcAmount = 27n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await usdc.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, usdtAmount);
      await legacy.connect(alice).topUpLegacy(USDC_ADDRESS, usdcAmount);
      await legacy.connect(alice).withdraw(USDC_ADDRESS);

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, usdtAmount);
    });

    it("Flow 43: owner withdraws ETH before time and heir later withdraws both ERC20 tokens", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const usdtAmount = 27n * 10n ** 6n;
      const usdcAmount = 28n * 10n ** 6n;
      const nativeAmount = ethers.parseEther("0.018");
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await usdc.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, usdtAmount);
      await legacy.connect(alice).topUpLegacy(USDC_ADDRESS, usdcAmount);
      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, nativeAmount, { value: nativeAmount });
      await legacy.connect(alice).withdraw(NATIVE_CURRENCY);

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, usdtAmount);
      await expect(legacy.connect(heir).withdraw(USDC_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDC_ADDRESS, heir.address, usdcAmount);
    });

    it("Flow 44: owner partially drains USDT and heir withdraws remaining USDT plus full USDC", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const usdtAmount = 28n * 10n ** 6n;
      const usdtPartial = 9n * 10n ** 6n;
      const usdcAmount = 29n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await usdc.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, usdtAmount);
      await legacy.connect(alice).topUpLegacy(USDC_ADDRESS, usdcAmount);
      const transferData = usdt.interface.encodeFunctionData("transfer", [bob.address, usdtPartial]);
      await legacy.connect(alice).execute(USDT_ADDRESS, 0, transferData);

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, usdtAmount - usdtPartial);
      await expect(legacy.connect(heir).withdraw(USDC_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDC_ADDRESS, heir.address, usdcAmount);
    });

    it("Flow 45: owner partially drains USDC and heir withdraws full USDT plus remaining USDC", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const usdtAmount = 29n * 10n ** 6n;
      const usdcAmount = 30n * 10n ** 6n;
      const usdcPartial = 10n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await usdc.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, usdtAmount);
      await legacy.connect(alice).topUpLegacy(USDC_ADDRESS, usdcAmount);
      const transferData = usdc.interface.encodeFunctionData("transfer", [bob.address, usdcPartial]);
      await legacy.connect(alice).execute(USDC_ADDRESS, 0, transferData);

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, usdtAmount);
      await expect(legacy.connect(heir).withdraw(USDC_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDC_ADDRESS, heir.address, usdcAmount - usdcPartial);
    });

    it("Flow 46: heir executes part of USDT and withdraws remaining USDT plus full USDC", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const usdtAmount = 30n * 10n ** 6n;
      const usdtPartial = 11n * 10n ** 6n;
      const usdcAmount = 31n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await usdc.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, usdtAmount);
      await legacy.connect(alice).topUpLegacy(USDC_ADDRESS, usdcAmount);
      const transferData = usdt.interface.encodeFunctionData("transfer", [bob.address, usdtPartial]);

      await time.increaseTo(heirAccessTime);
      await legacy.connect(heir).execute(USDT_ADDRESS, 0, transferData);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, usdtAmount - usdtPartial);
      await expect(legacy.connect(heir).withdraw(USDC_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDC_ADDRESS, heir.address, usdcAmount);
    });

    it("Flow 47: heir executes part of USDC and withdraws full USDT plus remaining USDC", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const usdtAmount = 31n * 10n ** 6n;
      const usdcAmount = 32n * 10n ** 6n;
      const usdcPartial = 12n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await usdc.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, usdtAmount);
      await legacy.connect(alice).topUpLegacy(USDC_ADDRESS, usdcAmount);
      const transferData = usdc.interface.encodeFunctionData("transfer", [bob.address, usdcPartial]);

      await time.increaseTo(heirAccessTime);
      await legacy.connect(heir).execute(USDC_ADDRESS, 0, transferData);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, usdtAmount);
      await expect(legacy.connect(heir).withdraw(USDC_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDC_ADDRESS, heir.address, usdcAmount - usdcPartial);
    });

    it("Flow 48: heir withdraws ETH, USDC, and USDT in reverse order after time", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const usdtAmount = 32n * 10n ** 6n;
      const usdcAmount = 33n * 10n ** 6n;
      const nativeAmount = ethers.parseEther("0.019");
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await usdc.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, usdtAmount);
      await legacy.connect(alice).topUpLegacy(USDC_ADDRESS, usdcAmount);
      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, nativeAmount, { value: nativeAmount });

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).withdraw(NATIVE_CURRENCY))
        .to.emit(legacy, "Withdrawn")
        .withArgs(NATIVE_CURRENCY, heir.address, nativeAmount);
      await expect(legacy.connect(heir).withdraw(USDC_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDC_ADDRESS, heir.address, usdcAmount);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, usdtAmount);
    });

    it("Flow 49: owner changes heir and new heir withdraws both ERC20 tokens after time", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const usdtAmount = 33n * 10n ** 6n;
      const usdcAmount = 34n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await usdc.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, usdtAmount);
      await legacy.connect(alice).topUpLegacy(USDC_ADDRESS, usdcAmount);
      await legacy.connect(alice).changeHeir(bob.address);

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS)).to.be.revertedWith("not allowed");
      await expect(legacy.connect(bob).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, bob.address, usdtAmount);
      await expect(legacy.connect(bob).withdraw(USDC_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDC_ADDRESS, bob.address, usdcAmount);
    });

    it("Flow 50: iamAlive delays access to USDT, USDC, and ETH", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const usdtAmount = 34n * 10n ** 6n;
      const usdcAmount = 35n * 10n ** 6n;
      const nativeAmount = ethers.parseEther("0.02");
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await usdc.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, usdtAmount);
      await legacy.connect(alice).topUpLegacy(USDC_ADDRESS, usdcAmount);
      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, nativeAmount, { value: nativeAmount });
      await legacy.connect(alice).iamAlive(90);

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS)).to.be.revertedWith("not allowed");
      await time.increaseTo(heirAccessTime + 90n);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, usdtAmount);
      await expect(legacy.connect(heir).withdraw(USDC_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDC_ADDRESS, heir.address, usdcAmount);
      await expect(legacy.connect(heir).withdraw(NATIVE_CURRENCY))
        .to.emit(legacy, "Withdrawn")
        .withArgs(NATIVE_CURRENCY, heir.address, nativeAmount);
    });

    it("Flow 51: owner tops up USDC after access time and heir withdraws both ERC20 tokens", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const usdtAmount = 35n * 10n ** 6n;
      const usdcAmount = 36n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await usdc.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, usdtAmount);
      await time.increaseTo(heirAccessTime);
      await legacy.connect(alice).topUpLegacy(USDC_ADDRESS, usdcAmount);

      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, usdtAmount);
      await expect(legacy.connect(heir).withdraw(USDC_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDC_ADDRESS, heir.address, usdcAmount);
    });

    it("Flow 52: owner withdraws both ERC20 tokens before time and heir later receives zero events", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const usdtAmount = 36n * 10n ** 6n;
      const usdcAmount = 37n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await usdc.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, usdtAmount);
      await legacy.connect(alice).topUpLegacy(USDC_ADDRESS, usdcAmount);
      await legacy.connect(alice).withdraw(USDT_ADDRESS);
      await legacy.connect(alice).withdraw(USDC_ADDRESS);

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, 0);
      await expect(legacy.connect(heir).withdraw(USDC_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDC_ADDRESS, heir.address, 0);
    });

    it("Flow 53: owner executes all USDT out and heir later receives zero USDT plus full USDC", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const usdtAmount = 37n * 10n ** 6n;
      const usdcAmount = 38n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await usdc.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, usdtAmount);
      await legacy.connect(alice).topUpLegacy(USDC_ADDRESS, usdcAmount);
      const transferData = usdt.interface.encodeFunctionData("transfer", [bob.address, usdtAmount]);
      await legacy.connect(alice).execute(USDT_ADDRESS, 0, transferData);

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, 0);
      await expect(legacy.connect(heir).withdraw(USDC_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDC_ADDRESS, heir.address, usdcAmount);
    });

    it("Flow 54: owner executes all USDC out and heir later receives full USDT plus zero USDC", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const usdtAmount = 38n * 10n ** 6n;
      const usdcAmount = 39n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await usdc.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, usdtAmount);
      await legacy.connect(alice).topUpLegacy(USDC_ADDRESS, usdcAmount);
      const transferData = usdc.interface.encodeFunctionData("transfer", [bob.address, usdcAmount]);
      await legacy.connect(alice).execute(USDC_ADDRESS, 0, transferData);

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, usdtAmount);
      await expect(legacy.connect(heir).withdraw(USDC_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDC_ADDRESS, heir.address, 0);
    });

    it("Flow 55: heir withdraws USDT, owner tops up more USDC, and heir withdraws total USDC", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const usdtAmount = 39n * 10n ** 6n;
      const firstUsdcAmount = 40n * 10n ** 6n;
      const secondUsdcAmount = 41n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await usdc.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, usdtAmount);
      await legacy.connect(alice).topUpLegacy(USDC_ADDRESS, firstUsdcAmount);
      await time.increaseTo(heirAccessTime);
      await legacy.connect(heir).withdraw(USDT_ADDRESS);
      await legacy.connect(alice).topUpLegacy(USDC_ADDRESS, secondUsdcAmount);

      await expect(legacy.connect(heir).withdraw(USDC_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDC_ADDRESS, heir.address, firstUsdcAmount + secondUsdcAmount);
    });

    it("Flow 56: owner changes heir after access time and new heir withdraws all assets", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const usdtAmount = 40n * 10n ** 6n;
      const usdcAmount = 42n * 10n ** 6n;
      const nativeAmount = ethers.parseEther("0.021");
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await usdc.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, usdtAmount);
      await legacy.connect(alice).topUpLegacy(USDC_ADDRESS, usdcAmount);
      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, nativeAmount, { value: nativeAmount });
      await time.increaseTo(heirAccessTime);
      await legacy.connect(alice).changeHeir(bob.address);

      await expect(legacy.connect(bob).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, bob.address, usdtAmount);
      await expect(legacy.connect(bob).withdraw(USDC_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDC_ADDRESS, bob.address, usdcAmount);
      await expect(legacy.connect(bob).withdraw(NATIVE_CURRENCY))
        .to.emit(legacy, "Withdrawn")
        .withArgs(NATIVE_CURRENCY, bob.address, nativeAmount);
    });

    it("Flow 57: heir executes ETH after time and withdraws both ERC20 tokens", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const usdtAmount = 41n * 10n ** 6n;
      const usdcAmount = 43n * 10n ** 6n;
      const nativeAmount = ethers.parseEther("0.022");
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await usdc.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, usdtAmount);
      await legacy.connect(alice).topUpLegacy(USDC_ADDRESS, usdcAmount);
      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, nativeAmount, { value: nativeAmount });

      await time.increaseTo(heirAccessTime);
      await legacy.connect(heir).execute(bob.address, nativeAmount, "0x");
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, usdtAmount);
      await expect(legacy.connect(heir).withdraw(USDC_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDC_ADDRESS, heir.address, usdcAmount);
    });

    it("Flow 58: owner moves USDT, withdraws USDC, and heir later withdraws only ETH", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const usdtAmount = 42n * 10n ** 6n;
      const usdcAmount = 44n * 10n ** 6n;
      const nativeAmount = ethers.parseEther("0.023");
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await usdc.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, usdtAmount);
      await legacy.connect(alice).topUpLegacy(USDC_ADDRESS, usdcAmount);
      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, nativeAmount, { value: nativeAmount });
      const transferData = usdt.interface.encodeFunctionData("transfer", [bob.address, usdtAmount]);
      await legacy.connect(alice).execute(USDT_ADDRESS, 0, transferData);
      await legacy.connect(alice).withdraw(USDC_ADDRESS);

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).withdraw(NATIVE_CURRENCY))
        .to.emit(legacy, "Withdrawn")
        .withArgs(NATIVE_CURRENCY, heir.address, nativeAmount);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, 0);
      await expect(legacy.connect(heir).withdraw(USDC_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDC_ADDRESS, heir.address, 0);
    });

    it("Flow 59: heir withdraws topped-up and directly sent USDT after time", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const topUpAmount = 43n * 10n ** 6n;
      const directAmount = 5n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, topUpAmount);
      await usdt.connect(alice).transfer(legacy.target, directAmount);
      expect(await legacy.legacy(USDT_ADDRESS)).to.equal(topUpAmount);

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, topUpAmount + directAmount);
    });

    it("Flow 60: heir withdraws topped-up and directly sent ETH after time", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const topUpAmount = ethers.parseEther("0.024");
      const directAmount = ethers.parseEther("0.006");

      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, topUpAmount, { value: topUpAmount });
      await alice.sendTransaction({ to: legacy.target, value: directAmount });
      expect(await legacy.legacy(NATIVE_CURRENCY)).to.equal(topUpAmount);

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).withdraw(NATIVE_CURRENCY))
        .to.emit(legacy, "Withdrawn")
        .withArgs(NATIVE_CURRENCY, heir.address, topUpAmount + directAmount);
    });

    it("Flow 61: third-party direct ETH can be withdrawn by heir only after access time", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const amount = ethers.parseEther("0.007");

      await bob.sendTransaction({ to: legacy.target, value: amount });
      await expect(legacy.connect(heir).withdraw(NATIVE_CURRENCY)).to.be.revertedWith("not allowed");

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).withdraw(NATIVE_CURRENCY))
        .to.emit(legacy, "Withdrawn")
        .withArgs(NATIVE_CURRENCY, heir.address, amount);
    });

    it("Flow 62: random third party cannot withdraw USDT before or after access time", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const amount = 44n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, amount);

      await expect(legacy.connect(bob).withdraw(USDT_ADDRESS)).to.be.revertedWith("not allowed");
      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(bob).withdraw(USDT_ADDRESS)).to.be.revertedWith("not allowed");
    });

    it("Flow 63: old heir cannot execute after owner changes heir", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const amount = 45n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, amount);
      await legacy.connect(alice).changeHeir(bob.address);
      const transferData = usdt.interface.encodeFunctionData("transfer", [owner.address, amount]);

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).execute(USDT_ADDRESS, 0, transferData)).to.be.revertedWith("not allowed");
    });

    it("Flow 64: heir withdraws one token, owner changes heir, and new heir withdraws another token", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const usdtAmount = 46n * 10n ** 6n;
      const usdcAmount = 45n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await usdc.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, usdtAmount);
      await legacy.connect(alice).topUpLegacy(USDC_ADDRESS, usdcAmount);
      await time.increaseTo(heirAccessTime);
      await legacy.connect(heir).withdraw(USDT_ADDRESS);
      await legacy.connect(alice).changeHeir(bob.address);

      await expect(legacy.connect(bob).withdraw(USDC_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDC_ADDRESS, bob.address, usdcAmount);
    });

    it("Flow 65: heir withdraws USDT and owner withdraws remaining USDC", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const usdtAmount = 47n * 10n ** 6n;
      const usdcAmount = 46n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await usdc.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, usdtAmount);
      await legacy.connect(alice).topUpLegacy(USDC_ADDRESS, usdcAmount);
      await time.increaseTo(heirAccessTime);
      await legacy.connect(heir).withdraw(USDT_ADDRESS);

      await expect(legacy.connect(alice).withdraw(USDC_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDC_ADDRESS, alice.address, usdcAmount);
    });

    it("Flow 66: owner can call iamAlive after access time and delay heir again", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const amount = 48n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, amount);

      await time.increaseTo(heirAccessTime);
      await legacy.connect(alice).iamAlive(120);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS)).to.be.revertedWith("not allowed");

      await time.increaseTo(heirAccessTime + 120n);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, amount);
    });

    it("Flow 67: heir withdraws, owner delays again, tops up, and heir waits for new time", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const firstAmount = 49n * 10n ** 6n;
      const secondAmount = 50n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, firstAmount);
      await time.increaseTo(heirAccessTime);
      await legacy.connect(heir).withdraw(USDT_ADDRESS);
      await legacy.connect(alice).iamAlive(120);
      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, secondAmount);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS)).to.be.revertedWith("not allowed");

      await time.increaseTo(heirAccessTime + 120n);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, secondAmount);
    });

    it("Flow 68: new owner can withdraw USDT after ownership transfer", async function () {
      const { legacy } = await createLegacyThroughFactory(alice, heir.address);
      const amount = 51n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, amount);
      await legacy.connect(alice).transferOwnership(bob.address);

      await expect(legacy.connect(bob).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, bob.address, amount);
    });

    it("Flow 69: old owner loses top up, withdraw, execute, and heir-change rights after transfer", async function () {
      const { legacy } = await createLegacyThroughFactory(alice, heir.address);
      const amount = 52n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, amount);
      await legacy.connect(alice).transferOwnership(bob.address);
      const transferData = usdt.interface.encodeFunctionData("transfer", [owner.address, amount]);

      await expect(legacy.connect(alice).topUpLegacy(USDT_ADDRESS, 1n)).to.be.revertedWith(
        "Ownable: caller is not the owner"
      );
      await expect(legacy.connect(alice).withdraw(USDT_ADDRESS)).to.be.revertedWith("not allowed");
      await expect(legacy.connect(alice).execute(USDT_ADDRESS, 0, transferData)).to.be.revertedWith("not allowed");
      await expect(legacy.connect(alice).changeHeir(owner.address)).to.be.revertedWith(
        "Ownable: caller is not the owner"
      );
    });

    it("Flow 70: after ownership renounce, heir still withdraws only after access time", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const amount = 53n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, amount);
      await legacy.connect(alice).renounceOwnership();

      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS)).to.be.revertedWith("not allowed");
      await expect(legacy.connect(alice).withdraw(USDT_ADDRESS)).to.be.revertedWith("not allowed");

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, amount);
    });

    it("Flow 71: contract heir can withdraw ERC20 but rejects native ETH", async function () {
      await setNativeBalance(USDT_ADDRESS, ethers.parseEther("1"));
      await impersonateAccount(USDT_ADDRESS);
      const contractHeir = await ethers.getSigner(USDT_ADDRESS);
      const heirAccessTime = BigInt(await time.latest()) + 60n;
      const legacy = await deployLegacy(alice.address, USDT_ADDRESS, heirAccessTime);
      const usdtAmount = 54n * 10n ** 6n;
      const nativeAmount = ethers.parseEther("0.001");
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, usdtAmount);
      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, nativeAmount, { value: nativeAmount });
      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(contractHeir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, USDT_ADDRESS, usdtAmount);
      await expect(legacy.connect(contractHeir).withdraw(NATIVE_CURRENCY)).to.be.revertedWithoutReason();
    });

    it("Flow 72: execute can reduce actual USDT balance while legacy accounting stays higher", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const amount = 55n * 10n ** 6n;
      const partialAmount = 15n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, amount);
      const transferData = usdt.interface.encodeFunctionData("transfer", [bob.address, partialAmount]);
      await legacy.connect(alice).execute(USDT_ADDRESS, 0, transferData);
      expect(await legacy.legacy(USDT_ADDRESS)).to.equal(amount);

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, amount - partialAmount);
    });

    it("Flow 73: failed execute keeps USDT balance and legacy accounting unchanged", async function () {
      const { legacy } = await createLegacyThroughFactory(alice, heir.address);
      const amount = 56n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, amount);
      const badTransferData = usdt.interface.encodeFunctionData("transfer", [bob.address, amount + 1n]);

      await expect(legacy.connect(alice).execute(USDT_ADDRESS, 0, badTransferData)).to.be.revertedWith(
        "execute failed"
      );
      expect(await usdt.balanceOf(legacy.target)).to.equal(amount);
      expect(await legacy.legacy(USDT_ADDRESS)).to.equal(amount);
    });

    it("Flow 74: execute with more ETH than contract balance fails", async function () {
      const { legacy } = await createLegacyThroughFactory(alice, heir.address);
      const amount = ethers.parseEther("0.002");
      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, amount, { value: amount });

      await expect(legacy.connect(alice).execute(bob.address, amount + 1n, "0x")).to.be.revertedWith("execute failed");
      expect(await ethers.provider.getBalance(legacy.target)).to.equal(amount);
    });

    it("Flow 75: execute with ERC20 transfer larger than token balance fails", async function () {
      const { legacy } = await createLegacyThroughFactory(alice, heir.address);
      const amount = 57n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, amount);
      const transferData = usdt.interface.encodeFunctionData("transfer", [bob.address, amount + 1n]);

      await expect(legacy.connect(alice).execute(USDT_ADDRESS, 0, transferData)).to.be.revertedWith("execute failed");
    });

    it("Flow 76: heir cannot top up USDT", async function () {
      const { legacy } = await createLegacyThroughFactory(alice, heir.address);
      const amount = 1n * 10n ** 6n;
      await fundUsdt(heir.address, amount);
      await usdt.connect(heir).approve(legacy.target, ethers.MaxUint256);

      await expect(legacy.connect(heir).topUpLegacy(USDT_ADDRESS, amount)).to.be.revertedWith(
        "Ownable: caller is not the owner"
      );
    });

    it("Flow 77: ERC20 top up rejects native value", async function () {
      const { legacy } = await createLegacyThroughFactory(alice, heir.address);
      const amount = 1n * 10n ** 6n;
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);

      await expect(legacy.connect(alice).topUpLegacy(USDT_ADDRESS, amount, { value: 1n })).to.be.revertedWith(
        "native not allowed"
      );
    });

    it("Flow 78: native top up rejects wrong msg.value", async function () {
      const { legacy } = await createLegacyThroughFactory(alice, heir.address);
      const amount = ethers.parseEther("0.003");

      await expect(
        legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, amount, { value: amount - 1n })
      ).to.be.revertedWith("invalid native amount");
    });

    it("Flow 79: heir redeems an NFT position from Legacy and receives principal plus rewards", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const NftYieldProject = await ethers.getContractFactory("NftYieldProject");
      const project = (await NftYieldProject.connect(alice).deploy()) as any;
      await project.waitForDeployment();
      const principalAmount = ethers.parseEther("0.03");
      const rewardAmount = ethers.parseEther("0.01");
      const tokenId = 1n;

      await expect(project.connect(alice).deposit({ value: principalAmount }))
        .to.emit(project, "PositionCreated")
        .withArgs(alice.address, tokenId, principalAmount);
      await project.connect(alice).addReward(tokenId, { value: rewardAmount });
      await project.connect(alice).transferFrom(alice.address, legacy.target, tokenId);
      expect(await project.ownerOf(tokenId)).to.equal(legacy.target);

      const redeemData = project.interface.encodeFunctionData("redeem", [tokenId, heir.address]);
      await expect(legacy.connect(heir).execute(project.target, 0, redeemData)).to.be.revertedWith("not allowed");

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).execute(project.target, 0, redeemData))
        .to.emit(project, "PositionRedeemed")
        .withArgs(legacy.target, heir.address, tokenId, principalAmount, rewardAmount)
        .and.to.emit(legacy, "Executed")
        .withArgs(project.target, 0);
      await expect(project.ownerOf(tokenId)).to.be.revertedWith("ERC721: invalid token ID");
    });

    async function deployNftProject() {
      const NftYieldProject = await ethers.getContractFactory("NftYieldProject");
      const project = (await NftYieldProject.connect(alice).deploy()) as any;
      await project.waitForDeployment();
      return project;
    }

    async function mintNft(project: any, signer: SignerWithAddress = alice) {
      const tokenId = BigInt(await project.nextTokenId()) + 1n;
      await project.connect(signer).deposit({ value: ethers.parseEther("0.001") });
      return tokenId;
    }

    async function safeTransferNftToLegacy(project: any, tokenId: bigint, legacy: any, signer: SignerWithAddress = alice) {
      await project
        .connect(signer)
        ["safeTransferFrom(address,address,uint256)"](signer.address, legacy.target, tokenId);
      expect(await project.ownerOf(tokenId)).to.equal(legacy.target);
    }

    function erc721TransferData(project: any, to: string, tokenId: bigint) {
      return project.interface.encodeFunctionData("safeTransferFrom(address,address,uint256)", [
        ethers.ZeroAddress,
        to,
        tokenId,
      ]);
    }

    async function executeErc721Transfer(legacy: any, project: any, signer: SignerWithAddress, to: string, tokenId: bigint) {
      const data = project.interface.encodeFunctionData("safeTransferFrom(address,address,uint256)", [
        legacy.target,
        to,
        tokenId,
      ]);
      await legacy.connect(signer).execute(project.target, 0, data);
      expect(await project.ownerOf(tokenId)).to.equal(to);
    }

    async function deployErc1155() {
      const MockERC1155 = await ethers.getContractFactory("MockERC1155");
      const token = (await MockERC1155.connect(alice).deploy()) as any;
      await token.waitForDeployment();
      return token;
    }

    async function safeTransfer1155ToLegacy(
      token: any,
      id: bigint,
      amount: bigint,
      legacy: any,
      signer: SignerWithAddress = alice
    ) {
      await token.connect(signer).safeTransferFrom(signer.address, legacy.target, id, amount, "0x");
      expect(await token.balanceOf(legacy.target, id)).to.equal(amount);
    }

    async function execute1155Transfer(
      legacy: any,
      token: any,
      signer: SignerWithAddress,
      to: string,
      id: bigint,
      amount: bigint
    ) {
      const data = token.interface.encodeFunctionData("safeTransferFrom", [legacy.target, to, id, amount, "0x"]);
      await legacy.connect(signer).execute(token.target, 0, data);
      expect(await token.balanceOf(to, id)).to.equal(amount);
      expect(await token.balanceOf(legacy.target, id)).to.equal(0);
    }

    async function execute1155BatchTransfer(
      legacy: any,
      token: any,
      signer: SignerWithAddress,
      to: string,
      ids: bigint[],
      amounts: bigint[]
    ) {
      const data = token.interface.encodeFunctionData("safeBatchTransferFrom", [
        legacy.target,
        to,
        ids,
        amounts,
        "0x",
      ]);
      await legacy.connect(signer).execute(token.target, 0, data);
      for (let i = 0; i < ids.length; i++) {
        expect(await token.balanceOf(to, ids[i])).to.equal(amounts[i]);
        expect(await token.balanceOf(legacy.target, ids[i])).to.equal(0);
      }
    }

    it("Flow 80: heir transfers a safely received ERC721 NFT after access time", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const project = await deployNftProject();
      const tokenId = await mintNft(project);
      await safeTransferNftToLegacy(project, tokenId, legacy);

      await time.increaseTo(heirAccessTime);
      await executeErc721Transfer(legacy, project, heir, heir.address, tokenId);
    });

    it("Flow 81: owner transfers a safely received ERC721 NFT before access time", async function () {
      const { legacy } = await createLegacyThroughFactory(alice, heir.address);
      const project = await deployNftProject();
      const tokenId = await mintNft(project);
      await safeTransferNftToLegacy(project, tokenId, legacy);

      await executeErc721Transfer(legacy, project, alice, alice.address, tokenId);
    });

    it("Flow 82: heir cannot transfer a safely received ERC721 NFT before access time", async function () {
      const { legacy } = await createLegacyThroughFactory(alice, heir.address);
      const project = await deployNftProject();
      const tokenId = await mintNft(project);
      await safeTransferNftToLegacy(project, tokenId, legacy);
      const data = erc721TransferData(project, heir.address, tokenId);

      await expect(legacy.connect(heir).execute(project.target, 0, data)).to.be.revertedWith("not allowed");
      expect(await project.ownerOf(tokenId)).to.equal(legacy.target);
    });

    it("Flow 83: new heir transfers ERC721 after owner changes heir", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const project = await deployNftProject();
      const tokenId = await mintNft(project);
      await safeTransferNftToLegacy(project, tokenId, legacy);
      await legacy.connect(alice).changeHeir(bob.address);
      const data = erc721TransferData(project, heir.address, tokenId);

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).execute(project.target, 0, data)).to.be.revertedWith("not allowed");
      await executeErc721Transfer(legacy, project, bob, bob.address, tokenId);
    });

    it("Flow 84: heir transfers two ERC721 NFTs from the same collection", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const project = await deployNftProject();
      const firstTokenId = await mintNft(project);
      const secondTokenId = await mintNft(project);
      await safeTransferNftToLegacy(project, firstTokenId, legacy);
      await safeTransferNftToLegacy(project, secondTokenId, legacy);

      await time.increaseTo(heirAccessTime);
      await executeErc721Transfer(legacy, project, heir, heir.address, firstTokenId);
      await executeErc721Transfer(legacy, project, heir, heir.address, secondTokenId);
    });

    it("Flow 85: heir transfers ERC721 NFTs from two collections", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const firstProject = await deployNftProject();
      const secondProject = await deployNftProject();
      const firstTokenId = await mintNft(firstProject);
      const secondTokenId = await mintNft(secondProject);
      await safeTransferNftToLegacy(firstProject, firstTokenId, legacy);
      await safeTransferNftToLegacy(secondProject, secondTokenId, legacy);

      await time.increaseTo(heirAccessTime);
      await executeErc721Transfer(legacy, firstProject, heir, heir.address, firstTokenId);
      await executeErc721Transfer(legacy, secondProject, heir, heir.address, secondTokenId);
    });

    it("Flow 86: heir transfers an ERC721 safely sent by a third party", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const project = await deployNftProject();
      const tokenId = await mintNft(project, bob);
      await safeTransferNftToLegacy(project, tokenId, legacy, bob);

      await time.increaseTo(heirAccessTime);
      await executeErc721Transfer(legacy, project, heir, heir.address, tokenId);
    });

    it("Flow 87: iamAlive delays heir ERC721 transfer", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const project = await deployNftProject();
      const tokenId = await mintNft(project);
      await safeTransferNftToLegacy(project, tokenId, legacy);
      await legacy.connect(alice).iamAlive(120);
      const data = erc721TransferData(project, heir.address, tokenId);

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).execute(project.target, 0, data)).to.be.revertedWith("not allowed");
      await time.increaseTo(heirAccessTime + 120n);
      await executeErc721Transfer(legacy, project, heir, heir.address, tokenId);
    });

    it("Flow 88: new owner transfers ERC721 before access time after ownership transfer", async function () {
      const { legacy } = await createLegacyThroughFactory(alice, heir.address);
      const project = await deployNftProject();
      const tokenId = await mintNft(project);
      await safeTransferNftToLegacy(project, tokenId, legacy);
      await legacy.connect(alice).transferOwnership(bob.address);

      await executeErc721Transfer(legacy, project, bob, bob.address, tokenId);
    });

    it("Flow 89: heir transfers ERC721 after owner renounces ownership and access time passes", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const project = await deployNftProject();
      const tokenId = await mintNft(project);
      await safeTransferNftToLegacy(project, tokenId, legacy);
      await legacy.connect(alice).renounceOwnership();
      const data = erc721TransferData(project, heir.address, tokenId);

      await expect(legacy.connect(heir).execute(project.target, 0, data)).to.be.revertedWith("not allowed");
      await time.increaseTo(heirAccessTime);
      await executeErc721Transfer(legacy, project, heir, heir.address, tokenId);
    });

    it("Flow 90: heir transfers a safely received ERC1155 token after access time", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const token = await deployErc1155();
      const tokenId = 1n;
      const amount = 7n;
      await token.connect(alice).mint(alice.address, tokenId, amount);
      await safeTransfer1155ToLegacy(token, tokenId, amount, legacy);

      await time.increaseTo(heirAccessTime);
      await execute1155Transfer(legacy, token, heir, heir.address, tokenId, amount);
    });

    it("Flow 91: owner transfers a safely received ERC1155 token before access time", async function () {
      const { legacy } = await createLegacyThroughFactory(alice, heir.address);
      const token = await deployErc1155();
      const tokenId = 2n;
      const amount = 8n;
      await token.connect(alice).mint(alice.address, tokenId, amount);
      await safeTransfer1155ToLegacy(token, tokenId, amount, legacy);

      await execute1155Transfer(legacy, token, alice, alice.address, tokenId, amount);
    });

    it("Flow 92: heir cannot transfer a safely received ERC1155 token before access time", async function () {
      const { legacy } = await createLegacyThroughFactory(alice, heir.address);
      const token = await deployErc1155();
      const tokenId = 3n;
      const amount = 9n;
      await token.connect(alice).mint(alice.address, tokenId, amount);
      await safeTransfer1155ToLegacy(token, tokenId, amount, legacy);
      const data = token.interface.encodeFunctionData("safeTransferFrom", [
        legacy.target,
        heir.address,
        tokenId,
        amount,
        "0x",
      ]);

      await expect(legacy.connect(heir).execute(token.target, 0, data)).to.be.revertedWith("not allowed");
      expect(await token.balanceOf(legacy.target, tokenId)).to.equal(amount);
    });

    it("Flow 93: heir batch transfers multiple ERC1155 ids after access time", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const token = await deployErc1155();
      const ids = [4n, 5n];
      const amounts = [10n, 11n];
      await token.connect(alice).mintBatch(alice.address, ids, amounts);
      await token.connect(alice).safeBatchTransferFrom(alice.address, legacy.target, ids, amounts, "0x");

      await time.increaseTo(heirAccessTime);
      await execute1155BatchTransfer(legacy, token, heir, heir.address, ids, amounts);
    });

    it("Flow 94: heir transfers ERC1155 tokens from two collections", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const firstToken = await deployErc1155();
      const secondToken = await deployErc1155();
      const firstId = 6n;
      const secondId = 7n;
      await firstToken.connect(alice).mint(alice.address, firstId, 12n);
      await secondToken.connect(alice).mint(alice.address, secondId, 13n);
      await safeTransfer1155ToLegacy(firstToken, firstId, 12n, legacy);
      await safeTransfer1155ToLegacy(secondToken, secondId, 13n, legacy);

      await time.increaseTo(heirAccessTime);
      await execute1155Transfer(legacy, firstToken, heir, heir.address, firstId, 12n);
      await execute1155Transfer(legacy, secondToken, heir, heir.address, secondId, 13n);
    });

    it("Flow 95: heir transfers an ERC1155 token safely sent by a third party", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const token = await deployErc1155();
      const tokenId = 8n;
      const amount = 14n;
      await token.connect(alice).mint(bob.address, tokenId, amount);
      await safeTransfer1155ToLegacy(token, tokenId, amount, legacy, bob);

      await time.increaseTo(heirAccessTime);
      await execute1155Transfer(legacy, token, heir, heir.address, tokenId, amount);
    });

    it("Flow 96: heir batch transfers ERC1155 tokens safely sent by a third party", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const token = await deployErc1155();
      const ids = [9n, 10n];
      const amounts = [15n, 16n];
      await token.connect(alice).mintBatch(bob.address, ids, amounts);
      await token.connect(bob).safeBatchTransferFrom(bob.address, legacy.target, ids, amounts, "0x");

      await time.increaseTo(heirAccessTime);
      await execute1155BatchTransfer(legacy, token, heir, heir.address, ids, amounts);
    });

    it("Flow 97: new heir transfers ERC1155 after owner changes heir", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const token = await deployErc1155();
      const tokenId = 11n;
      const amount = 17n;
      await token.connect(alice).mint(alice.address, tokenId, amount);
      await safeTransfer1155ToLegacy(token, tokenId, amount, legacy);
      await legacy.connect(alice).changeHeir(bob.address);
      const data = token.interface.encodeFunctionData("safeTransferFrom", [
        legacy.target,
        heir.address,
        tokenId,
        amount,
        "0x",
      ]);

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).execute(token.target, 0, data)).to.be.revertedWith("not allowed");
      await execute1155Transfer(legacy, token, bob, bob.address, tokenId, amount);
    });

    it("Flow 98: heir withdraws ERC20 and ETH and transfers ERC721 plus ERC1155", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const project = await deployNftProject();
      const erc1155 = await deployErc1155();
      const erc721Id = await mintNft(project);
      const erc1155Id = 12n;
      const erc1155Amount = 18n;
      const usdtAmount = 58n * 10n ** 6n;
      const nativeAmount = ethers.parseEther("0.004");
      await usdt.connect(alice).approve(legacy.target, ethers.MaxUint256);
      await legacy.connect(alice).topUpLegacy(USDT_ADDRESS, usdtAmount);
      await legacy.connect(alice).topUpLegacy(NATIVE_CURRENCY, nativeAmount, { value: nativeAmount });
      await safeTransferNftToLegacy(project, erc721Id, legacy);
      await erc1155.connect(alice).mint(alice.address, erc1155Id, erc1155Amount);
      await safeTransfer1155ToLegacy(erc1155, erc1155Id, erc1155Amount, legacy);

      await time.increaseTo(heirAccessTime);
      await expect(legacy.connect(heir).withdraw(USDT_ADDRESS))
        .to.emit(legacy, "Withdrawn")
        .withArgs(USDT_ADDRESS, heir.address, usdtAmount);
      await expect(legacy.connect(heir).withdraw(NATIVE_CURRENCY))
        .to.emit(legacy, "Withdrawn")
        .withArgs(NATIVE_CURRENCY, heir.address, nativeAmount);
      await executeErc721Transfer(legacy, project, heir, heir.address, erc721Id);
      await execute1155Transfer(legacy, erc1155, heir, heir.address, erc1155Id, erc1155Amount);
    });

    it("Flow 99: owner transfers ERC721 and ERC1155 after access time before heir acts", async function () {
      const { legacy, heirAccessTime } = await createLegacyThroughFactory(alice, heir.address);
      const project = await deployNftProject();
      const erc1155 = await deployErc1155();
      const erc721Id = await mintNft(project);
      const erc1155Id = 13n;
      const erc1155Amount = 19n;
      await safeTransferNftToLegacy(project, erc721Id, legacy);
      await erc1155.connect(alice).mint(alice.address, erc1155Id, erc1155Amount);
      await safeTransfer1155ToLegacy(erc1155, erc1155Id, erc1155Amount, legacy);

      await time.increaseTo(heirAccessTime);
      await executeErc721Transfer(legacy, project, alice, alice.address, erc721Id);
      await execute1155Transfer(legacy, erc1155, alice, alice.address, erc1155Id, erc1155Amount);
    });
  });
});
