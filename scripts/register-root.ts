/**
 * Register (or adopt) ROOT_NAME on ENSv2 Sepolia, with:
 *  - its own PermissionedResolver (operator holds all roles)
 *  - a UserRegistry as its subregistry, where the agent subnames live
 * Idempotent: each step checks onchain state first.
 *
 *   bun run scripts/register-root.ts [--dry-run]
 */
import { encodeFunctionData, formatUnits, isAddressEqual, keccak256, toHex, type Address, type Hex } from "viem";
import { generatePrivateKey } from "viem/accounts";
import { dnsEncode, readText } from "@hirable/resolve";
import { explorerAddress } from "@hirable/contracts-config";
import { setup, send, log, hasCode, rootLabel, sleep, type Ctx } from "./lib/env.ts";
import { loadState, updateState } from "./lib/keystore.ts";
import {
  ALL_ROLES,
  erc20Abi,
  ethRegistrarAbi,
  labelId,
  nameResolverSalt,
  permissionedResolverAbi,
  predictProxy,
  registryAbi,
  userRegistrySalt,
  verifiableFactoryAbi,
} from "./lib/ensv2.ts";

const ZERO32 = `0x${"00".repeat(32)}` as Hex;

/** Deploy a proxy via VerifiableFactory unless it already exists at the predicted address. */
export async function ensureProxy(ctx: Ctx, what: string, implementation: Address, salt: bigint, initData: Hex): Promise<Address> {
  const predicted = await predictProxy(ctx.client, ctx.cfg.ens.verifiableFactory, ctx.operator, salt);
  if (await hasCode(ctx.client, predicted)) {
    log.skip(`${what} at ${predicted}`);
    return predicted;
  }
  await send(ctx, `deploy ${what}`, {
    address: ctx.cfg.ens.verifiableFactory,
    abi: verifiableFactoryAbi,
    functionName: "deployProxy",
    args: [implementation, salt, initData],
  });
  log.ok(`${what} → ${predicted}  ${explorerAddress(ctx.cfg.explorerUrl, predicted)}`);
  return predicted;
}

export const resolverInit = (admin: Address) =>
  encodeFunctionData({ abi: permissionedResolverAbi, functionName: "initialize", args: [[{ account: admin, roleBitmap: ALL_ROLES }], []] });
export const registryInit = (admin: Address) =>
  encodeFunctionData({ abi: registryAbi, functionName: "initialize", args: [[{ account: admin, roleBitmap: ALL_ROLES }]] });

async function main() {
  const ctx = await setup();
  const { cfg, client, operator } = ctx;
  const label = rootLabel(cfg);
  const name = cfg.rootName;
  updateState((s) => {
    s.chainId = cfg.chainId;
    s.root = { ...s.root, name };
  });

  log.step(`1/4  Resolver for ${name}`);
  const resolver = await ensureProxy(ctx, `${name} resolver`, cfg.ens.permissionedResolverImpl, nameResolverSalt(name), resolverInit(operator));

  log.step(`2/4  Subregistry (UserRegistry) for ${name}`);
  const subregistry = await ensureProxy(ctx, `${name} UserRegistry`, cfg.ens.userRegistryImpl, userRegistrySalt(name), registryInit(operator));
  updateState((s) => {
    s.root = { ...s.root!, resolver, registry: subregistry };
  });

  log.step(`3/4  Register ${name}`);
  const available = await client.readContract({ address: cfg.ens.ethRegistrar, abi: ethRegistrarAbi, functionName: "isAvailable", args: [label] });
  if (available) {
    await registerName(ctx, label, subregistry, resolver);
  } else {
    const owner = await client.readContract({ address: cfg.ens.ethRegistry, abi: registryAbi, functionName: "findOwner", args: [label] });
    if (!isAddressEqual(owner, operator)) {
      throw new Error(`${name} is registered to ${owner}, not the operator ${operator}. Choose another ROOT_NAME.`);
    }
    log.skip(`${name} is owned by the operator`);
  }

  log.step(`4/4  Wire ${name} → subregistry + resolver`);
  if (ctx.dryRun && available) {
    log.info("[dry-run] skipped: name not registered yet");
  } else {
    const id = labelId(label);
    const [curSub, curRes] = await Promise.all([
      client.readContract({ address: cfg.ens.ethRegistry, abi: registryAbi, functionName: "getSubregistry", args: [label] }),
      client.readContract({ address: cfg.ens.ethRegistry, abi: registryAbi, functionName: "getResolver", args: [label] }),
    ]);
    if (isAddressEqual(curSub, subregistry)) log.skip("subregistry set");
    else await send(ctx, "setSubregistry", { address: cfg.ens.ethRegistry, abi: registryAbi, functionName: "setSubregistry", args: [id, subregistry] });
    if (isAddressEqual(curRes, resolver)) log.skip("resolver set");
    else await send(ctx, "setResolver", { address: cfg.ens.ethRegistry, abi: registryAbi, functionName: "setResolver", args: [id, resolver] });

    const [parent, parentLabel] = await client.readContract({ address: subregistry, abi: registryAbi, functionName: "getParent" });
    if (isAddressEqual(parent, cfg.ens.ethRegistry) && parentLabel === label) log.skip("subregistry parent set");
    else await send(ctx, "subregistry.setParent", { address: subregistry, abi: registryAbi, functionName: "setParent", args: [cfg.ens.ethRegistry, label] });

    // A visible record on the root itself, so the root resolves to something.
    const description = `Hirable agent fleet root. Agents live at <label>.${name}`;
    const current = await readText(client, name, "description", { universalResolver: cfg.ens.universalResolver }).then((r) => r.value).catch(() => "");
    if (current === description) log.skip("root description record");
    else await send(ctx, "root description record", { address: resolver, abi: permissionedResolverAbi, functionName: "setText", args: [dnsEncode(name), "description", description] });
  }

  log.step("Done");
  log.info(`root name     ${name}`);
  log.info(`resolver      ${resolver}`);
  log.info(`subregistry   ${subregistry}`);
}

