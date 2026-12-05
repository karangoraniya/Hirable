/**
 * An in-memory ENS Universal Resolver plus ERC-8004 registry behind a viem
 * custom transport. Lets unit tests run the real code paths (ABI encoding,
 * error decoding) with no network access.
 */
import {
  createPublicClient,
  custom,
  decodeFunctionData,
  encodeErrorResult,
  encodeFunctionResult,
  hexToString,
  toHex,
  type Address,
  type Hex,
} from "viem";
import { namehash } from "viem/ens";
import { sepolia } from "viem/chains";
import { erc8004IdentityAbi, resolverAbi, universalResolverAbi } from "../src/index.ts";

export const UR = "0x00000000000000000000000000000000000000aa" as Address;
export const RESOLVER = "0x00000000000000000000000000000000000000bb" as Address;
export const REGISTRY = "0x8004A818BFB912233c491871b3d84c89A494BD9e" as Address;

export type NameRecords = { text?: Record<string, string>; data?: Record<string, Hex>; addr?: Record<string, Hex> };
export type Agent8004 = { owner: Address; uri: string };

export function mockClient(opts: {
  names: Record<string, NameRecords>;
  agents?: Record<string, Agent8004>;
  code?: Record<string, Hex>;
  chainId?: number;
  /** names whose resolver doesn't support data() */
  noDataProfile?: string[];
  /** names whose (legacy) resolver reverts with empty data on data() */
  legacyResolver?: string[];
}) {
  const byNode = new Map(Object.entries(opts.names).map(([n, r]) => [namehash(n), { name: n, r }]));
  const revert = (data: Hex) => {
    const e = new Error("execution reverted") as Error & { code: number; data: Hex };
    e.code = 3;
    e.data = data;
    throw e;
  };
  const dnsDecode = (hex: Hex) => {
    const b = Buffer.from(hex.slice(2), "hex");
    const labels: string[] = [];
    for (let i = 0; b[i]; i += b[i]! + 1) labels.push(b.subarray(i + 1, i + 1 + b[i]!).toString());
    return labels.join(".");
  };

  const call = ({ to, data }: { to: Address; data: Hex }): Hex => {
    if (to.toLowerCase() === UR.toLowerCase()) {
      const { functionName, args } = decodeFunctionData({ abi: universalResolverAbi, data });
      const dns = args[0] as Hex;
      const name = dnsDecode(dns);
      const entry = byNode.get(namehash(name));
      if (!entry) revert(encodeErrorResult({ abi: universalResolverAbi, errorName: "ResolverNotFound", args: [dns] }));
      if (functionName === "findResolver") {
        return encodeFunctionResult({ abi: universalResolverAbi, functionName, result: [RESOLVER, namehash(name), 0n] });
      }
      const inner = decodeFunctionData({ abi: resolverAbi, data: args[1] as Hex });
      const r = entry!.r;
      let result: Hex;
      if (inner.functionName === "text") {
        result = encodeFunctionResult({ abi: resolverAbi, functionName: "text", result: r.text?.[inner.args[1]] ?? "" });
      } else if (inner.functionName === "data") {
        if (opts.legacyResolver?.includes(name))
          revert(encodeErrorResult({ abi: universalResolverAbi, errorName: "ResolverError", args: ["0x"] }));
        if (opts.noDataProfile?.includes(name))
          revert(encodeErrorResult({ abi: universalResolverAbi, errorName: "UnsupportedResolverProfile", args: ["0x12345678"] }));
        result = encodeFunctionResult({ abi: resolverAbi, functionName: "data", result: r.data?.[inner.args[1]] ?? "0x" });
      } else {
        result = encodeFunctionResult({ abi: resolverAbi, functionName: "addr", result: r.addr?.[inner.args[1].toString()] ?? "0x" });
      }
      return encodeFunctionResult({ abi: universalResolverAbi, functionName: "resolve", result: [result, RESOLVER] });
    }
    if (to.toLowerCase() === REGISTRY.toLowerCase()) {
      const { functionName, args } = decodeFunctionData({ abi: erc8004IdentityAbi, data });
      const a = opts.agents?.[(args![0] as bigint).toString()];
      if (!a) revert(encodeErrorResult({ abi: [{ type: "error", name: "ERC721NonexistentToken", inputs: [{ type: "uint256", name: "id" }] }], errorName: "ERC721NonexistentToken", args: [args![0] as bigint] }));
      if (functionName === "ownerOf") return encodeFunctionResult({ abi: erc8004IdentityAbi, functionName, result: a!.owner });
      if (functionName === "tokenURI") return encodeFunctionResult({ abi: erc8004IdentityAbi, functionName, result: a!.uri });
    }
    throw new Error(`mock: unexpected call to ${to}`);
  };

  return createPublicClient({
    chain: sepolia,
    transport: custom({
      async request({ method, params }: { method: string; params: unknown[] }) {
        if (method === "eth_chainId") return toHex(opts.chainId ?? sepolia.id);
        if (method === "eth_call") return call(params[0] as { to: Address; data: Hex });
        if (method === "eth_getCode") return opts.code?.[(params[0] as string).toLowerCase()] ?? "0x";
        throw new Error(`mock: unsupported ${method}`);
      },
    }, { retryCount: 0 }),
  });
}

export const jsonDataUri = (o: unknown) => `data:application/json;base64,${Buffer.from(JSON.stringify(o)).toString("base64")}`;
void hexToString;
