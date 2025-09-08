const { ethers } = require("hardhat");

async function main() {
  const [owner] = await ethers.getSigners();
  
  console.log("🚀 Updating treasury address...");
  console.log("Owner:", owner.address);
  
  // Connect to Ministables contract
  const MINISTABLES_ADDRESS = "0x4e1B2f1b9F5d871301D41D7CeE901be2Bd97693c";
  const NEW_TREASURY = "0xf4Fe2106E1ec1A4fE02aF73271483bB2A2b805Ae";
  
  const ministables = await ethers.getContractAt("Ministables", MINISTABLES_ADDRESS);
  
  // Check current treasury
  const currentTreasury = await ministables.treasury();
  console.log("Current treasury:", currentTreasury);
  console.log("New treasury:", NEW_TREASURY);
  
  // NOTE: The Ministables contract does not have an updateTreasury function
  // This would require adding the following function to the contract:
  /*
  function updateTreasury(address newTreasury) external onlyOwner {
    require(newTreasury != address(0), "Invalid treasury address");
    emit TreasuryUpdated(treasury, newTreasury);
    treasury = newTreasury;
  }
  */
  
  console.log("❌ Cannot update treasury: Function not implemented in contract");
  console.log("💡 Contract needs updateTreasury function to change treasury address");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("❌ Script failed:", error);
    process.exit(1);
  });