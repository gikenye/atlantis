const hre = require("hardhat");
const { ethers } = hre;
const { readFileSync, writeFileSync, existsSync } = require("fs");

// Minimal ABI for needed functions
const ABI = [
  "function updateSupportedStablecoins(address[] calldata newStablecoins) external",
  "function updateBorrowCap(address token, uint256 newCap) external",
  "function updateReserveThreshold(address token, uint256 newThreshold) external",
  "function updateInterestRateParams(address token,uint256 optimalUtilization,uint256 baseRate,uint256 slope1,uint256 slope2) external",
  // public getters
  "function totalSupply(address token) view returns (uint256)",
];

async function main() {
  const TOKEN = (process.env.NEW_STABLE || "0xE2702Bd97ee33c88c8f6f92DA3B733608aa76F71").trim(); // cNGN
  const proxyAddress = process.env.MINISTABLES_PROXY_ADDRESS;

  if (!proxyAddress && !existsSync("ministables-deployment.json")) {
    throw new Error("Provide MINISTABLES_PROXY_ADDRESS env or ensure ministables-deployment.json exists");
  }

  let deployment = {};
  if (existsSync("ministables-deployment.json")) {
    deployment = JSON.parse(readFileSync("ministables-deployment.json", "utf8"));
  }

  const targetProxy = proxyAddress || deployment.proxyAddress;
  if (!targetProxy) throw new Error("Cannot determine Ministables proxy address");

  const supported = Array.isArray(deployment.supportedStablecoins)
    ? [...deployment.supportedStablecoins]
    : [];

  if (!supported.find((a) => a.toLowerCase() === TOKEN.toLowerCase())) {
    supported.push(TOKEN);
  } else {
    console.log("Token already present in supportedStablecoins list");
  }

  const signer = (await ethers.getSigners())[0];
  const ministables = new ethers.Contract(targetProxy, ABI, signer);

  console.log("Updating supported stablecoins to include:", TOKEN);
  const tx1 = await ministables.updateSupportedStablecoins(supported);
  console.log("updateSupportedStablecoins tx:", tx1.hash);
  await tx1.wait();

  // Set sensible defaults (mirror deploy script defaults)
  const DECIMALS = parseInt(process.env.NEW_STABLE_DECIMALS || "18", 10);
  const cap = process.env.NEW_STABLE_BORROW_CAP
    ? ethers.parseUnits(process.env.NEW_STABLE_BORROW_CAP, DECIMALS)
    : ethers.parseUnits("10000", DECIMALS);
  const minReserve = process.env.NEW_STABLE_MIN_RESERVE
    ? ethers.parseUnits(process.env.NEW_STABLE_MIN_RESERVE, DECIMALS)
    : ethers.parseUnits("50", DECIMALS);

  const ou = ethers.parseUnits(process.env.NEW_STABLE_OPT_UTIL || "0.8", 18);
  const br = ethers.parseUnits(process.env.NEW_STABLE_BASE_RATE || "0.02", 18);
  const s1 = ethers.parseUnits(process.env.NEW_STABLE_SLOPE1 || "0.04", 18);
  const s2 = ethers.parseUnits(process.env.NEW_STABLE_SLOPE2 || "0.5", 18);

  // If the token is dollar-backed per deployment file, skip minReserveThreshold
  const isDollarBacked = Array.isArray(deployment.dollarBackedTokens)
    ? deployment.dollarBackedTokens.map((x) => x.toLowerCase()).includes(TOKEN.toLowerCase())
    : false;

  let capSet = false;
  let minReserveSet = false;

  if (!isDollarBacked) {
    const reserves = await ministables.totalSupply(TOKEN);
    if (reserves === 0n) {
      console.log("No reserves for non-dollar-backed token; skipping borrow cap and min reserve. Deposit liquidity first, then re-run with desired caps.");
    } else {
      console.log("Setting borrow cap to", cap.toString());
      const tx2 = await ministables.updateBorrowCap(TOKEN, cap);
      console.log("updateBorrowCap tx:", tx2.hash);
      await tx2.wait();
      capSet = true;

      console.log("Setting min reserve threshold to", minReserve.toString());
      const tx3 = await ministables.updateReserveThreshold(TOKEN, minReserve);
      console.log("updateReserveThreshold tx:", tx3.hash);
      await tx3.wait();
      minReserveSet = true;
    }
  } else {
    console.log("Token is dollar-backed; skipping reserve threshold update");
    console.log("Setting borrow cap to", cap.toString());
    const tx2 = await ministables.updateBorrowCap(TOKEN, cap);
    console.log("updateBorrowCap tx:", tx2.hash);
    await tx2.wait();
    capSet = true;
  }

  console.log("Setting interest rate params");
  const tx4 = await ministables.updateInterestRateParams(TOKEN, ou, br, s1, s2);
  console.log("updateInterestRateParams tx:", tx4.hash);
  await tx4.wait();

  // Update local deployment file snapshot
  deployment.supportedStablecoins = supported;
  if (capSet) {
    deployment.maxBorrowPerToken = Array.isArray(deployment.maxBorrowPerToken)
      ? [...deployment.maxBorrowPerToken, cap.toString()]
      : [cap.toString()];
  }
  if (!isDollarBacked && minReserveSet) {
    deployment.minReserveThreshold = Array.isArray(deployment.minReserveThreshold)
      ? [...deployment.minReserveThreshold, minReserve.toString()]
      : [minReserve.toString()];
  }
  writeFileSync("ministables-deployment.json", JSON.stringify(deployment, null, 2));
  console.log("Updated ministables-deployment.json");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });


