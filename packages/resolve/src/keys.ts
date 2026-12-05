/** Record keys from ENSIP-25, ENSIP-26 and ENSIP-28, built exactly as the specs give them. */
import { getAddress, type Address, type Hex } from "viem";
import { decodeInteropAddress, encodeEvmInteropAddress } from "./erc7930.ts";

/** ENSIP-26 */
export const AGENT_CONTEXT_KEY = "agent-context";
export const AGENT_ENDPOINT_PROTOCOLS = ["mcp", "a2a", "web"] as const;
export type AgentEndpointProtocol = (typeof AGENT_ENDPOINT_PROTOCOLS)[number] | (string & {});
export const agentEndpointKey = (protocol: AgentEndpointProtocol) => {
  assertNoBrackets(protocol, "protocol");
  return `agent-endpoint[${protocol}]`;
};

/** ENSIP-31 (data record) */
export const PAYMENT_PREFERENCE_KEY = "payment-preference";

/** ENSIP-28 (data records) */
export const ACCOUNTS_CHAINS_KEY = "accounts-chains";
export const accountsKey = (chainId: number | bigint) => `accounts[${decimal(chainId)}]`;
export const accountProofKey = (chainId: number | bigint, account: Address) =>
  `accounts[${decimal(chainId)}][${getAddress(account).toLowerCase()}]`;

/** Hirable's own text records (not part of any ENSIP). */
export const HIRABLE_PARENT_KEY = "hirable.parent";
export const HIRABLE_GENERATION_KEY = "hirable.generation";
/** On the fleet root: comma-separated labels of live agents (maintained by the operator / epoch loop). */
export const HIRABLE_AGENTS_KEY = "hirable.agents";

/** A registry, as a chain id and contract address, or already ERC-7930 encoded. */
export type RegistryRef = Hex | { chainId: number; address: Address };

/** ERC-7930 hex of a registry, lowercase, as it appears in ENSIP-25 keys. */
export function registryInteropHex(registry: RegistryRef): Hex {
  if (typeof registry === "string") {
    decodeInteropAddress(registry); // validate
    return registry.toLowerCase() as Hex;
  }
  return encodeEvmInteropAddress(registry.chainId, registry.address).toLowerCase() as Hex;
}

/** ENSIP-25: `agent-registration[<ERC-7930 registry>][<agentId>]`, agentId in decimal for ERC-8004 token ids. */
export function agentRegistrationKey(registry: RegistryRef, agentId: bigint | number | string): string {
  const id = typeof agentId === "string" ? agentId : decimal(agentId);
  assertNoBrackets(id, "agentId");
  if (id.length === 0) throw new Error("agentId must not be empty");
  return `agent-registration[${registryInteropHex(registry)}][${id}]`;
}

function decimal(n: number | bigint): string {
  const b = BigInt(n);
  if (b < 0n) throw new Error(`expected a non-negative integer, got ${n}`);
  return b.toString(10);
}

function assertNoBrackets(s: string, what: string) {
  if (/[\[\]]/.test(s)) throw new Error(`${what} must not contain [ or ]`);
}
