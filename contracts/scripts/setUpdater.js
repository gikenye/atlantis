const hre = require("hardhat");

// Usage:
// BACKEND_ORACLE_ADDRESS=0x... UPDATER_EOA=0x... pnpm hardhat run scripts/setUpdater.js --network celo

const ORACLE_ABI = [
  "function setUpdater(address updater, bool allowed) external",
];

async function main() {
  const { ethers } = hre;

  const oracleAddress = (process.env.BACKEND_ORACLE_ADDRESS || "").trim();
  const updater = (process.env.UPDATER_EOA || "").trim();

  if (!oracleAddress || !updater) {
    throw new Error("Set BACKEND_ORACLE_ADDRESS and UPDATER_EOA env vars");
  }
  if (!ethers.isAddress(oracleAddress) || !ethers.isAddress(updater)) {
    throw new Error("Invalid address provided for BACKEND_ORACLE_ADDRESS or UPDATER_EOA");
  }

  const [signer] = await ethers.getSigners();
  console.log("Signer:", await signer.getAddress());
  console.log("Oracle:", oracleAddress);
  console.log("Updater:", updater);

  const oracle = new ethers.Contract(oracleAddress, ORACLE_ABI, signer);
  const tx = await oracle.setUpdater(updater, true);
  console.log("tx:", tx.hash);
  await tx.wait();
  console.log("✅ Updater authorized");
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });


