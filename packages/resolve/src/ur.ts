/**
 * Reads go through the ENS Universal Resolver, the same path viem's ENS actions
 * and ENSv2 use. Each call resolves one record:
 *   UR.resolve(dnsEncode(name), <resolver calldata>) → (bytes result, address resolver)
 */
import {
  BaseError,
  ContractFunctionRevertedError,
  bytesToHex,
  decodeFunctionResult,
  encodeFunctionData,
  getAddress,
  parseAbi,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { namehash, normalize, packetToBytes } from "viem/ens";

export const universalResolverAbi = parseAbi([
  "function resolve(bytes name, bytes data) view returns (bytes result, address resolver)",
  "function findResolver(bytes name) view returns (address resolver, bytes32 node, uint256 offset)",
  "error ResolverNotFound(bytes name)",
  "error ResolverNotContract(bytes name, address resolver)",
  "error UnsupportedResolverProfile(bytes4 selector)",
  "error ResolverError(bytes errorData)",
  "error DNSEncodingFailed(string ens)",
  "error DNSDecodingFailed(bytes dns)",
  "error HttpError(uint16 status, string message)",
]);

export const resolverAbi = parseAbi([
  "function text(bytes32 node, string key) view returns (string)",
  "function data(bytes32 node, string key) view returns (bytes)",
  "function addr(bytes32 node, uint256 coinType) view returns (bytes)",
]);

export type ResolveOptions = {
  /** Universal Resolver address. Defaults to the client chain's `ensUniversalResolver`. */
  universalResolver?: Address;
};

/** Why a record could not be read (beyond "empty"). */
export type ReadFailure =
  | { kind: "invalid-name"; message: string }
  | { kind: "no-resolver" }
  | { kind: "unsupported-profile"; resolver?: Address }
  | { kind: "resolver-error"; message: string }
  | { kind: "rpc-error"; message: string };

export class EnsReadError extends Error {
  override name = "EnsReadError";
  constructor(public readonly failure: ReadFailure) {
    super(
      failure.kind === "no-resolver"
        ? "name has no resolver (not registered, or no resolver set)"
        : failure.kind === "unsupported-profile"
          ? "resolver does not support this record type"
          : failure.message,
    );
  }
}

export function urAddress(client: PublicClient, opts?: ResolveOptions): Address {
  const a = opts?.universalResolver ?? client.chain?.contracts?.ensUniversalResolver?.address;
  if (!a) throw new Error("No Universal Resolver: pass options.universalResolver or use a client with an ENS-enabled chain");
  return getAddress(a);
}

export function normalizeName(name: string): string {
  try {
    return normalize(name.trim());
  } catch (err) {
    throw new EnsReadError({ kind: "invalid-name", message: `"${name}" is not a valid ENS name: ${(err as Error).message}` });
  }
}

export const dnsEncode = (name: string): Hex => bytesToHex(packetToBytes(name));

function classify(err: unknown): EnsReadError {
  if (err instanceof EnsReadError) return err;
  if (err instanceof BaseError) {
    const revert = err.walk((e) => e instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
    const name = revert?.data?.errorName;
    if (name === "ResolverNotFound") return new EnsReadError({ kind: "no-resolver" });
    if (name === "UnsupportedResolverProfile") return new EnsReadError({ kind: "unsupported-profile" });
    if (name === "ResolverNotContract") return new EnsReadError({ kind: "no-resolver" });
    if (name === "ResolverError") {
      // Legacy resolvers revert with no data for functions they don't implement
      // (e.g. ENSIP-24 data() on an ENSv1 public resolver), which is the same
      // as an unsupported profile.
      const errorData = revert?.data?.args?.[0];
      return errorData === "0x"
        ? new EnsReadError({ kind: "unsupported-profile" })
        : new EnsReadError({ kind: "resolver-error", message: `resolver reverted (${String(errorData).slice(0, 18)}…)` });
    }
    if (revert) return new EnsReadError({ kind: "resolver-error", message: revert.shortMessage });
    return new EnsReadError({ kind: "rpc-error", message: err.shortMessage });
  }
  return new EnsReadError({ kind: "rpc-error", message: String(err) });
}

/** Resolve one resolver call for `name` through the UR. `name` must already be normalized. */
async function call<const F extends "text" | "data" | "addr">(
  client: PublicClient,
  name: string,
  functionName: F,
  args: readonly unknown[],
  opts?: ResolveOptions,
): Promise<{ value: Hex; resolver: Address }> {
  const node = namehash(name);
  const data = encodeFunctionData({ abi: resolverAbi, functionName, args: [node, ...args] } as never);
  try {
    const [result, resolver] = await client.readContract({
      address: urAddress(client, opts),
      abi: universalResolverAbi,
      functionName: "resolve",
      args: [dnsEncode(name), data],
    });
    return { value: result, resolver };
  } catch (err) {
    throw classify(err);
  }
}

/** ENSIP-5 text record. Empty string means unset. */
export async function readText(client: PublicClient, name: string, key: string, opts?: ResolveOptions) {
  const r = await call(client, name, "text", [key], opts);
  return { value: decodeFunctionResult({ abi: resolverAbi, functionName: "text", data: r.value }), resolver: r.resolver };
}

/** ENSIP-24 data record. "0x" means unset. */
export async function readData(client: PublicClient, name: string, key: string, opts?: ResolveOptions) {
  const r = await call(client, name, "data", [key], opts);
  return { value: decodeFunctionResult({ abi: resolverAbi, functionName: "data", data: r.value }), resolver: r.resolver };
}

/** ENSIP-9 multichain address record. "0x" means unset. */
export async function readAddr(client: PublicClient, name: string, coinType: bigint, opts?: ResolveOptions) {
  const r = await call(client, name, "addr", [coinType], opts);
  return { value: decodeFunctionResult({ abi: resolverAbi, functionName: "addr", data: r.value }), resolver: r.resolver };
}

/** Locate the resolver for `name` (null if none). */
export async function findResolver(client: PublicClient, name: string, opts?: ResolveOptions): Promise<Address | null> {
  try {
    const [resolver] = await client.readContract({
      address: urAddress(client, opts),
      abi: universalResolverAbi,
      functionName: "findResolver",
      args: [dnsEncode(name)],
    });
    return /^0x0{40}$/i.test(resolver) ? null : resolver;
  } catch (err) {
    const e = classify(err);
    if (e.failure.kind === "no-resolver") return null;
    throw e;
  }
}
