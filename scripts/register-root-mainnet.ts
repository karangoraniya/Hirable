/**
 * Mainnet: PRINT ONLY. Shows availability, live price and the exact steps to
 * register ROOT_NAME on ENSv2 mainnet. Sends nothing; mainnet transactions
 * need explicit confirmation first.
 *
 *   bun run scripts/register-root-mainnet.ts
 */
import { createPublicClient, formatUnits, http, getAddress } from "viem";
import { mainnet } from "viem/chains";
import { ethRegistrarAbi } from "./lib/ensv2.ts";

const need = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`set ${k} in .env (see .env.example)`);
  return v;
};

async function main() {
  const rpc = need("MAINNET_RPC_URL");
  const registrar = getAddress(need("MAINNET_ENS_ETH_REGISTRAR"));
  const token = getAddress(need("MAINNET_RENT_PAYMENT_TOKEN"));
  const decimals = Number(need("MAINNET_RENT_PAYMENT_TOKEN_DECIMALS"));
  const name = need("MAINNET_ROOT_NAME");
  const duration = BigInt(need("ROOT_REGISTRATION_SECONDS"));
  const label = name.replace(/\.eth$/, "");

  const client = createPublicClient({ chain: { ...mainnet, contracts: {} }, transport: http(rpc) });
  if ((await client.getChainId()) !== 1) throw new Error("MAINNET_RPC_URL is not chain 1");
  const available = await client.readContract({ address: registrar, abi: ethRegistrarAbi, functionName: "isAvailable", args: [label] });
  console.log(`\n${name} on mainnet ENSv2: ${available ? "AVAILABLE" : "NOT AVAILABLE"}`);
  if (!available) return;
  const [base, premium] = await client.readContract({ address: registrar, abi: ethRegistrarAbi, functionName: "getRegisterPrice", args: [label, duration, token] });
  const gas = await client.getGasPrice();
  console.log(`price: ${formatUnits(base + premium, decimals)} (token ${token}) for ${duration}s, premium ${formatUnits(premium, decimals)}`);
  console.log(`gas price now: ${formatUnits(gas, 9)} gwei; approx. 5 txs (~1.5M gas total) ≈ ${formatUnits(gas * 1_500_000n, 18)} ETH`);
  console.log(`
Steps (NOT executed):
  1. deploy PermissionedResolver + UserRegistry via VerifiableFactory (same as Sepolia, mainnet addresses)
  2. ${token}.approve(${registrar}, ${base + premium})
  3. registrar.commit(makeCommitment("${label}", owner, secret, subregistry, resolver, ${duration}, 0x0))
  4. wait MIN_COMMITMENT_AGE, then registrar.register(..., paymentToken=${token}, ...)
  5. write records (same scripts, pointed at mainnet env)
Confirm with the team before sending any of these.`);
}

main().catch((e) => {
  console.error(`✗ ${(e as Error).message}`);
  process.exit(1);
});
