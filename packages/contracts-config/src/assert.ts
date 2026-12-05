import { isAddressEqual, parseAbi, type PublicClient } from "viem";
import type { WriteConfig } from "./index.ts";

const urAbi = parseAbi(["function ROOT_REGISTRY() view returns (address)"]);
const registryAbi = parseAbi(["function getSubregistry(string) view returns (address)"]);

/**
 * Fail fast if .env points at the wrong ENSv2 deployment. Sepolia has more than
 * one ENSv2 contract set onchain, and only one is wired to the canonical
 * Universal Resolver. Checks that:
 *  - every configured contract has code
 *  - the Universal Resolver's root registry is ENS_ROOT_REGISTRY
 *  - that root's "eth" subregistry is ENS_ETH_REGISTRY
 */
export async function assertDeployment(client: PublicClient, cfg: WriteConfig): Promise<void> {
  const chain = await client.getChainId();
  if (chain !== cfg.chainId) throw new Error(`RPC is on chain ${chain}, CHAIN_ID is ${cfg.chainId}`);

  const named: Record<string, `0x${string}`> = {
    ENS_UNIVERSAL_RESOLVER: cfg.ens.universalResolver,
    ENS_ROOT_REGISTRY: cfg.ens.rootRegistry,
    ENS_ETH_REGISTRY: cfg.ens.ethRegistry,
    ENS_ETH_REGISTRAR: cfg.ens.ethRegistrar,
    ENS_RENT_PAYMENT_TOKEN: cfg.ens.rentPaymentToken,
    ENS_VERIFIABLE_FACTORY: cfg.ens.verifiableFactory,
    ENS_PERMISSIONED_RESOLVER_IMPL: cfg.ens.permissionedResolverImpl,
    ENS_USER_REGISTRY_IMPL: cfg.ens.userRegistryImpl,
    ERC8004_IDENTITY_REGISTRY: cfg.erc8004.identityRegistry,
  };
  const missing: string[] = [];
  await Promise.all(
    Object.entries(named).map(async ([k, a]) => {
      const code = await client.getCode({ address: a });
      if (!code || code === "0x") missing.push(`${k} (${a})`);
    }),
  );
  if (missing.length) throw new Error(`No contract code at: ${missing.join(", ")}`);

  const root = await client.readContract({ address: cfg.ens.universalResolver, abi: urAbi, functionName: "ROOT_REGISTRY" });
  if (!isAddressEqual(root, cfg.ens.rootRegistry)) {
    throw new Error(`Universal Resolver uses root registry ${root}, but ENS_ROOT_REGISTRY is ${cfg.ens.rootRegistry}. Your ENSv2 addresses are from a deployment that is not live.`);
  }
  const eth = await client.readContract({ address: root, abi: registryAbi, functionName: "getSubregistry", args: ["eth"] });
  if (!isAddressEqual(eth, cfg.ens.ethRegistry)) {
    throw new Error(`Live "eth" registry is ${eth}, but ENS_ETH_REGISTRY is ${cfg.ens.ethRegistry}.`);
  }
}
