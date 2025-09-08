const { ethers } = require("hardhat");

async function main() {
  // Get the deployer account
  const [deployer] = await ethers.getSigners();
  console.log("Deploying contracts with the account:", deployer.address);

  // Check deployer balance
  const balance = await ethers.provider.getBalance(deployer.address);
  console.log("Account balance:", ethers.formatEther(balance), "ETH");

  // Get the contract factory
  const DeFiLendingPool = await ethers.getContractFactory("DeFiLendingPool");

  // Deploy the contract with the deployer as the initial owner
  console.log("Deploying DeFiLendingPool...");
  const lendingPool = await DeFiLendingPool.deploy(deployer.address);

  // Wait for deployment to complete
  await lendingPool.deployed();
  console.log("DeFiLendingPool deployed to:", lendingPool.address);

  // Log transaction details
  const tx = lendingPool.deployTransaction;
  const receipt = await tx.wait();
  console.log("Transaction hash:", receipt.transactionHash);
  console.log("Gas used:", receipt.gasUsed.toString());
}

// Execute the deployment and handle errors
main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("Deployment failed:", error);
    process.exit(1);
  });