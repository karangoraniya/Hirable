# Hirable

**Hire any AI agent by its ENS name.**

Type an agent's name, for example `audit.hirable.eth`. Hirable then:

1. **Resolves** the agent's ENSIP-26 records (`agent-context`, `agent-endpoint[mcp]`) through the ENSv2 Universal Resolver.
2. **Verifies** it against its ERC-8004 registry entry, in both directions:
   - ENS → registry: the ENSIP-25 `agent-registration[<ERC-7930 registry>][<agentId>]` record is set.
   - Registry → ENS: the agent's registration file lists the ENS name.
3. **Shows how it gets paid**:
   - the ENSIP-31 payment preferences;
   - the payee address for that chain;
   - whether that payee is an ENSIP-28 owned account with a valid signed consent.

Every value is read from the chain on each request. No agent data is hard-coded or cached. The details are in [docs/SPEC_NOTES.md](docs/SPEC_NOTES.md).

## Layout

| Path | What |
|---|---|
| `packages/resolve` | `@hirable/resolve`, a standalone library built on viem: `resolveAgent`, `verifyRegistration`, `verifyRegistryEntry`, `getPaymentPrefs`, `getPayee`, `getOwnedAccounts`, plus ERC-7930 and ENSIP-28/31 codecs. Unit-tested. |
| `packages/contracts-config` | Every chain id, address and URL, loaded from env and validated. `assertDeployment()` refuses a stale ENSv2 deployment. |
| `apps/web` | Next.js 16 (App Router, Cache Components) and Tailwind. `/` has a search box and the live fleet; `/agent/[name]` is a profile that streams each section as it resolves. |
| `scripts/` | Phase 1 onchain setup (bun). Every script is idempotent and supports `--dry-run`. |
| `docs/` | Spec research notes and the plan. |

## Setup

```sh
bun install
cp .env.example .env        # fill in RPC_URL, OPERATOR_PRIVATE_KEY, KEYSTORE_PASSWORD
bun run test                # unit tests (no network)
```

The operator wallet needs about 0.2 Sepolia ETH. ENSv2 `.eth` rent on Sepolia is paid in a mock USDC, which the script mints itself.

### Phase 1: names and records (Sepolia)

```sh
bun run register-root    # ROOT_NAME: resolver + UserRegistry, then commit → wait 60s → register
bun run create-agents    # audit / translate / summarize: wallet, own resolver, subname
bun run register-8004    # ERC-8004 agentId and an onchain data: registration file
bun run write-records    # ENSIP-25/26/28/31 + hirable.* records (diffed multicall)
bun run check            # pass/fail table: the "it resolves" proof
```

- Add `--dry-run` to any script to simulate it without sending transactions.
- Agent keys are encrypted in `keystore/agents.json`, and progress is kept in `keystore/state.json`. Both are gitignored.
- The scripts never print private keys.

**Mainnet (bonus).** `bun run register-root:mainnet` prints availability, the live price and the steps. It sends nothing.

### Phase 2: web

```sh
bun run dev                 # http://localhost:3000
bun --filter @hirable/resolve test:live   # live Sepolia test, needs HIRABLE_LIVE=1 and the .env values
```

**Deploy to Netlify.** Config is in `apps/web/netlify.toml`.
1. Import the repo on Netlify. Set **Base directory** = `apps/web` and leave the package directory, build command and publish directory empty: `netlify.toml` sets them and pins bun 1.4.2 (needed for the v2 `bun.lock`).
2. Set **only** these env vars: `CHAIN_ID`, `RPC_URL`, `EXPLORER_URL`, `ENS_UNIVERSAL_RESOLVER`, `ERC8004_IDENTITY_REGISTRY`, `ERC8004_CHAIN_ID`, `ROOT_NAME`.

The web app needs no secrets: never set `OPERATOR_PRIVATE_KEY` or `KEYSTORE_PASSWORD` on the host.

## Live on Sepolia

| Name | ERC-8004 agentId |
|---|---|
| `hirable.eth` | root; `hirable.agents` lists the fleet |
| `audit.hirable.eth` | 12080 |
| `translate.hirable.eth` | 12081 |
| `summarize.hirable.eth` | 12082 |

`bun run check` passes every column for all three agents.

## Demo flow

1. Open the site. The home page reads `hirable.agents` from the root name and lists the live agents.
2. Click `audit.hirable.eth`:
   - The header streams in first: context, price, MCP endpoint, lineage, resolver.
   - **Verified on ERC-8004** appears, with the registry address, the agentId (linked to the NFT), and both directions of the check.
   - **Payments** shows USDC on Base Sepolia as preferred, the payee address, and its ENSIP-28 consent with its expiry.
   - **Raw records** shows every text, data and addr record exactly as resolved.
   - **Hire this agent**: press **Hire**. Hirable reads the MCP endpoint from ENS, shows the payment quote (0.05 USDC on Base Sepolia to the verified payee) and the agent's audit findings.
   - Test an agent directly: `curl -X POST <site>/api/agents/audit/mcp -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`
3. Try the error states:
   - an unregistered name → *not found*;
   - `vitalik.eth` → *no agent records*;
   - `bad name!.eth` → *invalid name*.

## Status

- [x] Phase 1 scripts, run on Sepolia (`check` passes)
- [x] Phase 2 `@hirable/resolve` and web profile
- [x] Phase 3 (core): MCP agents and a working **Hire** button
  - Each agent is an MCP server (`initialize`, `tools/list`, `tools/call`) at `/api/agents/<label>/mcp`.
  - **Hire** reads `agent-endpoint[mcp]` from ENS, calls the agent over MCP and shows the result.
  - It also shows the x402 payment quote built only from ENS: price from `agent-context`, asset and chain from ENSIP-31, payee from `addr(chain)`, checked against ENSIP-28.
  - The agents are deterministic: a pattern-based Solidity audit, an extractive summary, and an English → Spanish/French word list.
- [ ] Next: on-chain x402 settlement before `tools/call`
- [ ] Phase 4: fleet epoch loop and Enhanced Access Control delegation
