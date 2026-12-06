/**
 * Live Sepolia test. Run with HIRABLE_LIVE=1 and RPC_URL, ENS_UNIVERSAL_RESOLVER,
 * ROOT_NAME, PAYMENT_CHAIN_ID set (e.g. `bun --env-file=../../.env run test:live`).
 * Exercises the real ENSv2 Universal Resolver against the agents created by the
 * Phase 1 scripts.
 */
import { describe, expect, it } from "vitest";
import { createPublicClient, http, type Address } from "viem";
import { sepolia } from "viem/chains";
import { createAgentResolver } from "../src/index.ts";

const live = process.env.HIRABLE_LIVE === "1";
const env = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`live test needs ${k}`);
  return v;
};

describe.skipIf(!live)("live Sepolia", () => {
  const client = live ? createPublicClient({ chain: sepolia, transport: http(env("RPC_URL")) }) : (null as never);
  const r = live ? createAgentResolver(client, { universalResolver: env("ENS_UNIVERSAL_RESOLVER") as Address }) : (null as never);
  const agent = live ? `audit.${env("ROOT_NAME")}` : "";

  it("resolves a known ENSv2 name's resolver (sanity: UR is live)", async () => {
    const p = await r.resolveAgent(env("ROOT_NAME"));
    expect(p.status).not.toBe("not-found");
  }, 30_000);

  it("resolves the audit agent and verifies every claim", async () => {
    const p = await r.resolveAgent(agent);
    expect(p.status).toBe("agent");
    if (p.status !== "agent" || p.context?.format !== "json") throw new Error("agent-context should be Hirable JSON");
    expect(p.endpoints.mcp).toMatch(/^https?:\/\//);
    for (const reg of p.context.data.registrations ?? []) {
      expect((await r.verifyRegistration(agent, reg.registry, reg.agentId)).verified).toBe(true);
    }
    const prefs = await r.getPaymentPrefs(agent);
    expect(prefs.status).toBe("ok");
    const chainId = Number(env("PAYMENT_CHAIN_ID"));
    const payee = await r.getPayee(agent, chainId);
    const owned = await r.getOwnedAccounts(agent);
    expect(owned.accounts.some((a) => a.verified && a.address === payee)).toBe(true);
  }, 60_000);
});
