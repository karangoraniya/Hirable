/**
 * ENSIP-28: ENS name owned accounts.
 *
 * Records are ENSIP-24 data records:
 *   accounts[<chainId>]             abi.encode(address, address, ...)
 *   accounts[<chainId>][<account>]  abi.encode(uint256 expiresAt, bytes signature)
 *   accounts-chains (optional)      abi.encode(uint256, uint256, ...)
 *
 * Consent is EIP-712 with domain {name:"ENS Name Owned Accounts", version:"1",
 * chainId:<chain the name's records live on>}, and no verifyingContract.
 */
import {
  decodeAbiParameters,
  encodeAbiParameters,
  getAddress,
  hashTypedData,
  isAddressEqual,
  parseAbi,
  recoverAddress,
  size,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";

export const CONSENT_DOMAIN_NAME = "ENS Name Owned Accounts";
export const CONSENT_DOMAIN_VERSION = "1";
export const CONSENT_TYPES = {
  Consent: [
    { name: "node", type: "bytes32" },
    { name: "accountChainId", type: "uint256" },
    { name: "account", type: "address" },
    { name: "expiresAt", type: "uint256" },
  ],
} as const;
export const ERC1271_MAGIC = "0x1626ba7e";
/** Proofs may be valid for at most two years ahead. */
export const MAX_PROOF_LIFETIME_SECONDS = 2n * 365n * 24n * 60n * 60n + 24n * 60n * 60n; // 2y (+1 leap day)

export type ConsentMessage = { node: Hex; accountChainId: bigint; account: Address; expiresAt: bigint };

/** EIP-712 typed data an account signs to consent to being listed by `node`. */
export function consentTypedData(nameChainId: number, message: ConsentMessage) {
  return {
    domain: { name: CONSENT_DOMAIN_NAME, version: CONSENT_DOMAIN_VERSION, chainId: nameChainId },
    types: CONSENT_TYPES,
    primaryType: "Consent" as const,
    message,
  };
}

export const consentHash = (nameChainId: number, message: ConsentMessage) =>
  hashTypedData(consentTypedData(nameChainId, message));

// ── encoders (used by setup scripts) ─────────────────────────────────────────
export const encodeAccountList = (accounts: readonly Address[]): Hex =>
  accounts.length === 0
    ? "0x"
    : encodeAbiParameters(accounts.map(() => ({ type: "address" })), accounts.map((a) => getAddress(a)));

export const encodeChainList = (chainIds: readonly (number | bigint)[]): Hex =>
  chainIds.length === 0
    ? "0x"
    : encodeAbiParameters(chainIds.map(() => ({ type: "uint256" })), chainIds.map((c) => BigInt(c)));

export const encodeProof = (expiresAt: bigint, signature: Hex): Hex =>
  encodeAbiParameters([{ type: "uint256" }, { type: "bytes" }], [expiresAt, signature]);

// ── decoders ─────────────────────────────────────────────────────────────────
function words(value: Hex, what: string): Hex[] {
  const n = size(value);
  if (n % 32 !== 0) throw new Error(`${what}: length ${n} is not a multiple of 32`);
  const out: Hex[] = [];
  for (let i = 0; i < n; i += 32) out.push(`0x${value.slice(2 + i * 2, 2 + (i + 32) * 2)}`);
  return out;
}

export function decodeAccountList(value: Hex): Address[] {
  return words(value, "accounts list").map((w) => {
    if (!/^0x0{24}/.test(w)) throw new Error(`accounts list: word ${w} is not a left-padded address`);
    return getAddress(`0x${w.slice(26)}`);
  });
}

export const decodeChainList = (value: Hex): bigint[] => words(value, "accounts-chains").map((w) => BigInt(w));

export function decodeProof(value: Hex): { expiresAt: bigint; signature: Hex } {
  const [expiresAt, signature] = decodeAbiParameters([{ type: "uint256" }, { type: "bytes" }], value);
  return { expiresAt, signature };
}

// ── verification ─────────────────────────────────────────────────────────────
export type ProofCheck =
  | { verified: true; method: "erc1271" | "ecrecover"; codeChecked: boolean; expiresAt: bigint }
  | { verified: false; reason: string; expiresAt?: bigint };

const erc1271Abi = parseAbi(["function isValidSignature(bytes32 hash, bytes signature) view returns (bytes4)"]);

/**
 * Check one account's proof, following the ENSIP-28 order: if the account has
 * code (read on the account's own chain), use ERC-1271; otherwise ecrecover.
 * Without `accountChainClient`, code is not checked and ecrecover is used.
 * That is sound for EOAs, and reported as `codeChecked: false`.
 */
export async function verifyAccountProof(args: {
  proof: Hex | null | undefined;
  node: Hex;
  nameChainId: number;
  accountChainId: bigint;
  account: Address;
  now: bigint;
  accountChainClient?: PublicClient | undefined;
}): Promise<ProofCheck> {
  if (!args.proof || args.proof === "0x") return { verified: false, reason: "no consent proof record" };
  let decoded: { expiresAt: bigint; signature: Hex };
  try {
    decoded = decodeProof(args.proof);
  } catch {
    return { verified: false, reason: "proof record is not abi.encode(uint256, bytes)" };
  }
  const { expiresAt, signature } = decoded;
  if (expiresAt === 0n) return { verified: false, reason: "expiresAt is zero", expiresAt };
  if (signature === "0x") return { verified: false, reason: "empty signature", expiresAt };
  if (args.now >= expiresAt) return { verified: false, reason: "consent expired", expiresAt };
  if (expiresAt - args.now > MAX_PROOF_LIFETIME_SECONDS)
    return { verified: false, reason: "expiresAt is more than two years ahead", expiresAt };

  const hash = consentHash(args.nameChainId, {
    node: args.node,
    accountChainId: args.accountChainId,
    account: args.account,
    expiresAt,
  });

  if (args.accountChainClient) {
    const code = await args.accountChainClient.getCode({ address: args.account });
    if (code && code !== "0x") {
      try {
        const magic = await args.accountChainClient.readContract({
          address: args.account,
          abi: erc1271Abi,
          functionName: "isValidSignature",
          args: [hash, signature],
        });
        return magic.toLowerCase() === ERC1271_MAGIC
          ? { verified: true, method: "erc1271", codeChecked: true, expiresAt }
          : { verified: false, reason: `ERC-1271 returned ${magic}`, expiresAt };
      } catch {
        return { verified: false, reason: "ERC-1271 isValidSignature reverted", expiresAt };
      }
    }
  }
  try {
    const signer = await recoverAddress({ hash, signature });
    if (isAddressEqual(signer, zeroAddress)) return { verified: false, reason: "recovered zero address", expiresAt };
    return isAddressEqual(signer, args.account)
      ? { verified: true, method: "ecrecover", codeChecked: Boolean(args.accountChainClient), expiresAt }
      : { verified: false, reason: `signature is from ${signer}, not the account`, expiresAt };
  } catch {
    return { verified: false, reason: "signature does not recover", expiresAt };
  }
}
