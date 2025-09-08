const { ethers } = require("hardhat");
const fs = require("fs");
require('dotenv').config();

// Add delay between transactions to prevent nonce conflicts
async function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Log to file as well as console
function logMessage(message, hash = null) {
  console.log(message);
  let logMsg = message;
  if (hash) {
    logMsg += `\nTransaction Hash: ${hash}\n`;
  }
  
  // Append to log file
  fs.appendFileSync(
    "withdrawal_logs.txt", 
    `${new Date().toISOString()} - ${logMsg}\n`
  );
}

/**
 * Simple function to withdraw all funds for an address
 */
async function withdrawFunds(signer, contracts, accountId) {
  const { ministables, cusd, ckes, CUSD_ADDRESS, CKES_ADDRESS } = contracts;
  
  try {
    logMessage(`\n💼 Account ${accountId} (${signer.address})`);
    
    // Check and repay loans first
    const ckesLoan = await ministables.userBorrows(signer.address, CKES_ADDRESS);
    if (ckesLoan > 0n) {
      logMessage(`Account has loan of ${ethers.formatUnits(ckesLoan, 18)} cKES`);
      const ckesBalance = await ckes.balanceOf(signer.address);
      
      if (ckesBalance >= ckesLoan) {
        logMessage(`Repaying loan...`);
        try {
          const approveTx = await ckes.connect(signer).approve(ministables.target, ckesLoan);
          logMessage(`Approve transaction:`, approveTx.hash);
          await approveTx.wait();
          
          const repayTx = await ministables.connect(signer).repay(CKES_ADDRESS, ckesLoan);
          logMessage(`Repay transaction:`, repayTx.hash);
          await repayTx.wait();
          logMessage(`✅ Loan repaid`);
        } catch (error) {
          logMessage(`❌ Failed to repay: ${error.message}`);
        }
      } else {
        logMessage(`❌ Insufficient cKES to repay loan`);
      }
    } else {
      logMessage(`No loans found`);
    }
    
    // Try to withdraw collateral
    const collateralAmount = await ministables.userCollateral(signer.address, CUSD_ADDRESS);
    if (collateralAmount > 0n) {
      logMessage(`Found ${ethers.formatUnits(collateralAmount, 18)} cUSD collateral`);
      try {
        const withdrawTx = await ministables.connect(signer).withdraw(CUSD_ADDRESS, collateralAmount);
        logMessage(`Withdraw collateral transaction:`, withdrawTx.hash);
        await withdrawTx.wait();
        logMessage(`✅ Collateral withdrawn`);
      } catch (error) {
        logMessage(`❌ Failed to withdraw collateral: ${error.message}`);
      }
    } else {
      logMessage(`No cUSD collateral found`);
    }
    
    // Try to withdraw cKES deposits
    try {
      // We'll attempt to withdraw with a small amount first
      const smallAmount = ethers.parseUnits("0.0001", 18);
      try {
        logMessage(`Trying to withdraw any matured cKES deposits...`);
        const withdrawTx = await ministables.connect(signer).withdraw(CKES_ADDRESS, smallAmount);
        logMessage(`Withdraw transaction:`, withdrawTx.hash);
        await withdrawTx.wait();
        logMessage(`✅ Successfully withdrew some deposits`);
      } catch (error) {
        if (error.message.includes("E4")) {
          logMessage(`No matured deposits found`);
        } else {
          logMessage(`❌ Withdrawal error: ${error.message}`);
        }
      }
    } catch (error) {
      logMessage(`Error checking deposits: ${error.message}`);
    }
    
    // Log final balances
    const cusdBalance = await cusd.balanceOf(signer.address);
    const ckesBalance = await ckes.balanceOf(signer.address);
    
    logMessage(`Final balances:`);
    logMessage(`  cUSD: ${ethers.formatUnits(cusdBalance, 18)}`);
    logMessage(`  cKES: ${ethers.formatUnits(ckesBalance, 18)}`);
    
    return true;
  } catch (error) {
    logMessage(`❌ Error: ${error.message}`);
    return false;
  }
}

async function main() {
  try {
    logMessage("🚀 Starting Simple Withdrawal Process");
    logMessage("=".repeat(60));
    
    // Contract addresses
    const MINISTABLES_ADDRESS = "0x4e1B2f1b9F5d871301D41D7CeE901be2Bd97693c";
    const CUSD_ADDRESS = "0x765DE816845861e75A25fCA122bb6898B8B1282a"; // cUSD
    const CKES_ADDRESS = "0x456a3D042C0DbD3db53D5489e98dFb038553B0d0"; // cKES
    
    // Connect to contracts
    const ministables = await ethers.getContractAt("Ministables", MINISTABLES_ADDRESS);
    const cusd = await ethers.getContractAt("IERC20", CUSD_ADDRESS);
    const ckes = await ethers.getContractAt("IERC20", CKES_ADDRESS);
    
    logMessage("✅ Connected to contracts");
    
    // Get seed phrases from environment variables
    const borrowerSeeds = JSON.parse(process.env.BORROWER_SEEDS || '[]');
    const lenderSeeds = JSON.parse(process.env.LENDER_SEEDS || '[]');
    const allSeeds = [...borrowerSeeds, ...lenderSeeds];
    
    if (allSeeds.length === 0) {
      logMessage("❌ No seed phrases found in environment variables.");
      return;
    }
    
    // Create wallets from seed phrases
    const provider = ethers.provider;
    const accounts = allSeeds.map(seedPhrase => 
      ethers.Wallet.fromPhrase(seedPhrase).connect(provider)
    );
    
    logMessage(`Found ${accounts.length} accounts to process`);
    
    const contracts = {
      ministables,
      cusd,
      ckes,
      MINISTABLES_ADDRESS,
      CUSD_ADDRESS,
      CKES_ADDRESS
    };
    
    // Process accounts with delay between them
    let successCount = 0;
    let failureCount = 0;
    
    for (let i = 0; i < accounts.length; i++) {
      await delay(3000); // 3 second delay between accounts
      const result = await withdrawFunds(accounts[i], contracts, i + 1);
      if (result) {
        successCount++;
      } else {
        failureCount++;
      }
    }
    
    logMessage(`\n🎉 Processing complete! Success: ${successCount}, Failed: ${failureCount}`);
    logMessage(`All transaction details have been logged to withdrawal_logs.txt`);
    
  } catch (error) {
    logMessage(`❌ Error: ${error.message}`);
  }
}

// Create initial log file
fs.writeFileSync(
  "withdrawal_logs.txt", 
  `=== Simple Withdrawal Log - ${new Date().toISOString()} ===\n\n`
);

// Execute the script
main()
  .then(() => process.exit(0))
  .catch((error) => {
    logMessage(`❌ Script failed: ${error}`);
    process.exit(1);
  });
