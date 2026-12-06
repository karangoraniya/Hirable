import { getAddress, size, type Address, type Hex, type PublicClient } from "viem";
import { namehash, toCoinType } from "viem/ens";
import { parseAgentContext, type AgentContext } from "./context.ts";
import {
  ACCOUNTS_CHAINS_KEY,
  AGENT_CONTEXT_KEY,
  AGENT_ENDPOINT_PROTOCOLS,
  HIRABLE_GENERATION_KEY,
  HIRABLE_PARENT_KEY,
  PAYMENT_PREFERENCE_KEY,
  accountProofKey,
  accountsKey,
  agentEndpointKey,
} from "./keys.ts";
import { decodeAccountList, decodeChainList, verifyAccountProof, type ProofCheck } from "./ensip28.ts";
import { parsePaymentPreference, type PaymentPreferences } from "./ensip31.ts";
import { EnsReadError, findResolver, normalizeName, readAddr, readData, readText, type ResolveOptions } from "./ur.ts";

export type RawRecord = { key: string; kind: "text" | "data" | "addr"; value: string };

export type AgentProfile =
  | { status: "not-found"; name: string; node: Hex }
  | {
      status: "not-agent" | "agent";
      name: string;
      node: Hex;
      resolver: Address;
      context: AgentContext | null;
      endpoints: Partial<Record<string, string>>;
      parent: string | null;
      generation: number | null;
      records: RawRecord[];
    };

export type ResolveAgentOptions = ResolveOptions & {
  /** Extra ENSIP-26 endpoint protocols to look up beyond mcp, a2a, web. */
  protocols?: string[];
};

async function textOrEmpty(client: PublicClient, name: string, key: string, opts?: ResolveOptions) {
  try {
    return (await readText(client, name, key, opts)).value;
  } catch (err) {
    if (err instanceof EnsReadError && err.failure.kind === "unsupported-profile") return "";
    throw err;
  }
}

/** Resolve an agent's ENSIP-26 records (and Hirable lineage records) by name. */
export async function resolveAgent(client: PublicClient, input: string, opts?: ResolveAgentOptions): Promise<AgentProfile> {
  const name = normalizeName(input);
  const node = namehash(name);
  const resolver = await findResolver(client, name, opts);
  if (!resolver) return { status: "not-found", name, node };

  const protocols = [...new Set([...AGENT_ENDPOINT_PROTOCOLS, ...(opts?.protocols ?? [])])];
  const keys = [AGENT_CONTEXT_KEY, ...protocols.map(agentEndpointKey), HIRABLE_PARENT_KEY, HIRABLE_GENERATION_KEY];
  const values = await Promise.all(keys.map((k) => textOrEmpty(client, name, k, opts)));
  const records: RawRecord[] = keys.map((key, i): RawRecord => ({ key, kind: "text", value: values[i]! })).filter((r) => r.value !== "");
  const get = (k: string) => records.find((r) => r.key === k)?.value ?? null;

  const endpoints: Partial<Record<string, string>> = {};
  for (const p of protocols) {
    const v = get(agentEndpointKey(p));
    if (v && isUrl(v)) endpoints[p] = v;
  }
  const ctx = get(AGENT_CONTEXT_KEY);
  const gen = get(HIRABLE_GENERATION_KEY);
  return {
    status: ctx || Object.keys(endpoints).length ? "agent" : "not-agent",
    name,
    node,
    resolver,
    context: ctx ? parseAgentContext(ctx) : null,
    endpoints,
    parent: get(HIRABLE_PARENT_KEY),
    generation: gen !== null && /^\d+$/.test(gen) ? Number(gen) : null,
    records,
  };
}

function isUrl(v: string) {
  try {
    const u = new URL(v);
    return ["https:", "http:", "ipfs:"].includes(u.protocol);
  } catch {
    return false;
  }
}

async function dataOrEmpty(client: PublicClient, name: string, key: string, opts?: ResolveOptions): Promise<Hex> {
  try {
    return (await readData(client, name, key, opts)).value;
  } catch (err) {
    if (err instanceof EnsReadError && err.failure.kind === "unsupported-profile") return "0x";
    throw err;
  }
}

/** ENSIP-31 payment preferences. */
export async function getPaymentPrefs(client: PublicClient, input: string, opts?: ResolveOptions): Promise<PaymentPreferences> {
  const name = normalizeName(input);
  return parsePaymentPreference(await dataOrEmpty(client, name, PAYMENT_PREFERENCE_KEY, opts));
}

/** ENSIP-9/11 address for an EVM chain (the payee for ENSIP-31 payments). Null if unset. */
export async function getPayee(client: PublicClient, input: string, chainId: number, opts?: ResolveOptions): Promise<Address | null> {
  const name = normalizeName(input);
  try {
    const { value } = await readAddr(client, name, toCoinType(chainId), opts);
    return value !== "0x" && size(value) === 20 ? getAddress(value) : null;
  } catch (err) {
    if (err instanceof EnsReadError && err.failure.kind === "unsupported-profile") return null;
    throw err;
  }
}

export type OwnedAccount = { chainId: bigint; address: Address; proofKey: string } & ProofCheck;
export type OwnedAccounts = { chains: bigint[]; accounts: OwnedAccount[]; errors: string[] };

export type OwnedAccountsOptions = ResolveOptions & {
  /** Chains to check in addition to those listed in `accounts-chains`. */
  chainIds?: (number | bigint)[];
  /** Clients for account chains, used for the ERC-1271 code check. */
  accountClients?: Record<string, PublicClient>;
  /** Override "now" (unix seconds), for tests. */
  now?: bigint;
};

/** ENSIP-28 owned accounts, each independently verified. */
export async function getOwnedAccounts(client: PublicClient, input: string, opts: OwnedAccountsOptions = {}): Promise<OwnedAccounts> {
  const name = normalizeName(input);
  const node = namehash(name);
  const nameChainId = await client.getChainId();
  const now = opts.now ?? BigInt(Math.floor(Date.now() / 1000));
  const errors: string[] = [];

  const chains = new Set<bigint>((opts.chainIds ?? []).map(BigInt));
  const listed = await dataOrEmpty(client, name, ACCOUNTS_CHAINS_KEY, opts);
  if (listed !== "0x") {
    try {
      decodeChainList(listed).forEach((c) => chains.add(c));
    } catch (err) {
      errors.push(`accounts-chains: ${(err as Error).message}`);
    }
  }

  const accounts: OwnedAccount[] = [];
  for (const chainId of [...chains].sort((a, b) => (a < b ? -1 : 1))) {
    const list = await dataOrEmpty(client, name, accountsKey(chainId), opts);
    if (list === "0x") continue;
    let addrs: Address[];
    try {
      addrs = [...new Map(decodeAccountList(list).map((a) => [a.toLowerCase(), a])).values()];
    } catch (err) {
      errors.push(`${accountsKey(chainId)}: ${(err as Error).message}`);
      continue;
    }
    const checks = await Promise.all(
      addrs.map(async (address) => {
        const proofKey = accountProofKey(chainId, address);
        const proof = await dataOrEmpty(client, name, proofKey, opts);
        const check = await verifyAccountProof({
          proof,
          node,
          nameChainId,
          accountChainId: chainId,
          account: address,
          now,
          accountChainClient: opts.accountClients?.[chainId.toString()],
        });
        return { chainId, address, proofKey, ...check } as OwnedAccount;
      }),
    );
    accounts.push(...checks);
  }
  return { chains: [...chains], accounts, errors };
}
