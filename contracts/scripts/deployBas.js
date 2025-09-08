const { ethers, upgrades } = require("hardhat");
const { writeFileSync } = require("fs");

async function main() {
  const [deployer] = await ethers.getSigners();
  console.log("Deploying Ministables with account:", deployer.address);
  console.log("Account balance:", ethers.formatEther(await ethers.provider.getBalance(deployer.address)), "ETH");

  // Base network addresses
  const POOL_ADDRESS_PROVIDER = "0xA238Dd80C259a72e81d7e4664a9801593F98d1c5";
  const USDC_ADDRESS = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
  const TREASURY_ADDRESS = deployer.address;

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

  const Ministables = await ethers.getContractFactory("Ministables");
  console.log("Deploying Ministables contract with UUPS proxy...");

  const ministables = await upgrades.deployProxy(
    Ministables,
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
      kind: "uups"
    }
  );

  await ministables.waitForDeployment();
  const proxyAddress = await ministables.getAddress();
  const implementationAddress = await upgrades.erc1967.getImplementationAddress(proxyAddress);

  console.log("Ministables proxy deployed to:", proxyAddress);
  console.log("Ministables implementation deployed to:", implementationAddress);

  const deploymentDetails = {
    proxyAddress,
    implementationAddress,
    deployer: deployer.address,
    network: "Base"
  };

  writeFileSync("ministables-deployment.json", JSON.stringify(deploymentDetails, null, 2));
  console.log("Deployment details saved to ministables-deployment.json");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("Deployment failed:", error);
    process.exit(1);
  });