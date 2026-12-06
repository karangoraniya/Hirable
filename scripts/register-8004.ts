/**
 * Register each agent in the ERC-8004 Identity Registry and set its agentURI to
 * an onchain data: JSON registration file that names the agent's ENS name (the
 * registry side of ENSIP-25). Idempotent: known ids are kept, URIs are updated
 * only if they differ.
 *
 *   bun run scripts/register-8004.ts [--dry-run]
 */
import { isAddressEqual, parseAbi, parseEventLogs } from "viem";
import { erc8004RegistryId, type Erc8004RegistrationFile } from "@hirable/resolve";
import { setup, send, log, type Ctx } from "./lib/env.ts";
import { loadState, updateState } from "./lib/keystore.ts";
import { AGENT_SEEDS, type AgentSeed } from "./lib/agents.ts";

const identityAbi = parseAbi([
  "function register() returns (uint256 agentId)",
  "function setAgentURI(uint256 agentId, string newURI)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function tokenURI(uint256 tokenId) view returns (string)",
  "event Registered(uint256 indexed agentId, string agentURI, address indexed owner)",
]);

export const mcpEndpoint = (ctx: Ctx, label: string) => `${ctx.cfg.agentsBaseUrl}/${label}/mcp`;

export function registrationFile(ctx: Ctx, seed: AgentSeed, agentId: bigint): Erc8004RegistrationFile {
  const name = `${seed.label}.${ctx.cfg.rootName}`;
  return {
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name,
    description: seed.description,
    services: [
      { name: "MCP", endpoint: mcpEndpoint(ctx, seed.label), version: "2025-06-18" },
      { name: "ENS", endpoint: name, version: "v1" },
    ],
    x402Support: true,
    active: true,
    registrations: [{ agentId: Number(agentId), agentRegistry: erc8004RegistryId(ctx.cfg.erc8004.chainId, ctx.cfg.erc8004.identityRegistry) }],
    supportedTrust: ["reputation"],
  };
}

const toDataUri = (o: unknown) => `data:application/json;base64,${Buffer.from(JSON.stringify(o)).toString("base64")}`;

async function main() {
  const ctx = await setup();
  const { cfg, client, operator } = ctx;
  if (cfg.erc8004.chainId !== cfg.chainId) throw new Error("ERC8004_CHAIN_ID differs from CHAIN_ID; these scripts expect them to match");
  const registry = cfg.erc8004.identityRegistry;

  for (const seed of AGENT_SEEDS) {
    const name = `${seed.label}.${cfg.rootName}`;
    log.step(`${name} → ERC-8004 ${registry}`);
    let idStr = loadState().agents?.[seed.label]?.agentId;

    if (idStr) {
      const owner = await client.readContract({ address: registry, abi: identityAbi, functionName: "ownerOf", args: [BigInt(idStr)] }).catch(() => null);
      if (!owner || !isAddressEqual(owner, operator)) throw new Error(`state says ${name} is agent #${idStr}, but its owner is ${owner ?? "none"}`);
      log.skip(`agent #${idStr}`);
    } else {
      const receipt = await send(ctx, "register()", { address: registry, abi: identityAbi, functionName: "register", args: [] });
      if (!receipt) continue; // dry-run
      const ev = parseEventLogs({ abi: identityAbi, eventName: "Registered", logs: receipt.logs }).find((l) => isAddressEqual(l.args.owner, operator));
      if (!ev) throw new Error("Registered event not found in receipt");
      idStr = ev.args.agentId.toString();
      updateState((s) => {
        s.agents ??= {};
        s.agents[seed.label] = { ...s.agents[seed.label], agentId: idStr! };
      });
      log.ok(`agentId ${idStr}`);
    }

    const id = BigInt(idStr);
    const uri = toDataUri(registrationFile(ctx, seed, id));
    const current = await client.readContract({ address: registry, abi: identityAbi, functionName: "tokenURI", args: [id] });
    if (current === uri) log.skip("agentURI");
    else await send(ctx, "setAgentURI", { address: registry, abi: identityAbi, functionName: "setAgentURI", args: [id, uri] });
  }
}

if (import.meta.main) {
  main().catch((e) => {
    console.error(`\n\x1b[31m✗ ${(e as Error).message}\x1b[0m`);
    process.exit(1);
  });
}
