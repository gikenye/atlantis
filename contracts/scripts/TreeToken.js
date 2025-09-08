const hre = require("hardhat");

async function main() {
  // Get the contract factory
  const TreeToken = await hre.ethers.getContractFactory("TreeToken");

  // Deploy the contract with name and symbol
  console.log("Deploying TreeToken...");
  const treeToken = await TreeToken.deploy("TreeToken", "TREE");

  // Wait for the contract to be deployed
  await treeToken.waitForDeployment();

  // Log the contract address
  console.log("TreeToken deployed to:", await treeToken.getAddress());

  // Optional: Wait for a few seconds and verify the contract on Etherscan (if on a public network)
  if (hre.network.name !== "hardhat" && hre.network.name !== "localhost") {
    console.log("Waiting for block confirmations...");
    await treeToken.deploymentTransaction().wait(6); // Wait for 6 confirmations
    console.log("Verifying contract on Etherscan...");
    try {
      await hre.run("verify:verify", {
        address: await treeToken.getAddress(),
        constructorArguments: ["TreeToken", "TREE"],
      });
      console.log("Contract verified successfully!");
    } catch (error) {
      console.error("Verification failed:", error.message);
    }
  }
}

// Execute the deployment and handle errors
main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("Deployment failed:", error);
    process.exit(1);
  });