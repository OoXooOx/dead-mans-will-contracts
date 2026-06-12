import fs from "fs";
import path from "path";
import { ethers, network } from "hardhat";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const CHAIN_ID = 1;
const ETHERSCAN_API_URL = "https://api.etherscan.io/v2/api";

const OWNER = "0x56e8ad2da6b13692a132367cabd977bc877bb02d";
const HEIR = "0xdb4ce33fbd72aa160be47bc382e53038ad75afdd";
const LEGACY_HEIR_ACCESS_TIME = 1798761600n;

const CONTRACTS = [
  {
    label: "DeadMansWillFactory",
    address: "0x3a8003b5406e1e39ea1ce027cd563e02f121f4d1",
    contractName: "contracts/DeadMansWillFactory.sol:DeadMansWillFactory",
    constructorArguments: "",
  },
  {
    label: "Inheritance",
    address: "0xcb7C99D9cb48D05D103aca9A9feeA737267411Dd",
    contractName: "contracts/Inheritance.sol:Inheritance",
    constructorArguments: ethers.AbiCoder.defaultAbiCoder()
      .encode(["address", "address"], [OWNER, HEIR])
      .slice(2),
  },
  {
    label: "Legacy",
    address: "0x63C300b9CdB78C3f4Ad0Fe95265Ae52529d3034D",
    contractName: "contracts/Legacy.sol:Legacy",
    constructorArguments: ethers.AbiCoder.defaultAbiCoder()
      .encode(["address", "address", "uint256"], [OWNER, HEIR, LEGACY_HEIR_ACCESS_TIME])
      .slice(2),
  },
];

function getBuildInfo() {
  const buildInfoDir = path.join(__dirname, "..", "artifacts", "build-info");
  const [buildInfoFile] = fs.readdirSync(buildInfoDir);

  if (!buildInfoFile) {
    throw new Error("Build info not found. Run compile first.");
  }

  const buildInfoPath = path.join(buildInfoDir, buildInfoFile);
  return JSON.parse(fs.readFileSync(buildInfoPath, "utf8"));
}

async function callEtherscan(params: Record<string, string>, method = "GET") {
  const body = new URLSearchParams({
    apikey: process.env.ETHERSCAN_API_KEY || "",
    chainid: CHAIN_ID.toString(),
    ...params,
  });

  const response =
    method === "POST"
      ? await fetch(ETHERSCAN_API_URL, {
          method,
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body,
        })
      : await fetch(`${ETHERSCAN_API_URL}?${body.toString()}`);

  return response.json();
}

async function isVerified(address: string) {
  const data = await callEtherscan({
    module: "contract",
    action: "getsourcecode",
    address,
  });

  return Boolean(data.result?.[0]?.SourceCode);
}

async function submitVerification(contract: (typeof CONTRACTS)[number], sourceCode: string, compilerVersion: string) {
  return callEtherscan(
    {
      module: "contract",
      action: "verifysourcecode",
      contractaddress: contract.address,
      sourceCode,
      codeformat: "solidity-standard-json-input",
      contractname: contract.contractName,
      compilerversion: compilerVersion,
      optimizationUsed: "1",
      runs: "200",
      constructorArguements: contract.constructorArguments,
    },
    "POST"
  );
}

async function checkVerificationStatus(guid: string) {
  return callEtherscan({
    module: "contract",
    action: "checkverifystatus",
    guid,
  });
}

async function verifyContract(contract: (typeof CONTRACTS)[number], sourceCode: string, compilerVersion: string) {
  console.log(`\nVerifying ${contract.label}: ${contract.address}`);

  if (await isVerified(contract.address)) {
    console.log("Already verified");
    return;
  }

  const submitted = await submitVerification(contract, sourceCode, compilerVersion);
  console.log("Submit:", submitted.status, submitted.message, submitted.result);

  if (
    submitted.result?.includes("Already Verified") ||
    submitted.result?.includes("Contract source code already verified")
  ) {
    console.log("Already verified");
    return;
  }

  if (submitted.status !== "1") {
    return;
  }

  for (let i = 1; i <= 6; i++) {
    await sleep(10000);
    const status = await checkVerificationStatus(submitted.result);
    console.log(`Poll ${i}/6:`, status.status, status.message, status.result);

    if (status.result !== "Pending in queue") {
      return;
    }
  }
}

async function main() {
  if (!process.env.ETHERSCAN_API_KEY) {
    throw new Error("ETHERSCAN_API_KEY is required");
  }

  console.log(`[${network.name}] verifying with Etherscan V2`);

  const buildInfo = getBuildInfo();
  const sourceCode = JSON.stringify(buildInfo.input);
  const compilerVersion = `v${buildInfo.solcLongVersion}`;

  for (const contract of CONTRACTS) {
    await verifyContract(contract, sourceCode, compilerVersion);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
