/**
 * Every chain id, contract address, URL and name Hirable uses comes from the
 * environment, through this module. Nothing is inlined in code.
 *
 * Two levels:
 *  - `loadReadConfig`: what a reader needs (web app, check script).
 *  - `loadWriteConfig`: adds ENSv2 write-side contracts and the operator key,
 *    used only by the setup scripts.
 */
import { z } from "zod";
import { getAddress, isAddress, type Address, type Hex } from "viem";

const address = z
  .string()
  .trim()
  .refine((v) => isAddress(v, { strict: false }), "not a 20-byte hex address")
  .transform((v) => getAddress(v) as Address);

const chainId = z.coerce.number().int().positive();
const url = z.string().trim().url();
const ensName = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^([a-z0-9-]+\.)+eth$/, "expected a name like hirable.eth");

const readSchema = z.object({
  CHAIN_ID: chainId,
  RPC_URL: url,
  EXPLORER_URL: url,
  ENS_UNIVERSAL_RESOLVER: address,
  ERC8004_IDENTITY_REGISTRY: address,
  ERC8004_CHAIN_ID: chainId,
  ROOT_NAME: ensName,
});

const writeSchema = readSchema.extend({
  ENS_ROOT_REGISTRY: address,
  ENS_ETH_REGISTRY: address,
  ENS_ETH_REGISTRAR: address,
  ENS_RENT_PAYMENT_TOKEN: address,
  ENS_VERIFIABLE_FACTORY: address,
  ENS_PERMISSIONED_RESOLVER_IMPL: address,
  ENS_USER_REGISTRY_IMPL: address,
  PAYMENT_CHAIN_ID: chainId,
  PAYMENT_ASSET: address,
  PAYMENT_EXPLORER_URL: url,
  AGENTS_BASE_URL: url,
  ROOT_REGISTRATION_SECONDS: z.coerce.bigint().positive(),
  OPERATOR_PRIVATE_KEY: z
    .string()
    .trim()
    .regex(/^0x[0-9a-fA-F]{64}$/, "expected a 0x-prefixed 32-byte hex key")
    .transform((v) => v as Hex),
  KEYSTORE_PASSWORD: z.string().min(12, "use at least 12 characters"),
});

export type ReadConfig = ReturnType<typeof toRead>;
export type WriteConfig = ReturnType<typeof toWrite>;

function toRead(e: z.infer<typeof readSchema>) {
  return {
    chainId: e.CHAIN_ID,
    rpcUrl: e.RPC_URL,
    explorerUrl: e.EXPLORER_URL.replace(/\/$/, ""),
    rootName: e.ROOT_NAME,
    ens: { universalResolver: e.ENS_UNIVERSAL_RESOLVER },
    erc8004: { chainId: e.ERC8004_CHAIN_ID, identityRegistry: e.ERC8004_IDENTITY_REGISTRY },
  };
}

function toWrite(e: z.infer<typeof writeSchema>) {
  const r = toRead(e);
  return {
    ...r,
    ens: {
      ...r.ens,
      rootRegistry: e.ENS_ROOT_REGISTRY,
      ethRegistry: e.ENS_ETH_REGISTRY,
      ethRegistrar: e.ENS_ETH_REGISTRAR,
      rentPaymentToken: e.ENS_RENT_PAYMENT_TOKEN,
      verifiableFactory: e.ENS_VERIFIABLE_FACTORY,
      permissionedResolverImpl: e.ENS_PERMISSIONED_RESOLVER_IMPL,
      userRegistryImpl: e.ENS_USER_REGISTRY_IMPL,
    },
    payment: {
      chainId: e.PAYMENT_CHAIN_ID,
      asset: e.PAYMENT_ASSET,
      explorerUrl: e.PAYMENT_EXPLORER_URL.replace(/\/$/, ""),
    },
    agentsBaseUrl: e.AGENTS_BASE_URL.replace(/\/$/, ""),
    rootRegistrationSeconds: e.ROOT_REGISTRATION_SECONDS,
    operatorPrivateKey: e.OPERATOR_PRIVATE_KEY,
    keystorePassword: e.KEYSTORE_PASSWORD,
  };
}

export class ConfigError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid Hirable configuration:\n  - ${issues.join("\n  - ")}\nSee .env.example.`);
    this.name = "ConfigError";
  }
}

function parse<S extends z.ZodTypeAny>(schema: S, env: Record<string, string | undefined>): z.infer<S> {
  const r = schema.safeParse(env);
  if (!r.success) {
    // Report variable names and reasons only; never echo values (keys live here).
    throw new ConfigError(r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`));
  }
  return r.data;
}

export function loadReadConfig(env: Record<string, string | undefined> = process.env): ReadConfig {
  return toRead(parse(readSchema, env));
}

export function loadWriteConfig(env: Record<string, string | undefined> = process.env): WriteConfig {
  return toWrite(parse(writeSchema, env));
}

export { assertDeployment } from "./assert.ts";
export { explorerTx, explorerAddress } from "./explorer.ts";