async function registerName(ctx: Ctx, label: string, subregistry: Address, resolver: Address) {
  const { cfg, client, operator } = ctx;
  const R = cfg.ens.ethRegistrar;
  const duration = cfg.rootRegistrationSeconds;
  const minDur = await client.readContract({ address: R, abi: ethRegistrarAbi, functionName: "MIN_REGISTER_DURATION" });
  if (duration < minDur) throw new Error(`ROOT_REGISTRATION_SECONDS must be >= ${minDur}`);

  const [base, premium] = await client.readContract({ address: R, abi: ethRegistrarAbi, functionName: "getRegisterPrice", args: [label, duration, cfg.ens.rentPaymentToken] });
  const price = base + premium;
  log.info(`price ${formatUnits(price, 6)} (rent token ${cfg.ens.rentPaymentToken}, 6 dp) for ${duration}s`);

  // Rent token on Sepolia is a mock with open mint.
  const bal = await client.readContract({ address: cfg.ens.rentPaymentToken, abi: erc20Abi, functionName: "balanceOf", args: [operator] });
  if (bal < price) await send(ctx, "mint rent token", { address: cfg.ens.rentPaymentToken, abi: erc20Abi, functionName: "mint", args: [operator, price - bal] });
  else log.skip("rent token balance");
  const allowance = await client.readContract({ address: cfg.ens.rentPaymentToken, abi: erc20Abi, functionName: "allowance", args: [operator, R] });
  if (allowance < price) await send(ctx, "approve registrar", { address: cfg.ens.rentPaymentToken, abi: erc20Abi, functionName: "approve", args: [R, price] });
  else log.skip("allowance");

  // Commit (resume a pending one if still valid)
  const [minAge, maxAge] = await Promise.all([
    client.readContract({ address: R, abi: ethRegistrarAbi, functionName: "MIN_COMMITMENT_AGE" }),
    client.readContract({ address: R, abi: ethRegistrarAbi, functionName: "MAX_COMMITMENT_AGE" }),
  ]);
  let pending = loadState().root?.pendingCommit;
  let secret: Hex;
  let committedAt = 0n;
  if (pending && BigInt(pending.duration) === duration) {
    secret = pending.secret;
    committedAt = await client.readContract({ address: R, abi: ethRegistrarAbi, functionName: "commitmentAt", args: [pending.commitment] });
  } else {
    secret = keccak256(toHex(generatePrivateKey())); // random 32 bytes; stored only in gitignored state
  }
  const commitment = await client.readContract({
    address: R,
    abi: ethRegistrarAbi,
    functionName: "makeCommitment",
    args: [label, operator, secret, subregistry, resolver, duration, ZERO32],
  });
  const now = BigInt(Math.floor(Date.now() / 1000));
  if (committedAt === 0n || now > committedAt + maxAge || pending?.commitment !== commitment) {
    updateState((s) => {
      s.root!.pendingCommit = { secret, commitment, duration: duration.toString() };
    });
    await send(ctx, "commit", { address: R, abi: ethRegistrarAbi, functionName: "commit", args: [commitment] });
    if (ctx.dryRun) return;
    committedAt = (await client.getBlock()).timestamp;
  } else {
    log.skip(`commitment from ${new Date(Number(committedAt) * 1000).toISOString()}`);
  }

  // Wait for MIN_COMMITMENT_AGE, measured in block time
  for (;;) {
    const ts = (await client.getBlock()).timestamp;
    const left = committedAt + minAge + 1n - ts;
    if (left <= 0n) break;
    log.info(`waiting ${left}s for commitment to mature…`);
    await sleep(Math.min(Number(left), 15) * 1000);
  }

  await send(ctx, `register ${label}.eth`, {
    address: R,
    abi: ethRegistrarAbi,
    functionName: "register",
    args: [label, operator, secret, subregistry, resolver, duration, cfg.ens.rentPaymentToken, ZERO32],
  });
  updateState((s) => {
    delete s.root!.pendingCommit;
  });
  log.ok(`registered ${label}.eth`);
}

if (import.meta.main) {
  main().catch((e) => {
    console.error(`\n\x1b[31m✗ ${(e as Error).message}\x1b[0m`);
    process.exit(1);
  });
}
