/**
 * Create the agent subnames under ROOT_NAME:
 *  - one wallet per agent (generated locally, encrypted in keystore/agents.json)
 *  - one PermissionedResolver per agent. EAC roles cannot be scoped per name
 *    within a resolver, so per-agent edit rights need per-agent resolvers.
 *  - the subname registered in the root's UserRegistry, owned by the operator.
 *    The agent wallet gets limited resolver rights in Phase 4; it never holds
 *    ROLE_SET_RESOLVER, so it cannot swap its resolver.
 *
 *   bun run scripts/create-agents.ts [--dry-run]
 */
import { isAddressEqual } from "viem";
import { setup, send, log } from "./lib/env.ts";
import { agentAccount, loadState, updateState } from "./lib/keystore.ts";
import { AGENT_SEEDS } from "./lib/agents.ts";
import { SUBNAME_OWNER_ROLES, isZero, labelId, nameResolverSalt, registryAbi } from "./lib/ensv2.ts";
import { ensureProxy, resolverInit } from "./register-root.ts";

async function main() {
  const ctx = await setup();
  const { cfg, client, operator } = ctx;
  const root = loadState().root;
  if (!root?.registry || root.name !== cfg.rootName) throw new Error("Run register-root.ts first (no root subregistry in keystore/state.json)");
  const registry = root.registry;
  const rootLabel = cfg.rootName.split(".")[0]!;
  // Subnames expire with the root.
  const expiry = await client.readContract({ address: cfg.ens.ethRegistry, abi: registryAbi, functionName: "findExpiry", args: [rootLabel] });
  if (expiry === 0n && !ctx.dryRun) throw new Error(`${cfg.rootName} has no expiry: is it registered?`);

  for (const seed of AGENT_SEEDS) {
    const name = `${seed.label}.${cfg.rootName}`;
    log.step(name);

    const { account, created } = agentAccount(seed.label, cfg.keystorePassword);
    created ? log.ok(`generated agent wallet ${account.address} (saved to keystore/agents.json)`) : log.skip(`agent wallet ${account.address}`);

    const resolver = await ensureProxy(ctx, `${name} resolver`, cfg.ens.permissionedResolverImpl, nameResolverSalt(name), resolverInit(operator));
    updateState((s) => {
      s.agents ??= {};
      s.agents[seed.label] = { ...s.agents[seed.label], resolver };
    });

    const owner = await client.readContract({ address: registry, abi: registryAbi, functionName: "findOwner", args: [seed.label] });
    if (isZero(owner)) {
      await send(ctx, `register ${name}`, {
        address: registry,
        abi: registryAbi,
        functionName: "register",
        args: [seed.label, operator, "0x0000000000000000000000000000000000000000", resolver, SUBNAME_OWNER_ROLES, expiry],
      });
      log.ok(`registered ${name}`);
    } else if (!isAddressEqual(owner, operator)) {
      throw new Error(`${name} is owned by ${owner}, not the operator`);
    } else {
      log.skip(`${name} registered`);
      const cur = await client.readContract({ address: registry, abi: registryAbi, functionName: "getResolver", args: [seed.label] });
      if (isAddressEqual(cur, resolver)) log.skip("resolver set");
      else await send(ctx, `setResolver ${name}`, { address: registry, abi: registryAbi, functionName: "setResolver", args: [labelId(seed.label), resolver] });
    }
  }
}

if (import.meta.main) {
  main().catch((e) => {
    console.error(`\n\x1b[31m✗ ${(e as Error).message}\x1b[0m`);
    process.exit(1);
  });
}
