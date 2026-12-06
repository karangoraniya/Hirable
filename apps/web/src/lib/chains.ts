import * as all from "viem/chains";
import type { Chain } from "viem";

const byId = new Map<number, Chain>();
for (const c of Object.values(all) as Chain[]) if (c && typeof c === "object" && "id" in c && !byId.has(c.id)) byId.set(c.id, c);

/** Chain metadata from viem's registry, so explorer URLs and names are not hard-coded here. */
export function chainInfo(id: number | null | undefined) {
  const c = id == null ? undefined : byId.get(id);
  return { id, name: c?.name ?? (id == null ? "non-EVM" : `chain ${id}`), explorer: c?.blockExplorers?.default.url ?? null, testnet: !!c?.testnet };
}
