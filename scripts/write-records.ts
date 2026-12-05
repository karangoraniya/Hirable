/**
 * Write every Hirable record (docs/SPEC_NOTES.md §8) on each agent's resolver:
 *   text: agent-context, agent-endpoint[mcp], agent-registration[..][..],
 *         hirable.parent, hirable.generation
 *   data: payment-preference (ENSIP-31), accounts-chains, accounts[c],
 *         accounts[c][addr] (ENSIP-28, consent signed by the agent wallet)
 *   addr: coinType(PAYMENT_CHAIN_ID) → agent wallet (the x402 payee)
 * Reads current values through the Universal Resolver and sends one multicall
 * per agent with only the changed records.
 *
 *   bun run scripts/write-records.ts [--dry-run]
 */
import { encodeFunctionData, getAddress, isAddressEqual, size, type Hex } from "viem";
import { namehash, toCoinType } from "viem/ens";
import {
  ACCOUNTS_CHAINS_KEY,
  AGENT_CONTEXT_KEY,
  HIRABLE_AGENTS_KEY,
  HIRABLE_GENERATION_KEY,
  HIRABLE_PARENT_KEY,
  PAYMENT_PREFERENCE_KEY,
  accountProofKey,
  accountsKey,
  agentEndpointKey,
  agentRegistrationKey,
  consentTypedData,
  dnsEncode,
  encodeAccountList,
  encodeChainList,
  encodePaymentPreference,
  encodeProof,
  readAddr,
  readData,
  readText,
  registryInteropHex,
  verifyAccountProof,
  type HirableContext,
} from "@hirable/resolve";
import { setup, send, log } from "./lib/env.ts";
import { agentAccount, loadState } from "./lib/keystore.ts";
import { AGENT_SEEDS } from "./lib/agents.ts";
import { permissionedResolverAbi } from "./lib/ensv2.ts";
import { mcpEndpoint } from "./register-8004.ts";

const YEAR = 365n * 24n * 60n * 60n;
const RENEW_WITHIN = 30n * 24n * 60n * 60n;

