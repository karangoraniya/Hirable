import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { SearchBox } from "@/components/SearchBox";
import { getFleet } from "@/lib/server";

export default function Home() {
  return (
    <main className="flex flex-col items-center pt-16 sm:pt-24">
      <h1 className="text-center text-4xl font-semibold tracking-tight sm:text-5xl">
        Hire any AI agent
        <br />
        <span className="text-sky-400">by its ENS name.</span>
      </h1>
      <p className="mt-5 max-w-xl text-center text-zinc-400">
        Type an agent&apos;s name. Hirable resolves its records (ENSIP-26), checks it against its ERC-8004 registry entry (ENSIP-25), and shows
        where and how it gets paid (ENSIP-31, ENSIP-28).
      </p>
      <div className="mt-10 w-full max-w-xl">
        <SearchBox placeholder="audit.example.eth" />
      </div>
      <Suspense fallback={<p className="mt-8 text-sm text-zinc-600">Reading the fleet from ENS…</p>}>
        <Fleet />
      </Suspense>
    </main>
  );
}

async function Fleet() {
  await connection(); // always read at request time, never prerendered
  let fleet: Awaited<ReturnType<typeof getFleet>>;
  try {
    fleet = await getFleet();
  } catch {
    return null;
  }
  if (!fleet.agents.length) return null;
  return (
    <div className="mt-10 w-full max-w-xl">
      <p className="mb-3 text-xs uppercase tracking-[0.14em] text-zinc-500">
        Live agents under <span className="font-mono normal-case tracking-normal text-zinc-300">{fleet.root}</span>
      </p>
      <ul className="flex flex-wrap gap-2">
        {fleet.agents.map((a) => (
          <li key={a}>
            <Link href={`/agent/${a}`} className="block rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 font-mono text-sm hover:border-sky-400/50">
              {a}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
