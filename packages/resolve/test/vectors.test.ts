import { describe, expect, it } from "vitest";
import { encodeAbiParameters, hashDomain, hashStruct, keccak256, toHex, type Hex } from "viem";
import {
  agentRegistrationKey,
  accountProofKey,
  accountsKey,
  decodeInteropAddress,
  decodeInteropAddressList,
  encodeEvmInteropAddress,
  CONSENT_TYPES,
} from "../src/index.ts";

/** Vectors copied from the spec pages (see docs/SPEC_NOTES.md). */
describe("ERC-7930 against spec vectors", () => {
  it("ENSIP-25: ERC-8004 mainnet registry", () => {
    expect(encodeEvmInteropAddress(1, "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432")).toBe(
      "0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432",
    );
  });
  it("ENSIP-31: USDC on Ethereum, USDC on Base, native ETH", () => {
    expect(encodeEvmInteropAddress(1, "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48")).toBe(
      "0x00010000010114a0b86991c6218b36c1d19d4a2e9eb0ce3606eb48",
    );
    expect(encodeEvmInteropAddress(8453, "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913")).toBe(
      "0x0001000002210514833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    );
    expect(encodeEvmInteropAddress(1, null)).toBe("0x00010000010100");
  });
  it("ENSIP-31: 62-byte concatenated record decodes to 3 entries in order", () => {
    const rec = ("0x" +
      "00010000010114a0b86991c6218b36c1d19d4a2e9eb0ce3606eb48" +
      "0001000002210514833589fcd6edb6e08f4c7c32d4f71b54bda02913" +
      "00010000010100") as Hex;
    expect((rec.length - 2) / 2).toBe(62);
    const e = decodeInteropAddressList(rec);
    expect(e.map((x) => [x.chainId, x.address])).toEqual([
      [1, "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"],
      [8453, "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"],
      [1, null],
    ]);
  });
  it("Sepolia ERC-8004 registry (what Hirable writes)", () => {
    const hex = encodeEvmInteropAddress(11155111, "0x8004A818BFB912233c491871b3d84c89A494BD9e");
    expect(hex).toBe("0x0001000003aa36a7148004a818bfb912233c491871b3d84c89a494bd9e");
    expect(decodeInteropAddress(hex).chainId).toBe(11155111);
  });
  it("rejects malformed input", () => {
    expect(() => decodeInteropAddress("0x00010000010114a0b8")).toThrow(/truncated/);
    expect(() => decodeInteropAddress("0x00020000010100")).toThrow(/version/);
    expect(() => decodeInteropAddress("0x0001000002000100")).toThrow(/non-minimal/);
    expect(() => decodeInteropAddress("0x0001000001010300aabb")).toThrow(/0 or 20/);
    expect(() => decodeInteropAddress("0x0001000001010000")).toThrow(/trailing/);
  });
});

describe("record keys", () => {
  it("ENSIP-25 example key, verbatim", () => {
    expect(agentRegistrationKey({ chainId: 1, address: "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432" }, 167n)).toBe(
      "agent-registration[0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432][167]",
    );
    // pre-encoded registry in any case is normalized to lowercase
    expect(agentRegistrationKey("0x000100000101148004A169FB4A3325136EB29FA0CEB6D2E539A432", "167")).toBe(
      "agent-registration[0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432][167]",
    );
    expect(() => agentRegistrationKey("0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432", "1]")).toThrow();
  });
  it("ENSIP-28 example keys, verbatim", () => {
    expect(accountsKey(1)).toBe("accounts[1]");
    expect(accountProofKey(1, "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045")).toBe(
      "accounts[1][0xd8da6bf26964af9d7eed9e03e53415d37aa96045]",
    );
  });
});

describe("ENSIP-28 EIP-712 constants", () => {
  it("Consent typehash", () => {
    expect(keccak256(toHex("Consent(bytes32 node,uint256 accountChainId,address account,uint256 expiresAt)"))).toBe(
      "0x8dff32c14409d396587044aa7663b77f60b1d374ec13710f3f0acdc3a810a94d",
    );
    // sanity: struct hashing uses the same type
    expect(
      hashStruct({ primaryType: "Consent", types: CONSENT_TYPES, data: { node: `0x${"00".repeat(32)}`, accountChainId: 1n, account: "0x0000000000000000000000000000000000000001", expiresAt: 1n } }),
    ).toMatch(/^0x[0-9a-f]{64}$/);
  });
  it("domain separators for mainnet and Sepolia", () => {
    const sep = (chainId: number) =>
      hashDomain({ domain: { name: "ENS Name Owned Accounts", version: "1", chainId: BigInt(chainId) }, types: { EIP712Domain: [{ name: "name", type: "string" }, { name: "version", type: "string" }, { name: "chainId", type: "uint256" }] } });
    expect(sep(1)).toBe("0xefbd5fd6831eeaf1b039217878898cb25c5afb12a1789321e1e4b870d56bdab0");
    expect(sep(11155111)).toBe("0x0e8de794261382cbb6e04b05bebc36d7e32e3461ee7f992d81fb7236a1419cd6");
  });
  it("domain typehash", () => {
    expect(keccak256(toHex("EIP712Domain(string name,string version,uint256 chainId)"))).toBe(
      "0xc2f8787176b8ac6bf7215b4adcc1e069bf4ab82d9ab1df05a57a91d425935b6e",
    );
    void encodeAbiParameters;
  });
});
