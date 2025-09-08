const { ethers } = require("hardhat");
require('dotenv').config();

// Add delay between transactions to prevent nonce conflicts
async function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Withdraws all funds for a single address - both collateral and deposits
 * Each address is processed independently
 */
async function withdrawFundsForAddress(signer, contracts, accountId) {
  const { ministables, cusd, ckes, MINISTABLES_ADDRESS, CUSD_ADDRESS, CKES_ADDRESS } = contracts;
  
  try {
    console.log(`\n💼 Account ${accountId} (${signer.address.slice(0, 8)}...) processing`);
    
    // Check for outstanding loans first - can't withdraw with loans
    const ckesLoan = await ministables.userBorrows(signer.address, CKES_ADDRESS);
    if (ckesLoan > 0n) {
      console.log(`⚠️ Account has outstanding loan of ${ethers.formatUnits(ckesLoan, 18)} cKES`);
      console.log(`   Must repay loan before withdrawing - checking cKES balance`);
      
      // Check if user has enough cKES to repay
      const ckesBalance = await ckes.balanceOf(signer.address);
      console.log(`   cKES balance: ${ethers.formatUnits(ckesBalance, 18)}`);
      
      if (ckesBalance < ckesLoan) {
        console.log(`❌ Insufficient cKES to repay loan - cannot withdraw`);
        return false;
      }
      
      // Approve cKES for repayment
      console.log(`   Approving cKES for repayment...`);
      try {
        const approveTx = await ckes.connect(signer).approve(MINISTABLES_ADDRESS, ckesLoan);
        console.log(`   Approve Transaction Hash: ${approveTx.hash}`);
        await approveTx.wait();
        console.log(`   Approve Transaction confirmed`);
        
        // Repay loan
        console.log(`   Repaying loan of ${ethers.formatUnits(ckesLoan, 18)} cKES...`);
        const repayTx = await ministables.connect(signer).repay(CKES_ADDRESS, ckesLoan);
        console.log(`   Repay Transaction Hash: ${repayTx.hash}`);
        await repayTx.wait();
        console.log(`✅ Loan repaid successfully`);
      } catch (error) {
        console.error(`❌ Failed to repay loan: ${error.message}`);
        return false;
      }
    } else {
      console.log(`✅ No outstanding loans`);
    }
    
    // Now check for and withdraw collateral
    const cusdCollateral = await ministables.userCollateral(signer.address, CUSD_ADDRESS);
    if (cusdCollateral > 0n) {
      console.log(`Found ${ethers.formatUnits(cusdCollateral, 18)} cUSD collateral`);
      
      try {
        console.log(`   Withdrawing cUSD collateral...`);
        const withdrawTx = await ministables.connect(signer).withdraw(CUSD_ADDRESS, cusdCollateral);
        console.log(`   Withdraw Transaction Hash: ${withdrawTx.hash}`);
        await withdrawTx.wait();
        console.log(`✅ Successfully withdrew ${ethers.formatUnits(cusdCollateral, 18)} cUSD collateral`);
      } catch (error) {
        console.error(`❌ Failed to withdraw collateral: ${error.message}`);
      }
    } else {
      console.log(`No cUSD collateral found`);
    }
    
    // Check for any cKES deposits
    // Need to check all user deposits by iterating through array
    try {
      // Check for cKES deposits
      console.log(`Checking for cKES deposits...`);
      // Since we can't directly access the full deposits array, we need to check the balance
      // through getUserBalance or try to withdraw any matured deposits
      
      try {
        // Try to get balance using getUserBalance
        const balance = await ministables.getUserBalance(signer.address, CKES_ADDRESS);
        if (balance > 0n) {
          console.log(`Found ${ethers.formatUnits(balance, 18)} cKES deposits`);
          
          try {
            // Withdraw all cKES deposits
            console.log(`   Withdrawing all cKES deposits...`);
            const withdrawTx = await ministables.connect(signer).withdraw(CKES_ADDRESS, balance);
            console.log(`   Withdraw cKES Transaction Hash: ${withdrawTx.hash}`);
            await withdrawTx.wait();
            console.log(`✅ Successfully withdrew ${ethers.formatUnits(balance, 18)} cKES deposits`);
          } catch (error) {
            // If we can't withdraw the full balance, it may be that some deposits are still locked
            console.error(`❌ Failed to withdraw all deposits: ${error.message}`);
            console.log(`   Some deposits may still be locked - will try to withdraw maximum possible`);
            
            // Try to withdraw a smaller amount or iterate in chunks
            // (This would need more complex implementation)
          }
        } else {
          console.log(`No cKES deposits found`);
        }
      } catch (error) {
        console.log(`Could not determine cKES deposit amount: ${error.message}`);
      }
    } catch (error) {
      console.error(`Error checking deposits: ${error.message}`);
    }
    
    // Verify final balances
    const finalCusdBalance = await cusd.balanceOf(signer.address);
    const finalCkesBalance = await ckes.balanceOf(signer.address);
    console.log(`\n📊 Final balances for account ${accountId}:`);
    console.log(`   cUSD: ${ethers.formatUnits(finalCusdBalance, 18)}`);
    console.log(`   cKES: ${ethers.formatUnits(finalCkesBalance, 18)}`);
    
    return true;
  } catch (error) {
    console.error(`❌ Error processing account ${accountId}: ${error.message}`);
    return false;
  }
}

