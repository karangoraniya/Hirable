import type { PublicClient } from "viem";
import { getOwnedAccounts, getPaymentPrefs, getPayee, resolveAgent, type OwnedAccountsOptions, type ResolveAgentOptions } from "./agent.ts";
import { verifyRegistration } from "./ensip25.ts";
import type { RegistryRef } from "./keys.ts";
import type { ResolveOptions } from "./ur.ts";

export * from "./erc7930.ts";
export * from "./keys.ts";
export * from "./context.ts";
export * from "./ensip25.ts";
export * from "./ensip28.ts";
export * from "./ensip31.ts";
export * from "./agent.ts";
export { isAddressEqualSafe } from "./util.ts";
export { EnsReadError, dnsEncode, findResolver, normalizeName, readAddr, readData, readText, resolverAbi, universalResolverAbi } from "./ur.ts";
export type { ReadFailure, ResolveOptions } from "./ur.ts";

/**
 * Bind a client (and optionally a Universal Resolver address) once:
 *   const r = createAgentResolver(client); await r.resolveAgent("audit.hirable.eth")
 */
export function createAgentResolver(client: PublicClient, defaults: ResolveOptions = {}) {
  return {
    resolveAgent: (name: string, o?: ResolveAgentOptions) => resolveAgent(client, name, { ...defaults, ...o }),
    verifyRegistration: (name: string, registry: RegistryRef, agentId: bigint | number | string) =>
      verifyRegistration(client, name, registry, agentId, defaults),
    getPaymentPrefs: (name: string) => getPaymentPrefs(client, name, defaults),
    getPayee: (name: string, chainId: number) => getPayee(client, name, chainId, defaults),
    getOwnedAccounts: (name: string, o?: OwnedAccountsOptions) => getOwnedAccounts(client, name, { ...defaults, ...o }),
  };
}
