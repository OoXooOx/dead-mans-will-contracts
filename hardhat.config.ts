import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";
import "hardhat-contract-sizer";
import { config as dotEnvConfig } from "dotenv";
import "hardhat-tracer";

dotEnvConfig();

const config: HardhatUserConfig = {
  defaultNetwork: "hardhat",
  contractSizer: {
    alphaSort: true,
    disambiguatePaths: false,
    runOnCompile: true,
    strict: true,
    only: ["DeadMansWillFactory", "Inheritance", "Legacy"],
  },
  paths: {
    sources: "./contracts",
    tests: "./test",
    artifacts: "./artifacts",
    cache: "./cache",
  },
  solidity: {
    compilers: [
      {
        version: "0.8.29",
        settings: {
          viaIR: false,
          evmVersion: "paris",
          optimizer: {
            enabled: true,
            runs: 200,
          },
          metadata: {
            bytecodeHash: "none",
          },
        },
      },
    ],
  },
  networks: {
    hardhat: {
      chainId: 1,
      forking: {
        url: `https://eth-mainnet.g.alchemy.com/v2/${process.env.ALCHEMY_API_KEY}`,
        blockNumber: process.env.FORK_BLOCK_NUMBER ? parseInt(process.env.FORK_BLOCK_NUMBER) : 25294131,
      },
      allowUnlimitedContractSize: false,
      loggingEnabled: false,
    },
    sonic_mainnet: {
      url: "https://rpc.soniclabs.com",
      chainId: 146,
      accounts: [`${process.env.PRIVATE_KEY}`],
    },
    ethereum: {
      url: `https://eth-mainnet.g.alchemy.com/v2/${process.env.ALCHEMY_API_KEY}`,
      chainId: 1,
      accounts: [`${process.env.PRIVATE_KEY}`],
    },
  },
  mocha: {
    timeout: 100000,
  },
  etherscan: {
    apiKey: `${process.env.ETHERSCAN_API_KEY}`,
    customChains: [
      {
        network: "sonic_mainnet",
        chainId: 146,
        urls: {
          apiURL: "https://api.sonicscan.org/api",
          browserURL: "https://sonicscan.org/",
        },
      },
    ],
  },
};

export default config;
