/**
 * ENSIP-25: verify an ENS name against an agent registry entry.
 *
 *  - Name side (the spec): `agent-registration[<7930 registry>][<agentId>]` is
 *    non-empty on the name. The value has no meaning beyond that.
 *  - Registry side (ERC-8004, extra): the token exists, and its registration
 *    file lists this ENS name and this registration. This guards against stale
 *    records (ENSIP-25's security note).
 */
import { getAddress, isAddressEqual, parseAbi, type Address, type Hex, type PublicClient } from "viem";
import { decodeInteropAddress } from "./erc7930.ts";
import { agentRegistrationKey, registryInteropHex, type RegistryRef } from "./keys.ts";
import { EnsReadError, normalizeName, readText, type ResolveOptions } from "./ur.ts";

export type NameSideVerification = {
  verified: boolean;
  key: string;
  value: string;
  registry: { interop: Hex; chainId: number | null; address: Address | null };
  agentId: string;
  reason?: string;
};

export async function verifyRegistration(
  client: PublicClient,
  name: string,
  registry: RegistryRef,
  agentId: bigint | number | string,
  opts?: ResolveOptions,
): Promise<NameSideVerification> {
  const normalized = normalizeName(name);
  const key = agentRegistrationKey(registry, agentId);
  const interop = registryInteropHex(registry);
  const decoded = decodeInteropAddress(interop);
  const base = {
    key,
    registry: { interop, chainId: decoded.chainId, address: decoded.address },
    agentId: String(agentId),
  };
  try {
    const { value } = await readText(client, normalized, key, opts);
    return value.length > 0
      ? { ...base, verified: true, value }
      : { ...base, verified: false, value, reason: `text record ${key} is not set on ${normalized}` };
  } catch (err) {
    if (err instanceof EnsReadError) return { ...base, verified: false, value: "", reason: err.message };
    throw err;
  }
}

// ── ERC-8004 registry side ───────────────────────────────────────────────────
export const erc8004IdentityAbi = parseAbi([
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function tokenURI(uint256 tokenId) view returns (string)",
  "function register(string agentURI) returns (uint256 agentId)",
  "function setAgentURI(uint256 agentId, string newURI)",
  "event Registered(uint256 indexed agentId, string agentURI, address indexed owner)",
]);

export type Erc8004RegistrationFile = {
  type?: string;
  name?: string;
  description?: string;
  services?: { name: string; endpoint: string; version?: string }[];
  registrations?: { agentId: number | string; agentRegistry: string }[];
  x402Support?: boolean;
  active?: boolean;
  [k: string]: unknown;
};

export type RegistrySideVerification = {
  verified: boolean;
  owner: Address | null;
  agentURI: string | null;
  file: Erc8004RegistrationFile | null;
  listsName: boolean;
  listsRegistration: boolean;
  reason?: string;
};

export type FetchOptions = {
  fetch?: typeof fetch;
  /** Gateway prefix for ipfs:// URIs, e.g. "https://ipfs.io/ipfs/". Without it, ipfs URIs are not fetched. */
  ipfsGateway?: string;
  timeoutMs?: number;
};

/** Load a registration file from a data:, https:, http: or (with a gateway) ipfs: URI. */
export async function loadRegistrationFile(uri: string, o: FetchOptions = {}): Promise<Erc8004RegistrationFile> {
  if (uri.startsWith("data:")) {
    const comma = uri.indexOf(",");
    if (comma < 0) throw new Error("malformed data: URI");
    const meta = uri.slice(5, comma);
    const payload = uri.slice(comma + 1);
    const text = meta.endsWith(";base64")
      ? new TextDecoder().decode(Uint8Array.from(atob(payload), (c) => c.charCodeAt(0)))
      : decodeURIComponent(payload);
    return JSON.parse(text) as Erc8004RegistrationFile;
  }
  let url = uri;
  if (uri.startsWith("ipfs://")) {
    if (!o.ipfsGateway) throw new Error("ipfs:// agentURI and no ipfsGateway configured");
    url = o.ipfsGateway.replace(/\/?$/, "/") + uri.slice("ipfs://".length);
  }
  if (!/^https?:\/\//.test(url)) throw new Error(`unsupported agentURI scheme: ${uri.slice(0, 16)}`);
  const f = o.fetch ?? fetch;
  const res = await f(url, { signal: AbortSignal.timeout(o.timeoutMs ?? 8000) });
  if (!res.ok) throw new Error(`agentURI fetch failed: HTTP ${res.status}`);
  return (await res.json()) as Erc8004RegistrationFile;
}

/** CAIP-10-style `eip155:<chainId>:<address>` as used in ERC-8004 `agentRegistry`. */
export const erc8004RegistryId = (chainId: number, address: Address) => `eip155:${chainId}:${getAddress(address)}`;

export async function verifyRegistryEntry(
  registryClient: PublicClient,
  args: { registry: Address; agentId: bigint; name: string },
  o: FetchOptions = {},
): Promise<RegistrySideVerification> {
  const name = normalizeName(args.name);
  const fail = (reason: string, extra: Partial<RegistrySideVerification> = {}): RegistrySideVerification => ({
    verified: false,
    owner: null,
    agentURI: null,
    file: null,
    listsName: false,
    listsRegistration: false,
    reason,
    ...extra,
  });

  let owner: Address;
  try {
    owner = await registryClient.readContract({ address: args.registry, abi: erc8004IdentityAbi, functionName: "ownerOf", args: [args.agentId] });
  } catch {
    return fail(`agent #${args.agentId} does not exist in registry ${args.registry}`);
  }
  let agentURI: string;
  try {
    agentURI = await registryClient.readContract({ address: args.registry, abi: erc8004IdentityAbi, functionName: "tokenURI", args: [args.agentId] });
  } catch {
    return fail("tokenURI reverted", { owner });
  }
  if (!agentURI) return fail("agent has no agentURI", { owner, agentURI });

  let file: Erc8004RegistrationFile;
  try {
    file = await loadRegistrationFile(agentURI, o);
  } catch (err) {
    return fail(`could not load registration file: ${(err as Error).message}`, { owner, agentURI });
  }

  const listsName = (file.services ?? []).some(
    (s) => typeof s?.name === "string" && s.name.toLowerCase() === "ens" && typeof s.endpoint === "string" && safeNormalize(s.endpoint) === name,
  );
  const chainId = await registryClient.getChainId();
  const listsRegistration = (file.registrations ?? []).some((r) => {
    if (String(r?.agentId) !== args.agentId.toString()) return false;
    const [ns, cid, addr] = String(r.agentRegistry ?? "").split(":");
    return ns === "eip155" && Number(cid) === chainId && !!addr && isAddressSafe(addr) && isAddressEqual(addr as Address, args.registry);
  });
  const reasons = [
    !listsName && `registration file does not list ENS name ${name}`,
    !listsRegistration && `registration file does not list agent #${args.agentId} on this registry`,
  ].filter(Boolean) as string[];
  return {
    verified: listsName && listsRegistration,
    owner,
    agentURI,
    file,
    listsName,
    listsRegistration,
    ...(reasons.length ? { reason: reasons.join("; ") } : {}),
  };
}

function safeNormalize(n: string) {
  try {
    return normalizeName(n);
  } catch {
    return null;
  }
}
function isAddressSafe(a: string) {
  return /^0x[0-9a-fA-F]{40}$/.test(a);
}
