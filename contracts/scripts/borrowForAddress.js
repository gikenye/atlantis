const { ethers } = require("hardhat");
require('dotenv').config();

/**
 * Script to borrow cKES using existing collateral for all borrower addresses
 * 
 * This script uses the borrower seed phrases from env variables like runUserJourneyTest.js
 * and processes each one independently to borrow against their collateral.
 * 
 * It also checks if cKES is a supported stablecoin and updates the list if needed.
 */

// Add delay between transactions to prevent nonce conflicts
async function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Check if a token is in the supported stablecoins list
 */
async function isTokenSupported(ministables, tokenAddress) {
  try {
    let i = 0;
    const supportedTokens = [];
    
    // Get all supported stablecoins by iterating until we get an error
    try {
      while (true) {
        const token = await ministables.supportedStablecoins(i);
        supportedTokens.push(token.toLowerCase());
        i++;
      }
    } catch (error) {
      // This is expected when we reach the end of the array
    }
    
    // Check if our token is in the list
    return supportedTokens.includes(tokenAddress.toLowerCase());
  } catch (error) {
    console.error(`Error checking if token is supported: ${error.message}`);
    return false;
  }
}

/**
 * Update the supported stablecoins list to include cKES
 */
async function updateSupportedStablecoins(owner, ministables, tokenAddress) {
  try {
    console.log("Reading current supported stablecoins...");
    const currentTokens = [];
    let i = 0;
    
    try {
      while (true) {
        const token = await ministables.supportedStablecoins(i);
        currentTokens.push(token);
        i++;
      }
    } catch (error) {
      // Expected error when we reach end of array
      console.log(`Total tokens found: ${currentTokens.length}`);
    }
    
    // Check if token is already in the list
    const isTokenInList = currentTokens.some(
      token => token.toLowerCase() === tokenAddress.toLowerCase()
    );
    
    console.log(`Is token ${tokenAddress} already supported: ${isTokenInList}`);
    
    if (isTokenInList) {
      console.log("Token is already in supported stablecoins list, no update needed");
      return true;
    }
    
    // Add token to the list if not already there
    const newStablecoins = [...currentTokens, tokenAddress];
    console.log("Updating supported stablecoins list...");
    
    const tx = await ministables.connect(owner).updateSupportedStablecoins(newStablecoins);
    console.log(`Transaction sent: ${tx.hash}`);
    await tx.wait();
    
    console.log("Successfully updated supported stablecoins list!");
    return true;
  } catch (error) {
    console.error(`Failed to update supported stablecoins: ${error.message}`);
    return false;
  }
}

/**
 * Process a single borrower to check collateral and take a loan if possible
 * This function is modular - success or failure of one borrower doesn't affect others
 */
async function processBorrower(signer, contracts, borrowerId) {
  const { ministables, cusd, ckes, CUSD_ADDRESS, CKES_ADDRESS } = contracts;
  
  try {
    console.log(`\n💰 Borrower ${borrowerId} (${signer.address.slice(0, 8)}...) processing`);
    
    // Check if address has collateral
    const cusdCollateral = await ministables.userCollateral(signer.address, CUSD_ADDRESS);
    
    if (cusdCollateral <= 0n) {
      console.log(`❌ Borrower ${borrowerId} has no cUSD collateral deposited`);
      return false;
    }
    
    console.log(`✅ Borrower ${borrowerId} has ${ethers.formatUnits(cusdCollateral, 18)} cUSD collateral deposited`);
    
    // Check if address already has a loan
    const existingBorrow = await ministables.userBorrows(signer.address, CKES_ADDRESS);
    if (existingBorrow > 0n) {
      console.log(`⚠️ Borrower ${borrowerId} already has a loan of ${ethers.formatUnits(existingBorrow, 18)} cKES`);
      return false;
    }
    
    // Calculate safe loan amount (using 50% of max possible to be safe)
    // cKES price in USD = approx $0.007731
    const ckesPrice = 0.007731;
    const collateralValueInUsd = parseFloat(ethers.formatUnits(cusdCollateral, 18));
    const maxLoanInCkes = (collateralValueInUsd / ckesPrice) * (100 / 150) * 0.5; // 50% of max possible
    const loanAmount = ethers.parseUnits(maxLoanInCkes.toFixed(6), 18);
    
    console.log(`📝 Borrower ${borrowerId} planning to borrow ${ethers.formatUnits(loanAmount, 18)} cKES`);
    
    // Execute the borrow transaction
    console.log(`🔄 Executing borrow transaction for Borrower ${borrowerId}...`);
    try {
      const tx = await ministables.connect(signer).borrow(CKES_ADDRESS, loanAmount, CUSD_ADDRESS, {
        gasLimit: 500000n  // Set explicit gas limit to avoid estimation issues
      });
      console.log(`Transaction sent: ${tx.hash}`);
      
      await tx.wait();
      console.log(`💸 Borrower ${borrowerId} successfully borrowed ${ethers.formatUnits(loanAmount, 18)} cKES`);
      
      // Check new cKES balance
      const newCkesBalance = await ckes.balanceOf(signer.address);
      console.log(`Borrower ${borrowerId} new cKES balance: ${ethers.formatUnits(newCkesBalance, 18)}`);
      
      return true; // Indicate success
    } catch (error) {
      console.error(`❌ Borrower ${borrowerId} failed to borrow: ${error.message}`);
      
      // Handle specific error codes
      if (error.message.includes("E1")) {
        console.error(`   This error indicates cKES is not recognized as a supported stablecoin.`);
      }
      
      return false; // Indicate failure
    }
  } catch (error) {
    console.error(`❌ Error processing Borrower ${borrowerId}: ${error.message}`);
    return false;
  }
}

