const { ethers } = require("hardhat");
require('dotenv').config();

// Add delay between transactions to prevent nonce conflicts
async function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Safe transaction wrapper with nonce management and dynamic fee selection
async function safeTransaction(signer, contract, method, params = [], options = {}) {
  const maxRetries = 3;
  let retries = 0;

  while (retries < maxRetries) {
    try {
      // Get fresh nonce
      const nonce = await signer.getNonce();

      // Prepare tx options
      const txOptions = {
        nonce,
        ...options
      };

      // Optional Celo fee currency override (e.g., cUSD) if provided via env.
      if (process.env.FEE_CURRENCY && typeof process.env.FEE_CURRENCY === 'string' && !('feeCurrency' in txOptions)) {
        txOptions.feeCurrency = process.env.FEE_CURRENCY;
      }

      // Estimate gas limit with a safety buffer unless caller provided gasLimit
      const callerProvidedGasLimit = typeof txOptions.gasLimit !== 'undefined';
      if (!callerProvidedGasLimit) {
        try {
          const estimatedGas = await contract.estimateGas[method](...params, txOptions);
          txOptions.gasLimit = estimatedGas + estimatedGas / 5n; // +20%
        } catch (_) {
          // Fallback to a conservative gasLimit if estimation fails
          txOptions.gasLimit = 500000n;
        }
      }

      // Use dynamic fee data; prefer EIP-1559 fields when available
      const feeData = await signer.provider.getFeeData();
      const bumpNumerator = 110n + BigInt(retries) * 10n; // 110%, 120%, 130%
      const bumpDenominator = 100n;
      const minGasPriceFloor = ethers.parseUnits(process.env.MIN_GAS_PRICE_GWEI || '25', 'gwei');
      const minPriorityFloor = ethers.parseUnits(process.env.MIN_PRIORITY_GWEI || '2', 'gwei');
      const usingFeeCurrency = !!txOptions.feeCurrency;
      if (!usingFeeCurrency && feeData && feeData.maxFeePerGas && feeData.maxPriorityFeePerGas) {
        // Bumped values
        let maxFeePerGas = (feeData.maxFeePerGas * bumpNumerator) / bumpDenominator;
        let maxPriorityFeePerGas = (feeData.maxPriorityFeePerGas * bumpNumerator) / bumpDenominator;
        // Clamp to floors
        if (maxPriorityFeePerGas < minPriorityFloor) maxPriorityFeePerGas = minPriorityFloor;
        if (maxFeePerGas < minGasPriceFloor) maxFeePerGas = minGasPriceFloor;
        // Ensure fee >= priority
        if (maxFeePerGas <= maxPriorityFeePerGas) {
          maxFeePerGas = maxPriorityFeePerGas + ethers.parseUnits('1', 'gwei');
        }
        txOptions.maxFeePerGas = maxFeePerGas;
        txOptions.maxPriorityFeePerGas = maxPriorityFeePerGas;
        txOptions.type = 2;
      } else {
        // When using feeCurrency on Celo, stick to legacy gasPrice
        if (feeData && feeData.gasPrice) {
          let gasPrice = (feeData.gasPrice * bumpNumerator) / bumpDenominator;
          if (gasPrice < minGasPriceFloor) gasPrice = minGasPriceFloor;
          txOptions.gasPrice = gasPrice;
        } else {
          // As a last resort, send with explicit floor gasPrice
          txOptions.gasPrice = minGasPriceFloor;
        }
        // Ensure we do not set EIP-1559 fields when feeCurrency is provided
        delete txOptions.maxFeePerGas;
        delete txOptions.maxPriorityFeePerGas;
        delete txOptions.type;
      }

      const tx = await contract[method](...params, txOptions);
      const receipt = await tx.wait();
      return receipt;
    } catch (error) {
      retries++;
      const msg = String(error && error.message ? error.message : error);
      if (msg.includes("nonce") || msg.includes("underpriced") || msg.includes("already known") || msg.includes("base-fee-floor") || msg.includes("fee too low")) {
        console.log(`🔄 Retry ${retries}/${maxRetries} for ${method} due to fee/nonce issue`);
        await delay(1000 + Math.random() * 2000); // Random delay 1-3 seconds
        continue;
      }
      throw error;
    }
  }
  throw new Error(`Transaction failed after ${maxRetries} retries`);
}

