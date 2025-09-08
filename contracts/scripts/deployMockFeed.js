const { ethers } = require("hardhat");

async function main() {
  try {
    // Get deployer account and balance
    const [deployer] = await ethers.getSigners();
    console.log("Deploying with account:", deployer.address);
    console.log(
      `Deployer balance: ${ethers.formatEther(await ethers.provider.getBalance(deployer.address))} CELO`
    );

    // Declare feeData outside try block
    let feeData = null;
    let gasPrice = null;
    let maxFeePerGas = null;
    let maxPriorityFeePerGas = null;

    // Get gas price with fallback
    try {
      feeData = await ethers.provider.getFeeData();
      console.log("feeData:", feeData);

      // Use maxFeePerGas for EIP-1559 transactions or gasPrice for legacy
      if (feeData.maxFeePerGas) {
        maxFeePerGas = feeData.maxFeePerGas;
        maxPriorityFeePerGas = feeData.maxPriorityFeePerGas || ethers.parseUnits("2", "gwei");
        console.log("Using maxFeePerGas:", ethers.formatUnits(maxFeePerGas, "gwei"), "gwei");
        console.log("Using maxPriorityFeePerGas:", ethers.formatUnits(maxPriorityFeePerGas, "gwei"), "gwei");
      } else if (feeData.gasPrice) {
        // Add buffer to gas price (ethers v6 uses BigInt)
        gasPrice = feeData.gasPrice + BigInt(ethers.parseUnits("5", "gwei").toString());
        console.log("Using gasPrice + buffer:", ethers.formatUnits(gasPrice, "gwei"), "gwei");
      } else {
        // Fallback to network gas price
        gasPrice = await ethers.provider.getGasPrice();
        gasPrice = gasPrice + BigInt(ethers.parseUnits("10", "gwei").toString());
        console.log("Using network gas price + buffer:", ethers.formatUnits(gasPrice, "gwei"), "gwei");
      }
    } catch (err) {
      console.warn("Error fetching fee data, using high default gas price:", err.message);
      // Use a higher default for Celo
      gasPrice = BigInt(ethers.parseUnits("50", "gwei").toString());
      console.log("Using default gas price:", ethers.formatUnits(gasPrice, "gwei"), "gwei");
    }

    // Set deployment options
    const deploymentOptions = {
      gasLimit: 3000000,
    };

    if (maxFeePerGas) {
      // EIP-1559 transaction
      deploymentOptions.maxFeePerGas = maxFeePerGas;
      deploymentOptions.maxPriorityFeePerGas = maxPriorityFeePerGas;
    } else {
      // Legacy transaction
      deploymentOptions.gasPrice = gasPrice;
    }

    console.log("Deployment options:", deploymentOptions);

    // Deploy contract
    const MockSortedOracles = await ethers.getContractFactory("MockSortedOracles");
    const mockSortedOracles = await MockSortedOracles.deploy(deploymentOptions);
    await mockSortedOracles.waitForDeployment();
    const contractAddress = await mockSortedOracles.getAddress();
    console.log("MockSortedOracles deployed to:", contractAddress);

    // Token configurations with addresses and names
    const tokens = [
      { address: "0x471EcE3750Da237f93B8E339c536989b8978a438", name: "CELO" },
      { address: "0x765DE816845861e75A25fCA122bb6898B8B1282a", name: "cUSD" },
      { address: "0xD8763CBa276a3738E6DE85b4b3bF5FDed6D6cA73", name: "cEUR" },
      { address: "0xe8537a3d056DA446677B9E9d6c5dB704EaAb4787", name: "cREAL" },
      { address: "0x73F93dcc49cB8A239e2032663e9475dd5ef29A08", name: "eXOF" },
      { address: "0x456a3D042C0DbD3db53D5489e98dFb038553B0d0", name: "cKES" },
      { address: "0x105d4A9306D2E55a71d2Eb95B81553AE1dC20d7B", name: "PUSO" },
      { address: "0x8A567e2aE79CA692Bd748aB832081C45de4041eA", name: "cCOP" },
      { address: "0xfAeA5F3404bbA20D3cc2f8C4B0A888F55a3c7313", name: "cGHS" },
      { address: "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e", name: "USDT" },
      { address: "0xcebA9300f2b948710d2653dD7B07f33A8B32118C", name: "USDC" },
      { address: "0x4F604735c1cF31399C6E711D5962b2B3E0225AD3", name: "USDGLO" },
      { address: "0xE2702Bd97ee33c88c8f6f92DA3B733608aa76F71", name: "cNGN"},
    ];

    // Wait for contract deployment to settle
    console.log("Waiting for contract deployment to settle...");
    await new Promise(resolve => setTimeout(resolve, 5000));

    // Fetch and verify rates using getMultipleRates
    const tokenAddresses = tokens.map(token => ethers.getAddress(token.address));
    try {
      console.log("Fetching rates from deployed contract...");
      const [rates, timestamp] = await mockSortedOracles.getMultipleRates(tokenAddresses);
      
      console.log("\nToken Rates (from getMultipleRates):");
      for (let i = 0; i < tokens.length; i++) {
        console.log(
          `${tokens[i].name} rate: ${ethers.formatUnits(rates[i], 18)} CELO, ` +
          `Timestamp: ${timestamp.toString()}, ` +
          `Age: ${Math.floor(Date.now() / 1000) - Number(timestamp)} seconds`
        );
      }
    } catch (err) {
      console.error("Error fetching multiple rates:", err.message);
    }

    // Example batch update (if needed)
    const tokensToUpdate = tokens.slice(0, 3); // Example: update first 3 tokens
    const newRates = tokensToUpdate.map(() => ethers.parseUnits("1.0", 18));
    try {
      console.log("\nPerforming batch rate update...");
      const updateOptions = { gasLimit: 1000000 };
      
      if (maxFeePerGas) {
        updateOptions.maxFeePerGas = maxFeePerGas;
        updateOptions.maxPriorityFeePerGas = maxPriorityFeePerGas;
      } else {
        updateOptions.gasPrice = gasPrice;
      }

      const tx = await mockSortedOracles.batchUpdateRates(
        tokensToUpdate.map(t => t.address),
        newRates,
        updateOptions
      );
      await tx.wait();
      console.log("Batch update successful, tx hash:", tx.hash);
    } catch (err) {
      console.error("Error in batch update:", err.message);
    }

    // Save deployment details
    const deploymentDetails = {
      contractAddress,
      deployer: deployer.address,
      network: "Celo Mainnet",
      deploymentDate: new Date().toISOString(),
      gasSettings: maxFeePerGas
        ? {
            maxFeePerGas: ethers.formatUnits(maxFeePerGas, "gwei") + " gwei",
            maxPriorityFeePerGas: ethers.formatUnits(maxPriorityFeePerGas, "gwei") + " gwei",
          }
        : {
            gasPrice: ethers.formatUnits(gasPrice, "gwei") + " gwei",
          },
      tokens: tokens.map(t => ({ name: t.name, address: t.address })),
    };

    require("fs").writeFileSync(
      "mockSortedOracles-deployment.json",
      JSON.stringify(deploymentDetails, null, 2)
    );
    console.log("Deployment details saved to mockSortedOracles-deployment.json");

  } catch (err) {
    console.error("Script failed:", err);
    console.error("Stack trace:", err.stack);
    process.exit(1);
  }
}

main();