async function main() {
  try {
    console.log("🚀 Starting Withdrawal Process For All Accounts");
    console.log("=".repeat(60));
    
    // Contract addresses
    const MINISTABLES_ADDRESS = "0x4e1B2f1b9F5d871301D41D7CeE901be2Bd97693c";
    const CUSD_ADDRESS = "0x765DE816845861e75A25fCA122bb6898B8B1282a"; // cUSD
    const CKES_ADDRESS = "0x456a3D042C0DbD3db53D5489e98dFb038553B0d0"; // cKES
    
    // Connect to contracts
    const ministables = await ethers.getContractAt("Ministables", MINISTABLES_ADDRESS);
    const cusd = await ethers.getContractAt("IERC20", CUSD_ADDRESS);
    const ckes = await ethers.getContractAt("IERC20", CKES_ADDRESS);
    
    console.log("✅ Connected to contracts");
    
    // Get seed phrases from environment variables
    // First get borrower seeds
    const borrowerSeeds = JSON.parse(process.env.BORROWER_SEEDS || '[]');
    // Then get lender seeds
    const lenderSeeds = JSON.parse(process.env.LENDER_SEEDS || '[]');
    
    // Combine both for processing
    const allSeeds = [...borrowerSeeds, ...lenderSeeds];
    
    if (allSeeds.length === 0) {
      console.log("❌ No seed phrases found in environment variables.");
      console.log("Please set BORROWER_SEEDS and LENDER_SEEDS environment variables with JSON arrays of seed phrases.");
      return;
    }
    
    // Create wallets from seed phrases
    const provider = ethers.provider;
    const accounts = allSeeds.map(seedPhrase => 
      ethers.Wallet.fromPhrase(seedPhrase).connect(provider)
    );
    
    console.log(`Found ${accounts.length} accounts to process`);
    
    // Package contracts into object for easy passing to functions
    const contracts = {
      ministables,
      cusd,
      ckes,
      MINISTABLES_ADDRESS,
      CUSD_ADDRESS,
      CKES_ADDRESS
    };
    
    console.log("\n📋 Account Addresses:");
    accounts.forEach((account, index) => {
      console.log(`  Account ${index + 1}: ${account.address}`);
    });
    
    // Process each account independently with slight delay between them
    let successCount = 0;
    let failureCount = 0;
    
    for (let i = 0; i < accounts.length; i++) {
      await delay(2000); // 2 second delay between accounts
      const result = await withdrawFundsForAddress(accounts[i], contracts, i + 1);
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
