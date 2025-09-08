const { ethers, upgrades } = require("hardhat");

const PROXY_ADDRESS = "0x4e1B2f1b9F5d871301D41D7CeE901be2Bd97693c";
const NEW_TREASURY = "0xf4Fe2106E1ec1A4fE02aF73271483bB2A2b805Ae";
const NEW_TOKEN = "0xE2702Bd97ee33c88c8f6f92DA3B733608aa76F71";
const TEST_TOKENS = [
  "0x456a3D042C0DbD3db53D5489e98dFb038553B0d0",
  "0xe8537a3d056DA446677B9E9d6c5dB704EaAb4787",
  "0x73F93dcc49cB8A239e2032663e9475dd5ef29A08",
  "0x8A567e2aE79CA692Bd748aB832081C45de4041eA",
  "0xfAeA5F3404bbA20D3cc2f8C4B0A888F55a3c7313",
  "0x105d4A9306D2E55a71d2Eb95B81553AE1dC20d7B",
  "0x765DE816845861e75A25fCA122bb6898B8B1282a",
  "0xD8763CBa276a3738E6DE85b4b3bF5FDed6D6cA73",
  "0xcebA9300f2b948710d2653dD7B07f33A8B32118C",
  "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e",
  "0x4F604735c1cF31399C6E711D5962b2B3E0225AD3",
  "0xE2702Bd97ee33c88c8f6f92DA3B733608aa76F71" // cNGN
];

async function upgradeMinistables() {
  const [deployer] = await ethers.getSigners();
  console.log("🚀 Upgrading Ministables contract...");
  console.log("Deployer:", deployer.address);

  // 1. Upgrade Proxy
  const Ministables = await ethers.getContractFactory("Ministables");
  console.log("📦 Deploying new implementation...");
  const upgraded = await upgrades.upgradeProxy(PROXY_ADDRESS, Ministables);
  await upgraded.waitForDeployment();
  const newImplementationAddress = await upgrades.erc1967.getImplementationAddress(PROXY_ADDRESS);
  console.log("✅ Contract upgraded successfully");
  console.log("📋 New implementation address:", newImplementationAddress);

  // 2. Add new stablecoin if not supported
  if (!(await upgraded.isSupportedStablecoin(NEW_TOKEN))) {
    console.log(`📦 Adding new stablecoin: ${NEW_TOKEN}`);
    const maxBorrow = ethers.utils.parseUnits("1000", 18);
    const minReserve = ethers.utils.parseUnits("0", 18);
    const optimalUtilization = ethers.utils.parseUnits("0.8", 18);
    const baseRate = ethers.utils.parseUnits("0.02", 18);
    const slope1 = ethers.utils.parseUnits("0.04", 18);
    const slope2 = ethers.utils.parseUnits("0.5", 18);
    const isDollarBacked = true;
    try {
      const tx = await upgraded.addSupportedStablecoin(
        NEW_TOKEN,
        maxBorrow,
        minReserve,
        optimalUtilization,
        baseRate,
        slope1,
        slope2,
        isDollarBacked
      );
      await tx.wait();
      console.log(`✅ Added ${NEW_TOKEN} to supported stablecoins`);
    } catch (error) {
      console.error(`❌ Failed to add ${NEW_TOKEN}:`, error.message);
    }
  } else {
    console.log(`✅ ${NEW_TOKEN} is already supported`);
  }

  // 3. Update treasury if needed
  const currentTreasury = await upgraded.treasury();
  if (currentTreasury.toLowerCase() !== NEW_TREASURY.toLowerCase()) {
    console.log("🏦 Updating treasury address...");
    const updateTx = await upgraded.updateTreasury(NEW_TREASURY);
    await updateTx.wait();
    console.log("✅ Treasury updated to:", await upgraded.treasury());
  } else {
    console.log("✅ Treasury address is already up-to-date");
  }

  // 4. Verify getReservesAndLiquidity for each token
  console.log("🔍 Verifying getReservesAndLiquidity function...");
  for (const token of TEST_TOKENS) {
    try {
      if (!(await upgraded.isSupportedStablecoin(token))) {
        console.log(`⚠️ Token ${token} is not supported`);
        continue;
      }
      const tokenContract = await ethers.getContractAt("IERC20", token);
      let decimals = 18;
      try {
        decimals = await tokenContract.decimals();
      } catch {
        console.log(`⚠️ Failed to fetch decimals for ${token}, defaulting to 18`);
      }
      const isDollarBacked = await upgraded.isDollarBacked(token);
      const [reserves, availableLiquidity] = await upgraded.getReservesAndLiquidity(token);
      console.log(
        `✅ Token ${token} (decimals: ${decimals}, dollar-backed: ${isDollarBacked}):\n` +
        `  Reserves: ${ethers.utils.formatUnits(reserves, decimals)}\n` +
        `  Available Liquidity: ${ethers.utils.formatUnits(availableLiquidity, decimals)}`
      );
    } catch (error) {
      console.error(`❌ Failed for token ${token}:`, error.message);
    }
  }

  console.log("\n🎉 Upgrade and verification completed successfully!");
}

upgradeMinistables()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("❌ Upgrade failed:", error);
    process.exit(1);
  });
