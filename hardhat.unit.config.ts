import config from "./hardhat.config";

// Reuse the production compiler settings while keeping token-discovery tests
// independent of external RPCs and mainnet signing credentials.
export default {
  ...config,
  networks: {
    hardhat: { chainId: 31337, allowUnlimitedContractSize: false, initialBaseFeePerGas: 0 },
  },
};
