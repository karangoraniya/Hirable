import { describe, expect, it } from "vitest";
import { privateKeyToAccount } from "viem/accounts";
import { namehash, toCoinType } from "viem/ens";
import type { Address, Hex } from "viem";
import {
  accountProofKey,
  accountsKey,
  agentRegistrationKey,
  consentTypedData,
  createAgentResolver,
  encodeAccountList,
  encodeChainList,
  encodePaymentPreference,
  encodeProof,
  erc8004RegistryId,
  selectPaymentOption,
  verifyRegistryEntry,
} from "../src/index.ts";
import { REGISTRY, UR, jsonDataUri, mockClient } from "./mockChain.ts";

const NAME = "audit.hirable.eth";
const SEPOLIA = 11155111;
const BASE_SEPOLIA = 84532;
const USDC_BASE_SEPOLIA = "0x036CbD53842c5426634e7929541eC2318f3dCF7e" as Address;
const NOW = 1_800_000_000n;
const payee = privateKeyToAccount(`0x${"11".repeat(32)}`);
const stranger = privateKeyToAccount(`0x${"22".repeat(32)}`);
const registryRef = { chainId: SEPOLIA, address: REGISTRY };

async function proofFor(signer: typeof payee, account: Address, expiresAt: bigint, chainId = BASE_SEPOLIA) {
  const sig = await signer.signTypedData(
    consentTypedData(SEPOLIA, { node: namehash(NAME), accountChainId: BigInt(chainId), account, expiresAt }),
  );
  return encodeProof(expiresAt, sig);
}

