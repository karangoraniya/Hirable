import "server-only";
import { cache } from "react";
import { createPublicClient, http, type Chain, type PublicClient } from "viem";
import { sepolia } from "viem/chains";
import { loadReadConfig, type ReadConfig } from "@hirable/contracts-config";
import {
  createAgentResolver,
  decodeInteropAddress,
  readAddr,
  readData,
  readText,
  verifyRegistryEntry,
  HIRABLE_AGENTS_KEY,
  type Hex,
} from "./resolve";

type Ctx = { cfg: ReadConfig; client: PublicClient; r: ReturnType<typeof createAgentResolver> };
let ctx: Ctx | null = null;

/** Built once per server instance from env. Holds no agent data. */
export function getCtx(): Ctx {
  if (ctx) return ctx;
  const cfg = loadReadConfig();
  const chain: Chain = { ...sepolia, id: cfg.chainId, contracts: {} };
  const client = createPublicClient({ chain, transport: http(cfg.rpcUrl, { batch: true }) }) as PublicClient;
  ctx = { cfg, client, r: createAgentResolver(client, { universalResolver: cfg.ens.universalResolver }) };
  return ctx;
}

const ur = () => ({ universalResolver: getCtx().cfg.ens.universalResolver });

// React cache(): dedupe within one request only. Every request reads the chain.
export const getAgent = cache((name: string) => getCtx().r.resolveAgent(name));
export const getPaymentPrefs = cache((name: string) => getCtx().r.getPaymentPrefs(name));
export const getPayee = cache((name: string, chainId: number) => getCtx().r.getPayee(name, chainId));
export const getOwnedAccounts = cache((name: string) => getCtx().r.getOwnedAccounts(name));
export const verifyNameSide = cache((name: string, registry: Hex, agentId: string) => getCtx().r.verifyRegistration(name, registry, agentId));
export const verifyRegistrySide = cache(async (name: string, registry: Hex, agentId: string) => {
  const { client } = getCtx();
  const d = decodeInteropAddress(registry);
  if (!d.address || d.chainId !== (await client.getChainId())) {
    return { verified: false as const, reason: `registry is on chain ${d.chainId}, which this deployment cannot read`, file: null, owner: null, agentURI: null, listsName: false, listsRegistration: false };
  }
  return verifyRegistryEntry(client, { registry: d.address, agentId: BigInt(agentId), name });
});
export const getRawData = cache(async (name: string, key: string): Promise<Hex> =>
  readData(getCtx().client, name, key, ur()).then((r) => r.value).catch(() => "0x"),
);
export const getRawAddr = cache(async (name: string, coinType: bigint): Promise<Hex> =>
  readAddr(getCtx().client, name, coinType, ur()).then((r) => r.value).catch(() => "0x"),
);
export const getFleet = cache(async (): Promise<{ root: string; agents: string[] }> => {
  const { cfg, client } = getCtx();
  const v = await readText(client, cfg.rootName, HIRABLE_AGENTS_KEY, ur()).then((r) => r.value).catch(() => "");
  return {
    root: cfg.rootName,
    agents: v.split(",").map((s) => s.trim()).filter((s) => /^[a-z0-9-]+$/.test(s)).map((l) => `${l}.${cfg.rootName}`),
  };
});
