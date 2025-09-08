const { ethers, upgrades } = require("hardhat");
const { writeFileSync } = require("fs");

async function main() {
  const [deployer] = await ethers.getSigners();
  console.log("Deploying BaseStables with account:", deployer.address);
  console.log("Account balance:", ethers.formatEther(await ethers.provider.getBalance(deployer.address)), "ETH");

  // Base network addresses
  const POOL_ADDRESS_PROVIDER = "0xe20fCBdBfFC4Dd138cE8b2E6FBb6CB49777ad64D";
  const USDC_ADDRESS = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
  const TREASURY_ADDRESS = deployer.address;
  
  // Validate external contracts exist
  console.log("Validating external contracts...");
  const poolProviderCode = await ethers.provider.getCode(POOL_ADDRESS_PROVIDER);
  const usdcCode = await ethers.provider.getCode(USDC_ADDRESS);
  console.log("Pool provider exists:", poolProviderCode !== "0x");
  console.log("USDC exists:", usdcCode !== "0x");

  // Simplified single token setup
  const supportedStablecoins = [USDC_ADDRESS];
  const supportedCollateral = [USDC_ADDRESS];
  const dollarBackedTokens = [USDC_ADDRESS];
  const priceFeeds = ["0x7e860098F58bBFC8648a4311b374B1D669a2bc6B"];
  const maxBorrowPerToken = [ethers.parseUnits("1000", 6)];
  const minReserveThreshold = [ethers.parseUnits("0", 6)];

  const optimalUtilizations = [ethers.parseUnits("0.8", 18)];
  const baseRates = [ethers.parseUnits("0.02", 18)];
  const slope1s = [ethers.parseUnits("0.04", 18)];
  const slope2s = [ethers.parseUnits("0.5", 18)];

  const BaseStables = await ethers.getContractFactory("BaseStables");
  console.log("Deploying BaseStables contract with UUPS proxy...");
  
  // Debug parameter validation
  console.log("Parameters:");
  console.log("POOL_ADDRESS_PROVIDER:", POOL_ADDRESS_PROVIDER);
  console.log("USDC_ADDRESS:", USDC_ADDRESS);
  console.log("supportedStablecoins length:", supportedStablecoins.length);
  console.log("supportedCollateral length:", supportedCollateral.length);
  console.log("dollarBackedTokens length:", dollarBackedTokens.length);
  console.log("maxBorrowPerToken length:", maxBorrowPerToken.length);
  console.log("minReserveThreshold length:", minReserveThreshold.length);
  console.log("optimalUtilizations length:", optimalUtilizations.length);
  console.log("baseRates length:", baseRates.length);
  console.log("slope1s length:", slope1s.length);
  console.log("slope2s length:", slope2s.length);
  console.log("priceFeeds length:", priceFeeds.length);

  const baseStables = await upgrades.deployProxy(
    BaseStables,
    [
      POOL_ADDRESS_PROVIDER,
      USDC_ADDRESS,
      supportedStablecoins,
      supportedCollateral,
      dollarBackedTokens,
      maxBorrowPerToken,
      minReserveThreshold,
      TREASURY_ADDRESS,
      optimalUtilizations,
      baseRates,
      slope1s,
      slope2s,
      priceFeeds
    ],
    {
      initializer: "initialize",
      kind: "uups",
      redeployImplementation: "always"
    }
  );

  await baseStables.waitForDeployment();
  const proxyAddress = await baseStables.getAddress();
  const implementationAddress = await upgrades.erc1967.getImplementationAddress(proxyAddress);

  console.log("BaseStables proxy deployed to:", proxyAddress);
  console.log("BaseStables implementation deployed to:", implementationAddress);

  const deploymentDetails = {
    proxyAddress,
    implementationAddress,
    deployer: deployer.address,
    network: "Base"
  };

  writeFileSync("baseStables-deployment.json", JSON.stringify(deploymentDetails, null, 2));
  console.log("Deployment details saved to baseStables-deployment.json");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("Deployment failed:", error);
    process.exit(1);
  });