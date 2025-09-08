const { ethers } = require("hardhat");

async function main() {
  console.log("Updating supported stablecoins in Ministables contract...");
  
  // Contract addresses
  const MINISTABLES_ADDRESS = "0x4e1B2f1b9F5d871301D41D7CeE901be2Bd97693c";
  const CKES_ADDRESS = "0x456a3D042C0DbD3db53D5489e98dFb038553B0d0";
  const CUSD_ADDRESS = "0x765DE816845861e75A25fCA122bb6898B8B1282a"; // cUSD
  
  // Get contract and signer
  const [deployer] = await ethers.getSigners();
  console.log(`Using deployer account: ${deployer.address}`);
  
  // Get Ministables contract
  const ministables = await ethers.getContractAt("Ministables", MINISTABLES_ADDRESS);
  
  // Get current supportedStablecoins list
  console.log("Reading current supported stablecoins...");
  const currentTokens = [];
  let i = 0;
  try {
    while (true) {
      const token = await ministables.supportedStablecoins(i);
      currentTokens.push(token);
      console.log(`Token ${i}: ${token}`);
      i++;
    }
  } catch (error) {
    console.log(`Total tokens found: ${currentTokens.length}`);
  }
  
  // Check if cKES is in the list
  const isCkesSupported = currentTokens.some(
    token => token.toLowerCase() === CKES_ADDRESS.toLowerCase()
  );
  
  console.log(`Is cKES (${CKES_ADDRESS}) supported: ${isCkesSupported}`);
  
  // Ensure cKES is in the list
  let newStablecoins;
  if (isCkesSupported && currentTokens.length > 0) {
    console.log("cKES is already supported, keeping current list");
    newStablecoins = currentTokens;
  } else if (currentTokens.length > 0) {
    console.log("cKES not found in current list, adding it");
    newStablecoins = [...currentTokens, CKES_ADDRESS];
  } else {
    console.log("No current tokens found, creating new list with cKES");
    // Use the deployment configuration as a reference
    newStablecoins = [
      CKES_ADDRESS,
      CUSD_ADDRESS,
      "0xD8763CBa276a3738E6DE85b4b3bF5FDed6D6cA73", // cEUR
      "0xcebA9300f2b948710d2653dD7B07f33A8B32118C", // USDC
      "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e", // cREAL
      "0x4F604735c1cF31399C6E711D5962b2B3E0225AD3"  // DAI
    ];
  }
  
  console.log("\nUpdating supported stablecoins with:");
  newStablecoins.forEach((token, i) => console.log(`${i}: ${token}`));
  
  // Update supported stablecoins
  try {
    const tx = await ministables.connect(deployer).updateSupportedStablecoins(newStablecoins);
    console.log(`Transaction sent: ${tx.hash}`);
    
    await tx.wait();
    console.log("Transaction confirmed!");
    console.log("Successfully updated supported stablecoins!");
    
    // Verify cKES is now supported
    try {
      // We can use the borrow function with callStatic to test
      // If it doesn't fail with E1, then cKES is supported
      await ministables.callStatic.borrow(
        CKES_ADDRESS,
        ethers.parseEther("0.001"),
        CUSD_ADDRESS
      );
      console.log("Verification: cKES is now supported (borrow didn't fail with E1)");
    } catch (error) {
      if (error.message.includes("E1")) {
        console.log("Verification FAILED: cKES is still not supported (got E1 error)");
      } else {
        console.log(`Verification: borrow function failed with different error: ${error.message}`);
        console.log("This suggests cKES is supported but there's another issue with borrowing");
      }
    }
  } catch (error) {
    console.error(`Failed to update supported stablecoins: ${error.message}`);
  }
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("Error:", error);
    process.exit(1);
  });