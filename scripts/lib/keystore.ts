/**
 * Local, gitignored storage:
 *  - keystore/agents.json: agent private keys, AES-256-GCM encrypted with a
 *    scrypt key derived from KEYSTORE_PASSWORD.
 *  - keystore/state.json: non-secret progress (addresses, agent ids, pending
 *    commitments), so scripts can resume and rerun safely.
 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import type { Address, Hex } from "viem";

const DIR = process.env.HIRABLE_KEYSTORE_DIR ?? join(import.meta.dir, "..", "..", "keystore");
const AGENTS = join(DIR, "agents.json");
const STATE = join(DIR, "state.json");

function writeAtomic(path: string, data: string) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, data, { mode: 0o600 });
  renameSync(tmp, path);
}

type Encrypted = { address: Address; salt: string; iv: string; tag: string; ct: string };

function encrypt(pk: Hex, password: string, address: Address): Encrypted {
  const salt = randomBytes(16);
  const key = scryptSync(password, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([c.update(pk.slice(2), "hex"), c.final()]);
  return { address, salt: salt.toString("hex"), iv: iv.toString("hex"), tag: c.getAuthTag().toString("hex"), ct: ct.toString("hex") };
}

function decrypt(e: Encrypted, password: string): Hex {
  const key = scryptSync(password, Buffer.from(e.salt, "hex"), 32, { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  const d = createDecipheriv("aes-256-gcm", key, Buffer.from(e.iv, "hex"));
  d.setAuthTag(Buffer.from(e.tag, "hex"));
  try {
    return `0x${Buffer.concat([d.update(Buffer.from(e.ct, "hex")), d.final()]).toString("hex")}`;
  } catch {
    throw new Error("keystore/agents.json could not be decrypted: wrong KEYSTORE_PASSWORD?");
  }
}

const readJson = <T>(p: string, fallback: T): T => (existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as T) : fallback);

/** Get (or create and persist) the wallet for an agent label. Never logs the key. */
export function agentAccount(label: string, password: string): { account: PrivateKeyAccount; created: boolean } {
  const all = readJson<Record<string, Encrypted>>(AGENTS, {});
  const existing = all[label];
  if (existing) {
    const account = privateKeyToAccount(decrypt(existing, password));
    if (account.address !== existing.address) throw new Error(`keystore entry for ${label} is corrupt`);
    return { account, created: false };
  }
  const pk = generatePrivateKey();
  const account = privateKeyToAccount(pk);
  all[label] = encrypt(pk, password, account.address);
  writeAtomic(AGENTS, JSON.stringify(all, null, 2));
  return { account, created: true };
}

/** Public addresses only (no password needed). */
export function agentAddress(label: string): Address | null {
  return readJson<Record<string, Encrypted>>(AGENTS, {})[label]?.address ?? null;
}

export type AgentState = { resolver?: Address; agentId?: string };
export type State = {
  chainId?: number;
  root?: { name: string; resolver?: Address; registry?: Address; pendingCommit?: { secret: Hex; commitment: Hex; duration: string } };
  agents?: Record<string, AgentState>;
};

export const loadState = (): State => readJson<State>(STATE, {});
export function saveState(s: State) {
  writeAtomic(STATE, JSON.stringify(s, null, 2));
}
export function updateState(f: (s: State) => void) {
  const s = loadState();
  f(s);
  saveState(s);
  return s;
}
