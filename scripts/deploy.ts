import { ethers, network } from "hardhat";

async function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const WITH_CHILDS = true;
const EXISTING_FACTORY_ADDRESS = "0x3a8003b5406e1e39ea1ce027cd563e02f121f4d1";
const CHILD_HEIR = "0xdb4ce33fbd72aa160be47bc382e53038ad75afdd";
const LEGACY_HEIR_ACCESS_TIME = 1798761600;

function getWillAddressFromEvent(receipt: any, factory: any, eventName: string) {
  const event = receipt?.logs.find((log: any) => {
    try {
      const parsed = factory.interface.parseLog(log);
      return parsed?.name === eventName;
    } catch {
      return false;
    }
  });

  if (!event) {
    throw new Error(`${eventName} event not found`);
  }

  const parsed = factory.interface.parseLog(event);
  return parsed?.args.will;
}

async function main() {
  const [deployer] = await ethers.getSigners();
  const balance = await ethers.provider.getBalance(deployer.address);

  console.log("Network:", network.name);
  console.log("Deployer:", deployer.address);
  console.log("Deployer balance:", ethers.formatEther(balance));

  const useExistingFactory = network.name === "ethereum" && EXISTING_FACTORY_ADDRESS;
  let factory;

  if (useExistingFactory) {
    factory = await ethers.getContractAt("DeadMansWillFactory", EXISTING_FACTORY_ADDRESS);
    console.log(`Using existing DeadMansWillFactory at ${factory.target}`);
  } else {
    const DeadMansWillFactory = await ethers.getContractFactory("DeadMansWillFactory");
    factory = await DeadMansWillFactory.connect(deployer).deploy();
    await factory.waitForDeployment();
    console.log(`DeadMansWillFactory deployed to ${factory.target}`);
    await sleep(3000);
  }

  console.log("Fee token:", await factory.feeToken());
  console.log("Creation fee:", (await factory.creationFee()).toString());
  console.log("Contracts per payment:", (await factory.contractsPerPayment()).toString());
  console.log("Owner whitelisted:", await factory.whitelist(deployer.address));

  if (WITH_CHILDS) {
    if (LEGACY_HEIR_ACCESS_TIME <= Math.floor(Date.now() / 1000)) {
      throw new Error("Set LEGACY_HEIR_ACCESS_TIME to a future timestamp");
    }

    const inheritanceTx = await factory.connect(deployer).createInheritance(CHILD_HEIR);
    await sleep(3000);
    const inheritanceReceipt = await inheritanceTx.wait();
    const inheritanceAddress = getWillAddressFromEvent(
      inheritanceReceipt,
      factory,
      "InheritanceCreated"
    );
    const inheritance = await ethers.getContractAt("Inheritance", inheritanceAddress);

    const legacyTx = await factory.connect(deployer).createLegacy(CHILD_HEIR, LEGACY_HEIR_ACCESS_TIME);
    await sleep(3000);
    const legacyReceipt = await legacyTx.wait();
    const legacyAddress = getWillAddressFromEvent(legacyReceipt, factory, "LegacyCreated");
    const legacy = await ethers.getContractAt("Legacy", legacyAddress);

    console.log("Inheritance:", inheritanceAddress);
    console.log("Inheritance owner:", await inheritance.owner());
    console.log("Inheritance heir:", await inheritance.heir());
    console.log("Legacy:", legacyAddress);
    console.log("Legacy owner:", await legacy.owner());
    console.log("Legacy heir:", await legacy.heir());
    console.log("Legacy heir access time:", (await legacy.heirAccessTime()).toString());
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
