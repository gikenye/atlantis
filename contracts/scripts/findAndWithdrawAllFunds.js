const { ethers } = require("hardhat");
const fs = require("fs");
require('dotenv').config();

// Add delay between transactions to prevent nonce conflicts
async function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Log to file as well as console
function logWithHash(message, hash = null) {
  console.log(message);
  let logMessage = message;
  if (hash) {
    logMessage += `\nTransaction Hash: ${hash}\n`;
  }
  
  // Append to log file
  fs.appendFileSync(
    "transaction_logs.txt", 
    `${new Date().toISOString()} - ${logMessage}\n`
  );
}

/**
 * Get all Ministables events for an address
 */
async function getAddressEvents(ministables, address) {
  logWithHash(`\n🔍 Checking events for ${address.slice(0, 8)}...`);
  
  // Define event filters
  const collateralDepositFilter = ministables.filters.CollateralDeposited(address);
  const collateralWithdrawnFilter = ministables.filters.CollateralWithdrawn(address);
  const suppliedFilter = ministables.filters.Supplied(address);
  const withdrawnFilter = ministables.filters.Withdrawn(address);
  const borrowedFilter = ministables.filters.Borrowed(address);
  const repaidFilter = ministables.filters.Repaid(address);
  
  // Query events
  const [
    collateralDeposits,
    collateralWithdrawals,
    supplies,
    withdrawals,
    borrows,
    repayments
  ] = await Promise.all([
    ministables.queryFilter(collateralDepositFilter),
    ministables.queryFilter(collateralWithdrawnFilter),
    ministables.queryFilter(suppliedFilter),
    ministables.queryFilter(withdrawnFilter),
    ministables.queryFilter(borrowedFilter),
    ministables.queryFilter(repaidFilter)
  ]);
  
  logWithHash(`CollateralDeposited: ${collateralDeposits.length}`);
  logWithHash(`CollateralWithdrawn: ${collateralWithdrawals.length}`);
  logWithHash(`Supplied: ${supplies.length}`);
  logWithHash(`Withdrawn: ${withdrawals.length}`);
  logWithHash(`Borrowed: ${borrows.length}`);
  logWithHash(`Repaid: ${repayments.length}`);
  
  return {
    collateralDeposits,
    collateralWithdrawals,
    supplies,
    withdrawals,
    borrows,
    repayments
  };
}

/**
 * Withdraws all funds for a single address - both collateral and deposits
 * Each address is processed independently
 */
