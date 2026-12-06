import type { NextConfig } from "next";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";

// Local dev: the monorepo keeps one .env at the repo root, but Next only reads
// apps/web/.env*. Copy just the read-only keys the site needs, so the operator
// key and keystore password never enter the web server. Values already set
// (e.g. by the host) win. On Netlify there is no root .env, so this is a no-op.
const WEB_ENV_KEYS = [
  "CHAIN_ID",
  "RPC_URL",
  "EXPLORER_URL",
  "ENS_UNIVERSAL_RESOLVER",
  "ERC8004_IDENTITY_REGISTRY",
  "ERC8004_CHAIN_ID",
  "ROOT_NAME",
] as const;
const rootEnv = resolve(process.cwd(), "../../.env");
if (existsSync(rootEnv)) {
  const parsed = parseEnv(readFileSync(rootEnv, "utf8"));
  for (const key of WEB_ENV_KEYS) {
    const value = parsed[key];
    if (process.env[key] === undefined && value) process.env[key] = value;
  }
}

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Workspace packages ship TypeScript source.
  transpilePackages: ["@hirable/resolve", "@hirable/contracts-config"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
