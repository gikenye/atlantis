const { ethers } = require("hardhat");
require('dotenv').config();

const MIN_SAFE_CELO = ethers.parseEther("0.01"); // 0.01 CELO
const REQUIRED_CELO = ethers.parseEther("0.02"); // Amount to fund each participant
const NUM_PARTICIPANTS = 2; // Number of lenders and borrowers to select

async function hasEnoughCelo(address, provider) {
  const celoBal = await provider.getBalance(address);
  return celoBal >= MIN_SAFE_CELO;
}

function getRandomAmount(min, max) {
  return Math.random() * (max - min) + min;
}

function calculateCollateral(loanAmount) {
  return (loanAmount * 150n) / 100n; // 150% collateral requirement
}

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
      // Respect per-call override in options if already set.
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
        // When using feeCurrency on Celo, stick to legacy gasPrice; many nodes ignore feeCurrency with type-2 txs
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

async function lenderJourney(signer, contracts, lenderId) {
  const { ministables, ckes } = contracts;
  const LOCK_DURATION = 61;
  
  try {
    // Add random delay to stagger concurrent starts
    await delay(Math.random() * 2000);
    
    console.log(`🏦 Lender ${lenderId} (${signer.address.slice(0, 8)}...) starting journey`);
    
    // Check initial cKES balance
    const ckesBalance = await ckes.balanceOf(signer.address);
    console.log(`🏦 Lender ${lenderId} cKES balance: ${ethers.formatUnits(ckesBalance, 18)}`);
    
    // Use a percentage of available balance (50-70%) to ensure we don't exceed balance
    const availableBalance = parseFloat(ethers.formatUnits(ckesBalance, 18));
    const percentToUse = getRandomAmount(0.5, 0.7); // Use 50-70% of available balance
    const amountToDeposit = availableBalance * percentToUse;
    const depositAmount = ethers.parseUnits(amountToDeposit.toFixed(6), 18);
    
    // Ensure lender has enough cKES
    if (ckesBalance < depositAmount) {
      throw new Error(`Insufficient cKES balance. Required: ${ethers.formatUnits(depositAmount, 18)}, Available: ${ethers.formatUnits(ckesBalance, 18)}`);
    }
    
    // Reset allowance to 0 first if it exists
    const currentAllowance = await ckes.allowance(signer.address, contracts.MINISTABLES_ADDRESS);
    if (currentAllowance > 0n) {
      await safeTransaction(
        signer,
        ckes.connect(signer),
        "approve",
        [contracts.MINISTABLES_ADDRESS, 0],
        { feeCurrency: contracts.CUSD_ADDRESS, gasLimit: 120000n }
      );
      console.log(`🔄 Lender ${lenderId} reset allowance to 0`);
      await delay(1000); // Wait between transactions
    }
    
    // Set new allowance
    await safeTransaction(
      signer,
      ckes.connect(signer),
      "approve",
      [contracts.MINISTABLES_ADDRESS, depositAmount],
      { feeCurrency: contracts.CUSD_ADDRESS, gasLimit: 120000n }
    );
    console.log(`✅ Lender ${lenderId} approved ${ethers.formatUnits(depositAmount, 18)} cKES`);
    
    await delay(1000); // Wait between transactions
    
    // Supply tokens
    await safeTransaction(signer, ministables.connect(signer), "supply", [contracts.CKES_ADDRESS, depositAmount, LOCK_DURATION], { feeCurrency: contracts.CUSD_ADDRESS });
    console.log(`✅ Lender ${lenderId} deposited ${ethers.formatUnits(depositAmount, 18)} cKES`);
    
    // Wait for lock period
    await new Promise(resolve => setTimeout(resolve, LOCK_DURATION * 1000));
    
    // Withdraw
    await safeTransaction(signer, ministables.connect(signer), "withdraw", [contracts.CKES_ADDRESS, depositAmount], { feeCurrency: contracts.CUSD_ADDRESS });
    console.log(`✅ Lender ${lenderId} withdrew ${ethers.formatUnits(depositAmount, 18)} cKES`);
    
  } catch (error) {
    console.error(`❌ Lender ${lenderId} failed:`, error.message);
    throw error;
  }
}

