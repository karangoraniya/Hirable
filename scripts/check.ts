/**
 * "It resolves" proof. Resolves each agent through @hirable/resolve and prints
 * a pass/fail table. Everything checked is read from ENS and ERC-8004 at
 * runtime. The registry and agentId come from the agent's own context; the
 * payment chain comes from its ENSIP-31 record.
 *
 *   bun run scripts/check.ts                      # agents from the seed list under ROOT_NAME
 *   bun run scripts/check.ts audit.hirable.eth …  # any names
 */
import { createPublicClient, http, isAddressEqual, type Chain, type PublicClient } from "viem";
import { sepolia } from "viem/chains";
import { loadReadConfig } from "@hirable/contracts-config";
import { createAgentResolver, decodeInteropAddress, verifyRegistryEntry } from "@hirable/resolve";
import { AGENT_SEEDS } from "./lib/agents.ts";

type Cell = { ok: boolean; note: string };
const pass = (note = "") => ({ ok: true, note });
const fail = (note: string) => ({ ok: false, note });

async function checkAgent(client: PublicClient, ur: ReturnType<typeof createAgentResolver>, name: string): Promise<Record<string, Cell>> {
  const row: Record<string, Cell> = {};
  const p = await ur.resolveAgent(name);
  if (p.status === "not-found") return { resolves: fail("no resolver") };
  row.resolves = pass(`resolver ${p.resolver.slice(0, 10)}…`);
  row.context = p.context?.format === "json" ? pass(p.context.data.price ? `${p.context.data.price.amount} ${p.context.data.price.asset}` : "json") : p.context ? pass("text") : fail("missing");
  row.mcp = p.endpoints.mcp ? pass(new URL(p.endpoints.mcp).host) : fail("missing");

  const regs = p.context?.format === "json" ? (p.context.data.registrations ?? []) : [];
  if (!regs.length) {
    row["8004:name"] = fail("no registrations in context");
  } else {
    for (const reg of regs) {
      const v = await ur.verifyRegistration(name, reg.registry, reg.agentId);
      row["8004:name"] = v.verified ? pass(`#${reg.agentId}`) : fail(v.reason ?? "unverified");
      const decoded = decodeInteropAddress(reg.registry);
      if (decoded.address && decoded.chainId === (await client.getChainId())) {
        const r = await verifyRegistryEntry(client, { registry: decoded.address, agentId: BigInt(reg.agentId), name });
        row["8004:registry"] = r.verified ? pass("file lists name") : fail(r.reason ?? "unverified");
      } else row["8004:registry"] = fail(`registry on chain ${decoded.chainId}: no client`);
    }
  }

  const prefs = await ur.getPaymentPrefs(name);
  const first = prefs.status === "ok" ? prefs.entries.find((e) => e.chainId !== null) : undefined;
  row.payPrefs = prefs.status === "ok" ? pass(`${prefs.entries.length} entr${prefs.entries.length === 1 ? "y" : "ies"}`) : fail(prefs.status === "invalid" ? prefs.reason : "absent");
  if (!first?.chainId) {
    row.payee = fail("no EVM payment chain");
    return row;
  }
  const payee = await ur.getPayee(name, first.chainId);
  row.payee = payee ? pass(`${payee.slice(0, 8)}… @${first.chainId}`) : fail(`no addr for chain ${first.chainId}`);

  const owned = await ur.getOwnedAccounts(name);
  const good = owned.accounts.filter((a) => a.verified);
  row.owned = good.length ? pass(`${good.length}/${owned.accounts.length} verified`) : fail(owned.accounts.map((a) => !a.verified && a.reason).filter(Boolean).join("; ") || "none listed");
  row["payee∈owned"] = payee && good.some((a) => a.chainId === BigInt(first.chainId!) && isAddressEqual(a.address, payee)) ? pass() : fail("payee has no verified consent");
  return row;
}

async function main() {
  const cfg = loadReadConfig();
  const chain: Chain = { ...sepolia, id: cfg.chainId, contracts: {} };
  const client = createPublicClient({ chain, transport: http(cfg.rpcUrl) }) as PublicClient;
  const ur = createAgentResolver(client, { universalResolver: cfg.ens.universalResolver });
  const names = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const targets = names.length ? names : AGENT_SEEDS.map((s) => `${s.label}.${cfg.rootName}`);

  const cols = ["resolves", "context", "mcp", "8004:name", "8004:registry", "payPrefs", "payee", "owned", "payee∈owned"];
  let allOk = true;
  const rows: [string, Record<string, Cell>][] = [];
  for (const n of targets) {
    try {
      rows.push([n, await checkAgent(client, ur, n)]);
    } catch (e) {
      rows.push([n, { resolves: fail((e as Error).message.split("\n")[0]!) }]);
    }
  }

  const w = Math.max(...targets.map((t) => t.length), 4);
  console.log(`\n${"name".padEnd(w)}  ${cols.map((c) => c.padEnd(13)).join(" ")}`);
  for (const [n, r] of rows) {
    const cells = cols.map((c) => {
      const v = r[c];
      if (!v) return `\x1b[2m${"–".padEnd(13)}\x1b[0m`;
      if (!v.ok) allOk = false;
      return v.ok ? `\x1b[32m${"PASS".padEnd(13)}\x1b[0m` : `\x1b[31m${"FAIL".padEnd(13)}\x1b[0m`;
    });
    if (cols.some((c) => !r[c])) allOk = false;
    console.log(`${n.padEnd(w)}  ${cells.join(" ")}`);
  }
  console.log("\nDetails:");
  for (const [n, r] of rows) {
    console.log(`  ${n}`);
    for (const c of cols) if (r[c]) console.log(`    ${r[c]!.ok ? "✓" : "✗"} ${c.padEnd(14)} ${r[c]!.note}`);
  }
  console.log(allOk ? "\n\x1b[32mALL CHECKS PASS\x1b[0m" : "\n\x1b[31mSOME CHECKS FAILED\x1b[0m");
  process.exit(allOk ? 0 : 1);
}

main().catch((e) => {
  console.error(`\x1b[31m✗ ${(e as Error).message}\x1b[0m`);
  process.exit(1);
});