async function fixture(over: Partial<{ text: Record<string, string>; data: Record<string, Hex> }> = {}) {
  const text = {
    "agent-context": JSON.stringify({ v: 1, name: "audit", description: "Audits Solidity", capabilities: ["audit"], price: { amount: "0.01", asset: "USDC" }, status: "active", registrations: [{ registry: "0x0001000003aa36a7148004a818bfb912233c491871b3d84c89a494bd9e", agentId: "7" }] }),
    "agent-endpoint[mcp]": "https://agents.example/audit/mcp",
    "agent-endpoint[web]": "not a url",
    [agentRegistrationKey(registryRef, 7n)]: "1",
    "hirable.parent": "hirable.eth",
    "hirable.generation": "0",
    ...over.text,
  };
  const data: Record<string, Hex> = {
    "payment-preference": encodePaymentPreference([{ chainId: BASE_SEPOLIA, asset: USDC_BASE_SEPOLIA }]),
    "accounts-chains": encodeChainList([BASE_SEPOLIA]),
    [accountsKey(BASE_SEPOLIA)]: encodeAccountList([payee.address, stranger.address]),
    [accountProofKey(BASE_SEPOLIA, payee.address)]: await proofFor(payee, payee.address, NOW + 86_400n),
    // stranger's proof was signed by the wrong key
    [accountProofKey(BASE_SEPOLIA, stranger.address)]: await proofFor(payee, stranger.address, NOW + 86_400n),
    ...over.data,
  };
  return mockClient({
    names: {
      [NAME]: { text, data, addr: { [toCoinType(BASE_SEPOLIA).toString()]: payee.address.toLowerCase() as Hex } },
      "plain.hirable.eth": { text: { url: "https://x" } },
    },
    agents: {
      "7": { owner: payee.address, uri: jsonDataUri({ type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1", name: "audit", services: [{ name: "ENS", endpoint: NAME }], registrations: [{ agentId: 7, agentRegistry: erc8004RegistryId(SEPOLIA, REGISTRY) }] }) },
      "8": { owner: payee.address, uri: jsonDataUri({ services: [{ name: "ENS", endpoint: "someone-else.eth" }], registrations: [] }) },
    },
  });
}

describe("resolveAgent", () => {
  it("resolves context, valid endpoints and lineage", async () => {
    const r = createAgentResolver(await fixture(), { universalResolver: UR });
    const p = await r.resolveAgent("Audit.Hirable.eth");
    expect(p.status).toBe("agent");
    if (p.status === "not-found") throw new Error();
    expect(p.name).toBe(NAME);
    expect(p.endpoints).toEqual({ mcp: "https://agents.example/audit/mcp" }); // invalid URL dropped
    expect(p.context?.format).toBe("json");
    if (p.context?.format === "json") expect(p.context.data.price).toEqual({ amount: "0.01", asset: "USDC" });
    expect(p.parent).toBe("hirable.eth");
    expect(p.generation).toBe(0);
    expect(p.records.find((x) => x.key === "agent-endpoint[web]")?.value).toBe("not a url"); // raw panel keeps it
  });
  it("distinguishes not-found and not-agent", async () => {
    const r = createAgentResolver(await fixture(), { universalResolver: UR });
    expect((await r.resolveAgent("nope.hirable.eth")).status).toBe("not-found");
    expect((await r.resolveAgent("plain.hirable.eth")).status).toBe("not-agent");
  });
  it("rejects invalid names with a typed error", async () => {
    const r = createAgentResolver(await fixture(), { universalResolver: UR });
    await expect(r.resolveAgent("bad name!.eth")).rejects.toMatchObject({ failure: { kind: "invalid-name" } });
  });
});

describe("verifyRegistration (ENSIP-25)", () => {
  it("verifies when the key is non-empty", async () => {
    const r = createAgentResolver(await fixture(), { universalResolver: UR });
    const v = await r.verifyRegistration(NAME, registryRef, 7n);
    expect(v).toMatchObject({ verified: true, value: "1", key: "agent-registration[0x0001000003aa36a7148004a818bfb912233c491871b3d84c89a494bd9e][7]" });
    expect(v.registry.chainId).toBe(SEPOLIA);
  });
  it("fails with a reason when unset, or the name is missing", async () => {
    const r = createAgentResolver(await fixture(), { universalResolver: UR });
    expect(await r.verifyRegistration(NAME, registryRef, 8n)).toMatchObject({ verified: false, reason: expect.stringMatching(/not set/) });
    expect(await r.verifyRegistration("nope.hirable.eth", registryRef, 7n)).toMatchObject({ verified: false, reason: expect.stringMatching(/no resolver/) });
  });
  it("registry side: file must list the name and the registration", async () => {
    const c = await fixture();
    expect(await verifyRegistryEntry(c, { registry: REGISTRY, agentId: 7n, name: NAME })).toMatchObject({ verified: true, listsName: true, listsRegistration: true });
    expect(await verifyRegistryEntry(c, { registry: REGISTRY, agentId: 8n, name: NAME })).toMatchObject({ verified: false, listsName: false });
    expect(await verifyRegistryEntry(c, { registry: REGISTRY, agentId: 99n, name: NAME })).toMatchObject({ verified: false, reason: expect.stringMatching(/does not exist/) });
  });
});

describe("payments (ENSIP-31 + ENSIP-9)", () => {
  it("parses prefs and selects an option", async () => {
    const r = createAgentResolver(await fixture(), { universalResolver: UR });
    const prefs = await r.getPaymentPrefs(NAME);
    expect(prefs.status).toBe("ok");
    const pick = selectPaymentOption(prefs, [{ chainId: 1, asset: null }, { chainId: BASE_SEPOLIA, asset: USDC_BASE_SEPOLIA }]);
    expect(pick?.chainId).toBe(BASE_SEPOLIA);
    expect(await r.getPayee(NAME, BASE_SEPOLIA)).toBe(payee.address);
    expect(await r.getPayee(NAME, 1)).toBeNull();
  });
  it("ignores the whole record if any entry is malformed", async () => {
    const good = encodePaymentPreference([{ chainId: BASE_SEPOLIA, asset: USDC_BASE_SEPOLIA }]);
    const r = createAgentResolver(await fixture({ data: { "payment-preference": `${good}0001` as Hex } }), { universalResolver: UR });
    expect((await r.getPaymentPrefs(NAME)).status).toBe("invalid");
  });
  it("treats a legacy resolver's empty revert on data() as absent (ENSv1 names)", async () => {
    const c = mockClient({ names: { [NAME]: { text: {} } }, legacyResolver: [NAME] });
    const r = createAgentResolver(c, { universalResolver: UR });
    expect((await r.getPaymentPrefs(NAME)).status).toBe("absent");
    expect((await r.getOwnedAccounts(NAME)).accounts).toEqual([]);
  });
  it("treats an unsupported data profile as absent", async () => {
    const c = mockClient({ names: { [NAME]: { text: {} } }, noDataProfile: [NAME] });
    expect((await createAgentResolver(c, { universalResolver: UR }).getPaymentPrefs(NAME)).status).toBe("absent");
  });
});

describe("getOwnedAccounts (ENSIP-28)", () => {
  it("verifies each account independently", async () => {
    const r = createAgentResolver(await fixture(), { universalResolver: UR });
    const o = await r.getOwnedAccounts(NAME, { now: NOW });
    expect(o.chains).toEqual([BigInt(BASE_SEPOLIA)]);
    const [a, b] = o.accounts;
    expect(a).toMatchObject({ address: payee.address, verified: true, method: "ecrecover", codeChecked: false });
    expect(b).toMatchObject({ address: stranger.address, verified: false, reason: expect.stringMatching(/not the account/) });
  });
  it("rejects expired and too-far-future proofs", async () => {
    const r = (exp: bigint) =>
      fixture({ data: { [accountProofKey(BASE_SEPOLIA, payee.address)]: encodeProof(exp, "0x1234") } }).then((c) =>
        createAgentResolver(c, { universalResolver: UR }).getOwnedAccounts(NAME, { now: NOW }),
      );
    expect((await r(NOW - 1n)).accounts[0]).toMatchObject({ verified: false, reason: "consent expired" });
    expect((await r(NOW + 3n * 365n * 86_400n)).accounts[0]).toMatchObject({ verified: false, reason: expect.stringMatching(/two years/) });
  });
  it("a proof bound to another chain id does not verify", async () => {
    const wrong = await proofFor(payee, payee.address, NOW + 100n, 1);
    const r = createAgentResolver(await fixture({ data: { [accountProofKey(BASE_SEPOLIA, payee.address)]: wrong } }), { universalResolver: UR });
    expect((await r.getOwnedAccounts(NAME, { now: NOW })).accounts[0]?.verified).toBe(false);
  });
  it("uses ERC-1271 when the account has code", async () => {
    const base = await fixture();
    const acctClient = mockClient({ names: {}, code: { [payee.address.toLowerCase()]: "0x6001" } });
    const o = await createAgentResolver(base, { universalResolver: UR }).getOwnedAccounts(NAME, { now: NOW, accountClients: { [BASE_SEPOLIA]: acctClient } });
    expect(o.accounts[0]).toMatchObject({ verified: false, reason: "ERC-1271 isValidSignature reverted" });
  });
});
