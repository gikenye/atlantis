const { ethers } = require("hardhat");

async function main() {
  const [currentOwner] = await ethers.getSigners();
  
  console.log("🚀 Transferring ownership of Ministables contract...");
  console.log("Current owner:", currentOwner.address);
  
  const MINISTABLES_ADDRESS = "0x4e1B2f1b9F5d871301D41D7CeE901be2Bd97693c";
  const NEW_OWNER = "0x3c524C715cfeE15bc9AEf75b1064A866C401d745";
  
  // Connect to Ministables contract
  const ministables = await ethers.getContractAt("Ministables", MINISTABLES_ADDRESS);
  
  // Check current owner
  const owner = await ministables.owner();
  console.log("Contract owner:", owner);
  console.log("New owner:", NEW_OWNER);
  
  // Transfer ownership
  console.log("📋 Transferring ownership...");
  const transferTx = await ministables.transferOwnership(NEW_OWNER);
  const receipt = await transferTx.wait();
  console.log("📋 TX Hash:", transferTx.hash);
  
  // Verify ownership transfer
  const newOwner = await ministables.owner();
  console.log("✅ Ownership transferred to:", newOwner);
  
  console.log("\n🎉 Ownership transfer completed successfully!");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("❌ Transfer failed:", error);
    process.exit(1);
  });