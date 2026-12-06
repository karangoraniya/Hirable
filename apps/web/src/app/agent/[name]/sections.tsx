import { toCoinType } from "viem/ens";
import { Card, ExtLink, Mono, Pill, Row, short } from "@/components/ui";
import type { ReactNode } from "react";
import { chainInfo } from "@/lib/chains";
import {
  getCtx,
  getOwnedAccounts,
  getPayee,
  getPaymentPrefs,
  getRawAddr,
  getRawData,
  verifyNameSide,
  verifyRegistrySide,
} from "@/lib/server";
import {
  ACCOUNTS_CHAINS_KEY,
  PAYMENT_PREFERENCE_KEY,
  accountsKey,
  decodeInteropAddress,
  isAddressEqualSafe,
  type AgentProfile,
  type Hex,
} from "@/lib/resolve";

// ── Verification (ENSIP-25 + ERC-8004) ───────────────────────────────────────
async function VerificationInner({ name, claims }: { name: string; claims: { registry: Hex; agentId: string }[] }) {
  if (!claims.length) {
    return (
      <Card title="ERC-8004 verification" aside={<Pill tone="amber">no claim</Pill>}>
        <p className="text-sm text-zinc-400">
          This agent&apos;s <Mono>agent-context</Mono> does not reference a registry entry, so there is nothing to verify. ENSIP-25 keys cannot be
          enumerated onchain; a reader has to know which <Mono>(registry, agentId)</Mono> to check.
        </p>
      </Card>
    );
  }
  const results = await Promise.all(
    claims.map(async (c) => ({ c, nameSide: await verifyNameSide(name, c.registry, c.agentId), registrySide: await verifyRegistrySide(name, c.registry, c.agentId) })),
  );
  const { cfg } = getCtx();
  return (
    <Card title="ERC-8004 verification">
      <div className="space-y-4">
        {results.map(({ c, nameSide, registrySide }) => {
          const reg = decodeInteropAddress(c.registry);
          const chain = chainInfo(reg.chainId);
          const explorer = reg.chainId === cfg.chainId ? cfg.explorerUrl : chain.explorer;
          const ok = nameSide.verified && registrySide.verified;
          return (
            <div key={nameSide.key} className={`rounded-xl border p-4 ${ok ? "border-emerald-400/30 bg-emerald-400/[0.05]" : "border-rose-400/30 bg-rose-400/[0.05]"}`}>
              <div className="flex flex-wrap items-center gap-3">
                {ok ? <Pill tone="green">✓ Verified on ERC-8004</Pill> : <Pill tone="red">✗ Verification failed</Pill>}
                <span className="text-sm text-zinc-300">
                  agent{" "}
                  <ExtLink href={explorer && reg.address ? `${explorer}/nft/${reg.address}/${c.agentId}` : null}>
                    <span className="font-mono">#{c.agentId}</span>
                  </ExtLink>{" "}
                  in registry{" "}
                  <ExtLink href={explorer && reg.address ? `${explorer}/address/${reg.address}` : null}>
                    <Mono>{reg.address ? short(reg.address) : c.registry}</Mono>
                  </ExtLink>{" "}
                  on {chain.name}
                </span>
              </div>
              <dl className="mt-3">
                <Row label="ENS → registry">
                  {nameSide.verified ? <span className="text-sm text-emerald-300">record set (value “{nameSide.value}”)</span> : <span className="text-sm text-rose-300">{nameSide.reason}</span>}
                  <Mono className="mt-1 block text-zinc-500">{nameSide.key}</Mono>
                </Row>
                <Row label="registry → ENS">
                  {registrySide.verified ? (
                    <span className="text-sm text-emerald-300">registration file lists {name}</span>
                  ) : (
                    <span className="text-sm text-rose-300">{registrySide.reason}</span>
                  )}
                  {registrySide.owner && <Mono className="mt-1 block text-zinc-500">owner {registrySide.owner}</Mono>}
                </Row>
              </dl>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

// ── Payments (ENSIP-31 + ENSIP-9 payee + ENSIP-28 consent) ───────────────────
async function PaymentsInner({ name }: { name: string }) {
  const [prefs, owned] = await Promise.all([getPaymentPrefs(name), getOwnedAccounts(name)]);
  if (prefs.status !== "ok") {
    return (
      <Card title="Payments" aside={<Pill tone="amber">{prefs.status === "invalid" ? "invalid record" : "no preference"}</Pill>}>
        <p className="text-sm text-zinc-400">
          {prefs.status === "invalid" ? (
            <>
              <Mono>payment-preference</Mono> is malformed and ignored as a whole (ENSIP-31): {prefs.reason}
            </>
          ) : (
            <>
              No <Mono>payment-preference</Mono> record. Under ENSIP-31 that means no stated preference, not refusal.
            </>
          )}
        </p>
      </Card>
    );
  }
  const evm = prefs.entries.filter((e) => e.chainId !== null);
  const chains = [...new Set(evm.map((e) => e.chainId!))];
  const payees = new Map(await Promise.all(chains.map(async (c) => [c, await getPayee(name, c)] as const)));
  return (
    <Card title="Payments">
      <ol className="space-y-3">
        {prefs.entries.map((e, i) => {
          const chain = chainInfo(e.chainId);
          const payee = e.chainId !== null ? payees.get(e.chainId) ?? null : null;
          const consent = payee ? owned.accounts.find((a) => a.chainId === BigInt(e.chainId!) && isAddressEqualSafe(a.address, payee)) : undefined;
          return (
            <li key={e.hex + i} className="rounded-xl border border-white/10 p-4">
              <div className="flex flex-wrap items-center gap-2">
                {i === 0 && <Pill tone="sky">preferred</Pill>}
                <span className="font-medium">{e.kind === "native" ? "Native asset" : e.kind === "token" ? "Token" : "Non-EVM asset"}</span>
                <span className="text-sm text-zinc-400">on {chain.name}</span>
              </div>
              <dl className="mt-2">
                {e.address && (
                  <Row label="asset">
                    <ExtLink href={chain.explorer ? `${chain.explorer}/token/${e.address}` : null}>
                      <Mono>{e.address}</Mono>
                    </ExtLink>
                  </Row>
                )}
                <Row label="payee (addr)">
                  {payee ? (
                    <ExtLink href={chain.explorer ? `${chain.explorer}/address/${payee}` : null}>
                      <Mono>{payee}</Mono>
                    </ExtLink>
                  ) : (
                    <span className="text-sm text-rose-300">no address record for this chain</span>
                  )}
                </Row>
                {payee && (
                  <Row label="owner consent">
                    {consent?.verified ? (
                      <span className="text-sm text-emerald-300">
                        ✓ ENSIP-28 owned account, signed consent ({consent.method}) valid until {new Date(Number(consent.expiresAt) * 1000).toISOString().slice(0, 10)}
                      </span>
                    ) : (
                      <span className="text-sm text-rose-300">✗ {consent && !consent.verified ? consent.reason : "payee is not listed as an owned account"}</span>
                    )}
                  </Row>
                )}
              </dl>
            </li>
          );
        })}
      </ol>
      {owned.errors.length > 0 && <p className="mt-3 text-xs text-amber-300">{owned.errors.join("; ")}</p>}
    </Card>
  );
}

// ── Raw records ──────────────────────────────────────────────────────────────
async function RawRecordsInner({ profile }: { profile: AgentProfile }) {
  if (profile.status === "not-found") return null;
  const name = profile.name;
  const [prefs, owned] = await Promise.all([getPaymentPrefs(name), getOwnedAccounts(name)]);
  const dataKeys = [PAYMENT_PREFERENCE_KEY, ACCOUNTS_CHAINS_KEY, ...owned.chains.map((c) => accountsKey(c)), ...owned.accounts.map((a) => a.proofKey)];
  const data = await Promise.all(dataKeys.map(async (k) => ({ key: k, kind: "data" as const, value: await getRawData(name, k) })));
  const payChains = prefs.status === "ok" ? [...new Set(prefs.entries.map((e) => e.chainId).filter((c): c is number => c !== null))] : [];
  const addrs = await Promise.all(
    payChains.map(async (c) => ({ key: `addr(${toCoinType(c)}) · ${chainInfo(c).name}`, kind: "addr" as const, value: await getRawAddr(name, toCoinType(c)) })),
  );
  const rows = [...profile.records, ...data.filter((d) => d.value !== "0x"), ...addrs.filter((a) => a.value !== "0x")];
  return (
    <Card title="Raw records" aside={<span className="text-xs text-zinc-500">{rows.length} set</span>}>
      {rows.length === 0 && <p className="text-sm text-zinc-400">None of the agent, payment or owned-account records are set on this name.</p>}
      <div className={`overflow-hidden rounded-xl border border-white/5 ${rows.length === 0 ? "hidden" : ""}`}>
        <table className="w-full table-fixed text-left text-sm">
          <tbody>
            {rows.map((r) => (
              <tr key={r.kind + r.key} className="border-t border-white/5 align-top first:border-t-0">
                <td className="w-16 px-3 py-2 text-xs text-zinc-500">{r.kind}</td>
                <td className="w-[40%] px-3 py-2">
                  <Mono className="text-sky-200">{r.key}</Mono>
                </td>
                <td className="px-3 py-2">
                  {r.value.length > 180 ? (
                    <details>
                      <summary className="cursor-pointer">
                        <Mono>{r.value.slice(0, 120)}…</Mono>
                      </summary>
                      <Mono>{r.value}</Mono>
                    </details>
                  ) : (
                    <Mono>{r.value}</Mono>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-zinc-500">
        Text records via <Mono>text()</Mono>, ENSIP-24 data via <Mono>data()</Mono>, addresses via <Mono>addr(coinType)</Mono>, all through the Universal
        Resolver.
      </p>
    </Card>
  );
}

export async function Verification(props: { name: string; claims: { registry: Hex; agentId: string }[] }) {
  try {
    return await VerificationInner(props);
  } catch (err) {
    return <SectionError title="ERC-8004 verification" error={err} />;
  }
}

export async function Payments(props: { name: string }) {
  try {
    return await PaymentsInner(props);
  } catch (err) {
    return <SectionError title="Payments" error={err} />;
  }
}

export async function RawRecords(props: { profile: AgentProfile }) {
  try {
    return await RawRecordsInner(props);
  } catch (err) {
    return <SectionError title="Raw records" error={err} />;
  }
}

function SectionError({ title, error }: { title: string; error: unknown }): ReactNode {
  return (
    <Card title={title} aside={<Pill tone="red">read failed</Pill>}>
      <p className="text-sm text-rose-300">{error instanceof Error ? error.message.split("\n")[0] : String(error)}</p>
      <p className="mt-1 text-xs text-zinc-500">Reload to re-read the chain. Nothing is cached.</p>
    </Card>
  );
}
