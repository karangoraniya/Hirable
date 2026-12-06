import {
  createPublicClient,
  createWalletClient,
  http,
  type Abi,
  type Account,
  type Address,
  type ContractFunctionArgs,
  type ContractFunctionName,
  type Hash,
  type PublicClient,
  type TransactionReceipt,
  type WalletClient,
  type Chain,
  type Transport,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { assertDeployment, explorerAddress, explorerTx, loadWriteConfig, type WriteConfig } from "@hirable/contracts-config";

export type Ctx = {
  cfg: WriteConfig;
  client: PublicClient;
  wallet: WalletClient<Transport, Chain, Account>;
  operator: Address;
  dryRun: boolean;
};

export const DRY_RUN = process.argv.includes("--dry-run");

/** Load config, build clients, verify the ENSv2 deployment is the live one. */
export async function setup(): Promise<Ctx> {
  const cfg = loadWriteConfig();
  // viem's chain object provides formatters only. The chain id is checked
  // against cfg.chainId, and every address comes from cfg.
  const chain: Chain = { ...sepolia, id: cfg.chainId, contracts: {} };
  const transport = http(cfg.rpcUrl, { retryCount: 3 });
  const client = createPublicClient({ chain, transport }) as PublicClient;
  const account = privateKeyToAccount(cfg.operatorPrivateKey);
  const wallet = createWalletClient({ chain, transport, account });
  await assertDeployment(client, cfg);
  const bal = await client.getBalance({ address: account.address });
  log.info(`operator ${account.address}  balance ${(Number(bal) / 1e18).toFixed(4)} ETH  ${explorerAddress(cfg.explorerUrl, account.address)}`);
  if (DRY_RUN) log.warn("DRY RUN: transactions are simulated, not sent");
  return { cfg, client, wallet, operator: account.address, dryRun: DRY_RUN };
}

export const log = {
  step: (m: string) => console.log(`\n\x1b[1m▸ ${m}\x1b[0m`),
  info: (m: string) => console.log(`  ${m}`),
  ok: (m: string) => console.log(`  \x1b[32m✓\x1b[0m ${m}`),
  skip: (m: string) => console.log(`  \x1b[2m↷ ${m} (already done)\x1b[0m`),
  warn: (m: string) => console.log(`  \x1b[33m!\x1b[0m ${m}`),
  tx: (ctx: Ctx, label: string, hash: Hash) => console.log(`  \x1b[36m⛓\x1b[0m ${label}: ${hash}\n     ${explorerTx(ctx.cfg.explorerUrl, hash)}`),
};

/** Simulate, send, wait, and log one contract write. In dry-run, simulate only. */
export async function send<
  const abi extends Abi,
  fn extends ContractFunctionName<abi, "nonpayable" | "payable">,
  args extends ContractFunctionArgs<abi, "nonpayable" | "payable", fn>,
>(
  ctx: Ctx,
  label: string,
  req: { address: Address; abi: abi; functionName: fn; args: args },
): Promise<TransactionReceipt | null> {
  const { request } = await ctx.client.simulateContract({ ...(req as object), account: ctx.wallet.account } as never);
  if (ctx.dryRun) {
    log.info(`[dry-run] would send ${label}`);
    return null;
  }
  const hash = await ctx.wallet.writeContract(request as never);
  log.tx(ctx, label, hash);
  const receipt = await ctx.client.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`${label} reverted: ${hash}`);
  return receipt;
}

export async function hasCode(client: PublicClient, address: Address) {
  const c = await client.getCode({ address });
  return !!c && c !== "0x";
}

export function rootLabel(cfg: WriteConfig): string {
  const parts = cfg.rootName.split(".");
  if (parts.length !== 2 || parts[1] !== "eth") throw new Error(`ROOT_NAME must be a second-level .eth name, got ${cfg.rootName}`);
  return parts[0]!;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
