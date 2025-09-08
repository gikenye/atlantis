require("@nomicfoundation/hardhat-toolbox");
require("dotenv").config();

const { PRIVATE_KEY, SCROLL_MAINNET_RPC_URL } = process.env;

module.exports = {
  solidity: "0.8.19", // Match your contract's Solidity version
  networks: {
    scrollMainnet: {
      url: SCROLL_MAINNET_RPC_URL || "https://rpc.scroll.io",
      accounts: PRIVATE_KEY ? [PRIVATE_KEY] : [],
      chainId: 534352,
    },
  },
  etherscan: {
    apiKey: {
      scrollMainnet: process.env.SCROLLSCAN_API_KEY || "", // Optional for contract verification
    },
    customChains: [
      {
        network: "scrollMainnet",
        chainId: 534352,
        urls: {
          apiURL: "https://api.scrollscan.com/api",
          browserURL: "https://scrollscan.com",
        },
      },
    ],
  },
};