async function takeLoansForAllCollateralizedAddresses() {
  try {
    console.log("🚀 Starting Loan Process for Collateralized Addresses");
    console.log("=".repeat(60));
    
    const [deployer] = await ethers.getSigners();
    console.log(`Using account: ${deployer.address}`);
    
    // Contract addresses
    const MINISTABLES_ADDRESS = "0x4e1B2f1b9F5d871301D41D7CeE901be2Bd97693c";
    const CUSD_ADDRESS = "0x765DE816845861e75A25fCA122bb6898B8B1282a"; // cUSD
    const CKES_ADDRESS = "0x456a3D042C0DbD3db53D5489e98dFb038553B0d0";
    
    // Connect to contracts
    const ministables = await ethers.getContractAt("Ministables", MINISTABLES_ADDRESS);
    const cusd = await ethers.getContractAt("IERC20", CUSD_ADDRESS);
    const ckes = await ethers.getContractAt("IERC20", CKES_ADDRESS);
    
    console.log("✅ Connected to contracts");
    
    console.log("\n🔍 Finding addresses with deposited collateral...");
    
    // Get all collateral deposit events
    const depositFilter = ministables.filters.CollateralDeposited();
    const depositEvents = await ministables.queryFilter(depositFilter);
    
    console.log(`Found ${depositEvents.length} collateral deposit events`);
    
    // Create a unique list of addresses that have deposited collateral
    const addressesWithCollateral = [...new Set(depositEvents.map(event => event.args[0]))];
    
    console.log(`Found ${addressesWithCollateral.length} unique addresses with deposited collateral`);
    
    // For each address with collateral, check their collateral and take a loan if possible
    for (let i = 0; i < addressesWithCollateral.length; i++) {
      const address = addressesWithCollateral[i];
      console.log(`\n🏦 Processing address ${i+1}/${addressesWithCollateral.length}: ${address}`);
      
      // Check if address already has a loan
      const existingBorrow = await ministables.userBorrows(address, CKES_ADDRESS);
      if (existingBorrow > 0n) {
        console.log(`⚠️ Address already has a loan of ${ethers.formatUnits(existingBorrow, 18)} cKES`);
        continue;
      }
      
      // Check collateral balance - first try cUSD
      const cusdCollateral = await ministables.userCollateral(address, CUSD_ADDRESS);
      if (cusdCollateral > 0n) {
        console.log(`✅ Address has ${ethers.formatUnits(cusdCollateral, 18)} cUSD collateral`);
        
        // Calculate safe loan amount based on collateral (using 50% of max possible to be safe)
        const ckesPrice = 0.007731; // cKES price in USD
        const collateralValueInUsd = parseFloat(ethers.formatUnits(cusdCollateral, 18));
        const maxLoanInCkes = (collateralValueInUsd / ckesPrice) * (100 / 150) * 0.5; // 50% of max possible loan
        const loanAmount = ethers.parseUnits(maxLoanInCkes.toFixed(6), 18);
        
        console.log(`📝 Planning to borrow ${ethers.formatUnits(loanAmount, 18)} cKES against cUSD collateral`);
        
        // This is commented out for safety - uncomment to execute actual transactions
        // try {
        //   // We need the private key for this address to execute the transaction
        //   // This should be executed by the actual owner of the address
        //   // Here we just print what would happen
        //   console.log(`Would execute: ministables.borrow(${CKES_ADDRESS}, ${loanAmount}, ${CUSD_ADDRESS})`);
        //   // Uncomment below to execute with your account if you own the collateral
        //   // if (address.toLowerCase() === deployer.address.toLowerCase()) {
        //   //   await safeTransaction(
        //   //     deployer,
        //   //     ministables.connect(deployer),
        //   //     "borrow",
        //   //     [CKES_ADDRESS, loanAmount, CUSD_ADDRESS],
        //   //     { feeCurrency: CUSD_ADDRESS }
        //   //   );
        //   //   console.log(`💸 Successfully borrowed ${ethers.formatUnits(loanAmount, 18)} cKES`);
        //   // }
        // } catch (error) {
        //   console.error(`❌ Failed to borrow: ${error.message}`);
        // }
        
        continue;
      }
      
      // Try other collateral types if needed
      console.log(`⚠️ Address has no cUSD collateral, would need to check other collateral types`);
    }
    
    console.log("\n🎉 Loan analysis completed!");
    
  } catch (error) {
    console.error("❌ Error during loan analysis:", error.message);
    console.error("Stack trace:", error.stack);
  }
}

// Execute the main function
takeLoansForAllCollateralizedAddresses()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("❌ Script failed:", error);
    process.exit(1);
  });