async function main() {
  const ctx = await setup();
  const { cfg, client } = ctx;
  const ur = { universalResolver: cfg.ens.universalResolver };
  const state = loadState();
  const pay = cfg.payment;

  for (const seed of AGENT_SEEDS) {
    const name = `${seed.label}.${cfg.rootName}`;
    log.step(name);
    const st = state.agents?.[seed.label];
    if (!st?.resolver) throw new Error(`no resolver for ${name}: run create-agents.ts first`);
    if (!st.agentId) throw new Error(`no ERC-8004 agentId for ${name}: run register-8004.ts first`);
    const { account } = agentAccount(seed.label, cfg.keystorePassword);
    const wallet = account.address;
    const registry = { chainId: cfg.erc8004.chainId, address: cfg.erc8004.identityRegistry };

    const context: HirableContext = {
      v: 1,
      name: seed.label,
      description: seed.description,
      capabilities: seed.capabilities,
      price: { amount: seed.price, asset: "USDC", per: "call" },
      status: "active",
      registrations: [{ registry: registryInteropHex(registry), agentId: st.agentId }],
    };
    const text: Record<string, string> = {
      [AGENT_CONTEXT_KEY]: JSON.stringify(context),
      [agentEndpointKey("mcp")]: mcpEndpoint(ctx, seed.label),
      [agentRegistrationKey(registry, st.agentId)]: "1",
      [HIRABLE_PARENT_KEY]: cfg.rootName,
      [HIRABLE_GENERATION_KEY]: "0",
    };
    const data: Record<string, Hex> = {
      [PAYMENT_PREFERENCE_KEY]: encodePaymentPreference([{ chainId: pay.chainId, asset: pay.asset }]),
      [ACCOUNTS_CHAINS_KEY]: encodeChainList([pay.chainId]),
      [accountsKey(pay.chainId)]: encodeAccountList([wallet]),
    };

    // Consent proof: keep the current one while it verifies and has >30 days left.
    const proofKey = accountProofKey(pay.chainId, wallet);
    const now = BigInt(Math.floor(Date.now() / 1000));
    const existing = await readData(client, name, proofKey, ur).then((r) => r.value).catch(() => "0x" as Hex);
    const check = await verifyAccountProof({ proof: existing, node: namehash(name), nameChainId: cfg.chainId, accountChainId: BigInt(pay.chainId), account: wallet, now });
    if (check.verified && check.expiresAt - now > RENEW_WITHIN) {
      log.skip(`ENSIP-28 consent valid until ${new Date(Number(check.expiresAt) * 1000).toISOString().slice(0, 10)}`);
    } else {
      const expiresAt = now + YEAR;
      const sig = await account.signTypedData(
        consentTypedData(cfg.chainId, { node: namehash(name), accountChainId: BigInt(pay.chainId), account: wallet, expiresAt }),
      );
      data[proofKey] = encodeProof(expiresAt, sig);
      log.info(`signed ENSIP-28 consent for ${wallet} (expires ${new Date(Number(expiresAt) * 1000).toISOString().slice(0, 10)})`);
    }

    // Diff against what currently resolves
    const dns = dnsEncode(name);
    const calls: Hex[] = [];
    const changed: string[] = [];
    for (const [key, value] of Object.entries(text)) {
      const cur = await readText(client, name, key, ur).then((r) => r.value).catch(() => "");
      if (cur === value) continue;
      calls.push(encodeFunctionData({ abi: permissionedResolverAbi, functionName: "setText", args: [dns, key, value] }));
      changed.push(`text ${key}`);
    }
    for (const [key, value] of Object.entries(data)) {
      const cur = await readData(client, name, key, ur).then((r) => r.value).catch(() => "0x" as Hex);
      if (cur.toLowerCase() === value.toLowerCase()) continue;
      calls.push(encodeFunctionData({ abi: permissionedResolverAbi, functionName: "setData", args: [dns, key, value] }));
      changed.push(`data ${key}`);
    }
    const coinType = toCoinType(pay.chainId);
    const curAddr = await readAddr(client, name, coinType, ur).then((r) => r.value).catch(() => "0x" as Hex);
    if (!(size(curAddr) === 20 && isAddressEqual(getAddress(curAddr), wallet))) {
      calls.push(encodeFunctionData({ abi: permissionedResolverAbi, functionName: "setAddress", args: [dns, coinType, wallet] }));
      changed.push(`addr coinType ${coinType} (chain ${pay.chainId})`);
    }

    if (calls.length === 0) {
      log.skip("all records up to date");
      continue;
    }
    changed.forEach((c) => log.info(`• ${c}`));
    await send(ctx, `multicall ${calls.length} record(s)`, { address: st.resolver, abi: permissionedResolverAbi, functionName: "multicall", args: [calls] });
  }

  // Fleet index on the root, so readers can list agents without hard-coding them.
  log.step(`${cfg.rootName} fleet index`);
  const rootResolver = state.root?.resolver;
  if (!rootResolver) throw new Error("no root resolver: run register-root.ts first");
  const fleet = AGENT_SEEDS.map((s) => s.label).join(",");
  const curFleet = await readText(client, cfg.rootName, HIRABLE_AGENTS_KEY, ur).then((r) => r.value).catch(() => "");
  if (curFleet === fleet) log.skip(`${HIRABLE_AGENTS_KEY} = ${fleet}`);
  else await send(ctx, `${HIRABLE_AGENTS_KEY} = ${fleet}`, { address: rootResolver, abi: permissionedResolverAbi, functionName: "setText", args: [dnsEncode(cfg.rootName), HIRABLE_AGENTS_KEY, fleet] });
}

if (import.meta.main) {
  main().catch((e) => {
    console.error(`\n\x1b[31m✗ ${(e as Error).message}\x1b[0m`);
    process.exit(1);
  });
}
