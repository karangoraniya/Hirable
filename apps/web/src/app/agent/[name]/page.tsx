import { Suspense } from "react";
import { connection } from "next/server";
import { SearchBox } from "@/components/SearchBox";
import { ExtLink, Mono, Notice, Pill, Row, Skeleton, short } from "@/components/ui";
import { getAgent, getCtx } from "@/lib/server";
import { EnsReadError, type AgentProfile } from "@/lib/resolve";
import { Payments, RawRecords, Verification } from "./sections";
import { HirePanel } from "./HirePanel";

export default function AgentPage({ params }: PageProps<"/agent/[name]">) {
  return (
    <main className="space-y-5 pt-4">
      <SearchBox size="sm" placeholder="Resolve another agent…" />
      <Suspense fallback={<Skeleton title="Agent" lines={4} />}>
        <Agent params={params} />
      </Suspense>
    </main>
  );
}

async function Agent({ params }: { params: PageProps<"/agent/[name]">["params"] }) {
  await connection();
  const raw = decodeURIComponent((await params).name);
  let p: AgentProfile;
  try {
    p = await getAgent(raw);
  } catch (err) {
    if (err instanceof EnsReadError && err.failure.kind === "invalid-name") {
      return <Notice tone="red" title="Not a valid ENS name">{err.message}</Notice>;
    }
    throw err;
  }
  const { cfg } = getCtx();

  if (p.status === "not-found") {
    return (
      <Notice tone="red" title={`${p.name} was not found`}>
        No resolver is set for this name on chain {cfg.chainId}: it is not registered, or it has no records. Names are resolved through the ENS
        Universal Resolver <Mono>{short(cfg.ens.universalResolver)}</Mono>.
      </Notice>
    );
  }

  const ctx = p.context;
  const data = ctx?.format === "json" ? ctx.data : null;
  const claims = data?.registrations ?? [];
  const explorer = cfg.explorerUrl;

  return (
    <>
      {p.status === "not-agent" && (
        <Notice tone="amber" title="No agent records">
          {p.name} resolves, but it has no <Mono>agent-context</Mono> or <Mono>agent-endpoint[…]</Mono> records (ENSIP-26). The records it does have
          are listed below.
        </Notice>
      )}

      {p.status === "agent" && (
        <section className="rounded-2xl border border-white/10 bg-gradient-to-b from-white/[0.06] to-white/[0.02] p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="font-mono text-2xl font-semibold break-all">{p.name}</h1>
              {data?.description && <p className="mt-2 max-w-2xl text-zinc-300">{data.description}</p>}
              {ctx?.format === "text" && <pre className="mt-3 max-h-60 overflow-auto whitespace-pre-wrap text-sm text-zinc-300">{ctx.raw}</pre>}
            </div>
            <div className="flex flex-col items-end gap-2">
              {data?.status && <Pill tone={data.status === "active" ? "green" : "amber"}>{data.status}</Pill>}
              {data?.price && (
                <span className="text-sm text-zinc-300">
                  <span className="text-xl font-semibold text-white">{data.price.amount}</span> {data.price.asset}
                  {data.price.per ? ` / ${data.price.per}` : ""}
                </span>
              )}
            </div>
          </div>
          {!!data?.capabilities?.length && (
            <div className="mt-4 flex flex-wrap gap-2">
              {data.capabilities.map((c) => (
                <Pill key={c} tone="sky">{c}</Pill>
              ))}
            </div>
          )}
          <dl className="mt-5">
            {Object.entries(p.endpoints).map(([proto, url]) => (
              <Row key={proto} label={`endpoint · ${proto}`}>
                <Mono>{url}</Mono>
              </Row>
            ))}
            {(p.parent || p.generation !== null) && (
              <Row label="lineage">
                <span className="text-sm">
                  generation {p.generation ?? "?"} · parent <Mono>{p.parent ?? "—"}</Mono>
                </span>
              </Row>
            )}
            <Row label="resolver">
              <ExtLink href={`${explorer}/address/${p.resolver}`}>
                <Mono>{p.resolver}</Mono>
              </ExtLink>
            </Row>
          </dl>
          {ctx?.format === "json" && ctx.warnings.length > 0 && <p className="mt-3 text-xs text-amber-300">agent-context: {ctx.warnings.join("; ")}</p>}
        </section>
      )}

      {p.status === "agent" && p.endpoints.mcp && (
        <HirePanel name={p.name} label={p.name.split(".")[0]!} explorer={explorer} />
      )}
      {p.status === "agent" && (
        <Suspense fallback={<Skeleton title="ERC-8004 verification" />}>
          <Verification name={p.name} claims={claims} />
        </Suspense>
      )}
      {p.status === "agent" && (
        <Suspense fallback={<Skeleton title="Payments" lines={4} />}>
          <Payments name={p.name} />
        </Suspense>
      )}
      <Suspense fallback={<Skeleton title="Raw records" lines={6} />}>
        <RawRecords profile={p} />
      </Suspense>
    </>
  );
}