async function borrowerJourney(signer, contracts, borrowerId) {
  const { ministables, cusd, ckes } = contracts;
  
  try {
    await delay(Math.random() * 2000);
    
    console.log(`💰 Borrower ${borrowerId} (${signer.address.slice(0, 8)}...) starting journey`);
    
    // Check if tokens are supported by trying to get the first index of supportedStablecoins
    // that matches our token addresses
    let foundCkes = false;
    let foundCusd = false;
    let i = 0;
    
    // Keep checking until we find both tokens or reach the end
    while ((!foundCkes || !foundCusd) && i < 100) { // Limit to 100 iterations for safety
      try {
        const addr = await ministables.supportedStablecoins(i);
        if (addr.toLowerCase() === contracts.CKES_ADDRESS.toLowerCase()) foundCkes = true;
        if (addr.toLowerCase() === contracts.CUSD_ADDRESS.toLowerCase()) foundCusd = true;
        i++;
      } catch (e) {
        // We've reached the end of the array
        break;
      }
    }
    
    console.log(`🔍 Token support status - cKES: ${foundCkes}, cUSD: ${foundCusd}`);
    
    if (!foundCkes || !foundCusd) {
      console.error(`❌ One or more required tokens are not supported:`);
      console.error(`cKES (${contracts.CKES_ADDRESS}): ${foundCkes}`);
      console.error(`cUSD (${contracts.CUSD_ADDRESS}): ${foundCusd}`);
      throw new Error("Required tokens not supported");
    }

    // Check initial cUSD balance
    const cusdBalance = await cusd.balanceOf(signer.address);
    console.log(`💰 Borrower ${borrowerId} cUSD balance: ${ethers.formatUnits(cusdBalance, 18)}`);
    
    // Random loan amount between 0.001-0.003 cKES (much smaller to fit available cUSD)
    const loanAmount = ethers.parseUnits(getRandomAmount(0.001, 0.003).toFixed(6), 18);
    const collateralAmount = calculateCollateral(loanAmount);
    
    // Convert cKES to cUSD using price: cKES = $0.007731, cUSD = $1.0
    const ckesValueInUsd = parseFloat(ethers.formatUnits(collateralAmount, 18)) * 0.007731313131313131;
    const cusdCollateral = ethers.parseUnits(ckesValueInUsd.toFixed(6), 18);
    
    console.log(`💰 Borrower ${borrowerId} needs ${ethers.formatUnits(cusdCollateral, 18)} cUSD collateral for ${ethers.formatUnits(loanAmount, 18)} cKES loan`);
    
    // Ensure borrower has enough cUSD
    if (cusdBalance < cusdCollateral) {
      throw new Error(`Insufficient cUSD balance. Required: ${ethers.formatUnits(cusdCollateral, 18)}, Available: ${ethers.formatUnits(cusdBalance, 18)}`);
    }
    
    // Check current allowance
    const currentAllowance = await cusd.allowance(signer.address, contracts.MINISTABLES_ADDRESS);
    console.log(`🔍 Borrower ${borrowerId} current cUSD allowance: ${ethers.formatUnits(currentAllowance, 18)}`);
    
    // Reset allowance to 0 first if it exists
    if (currentAllowance > 0n) {
      await safeTransaction(
        signer,
        cusd.connect(signer),
        "approve",
        [contracts.MINISTABLES_ADDRESS, 0],
        { feeCurrency: contracts.CUSD_ADDRESS, gasLimit: 120000n }
      );
      console.log(`🔄 Borrower ${borrowerId} reset allowance to 0`);
      await delay(1000); // Wait between transactions
    }
    
    // Set new allowance
    await safeTransaction(
      signer,
      cusd.connect(signer),
      "approve",
      [contracts.MINISTABLES_ADDRESS, cusdCollateral],
      { feeCurrency: contracts.CUSD_ADDRESS, gasLimit: 120000n }
    );
    console.log(`✅ Borrower ${borrowerId} approved ${ethers.formatUnits(cusdCollateral, 18)} cUSD`);
    
    await delay(1000); // Wait between transactions
    
    // Verify allowance was set
    const newAllowance = await cusd.allowance(signer.address, contracts.MINISTABLES_ADDRESS);
    console.log(`🔍 Borrower ${borrowerId} new allowance: ${ethers.formatUnits(newAllowance, 18)}`);
    
    // Deposit collateral
    await safeTransaction(signer, ministables.connect(signer), "depositCollateral", [contracts.CUSD_ADDRESS, cusdCollateral], { feeCurrency: contracts.CUSD_ADDRESS });
    console.log(`📥 Borrower ${borrowerId} deposited ${ethers.formatUnits(cusdCollateral, 18)} cUSD collateral`);
    
    await delay(1000); // Wait between transactions
    
    // Borrow cKES with better error handling
    try {
      console.log(`💸 Attempting to borrow ${ethers.formatUnits(loanAmount, 18)} cKES with ${ethers.formatUnits(cusdCollateral, 18)} cUSD collateral`);
      
      // Log contract state before borrow
      const collateralBalance = await ministables.userCollateral(signer.address, contracts.CUSD_ADDRESS);
      console.log(`📊 Current collateral balance: ${ethers.formatUnits(collateralBalance, 18)} cUSD`);
      
      const borrowTx = await safeTransaction(
        signer, 
        ministables.connect(signer), 
        "borrow",
        [contracts.CKES_ADDRESS, loanAmount, contracts.CUSD_ADDRESS],
        { feeCurrency: contracts.CUSD_ADDRESS }
      );
      
      console.log(`💸 Borrower ${borrowerId} borrowed ${ethers.formatUnits(loanAmount, 18)} cKES (tx: ${borrowTx.hash})`);
    } catch (error) {
      console.error(`❌ Borrow failed with detailed error:`, error);
      if (error.data) {
        // Try to decode the error if possible
        console.error(`Error data: ${error.data}`);
      }
      throw error;
    }

    // Wait for interest to accrue
    await new Promise(resolve => setTimeout(resolve, 10000));
    
    // Get exact interest accumulated
    const accruedInterest = await ministables.accumulatedInterest(signer.address);
    const exactRepayAmount = loanAmount + accruedInterest;
    
    // Check cKES balance before repayment
    const ckesBalance = await ckes.balanceOf(signer.address);
    if (ckesBalance < exactRepayAmount) {
      throw new Error(`Insufficient cKES for repayment. Required: ${ethers.formatUnits(exactRepayAmount, 18)}, Available: ${ethers.formatUnits(ckesBalance, 18)}`);
    }
    
    // Reset cKES allowance and set new one
    const ckesCurrentAllowance = await ckes.allowance(signer.address, contracts.MINISTABLES_ADDRESS);
    if (ckesCurrentAllowance > 0n) {
      await safeTransaction(
        signer,
        ckes.connect(signer),
        "approve",
        [contracts.MINISTABLES_ADDRESS, 0],
        { feeCurrency: contracts.CUSD_ADDRESS, gasLimit: 120000n }
      );
      await delay(1000);
    }
    
    await safeTransaction(
      signer,
      ckes.connect(signer),
      "approve",
      [contracts.MINISTABLES_ADDRESS, exactRepayAmount],
      { feeCurrency: contracts.CUSD_ADDRESS, gasLimit: 120000n }
    );
    await delay(1000);
    
    await safeTransaction(signer, ministables.connect(signer), "repay", [contracts.CKES_ADDRESS, exactRepayAmount], { feeCurrency: contracts.CUSD_ADDRESS });
    console.log(`💳 Borrower ${borrowerId} repaid ${ethers.formatUnits(exactRepayAmount, 18)} cKES (principal: ${ethers.formatUnits(loanAmount, 18)}, interest: ${ethers.formatUnits(accruedInterest, 18)})`);
    
    await delay(1000);
    
    // Verify repayment was exact
    const userBorrowAfterRepay = await ministables.userBorrows(signer.address, contracts.CKES_ADDRESS);
    if (userBorrowAfterRepay > ethers.parseUnits("0.001", 18)) {
      console.warn(`⚠️ Borrower ${borrowerId} has remaining debt: ${ethers.formatUnits(userBorrowAfterRepay, 18)} cKES`);
    }
    
    // Withdraw collateral
    await safeTransaction(signer, ministables.connect(signer), "withdraw", [contracts.CUSD_ADDRESS, cusdCollateral], { feeCurrency: contracts.CUSD_ADDRESS });
    console.log(`✅ Borrower ${borrowerId} withdrew ${ethers.formatUnits(cusdCollateral, 18)} cUSD collateral`);
    
  } catch (error) {
    console.error(`❌ Borrower ${borrowerId} failed:`, error.message);
    throw error;
  }
}

// Add this function after hasEnoughCelo
async function redistributeCelo(from, to, amount) {
  console.log(`\n🔄 Attempting CELO transfer:
  From: ${from.address}
  To: ${to.address}
  Amount: ${ethers.formatEther(amount)} CELO
  From Balance: ${ethers.formatEther(await from.provider.getBalance(from.address))} CELO`);

  const tx = await from.sendTransaction({
    to: to.address,
    value: amount
  });

  console.log(`📝 Transaction hash: ${tx.hash}`);
  const receipt = await tx.wait();
  console.log(`✅ Transaction confirmed in block ${receipt.blockNumber}`);

  const newBalance = await to.provider.getBalance(to.address);
  console.log(`💰 New recipient balance: ${ethers.formatEther(newBalance)} CELO`);
}

async function main(lenderSeeds, borrowerSeeds) {
  try {
    console.log("🚀 Starting Concurrent Ministables User Journey Test");
    console.log("=".repeat(60));

    if (!lenderSeeds || !borrowerSeeds || lenderSeeds.length === 0 || borrowerSeeds.length === 0) {
      throw new Error("Need at least 1 lender seed and 1 borrower seed");
    }

    // Create wallets from seed phrases
    const provider = ethers.provider;
    const lenders = lenderSeeds.map(seedPhrase => 
      ethers.Wallet.fromPhrase(seedPhrase).connect(provider)
    );
    const borrowers = borrowerSeeds.map(seedPhrase => 
      ethers.Wallet.fromPhrase(seedPhrase).connect(provider)
    );

    // Contract addresses
    const MINISTABLES_ADDRESS = "0x4e1B2f1b9F5d871301D41D7CeE901be2Bd97693c";
    const CUSD_ADDRESS = "0x765DE816845861e75A25fCA122bb6898B8B1282a"; // cUSD
    const CKES_ADDRESS = "0x456a3D042C0DbD3db53D5489e98dFb038553B0d0";

    // Connect to contracts
    const ministables = await ethers.getContractAt("Ministables", MINISTABLES_ADDRESS);
    const cusd = await ethers.getContractAt("IERC20", CUSD_ADDRESS); // cUSD
    const ckes = await ethers.getContractAt("IERC20", CKES_ADDRESS);

    const contracts = {
      ministables,
      cusd,
      ckes,
      MINISTABLES_ADDRESS,
      CUSD_ADDRESS,
      CKES_ADDRESS
    };

    console.log("✅ Connected to contracts");
    console.log(`👥 Using ${lenders.length} lenders and ${borrowers.length} borrowers`);
    
    console.log("\n📋 Lender Addresses:");
    lenders.forEach((lender, index) => {
      console.log(`  Lender ${index + 1}: ${lender.address}`);
    });
    
    console.log("\n📋 Borrower Addresses:");
    borrowers.forEach((borrower, index) => {
      console.log(`  Borrower ${index + 1}: ${borrower.address}`);
    });

    console.log("\n🔍 Checking balances and selecting participants...");
    
    // Get all balances first
    const lenderBalances = await Promise.all(
      lenders.map(async lender => ({
        wallet: lender,
        balance: await provider.getBalance(lender.address),
        hasTokens: (await ckes.balanceOf(lender.address)) > ethers.parseUnits("0.001", 18)
      }))
    );

    const borrowerBalances = await Promise.all(
      borrowers.map(async borrower => ({
        wallet: borrower,
        balance: await provider.getBalance(borrower.address),
        hasTokens: (await cusd.balanceOf(borrower.address)) > ethers.parseUnits("0.01", 18)
      }))
    );

    // Sort by CELO balance and filter those with required tokens
    const sortedLenders = lenderBalances
      .filter(l => l.hasTokens)
      .sort((a, b) => b.balance.toString().localeCompare(a.balance.toString()));
    
    const sortedBorrowers = borrowerBalances
      .filter(b => b.hasTokens)
      .sort((a, b) => b.balance.toString().localeCompare(a.balance.toString()));

    console.log("\n📊 Sorted balances:");
    console.log("\nLenders with required tokens:");
    sortedLenders.forEach(l => console.log(`${l.wallet.address}: ${ethers.formatEther(l.balance)} CELO`));
    console.log("\nBorrowers with required tokens:");
    sortedBorrowers.forEach(b => console.log(`${b.wallet.address}: ${ethers.formatEther(b.balance)} CELO`));

    // Take top 2 from each group as participants
    const eligibleLenders = sortedLenders.slice(0, 2).map(l => l.wallet);
    const eligibleBorrowers = sortedBorrowers.slice(0, 2).map(b => b.wallet);

    // The rest become donors if they have tokens
    const lenderDonors = sortedLenders.slice(2).map(l => l.wallet);
    const borrowerDonors = sortedBorrowers.slice(2).map(b => b.wallet);

    console.log(`\n🎯 Selected participants:`);
    console.log(`Lenders: ${eligibleLenders.length}, Borrowers: ${eligibleBorrowers.length}`);
    console.log(`Donors: ${lenderDonors.length} lenders, ${borrowerDonors.length} borrowers`);

    // Fund participants if needed
    const allParticipants = [...eligibleLenders, ...eligibleBorrowers];
    const allDonors = [...lenderDonors, ...borrowerDonors];

    for (const participant of allParticipants) {
      const balance = await provider.getBalance(participant.address);
      if (balance < REQUIRED_CELO) {
        const needed = REQUIRED_CELO - balance;
        console.log(`💰 ${participant.address} needs ${ethers.formatEther(needed)} CELO`);
        
        // Find a donor with enough CELO
        for (const donor of allDonors) {
          const donorBalance = await provider.getBalance(donor.address);
          if (donorBalance > needed + MIN_SAFE_CELO) {
            await redistributeCelo(donor, participant, needed);
            break;
          }
        }
      }
    }

    console.log(`\n🚀 Starting concurrent journeys...`);
    
    // Run lender and borrower journeys concurrently
    const lenderPromises = eligibleLenders.map((lender, index) => 
      lenderJourney(lender, contracts, index + 1)
    );
    
    const borrowerPromises = eligibleBorrowers.map((borrower, index) => 
      borrowerJourney(borrower, contracts, index + 1)
    );

    // Wait for all journeys to complete
    const results = await Promise.allSettled([...lenderPromises, ...borrowerPromises]);
    
    // Report results
    const successful = results.filter(r => r.status === 'fulfilled').length;
    const failed = results.filter(r => r.status === 'rejected').length;
    
    console.log(`\n📊 Journey Results:`);
    console.log(`✅ Successful: ${successful}`);
    console.log(`❌ Failed: ${failed}`);
    
    if (failed > 0) {
      console.log(`\n❌ Failed journeys:`);
      results.forEach((result, index) => {
        if (result.status === 'rejected') {
          console.log(`Journey ${index + 1}: ${result.reason.message}`);
        }
      });
    }
    
    console.log(`\n🎉 Test completed!`);
    
  } catch (error) {
    console.error("❌ Test failed:", error.message);
    throw error;
  }
}

// Execute the main function if this script is run directly
if (require.main === module) {
  // Parse seed arrays from environment variables
  const lenderSeeds = process.env.LENDER_SEEDS ? JSON.parse(process.env.LENDER_SEEDS) : [];
  const borrowerSeeds = process.env.BORROWER_SEEDS ? JSON.parse(process.env.BORROWER_SEEDS) : [];
  
  main(lenderSeeds, borrowerSeeds)
    .then(() => process.exit(0))
    .catch((error) => {
      console.error(error);
      process.exit(1);
    });
}

module.exports = { main };
