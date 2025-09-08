const { ethers } = require("hardhat");

async function main() {
  console.log("Checking supported stablecoins in Ministables contract...");
  
  // Contract addresses
  const MINISTABLES_ADDRESS = "0x4e1B2f1b9F5d871301D41D7CeE901be2Bd97693c";
  const CKES_ADDRESS = "0x456a3D042C0DbD3db53D5489e98dFb038553B0d0";
  
  // Get contract and signer
  const [deployer] = await ethers.getSigners();
  console.log(`Using deployer account: ${deployer.address}`);
  
  // Get Ministables contract
  const ministables = await ethers.getContractAt("Ministables", MINISTABLES_ADDRESS);
  
  // Try to get the length of the supportedStablecoins array indirectly
  // We can't get the length directly because the array is not public
  // So we'll try accessing elements until we get an error
  console.log("Checking supported stablecoins in contract:");
  
  const supportedTokens = [];
  let i = 0;
  try {
    while (true) {
      const token = await ministables.supportedStablecoins(i);
      supportedTokens.push(token);
      console.log(`Token ${i}: ${token}`);
      i++;
    }
  } catch (error) {
    console.log(`Total tokens found: ${supportedTokens.length}`);
  }
  
  // Check if cKES is in the list
  const isCkesSupported = supportedTokens.some(
    token => token.toLowerCase() === CKES_ADDRESS.toLowerCase()
  );
  
  console.log(`Is cKES (${CKES_ADDRESS}) supported: ${isCkesSupported}`);
  
  // Check if isSupportedStablecoin works for cKES
  // This is a workaround since isSupportedStablecoin is an internal function
  try {
    // We can use the borrow function to test, but catch the error
    // If it fails with E1, then cKES is not supported
    await ministables.callStatic.borrow(
      CKES_ADDRESS,
      ethers.parseEther("0.001"),
      "0x765DE816845861e75A25fCA122bb6898B8B1282a"
    );
    console.log("Borrow function didn't fail with E1, so cKES is supported");
  } catch (error) {
    if (error.message.includes("E1")) {
      console.log("Borrow function failed with E1, cKES is NOT supported");
    } else {
      console.log(`Borrow function failed with different error: ${error.message}`);
    }
  }
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("Error:", error);
    process.exit(1);
  });
