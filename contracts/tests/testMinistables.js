const { ethers } = require("hardhat");

async function main() {
  // Mainnet addresses
  const MINISTABLES_ADDRESS = "0x4e1B2f1b9F5d871301D41D7CeE901be2Bd97693c";
  const USDC_ADDRESS = "0xcebA9300f2b948710d2653dD7B07f33A8B32118C";
  const CKES_ADDRESS = "0x456a3D042C0DbD3db53D5489e98dFb038553B0d0";
  
  // Test amounts
  const USDC_COLLATERAL = ethers.parseUnits("0.01", 6); // 0.01 USDC
  const CKES_LOAN = ethers.parseUnits("0.001", 18); // 0.001 cKES
  const LOCK_DURATION = 61; // 61 seconds

  const [signer] = await ethers.getSigners();
  
  console.log("🚀 Connecting to mainnet contracts...");
  console.log("Signer:", signer.address);
  
  // Connect to deployed contracts
  const ministables = await ethers.getContractAt("Ministables", MINISTABLES_ADDRESS);
  const usdc = await ethers.getContractAt("IERC20", USDC_ADDRESS);
  const ckes = await ethers.getContractAt("IERC20", CKES_ADDRESS);
  
  console.log("✅ Connected to Ministables at:", MINISTABLES_ADDRESS);
  console.log("✅ Connected to USDC at:", USDC_ADDRESS);
  console.log("✅ Connected to cKES at:", CKES_ADDRESS);
  
  // Check balances
  const usdcBalance = await usdc.balanceOf(signer.address);
  const ckesBalance = await ckes.balanceOf(signer.address);
  console.log(`USDC Balance: ${ethers.formatUnits(usdcBalance, 6)} USDC`);
  console.log(`cKES Balance: ${ethers.formatUnits(ckesBalance, 18)} cKES`);
  
  console.log("\n🎯 Starting Ministables Mainnet User Journey Test");
  console.log("=" .repeat(60));

  // Check existing positions
  console.log("\n📊 Checking existing positions...");
  const userCollateral = await ministables.userCollateral(signer.address, USDC_ADDRESS);
  const userBorrow = await ministables.userBorrows(signer.address, CKES_ADDRESS);
  console.log(`Existing collateral: ${ethers.formatUnits(userCollateral, 6)} USDC`);
  console.log(`Existing debt: ${ethers.formatUnits(userBorrow, 18)} cKES`);

  // Step 4: Check for outstanding debt and repay if needed
  console.log("\n💳 Step 4: Checking for outstanding debt...");
  
  const currentDebt = await ministables.userBorrows(signer.address, CKES_ADDRESS);
  console.log(`Current debt: ${ethers.formatUnits(currentDebt, 18)} cKES`);
  
  if (currentDebt > 0) {
    console.log("⏰ Waiting 10 seconds for interest to accrue...");
    await new Promise(resolve => setTimeout(resolve, 10000));
    
    const repayAmount = ethers.parseUnits("0.01", 18);
    console.log(`Repaying: ${ethers.formatUnits(repayAmount, 18)} cKES`);
    
    await ckes.approve(MINISTABLES_ADDRESS, repayAmount);
    const repayTx = await ministables.repay(CKES_ADDRESS, repayAmount);
    const repayReceipt = await repayTx.wait();
    console.log(`📋 TX Hash: ${repayTx.hash}`);
    
    const userBorrowAfterRepay = await ministables.userBorrows(signer.address, CKES_ADDRESS);
    console.log(`✅ Loan repaid. Remaining debt: ${ethers.formatUnits(userBorrowAfterRepay, 18)} cKES`);
  } else {
    console.log("✅ No outstanding debt to repay");
  }

  // Step 5: Supply cKES to earn yield
  console.log("\n🌱 Step 5: Supplying cKES to earn yield");
  const yieldSupplyAmount = ethers.parseUnits("0.1", 18);
  
  await ckes.approve(MINISTABLES_ADDRESS, yieldSupplyAmount);
  const yieldSupplyTx = await ministables.supply(CKES_ADDRESS, yieldSupplyAmount, LOCK_DURATION);
  const yieldSupplyReceipt = await yieldSupplyTx.wait();
  console.log(`📋 TX Hash: ${yieldSupplyTx.hash}`);
  console.log(`✅ Supplied for yield: ${ethers.formatUnits(yieldSupplyAmount, 18)} cKES`);
  console.log(`⏰ Lock duration: ${LOCK_DURATION} seconds`);

  // Step 6: Wait for lock period to end
  console.log("\n⏳ Step 6: Waiting for lock period to end");
  console.log(`⏰ Waiting ${LOCK_DURATION} seconds...`);
  await new Promise(resolve => setTimeout(resolve, LOCK_DURATION * 1000));
  console.log(`✅ Lock period ended`);

  // Step 7: Withdraw all assets
  console.log("\n💸 Step 7: Withdrawing all assets");
  
  const finalDebt = await ministables.userBorrows(signer.address, CKES_ADDRESS);
  if (finalDebt > 0) {
    console.log(`❌ Cannot withdraw: Outstanding debt of ${ethers.formatUnits(finalDebt, 18)} cKES`);
    return;
  }
  
  try {
    // Withdraw yield supply
    const userBalanceBeforeWithdraw = await ckes.balanceOf(signer.address);
    const withdrawTx1 = await ministables.withdraw(CKES_ADDRESS, yieldSupplyAmount);
    const withdrawReceipt1 = await withdrawTx1.wait();
    console.log(`📋 TX Hash: ${withdrawTx1.hash}`);
    
    const userBalanceAfterWithdraw = await ckes.balanceOf(signer.address);
    const withdrawnAmount = userBalanceAfterWithdraw - userBalanceBeforeWithdraw;
    console.log(`✅ Withdrawn cKES: ${ethers.formatUnits(withdrawnAmount, 18)} cKES`);

    // Withdraw USDC collateral
    const usdcBalanceBefore = await usdc.balanceOf(signer.address);
    const withdrawTx3 = await ministables.withdraw(USDC_ADDRESS, userCollateral);
    const withdrawReceipt3 = await withdrawTx3.wait();
    console.log(`📋 TX Hash: ${withdrawTx3.hash}`);
    
    const usdcBalanceAfter = await usdc.balanceOf(signer.address);
    const withdrawnUsdc = usdcBalanceAfter - usdcBalanceBefore;
    console.log(`✅ Withdrawn USDC collateral: ${ethers.formatUnits(withdrawnUsdc, 6)} USDC`);
  } catch (error) {
    console.log(`❌ Withdrawal failed: ${error.message}`);
    console.log("Checking contract state...");
    
    const collateral = await ministables.userCollateral(signer.address, USDC_ADDRESS);
    const debt = await ministables.userBorrows(signer.address, CKES_ADDRESS);
    console.log(`Collateral: ${ethers.formatUnits(collateral, 6)} USDC`);
    console.log(`Debt: ${ethers.formatUnits(debt, 18)} cKES`);
  }

  // Final balance check
  console.log("\n📊 Final Balance Summary");
  console.log("=" .repeat(40));
  const finalCkesBalance = await ckes.balanceOf(signer.address);
  const finalUsdcBalance = await usdc.balanceOf(signer.address);
  console.log(`Final cKES balance: ${ethers.formatUnits(finalCkesBalance, 18)} cKES`);
  console.log(`Final USDC balance: ${ethers.formatUnits(finalUsdcBalance, 6)} USDC`);

  console.log("\n🎉 User journey completed!");
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error("❌ Script failed:", error);
    process.exit(1);
  });