const hre = require("hardhat");
const { readFileSync, existsSync } = require("fs");
const { resolve } = require("path");

// Minimal ABI for BackendPriceOracle and ERC20
const ORACLE_ABI = [
  "function getMedianRate(address token) view returns (uint256 rate, uint256 timestamp)",
];

const ERC20_ABI = [
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
];

async function main() {
  const { ethers } = hre;

  const oracleAddress = process.env.BACKEND_ORACLE_ADDRESS;
  if (!oracleAddress) {
    console.error("Set BACKEND_ORACLE_ADDRESS env to the oracle proxy address");
    process.exit(1);
  }

  // Resolve token list: from deployment file or TOKEN_ADDRESSES env
  let tokenAddresses = [];
  try {
    const depPath = resolve(__dirname, "../ministables-deployment.json");
    if (existsSync(depPath)) {
      const json = JSON.parse(readFileSync(depPath, "utf8"));
      if (Array.isArray(json.supportedStablecoins)) {
        tokenAddresses = json.supportedStablecoins;
      }
    }
  } catch {}

  if (tokenAddresses.length === 0) {
    const envList = (process.env.TOKEN_ADDRESSES || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    tokenAddresses = envList;
  }

  if (tokenAddresses.length === 0) {
    console.error(
      "No tokens provided. Either ensure ministables-deployment.json exists or set TOKEN_ADDRESSES=0x...,0x..."
    );
    process.exit(1);
  }

  console.log("Reading oracle:", oracleAddress);

  const provider = ethers.provider;
  const oracle = new ethers.Contract(oracleAddress, ORACLE_ABI, provider);

  for (const addr of tokenAddresses) {
    try {
      const erc20 = new ethers.Contract(addr, ERC20_ABI, provider);
      let symbol = "?";
      try { symbol = await erc20.symbol(); } catch {}

      const [rate, timestamp] = await oracle.getMedianRate(addr);
      const price = ethers.formatUnits(rate, 18);
      const ts = Number(timestamp);
      const iso = Number.isFinite(ts) ? new Date(ts * 1000).toISOString() : String(timestamp);
      console.log(`${symbol} (${addr}) -> ${price} USD @ ${iso}`);
    } catch (e) {
      console.log(`${addr} -> no price set`);
    }
  }
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });


