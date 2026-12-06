# SPEC_NOTES — what Hirable implements against

Researched 2026-12-05. Each fact is tagged with how it was confirmed:
- **[chain]**: read live from Sepolia via JSON-RPC.
- **[src]**: read from contract or CLI source at a pinned commit.
- **[doc]**: from the spec or docs page.

ENSIP-25/26/28/31 and ERC-8004 are all **Draft**, so they may change.

---

## 0. TL;DR decisions forced by the specs

| Topic | Finding | Consequence for Hirable |
|---|---|---|
| ENSv2 on Sepolia | Live, and it is the default resolution path. **[chain]** | Register the root `.eth` and subnames on ENSv2 Sepolia. |
| `.eth` rent on Sepolia | Paid in **MockUSDC** (permissionless `mint`). About 8 mUSDC per year. 60 s commit-reveal. **[chain]** | Only Sepolia ETH for gas is needed. |
| ENSIP-28 / ENSIP-31 storage | Stored as **ENSIP-24 `data(node,key)` bytes records, not text records**. **[doc]** | `getEnsText` cannot read them. Read them through `UniversalResolver.resolve(name, data(...))`. Writing them needs `ROLE_SET_DATA`. |
| ENSIP-28 semantics | A verified owned account **"is not a payment address"**: clients "SHOULD NOT send funds" to it. **[doc]** | The payee comes from the **address record** (ENSIP-9/11) for the payment chain. "Payee is in owned accounts" is an *additional* check, never the source of the payee. ⚠️ See open question Q2. |
| ENSIP-31 payee | The record lists assets only. The payee is "resolved separately for the selected chain". **[doc]** | Same as the row above: `addr(name, coinType(chainId))`. |
| x402 on Eth Sepolia | The default facilitator `https://x402.org/facilitator` does **not** list `eip155:11155111`. It lists Base Sepolia `eip155:84532`. **[doc]** | Names live on Eth Sepolia, payments settle on **Base Sepolia USDC**. ENSIP-31 is chain-agnostic, so this fits. ⚠️ See Q1. |
| EAC granularity | Per-key setters (for example `setText` on only `agent-context`) work. Roles **cannot be scoped per name** inside one resolver. **[src][doc]** | **One PermissionedResolver per agent.** An agent's key gets `ROLE_SET_TEXT` only for its own mutable keys. |
| Subname token owner | Whoever holds `ROLE_SET_RESOLVER` on a subname can swap the resolver and escape every resolver restriction. **[src]** | The fleet operator (root wallet) owns the subname tokens. Agent wallets are *operators* with restricted resolver roles. ⚠️ See Q3. |

---

## 1. ENSIP-26: Agent Text Records **[doc]**
- `agent-context`: free-form text. The spec has no schema; it allows plain text, Markdown or JSON. **We define our own JSON shape** (§8).
- `agent-endpoint[<protocol>]`: the value MUST be a valid URL (https, http or ipfs). Protocols are `mcp`, `a2a` and `web`, and more MAY be added. Examples are lowercase only.
- If `agent-context` is absent, the name is treated as having no agent context. Hirable shows the "no agent records" error state.

## 2. ENSIP-25: Registry verification **[doc]**
- Key: `agent-registration[<registry>][<agentId>]`
  - `<registry>` = the ERC-7930 interoperable address, as `0x`-prefixed hex. The spec example is **lowercase**.
  - `<agentId>` = a registry-defined string with no `[` or `]`. The only example is **decimal** (`167`). For ERC-8004, agentId is the ERC-721 tokenId, so we use decimal with no padding.
- Value: a non-empty string, SHOULD be `"1"`. Verified ⇔ `text(node,key)` is non-empty.
- Spec example (mainnet): `agent-registration[0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432][167]`
- Security note in the spec: after a name transfer, records may be stale. We also check the reverse direction (see §5): the 8004 registration file must name the ENS name. The badge says which directions passed.

## 3. ERC-7930 interoperable address (EVM, version 1)
`0x 0001 | 0000 | <chainRefLen:1B> | <chainRef: big-endian, minimal> | <addrLen:1B> | <addr>`

Checked against both spec examples: mainnet `01`→`01`, Base `02`→`2105`.

| What | Encoding |
|---|---|
| ERC-8004 Identity, Eth Sepolia | `0x00010000 03 aa36a7 14 8004a818bfb912233c491871b3d84c89a494bd9e` (no spaces) |
| USDC, Base Sepolia (payment pref) | `0x00010000 03 014a34 14 036cbd53842c5426634e7929541ec2318f3dcf7e` |
| Native ETH, chain-only entry | `0x00010000 01 01 00` (address length 0) |

`11155111 = 0xaa36a7` and `84532 = 0x014a34`. Encoder and decoder live in `@hirable/resolve` with unit tests against the spec vectors.

## 4. ENSIP-28: Owned accounts **[doc]**. All values are ENSIP-24 `data` records (ABI bytes).
- `accounts[<chainId>]` holds `abi.encode(address...)` as 32-byte words. chainId is decimal with no leading zeros.
- `accounts-chains` (optional) holds `abi.encode(uint256...)`.
- `accounts[<chainId>][<0x-lowercase-addr>]` holds `abi.encode(uint256 expiresAt, bytes signature)`.
- Consent is **EIP-712**:
  - Domain is `{name:"ENS Name Owned Accounts", version:"1", chainId: <chain the name's records live on = 11155111>}`, with **no verifyingContract**.
  - Type is `Consent(bytes32 node,uint256 accountChainId,address account,uint256 expiresAt)`.
  - The spec's Sepolia domain separator is `0x0e8de794…a1419cd6`; our test asserts it.
- Verification:
  - Reject when `expiresAt == 0`, when `now >= expiresAt`, when `expiresAt > now + 2y`, or when the signature is empty.
  - If the account has code, check ERC-1271 on the account's chain (`0x1626ba7e`). Otherwise use ecrecover.
  - Each account passes or fails on its own.

## 5. ERC-8004 Identity Registry **[chain][src]**
- Eth Sepolia (and Base Sepolia): `0x8004A818BFB912233c491871b3d84c89A494BD9e`. On-chain this reads `name()="AgentIdentity"`, `getVersion()="2.0.0"`. It is an upgradeable proxy.
- Mainnet: `0x8004A169FB4a3325136EB29fA0ceB6D2e539a432`.
- `register(string agentURI) returns (uint256 agentId)` emits `Registered(uint256 indexed agentId, string agentURI, address indexed owner)`. agentId = ERC-721 tokenId.
- Also used: `setAgentURI(uint256,string)`, `tokenURI`, `ownerOf`.
- Registration file: `type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1"`. Fields:
  - `name`, `description`, `image`
  - `services[]`: `{name, endpoint, version?}`. Use `MCP` for the endpoint and `ENS` for `endpoint: "audit.<root>.eth"`.
  - `x402Support`, `active`
  - `registrations[]`: `{agentId, agentRegistry: "eip155:11155111:0x8004A818…"}`
- We store the file as a `data:application/json;base64,…` URI on-chain. Nothing has to be hosted and nothing is hard-coded.
- ⚠️ ERC-8004 requires the URI at register time but the agentId is only known afterwards. Flow: `register()` → read the id → `setAgentURI(id, file containing id)`.

## 6. ENSv2 on Sepolia **[chain][src]**
**Which deployment is live.** The contracts-v2 repo HEAD has a *newer* `deployments/sepolia` set (`RootRegistry 0x11b5…`) that the canonical resolver does **not** use. The live chain is:
`0xeEeE…EeEe` (viem's default Sepolia UR) → proxy impl `0x6d80F2…e6F1` → impl `UniversalResolverV2 0x24e1d8…2d72` → `ROOT_REGISTRY() = 0xB458…C43f` → `getSubregistry("eth") = 0xD4eB…44A8B4`.

That is the set pinned in docs.ens.domains/learn/deployments (contracts-v2 commit `07e55a05`). ens-cli uses the same set. **We use that set.**

| Contract | Sepolia address |
|---|---|
| UniversalResolver (use this one) | `0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe` |
| RootRegistry | `0xb458d6a3a77919449d03e7a6903c26827c1ec43f` |
| ETHRegistry | `0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4` |
| ETHRegistrar | `0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3` |
| Rent payment token (MockUSDC, 6 dp, open `mint`) | `0x240b0316df57887dbbe58b586508b19e633a14aa` |
| VerifiableFactory | `0xda70306c98e97ece36f997a21368e53298572991` |
| PermissionedResolver impl | `0x115eb53f0c60696633855f90b138178fb40b2b2c` |
| UserRegistry impl | `0x9bd8a88719068d09ecee662f36c0e3856708366a` (ens-cli and pinned addresses.md; the docs table's `0x0822…` is a stale ad-hoc entry) |

All of these go in `.env`. `contracts-config` validates them at startup by checking that code exists at each address and that the UR's `ROOT_REGISTRY()` matches.

**Calls we will make** (signatures from the deployed ABIs):
- **Register the root `.eth` name.**
  - `MockUSDC.mint(me, amt)` then `approve(registrar, amt)`.
  - `ETHRegistrar.makeCommitment(label, owner, secret, subregistry, resolver, duration, referrer)` then `commit(c)`.
  - Wait ≥ `MIN_COMMITMENT_AGE` (60 s), then `register(label, owner, secret, subregistry, resolver, duration, paymentToken, referrer)`.
  - `MIN_REGISTER_DURATION` = 28 days. Price comes from `getRegisterPrice(label, dur, token)`.
- **Deploy the root's subregistry.** `VerifiableFactory.deployProxy(UserRegistryImpl, salt, initialize([{account, roleBitmap}]))`, then `ETHRegistry.setSubregistry(tokenId, reg)`.
- **Deploy a per-agent resolver.** `VerifiableFactory.deployProxy(PermissionedResolverImpl, salt, initialize(grants, calls))`. `calls` is a multicall of setters, so records can be written in the same transaction.
- **Create a subname.** `UserRegistry.register(label, owner, subregistry, resolver, roleBitmap, expiry)`.
- **Prune a subname.** `unregister(tokenId)`.
- **Records.**
  - `setText(dnsName, key, value)`, `setData(dnsName, key, bytes)`, `setAddress(dnsName, coinType, bytes)`.
  - Setters take a **DNS-encoded name**.
- **EAC.**
  - `grantSetterRoles(encode(setText(0x, "agent-context", "")), agentWallet)` gives the right to edit that key only.
  - `revokeRoles(uint256(keccak256("agent-context")), ROLE_SET_TEXT, agentWallet)` is the kill switch.
  - Generic `grantRoles` reverts on the resolver.
  - Resolver roles: SET_ADDRESS `1<<0`, SET_TEXT `1<<4`, SET_DATA `1<<24`, admin roles are `<<128`.
  - Registry roles: REGISTRAR `1<<0`, UNREGISTER `1<<12`, SET_SUBREGISTRY `1<<20`, SET_RESOLVER `1<<24`, CAN_TRANSFER_ADMIN `(1<<28)<<128`.
- **Reads.**
  - `getEnsText` and `getEnsAddress` work unchanged through the UR (already checked live with `vitalik.eth`).
  - For `data` records we call `UR.resolve(dnsName, encode(data(node,key)))` ourselves.

## 7. x402 (v2 protocol, packages `@x402/*@2.33.0`) **[doc]**
- Server: `@x402/hono`: `paymentMiddleware(routes, new x402ResourceServer(new HTTPFacilitatorClient({url})).register("eip155:84532", new ExactEvmScheme()))`.
- Client: `@x402/fetch` with `wrapFetchWithPayment(fetch, x402Client().register("eip155:*", new ExactEvmScheme(signer)))`.
- MCP integration: `@x402/mcp` (`createPaymentWrapper`, `createx402MCPClient`).
- Networks use CAIP-2 identifiers.
- Base Sepolia USDC `0x036CbD53842c5426634e7929541eC2318f3dCF7e` (6 dp, EIP-3009). Faucet: Circle.
- Headers: `PAYMENT-REQUIRED` / `PAYMENT-SIGNATURE` / `PAYMENT-RESPONSE`.
- Phase 3 only. It is listed here because the ENSIP-31 record written in Phase 1 has to name the asset.

## 8. Hirable record schema per agent (written in Phase 1)
| Key | Kind | Value | Who may edit (Phase 4) |
|---|---|---|---|
| `agent-context` | text | JSON `{"v":1,"name","description","capabilities":[…],"price":{"amount":"0.01","asset":"USDC"},"status":"active","registrations":[{"registry":"<7930 hex>","agentId":"<id>"}]}` | agent wallet |
| `agent-endpoint[mcp]` | text | `https://<agents-host>/audit/mcp` (from env) | operator only |
| `agent-registration[<7930 sepolia 8004>][<id>]` | text | `1` | operator only |
| `payment-preference` | data | ERC-7930 USDC on Base Sepolia | operator only |
| `addr` coinType `0x80000000\|84532` | addr | agent payee wallet | operator only |
| `accounts[84532]`, `accounts[84532][0x…]`, `accounts-chains` | data | ENSIP-28 list + EIP-712 consent signed by the agent wallet | operator only |
| `hirable.parent` | text | `<root>.eth` or the parent agent name | operator only |
| `hirable.generation` | text | `0`, `1`, … | operator only |

**How a reader finds what to verify, with nothing hard-coded.** ENSIP-25 keys cannot be enumerated onchain, so a reader must already know `(registry, agentId)`. ENSIP-26 allows `agent-context` to reference ENSIP-25 records, so the context lists its claims in `registrations`. Hirable then checks each claim both ways:
1. **Name side:** the ENSIP-25 key is non-empty.
2. **Registry side:** the token exists, and its registration file lists this ENS name and this registration.

The agent can edit `agent-context`, so it can *claim* anything. But a claim only verifies if the operator-only `agent-registration[...]` key is set *and* the registry entry agrees. Editing the context therefore can't forge a badge.

## 9. ens-cli and AI tooling
- `ens-cli` is an experimental preview, not on npm. It emits unsigned calldata only.
- We do **not** depend on it. We used its source as the reference for salts and call order:
  - `UserRegistry` salt = `keccak(abi.encode(keccak("UserRegistry"), namehash(name), 0))`
  - `OwnedResolver` salt = `keccak(abi.encode(keccak("OwnedResolver"), owner, 0))`
- Docs for LLMs: `docs.ens.domains/llms-full.txt`.

## 10. Still unclear (tests or fallbacks are planned for each)
1. ENSIP-25 agentId case and padding is unspecified. We use decimal and test that resolution matches what we wrote.
2. Is the ENSIP-28 ERC-1271 check on the account's chain or the name's chain? Our agent payees are EOAs, so ecrecover is used and the question doesn't arise.
3. Does the UR's `resolve()` pass `data(bytes32,string)` through for these resolvers? Not yet tested live. **First thing `check.ts` proves.** Fallback: call the agent's resolver directly after `UR.findResolver`.
4. ERC-8004 `register` overload choice through viem: the ABI has three overloads, so we pass an explicit ABI fragment.
