/*
 Encodes initialize() calldata for Ministables using values in ministables-deployment.json
 Usage:
   node scripts/encodeMinistablesInit.js
 Prints the 0x-hex data suitable for ERC1967Proxy constructor second arg when verifying the proxy.
*/

const { ethers } = require("hardhat");
const path = require("path");
const fs = require("fs");

async function main() {
  const deployJsonPath = path.join(__dirname, "..", "ministables-deployment.json");
  const deploy = JSON.parse(fs.readFileSync(deployJsonPath, "utf8"));

  const iface = new ethers.utils.Interface([
    "function initialize(address _poolAddressProvider, address _oracles, address _usdc, address[] _supportedStablecoins, address[] _supportedCollateral, address[] _dollarBackedTokens, uint256[] _maxBorrowPerToken, uint256[] _minReserveThreshold, address _treasury, uint256[] _optimalUtilizations, uint256[] _baseRates, uint256[] _slope1s, uint256[] _slope2s)"
  ]);

  const data = iface.encodeFunctionData("initialize", [
    deploy.poolAddressProvider,
    deploy.sortedOracles,
    deploy.usdc,
    deploy.supportedStablecoins,
    deploy.supportedCollateral,
    deploy.dollarBackedTokens,
    deploy.maxBorrowPerToken.map((x) => ethers.BigNumber.from(x)),
    deploy.minReserveThreshold.map((x) => ethers.BigNumber.from(x)),
    deploy.treasury,
    deploy.optimalUtilizations.map((x) => ethers.BigNumber.from(x)),
    deploy.baseRates.map((x) => ethers.BigNumber.from(x)),
    deploy.slope1s.map((x) => ethers.BigNumber.from(x)),
    deploy.slope2s.map((x) => ethers.BigNumber.from(x)),
  ]);

  console.log(data);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});