async function withdrawFundsForAddress(signer, contracts, accountId) {
  const { ministables, cusd, ckes, MINISTABLES_ADDRESS, CUSD_ADDRESS, CKES_ADDRESS } = contracts;
  
  try {
    logWithHash(`\n💼 Account ${accountId} (${signer.address}) processing`);
    
    // Get all events for this address to see activity history
    const events = await getAddressEvents(ministables, signer.address);
    
    // Check for outstanding loans first - can't withdraw with loans
    const ckesLoan = await ministables.userBorrows(signer.address, CKES_ADDRESS);
    if (ckesLoan > 0n) {
      logWithHash(`⚠️ Account has outstanding loan of ${ethers.formatUnits(ckesLoan, 18)} cKES`);
      logWithHash(`   Must repay loan before withdrawing - checking cKES balance`);
      
      // Check if user has enough cKES to repay
      const ckesBalance = await ckes.balanceOf(signer.address);
      logWithHash(`   cKES balance: ${ethers.formatUnits(ckesBalance, 18)}`);
      
      if (ckesBalance < ckesLoan) {
        logWithHash(`❌ Insufficient cKES to repay loan - cannot withdraw`);
        return false;
      }
      
      // Approve cKES for repayment
      logWithHash(`   Approving cKES for repayment...`);
      try {
        const approveTx = await ckes.connect(signer).approve(MINISTABLES_ADDRESS, ckesLoan);
        logWithHash(`   Approve Transaction:`, approveTx.hash);
        await approveTx.wait();
        logWithHash(`   Approve Transaction confirmed`);
        
        // Repay loan
        logWithHash(`   Repaying loan of ${ethers.formatUnits(ckesLoan, 18)} cKES...`);
        const repayTx = await ministables.connect(signer).repay(CKES_ADDRESS, ckesLoan);
        logWithHash(`   Repay Transaction:`, repayTx.hash);
        await repayTx.wait();
        logWithHash(`✅ Loan repaid successfully`);
      } catch (error) {
        logWithHash(`❌ Failed to repay loan: ${error.message}`);
        return false;
      }
    } else {
      logWithHash(`✅ No outstanding loans`);
    }
    
    // Check all supported stablecoins and collateral
    const supportedStablecoins = [];
    const supportedCollateral = [];
    
    // Get supported stablecoins
    try {
      let i = 0;
      while (true) {
        const token = await ministables.supportedStablecoins(i);
        supportedStablecoins.push(token);
        i++;
      }
    } catch (error) {
      // Expected when we reach the end of the array
      logWithHash(`Found ${supportedStablecoins.length} supported stablecoins`);
    }
    
    // Get supported collateral
    try {
      let i = 0;
      while (true) {
        const token = await ministables.supportedCollateral(i);
        supportedCollateral.push(token);
        i++;
      }
    } catch (error) {
      // Expected when we reach the end of the array
      logWithHash(`Found ${supportedCollateral.length} supported collateral types`);
    }
    
    // Process all supported collateral types
    for (const collateralToken of supportedCollateral) {
      const collateralBalance = await ministables.userCollateral(signer.address, collateralToken);
      if (collateralBalance > 0n) {
        logWithHash(`Found ${ethers.formatUnits(collateralBalance, 18)} collateral for token ${collateralToken}`);
        
        try {
          logWithHash(`   Withdrawing collateral for token ${collateralToken}...`);
          const withdrawTx = await ministables.connect(signer).withdraw(collateralToken, collateralBalance);
          logWithHash(`   Withdraw Transaction:`, withdrawTx.hash);
          await withdrawTx.wait();
          logWithHash(`✅ Successfully withdrew ${ethers.formatUnits(collateralBalance, 18)} collateral for token ${collateralToken}`);
        } catch (error) {
          logWithHash(`❌ Failed to withdraw collateral for ${collateralToken}: ${error.message}`);
        }
      } else {
        logWithHash(`No collateral found for token ${collateralToken}`);
      }
    }
    
    // Process all supported stablecoins for deposits
    for (const stablecoin of supportedStablecoins) {
      try {
        logWithHash(`Checking for deposits of token ${stablecoin}...`);
        
        try {
          // Try to get balance using getUserBalance
          const balance = await ministables.callStatic.getUserBalance(signer.address, stablecoin);
          if (balance > 0n) {
            logWithHash(`Found ${ethers.formatUnits(balance, 18)} deposits for token ${stablecoin}`);
            
            try {
              // Withdraw deposits
              logWithHash(`   Withdrawing deposits for token ${stablecoin}...`);
              const withdrawTx = await ministables.connect(signer).withdraw(stablecoin, balance);
              logWithHash(`   Withdraw Transaction:`, withdrawTx.hash);
              await withdrawTx.wait();
              logWithHash(`✅ Successfully withdrew ${ethers.formatUnits(balance, 18)} deposits for token ${stablecoin}`);
            } catch (error) {
              // If we can't withdraw the full balance, it may be that some deposits are still locked
              logWithHash(`❌ Failed to withdraw deposits for ${stablecoin}: ${error.message}`);
              if (error.message.includes("E4")) {
                logWithHash(`   Some deposits may still be locked or not yet matured`);
              }
            }
          } else {
            logWithHash(`No deposits found for token ${stablecoin}`);
          }
        } catch (error) {
          logWithHash(`Could not determine deposit amount for ${stablecoin}: ${error.message}`);
        }
      } catch (error) {
        logWithHash(`Error checking deposits for ${stablecoin}: ${error.message}`);
      }
    }
    
    // Verify final balances
    let hasAnyFunds = false;
    
    // Check if any collateral remains
    for (const collateralToken of supportedCollateral) {
      const collateralBalance = await ministables.userCollateral(signer.address, collateralToken);
      if (collateralBalance > 0n) {
        logWithHash(`⚠️ WARNING: Account still has ${ethers.formatUnits(collateralBalance, 18)} collateral for token ${collateralToken}`);
        hasAnyFunds = true;
      }
    }
    
    // Check if any deposits remain
    for (const stablecoin of supportedStablecoins) {
      try {
        // Try to get balance using getUserBalance
        const balance = await ministables.callStatic.getUserBalance(signer.address, stablecoin);
        if (balance > 0n) {
          logWithHash(`⚠️ WARNING: Account still has ${ethers.formatUnits(balance, 18)} deposits for token ${stablecoin}`);
          hasAnyFunds = true;
        }
      } catch (error) {
        // Ignore errors
      }
    }
    
    // Check if any loans remain
    for (const stablecoin of supportedStablecoins) {
      const loan = await ministables.userBorrows(signer.address, stablecoin);
      if (loan > 0n) {
        logWithHash(`⚠️ WARNING: Account still has ${ethers.formatUnits(loan, 18)} loan for token ${stablecoin}`);
        hasAnyFunds = true;
      }
    }
    
    if (!hasAnyFunds) {
      logWithHash(`✅ Account ${accountId} has no remaining funds in the contract`);
    }
    
    return true;
  } catch (error) {
    logWithHash(`❌ Error processing account ${accountId}: ${error.message}`);
    return false;
  }
}

