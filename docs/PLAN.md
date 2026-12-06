# Plan: Phase 1 and Phase 2

## Step 0: Repo restructure (one commit)
- Convert the repo to a **bun workspace** (decided 2026-12-05; replaces pnpm from the brief):
  - root `package.json` with `workspaces`, `tsconfig.base.json` (strict).
  - Scripts run with `bun run` (no tsx).
  - `.env.example`; `.gitignore` covers `.env`, `keystore/`, `.next`.
- Move the existing create-next-app into `apps/web`.
- Add empty packages: `packages/resolve`, `packages/contracts-config`, `scripts/`.

## Step 1: `@hirable/contracts-config`
- `loadConfig()` reads and zod-validates every address, RPC URL, chain ID and root name from env. There are no inline defaults.
- `assertDeployment(client)` checks two things:
  - code exists at every configured address;
  - `UR → ROOT_REGISTRY → getSubregistry("eth") == ETH_REGISTRY`. This fails fast if `.env` points at a stale ENSv2 set.

## Step 2: `@hirable/resolve` core (needed by `check.ts`)
- Pure helpers, each unit-tested against the spec vectors:
  - `erc7930` encode and decode;
  - ENSIP-25 key building;
  - ENSIP-31 parse;
  - ENSIP-28 decode, plus EIP-712 hash and verify.
- Public API:
  - `resolveAgent(name)`
  - `verifyRegistration(name, registry, agentId)`
  - `getPaymentPrefs(name)`
  - `getOwnedAccounts(name)`
- The API takes a viem `PublicClient` and the config, and reads everything through the Universal Resolver.

## Step 3: Phase 1 scripts
All scripts are idempotent: they read state first and skip what is already done. Each logs tx hash and explorer link and never prints keys.

1. **`register-root.ts`**
   - If the name is available: mint MockUSDC, approve, commit, wait 60 s, register.
   - Deploy the root `UserRegistry` and `setSubregistry`.
   - Deploy the root's own `PermissionedResolver`.
   - **`register-root-mainnet.ts` only prints steps and a live price quote. It sends nothing.**
2. **`create-agents.ts`**
   - Generate agent wallets and save them to `keystore/agents.json` (gitignored, encrypted with `KEYSTORE_PASSWORD`).
   - Deploy one `PermissionedResolver` per agent (operator is admin).
   - Register `audit`, `translate` and `summarize` in the root `UserRegistry`.
3. **`register-8004.ts`**: `register()` → agentId → `setAgentURI(id, data:… registration JSON)`. Saves the ids to `keystore/state.json`.
4. **`write-records.ts`**
   - One multicall per agent: all text, data and addr records from SPEC_NOTES §8.
   - Includes the ENSIP-28 consent, which is signed locally by the agent wallet.
5. **`check.ts`**: resolves every agent through `@hirable/resolve` and prints a pass/fail table:
   - name resolves
   - context
   - mcp endpoint
   - 8004 verified (both directions)
   - payment prefs parse
   - owned accounts verified
   - payee ∈ owned accounts

## Step 4: Phase 2
- Finish `@hirable/resolve`:
  - mocked-RPC unit tests;
  - one live Sepolia test behind `HIRABLE_LIVE=1`;
  - make it publishable (`exports`, `types`, `files`).
- **`apps/web`**:
  - `/` is the search page.
  - `/agent/[name]` renders server-side and streams each record as it resolves, using React Suspense per section.
  - A "Verified on ERC-8004" badge shows the registry and agentId.
  - Also on the page: a raw records panel and Etherscan links.
  - Error states: not found, no agent records, verification failed (with the reason).
  - `dynamic = "force-dynamic"`, so nothing is cached.
- Make it deployable (Netlify; Vercel was over its limit). Write the README with setup steps and the demo flow.

## Inputs needed from you before Step 3 runs on-chain
- `SEPOLIA_RPC_URL`: Alchemy, Infura or similar. The public endpoint works but is rate-limited.
- `OPERATOR_PRIVATE_KEY`: a wallet with about 0.2 Sepolia ETH. All gas is paid from it, and it funds the agent wallets only if they ever need gas.
- `ROOT_NAME`: the root name you want (I checked that `hirable.eth` is available on Sepolia v2).
- `AGENTS_BASE_URL`: where the MCP servers will live. A placeholder URL is fine until Phase 3.
