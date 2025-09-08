import { Contract, providers, utils } from "ethers";
import * as dotenv from "dotenv";
import * as fs from "fs";
import * as path from "path";

dotenv.config();

// BackendPriceOracle ABI subset
const ORACLE_ABI = [
  "function getMedianRate(address token) view returns (uint256 rate, uint256 timestamp)",
];

const ERC20_ABI = [
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
];

async function main() {
  const rpcUrl = process.env.RPC_URL || "https://forno.celo.org";
  const oracleAddress = (process.env.BACKEND_ORACLE_ADDRESS || "").trim();

  if (!oracleAddress) {
    console.error("Missing BACKEND_ORACLE_ADDRESS env");
    process.exit(1);
  }

  const provider = new providers.JsonRpcProvider(rpcUrl);
  const oracle = new Contract(oracleAddress, ORACLE_ABI, provider);

  // Resolve token list: deployment file or env TOKEN_ADDRESSES (comma separated)
  let tokenAddresses: string[] = [];
  try {
    const depPath = path.resolve(__dirname, "../ministables-deployment.json");
    if (fs.existsSync(depPath)) {
      const raw = fs.readFileSync(depPath, "utf8");
      const json = JSON.parse(raw);
      tokenAddresses = (json.supportedStablecoins as string[]) || [];
    }
  } catch {}

  if (tokenAddresses.length === 0) {
    tokenAddresses = (process.env.TOKEN_ADDRESSES || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }

  if (tokenAddresses.length === 0) {
    console.error("No token addresses found. Provide TOKEN_ADDRESSES env or ensure ministables-deployment.json exists.");
    process.exit(1);
  }

  console.log("Reading oracle rates from:", oracleAddress);

  for (const addr of tokenAddresses) {
    try {
      const erc20 = new Contract(addr, ERC20_ABI, provider);
      const [symbol, decimals] = await Promise.all([
        erc20.symbol().catch(() => "?"),
        erc20.decimals().catch(() => 18),
      ]);

      const { rate, timestamp } = (await oracle.getMedianRate(addr)) as {
        rate: bigint;
        timestamp: bigint;
      };

      const priceUsd = utils.formatUnits(rate, 18);
      const tsNum = Number(timestamp);
      const tsIso = isFinite(tsNum) ? new Date(tsNum * 1000).toISOString() : String(timestamp);

      console.log(`${symbol} (${addr}) -> ${priceUsd} USD @ ${tsIso}`);
    } catch (e) {
      console.log(`${addr} -> no price set`);
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});