async function main() {
  try {
    console.log("🚀 Starting Borrowing Process For All Borrowers");
    console.log("=".repeat(60));
    
    // Get deployer (owner) account for admin functions
    const [owner] = await ethers.getSigners();
    console.log(`Using owner account: ${owner.address}`);
    
    // Contract addresses
    const MINISTABLES_ADDRESS = "0x4e1B2f1b9F5d871301D41D7CeE901be2Bd97693c";
    const CUSD_ADDRESS = "0x765DE816845861e75A25fCA122bb6898B8B1282a"; // cUSD
    const CKES_ADDRESS = "0x456a3D042C0DbD3db53D5489e98dFb038553B0d0"; // cKES
    
    // Connect to contracts
    const ministables = await ethers.getContractAt("Ministables", MINISTABLES_ADDRESS);
    const cusd = await ethers.getContractAt("IERC20", CUSD_ADDRESS);
    const ckes = await ethers.getContractAt("IERC20", CKES_ADDRESS);
    
    console.log("✅ Connected to contracts");
    
    // IMPORTANT: Check if cKES is supported and update if necessary
    console.log("\n🔍 Checking if cKES is a supported stablecoin...");
    const isCkesSupported = await isTokenSupported(ministables, CKES_ADDRESS);
    
    if (!isCkesSupported) {
      console.log("⚠️ cKES is not in the supported stablecoins list. Attempting to update...");
      const updateResult = await updateSupportedStablecoins(owner, ministables, CKES_ADDRESS);
      if (!updateResult) {
        console.log("❌ Failed to update supported stablecoins list. Cannot proceed with borrowing.");
        return;
      }
      
      console.log("✅ Successfully updated supported stablecoins list to include cKES");
      await delay(5000); // Wait for blockchain to process the update
    } else {
      console.log("✅ cKES is already in the supported stablecoins list");
    }
    
    // Get borrower seed phrases from environment variables like in runUserJourneyTest.js
    const borrowerSeeds = JSON.parse(process.env.BORROWER_SEEDS || '[]');
    
    if (borrowerSeeds.length === 0) {
      console.log("❌ No borrower seed phrases found in environment variables.");
      console.log("Please set BORROWER_SEEDS environment variable with JSON array of seed phrases.");
      return;
    }
    
    // Create wallets from seed phrases
    const provider = ethers.provider;
    const borrowers = borrowerSeeds.map(seedPhrase => 
      ethers.Wallet.fromPhrase(seedPhrase).connect(provider)
    );
    
    console.log(`Found ${borrowers.length} borrower accounts`);
    
    // Package contracts into object for easy passing to functions
    const contracts = {
      ministables,
      cusd,
      ckes,
      MINISTABLES_ADDRESS,
      CUSD_ADDRESS,
      CKES_ADDRESS
    };
    
    console.log("\n📋 Borrower Addresses:");
    borrowers.forEach((borrower, index) => {
      console.log(`  Borrower ${index + 1}: ${borrower.address}`);
    });
    
    // Process each borrower independently with slight delay between them
    let successCount = 0;
    let failureCount = 0;
    
    for (let i = 0; i < borrowers.length; i++) {
      await delay(2000); // 2 second delay between borrowers
      const result = await processBorrower(borrowers[i], contracts, i + 1);
      if (result) {
        successCount++;
      } else {
        failureCount++;
      }
    }
    
    console.log(`\n🎉 Processing complete! Success: ${successCount}, Failed: ${failureCount}`);
    
  } catch (error) {
    console.error("❌ Error:", error.message);
  }
}

// Execute the script
main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("❌ Script failed:", error);
    process.exit(1);
  });