async function main() {
  try {
    logWithHash("🚀 Starting Comprehensive Withdrawal Process");
    logWithHash("=".repeat(60));
    
    // Contract addresses
    const MINISTABLES_ADDRESS = "0x4e1B2f1b9F5d871301D41D7CeE901be2Bd97693c";
    const CUSD_ADDRESS = "0x765DE816845861e75A25fCA122bb6898B8B1282a"; // cUSD
    const CKES_ADDRESS = "0x456a3D042C0DbD3db53D5489e98dFb038553B0d0"; // cKES
    
    // Connect to contracts
    const ministables = await ethers.getContractAt("Ministables", MINISTABLES_ADDRESS);
    const cusd = await ethers.getContractAt("IERC20", CUSD_ADDRESS);
    const ckes = await ethers.getContractAt("IERC20", CKES_ADDRESS);
    
    logWithHash("✅ Connected to contracts");
    
    // Get seed phrases from environment variables
    // First get borrower seeds
    const borrowerSeeds = JSON.parse(process.env.BORROWER_SEEDS || '[]');
    // Then get lender seeds
    const lenderSeeds = JSON.parse(process.env.LENDER_SEEDS || '[]');
    
    // Combine both for processing
    const allSeeds = [...borrowerSeeds, ...lenderSeeds];
    
    if (allSeeds.length === 0) {
      logWithHash("❌ No seed phrases found in environment variables.");
      logWithHash("Please set BORROWER_SEEDS and LENDER_SEEDS environment variables with JSON arrays of seed phrases.");
      return;
    }
    
    // Create wallets from seed phrases
    const provider = ethers.provider;
    const accounts = allSeeds.map(seedPhrase => 
      ethers.Wallet.fromPhrase(seedPhrase).connect(provider)
    );
    
    logWithHash(`Found ${accounts.length} accounts to process`);
    
    // Package contracts into object for easy passing to functions
    const contracts = {
      ministables,
      cusd,
      ckes,
      MINISTABLES_ADDRESS,
      CUSD_ADDRESS,
      CKES_ADDRESS
    };
    
    logWithHash("\n📋 Account Addresses:");
    accounts.forEach((account, index) => {
      logWithHash(`  Account ${index + 1}: ${account.address}`);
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
    
    logWithHash(`\n🎉 Processing complete! Success: ${successCount}, Failed: ${failureCount}`);
    logWithHash(`All transaction details have been logged to transaction_logs.txt`);
    
  } catch (error) {
    logWithHash(`❌ Error: ${error.message}`);
  }
}

// Create initial log file
fs.writeFileSync(
  "transaction_logs.txt", 
  `=== Ministables Withdrawal Log - ${new Date().toISOString()} ===\n\n`
);

// Execute the script
main()
  .then(() => process.exit(0))
  .catch((error) => {
    logWithHash(`❌ Script failed: ${error}`);
    process.exit(1);
  });
