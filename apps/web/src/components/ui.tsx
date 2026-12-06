import type { ReactNode } from "react";

export function Card({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 sm:p-6">
      <header className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-xs font-semibold uppercase tracking-[0.14em] text-zinc-400">{title}</h2>
        {aside}
      </header>
      {children}
    </section>
  );
}

type Tone = "green" | "red" | "amber" | "zinc" | "sky";
const tones: Record<Tone, string> = {
  green: "border-emerald-400/30 bg-emerald-400/10 text-emerald-300",
  red: "border-rose-400/30 bg-rose-400/10 text-rose-300",
  amber: "border-amber-400/30 bg-amber-400/10 text-amber-200",
  zinc: "border-white/10 bg-white/5 text-zinc-300",
  sky: "border-sky-400/30 bg-sky-400/10 text-sky-300",
};
export function Pill({ tone = "zinc", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${tones[tone]}`}>{children}</span>;
}

export function Mono({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <code className={`font-mono text-[0.8rem] break-all text-zinc-300 ${className}`}>{children}</code>;
}

export function ExtLink({ href, children }: { href: string | null; children: ReactNode }) {
  if (!href) return <>{children}</>;
  return (
    <a href={href} target="_blank" rel="noreferrer" className="underline decoration-white/20 underline-offset-4 hover:decoration-sky-400 hover:text-sky-300">
      {children}
    </a>
  );
}

export const short = (a: string, n = 6) => (a.length > 2 * n + 2 ? `${a.slice(0, n + 2)}…${a.slice(-n)}` : a);

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[8.5rem_1fr] gap-3 border-t border-white/5 py-2.5 first:border-t-0 text-sm">
      <dt className="text-zinc-500">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

export function Skeleton({ lines = 3, title }: { lines?: number; title: string }) {
  return (
    <Card title={title} aside={<span className="text-xs text-zinc-500">resolving…</span>}>
      <div className="space-y-2.5 animate-pulse">
        {Array.from({ length: lines }, (_, i) => (
          <div key={i} className="h-4 rounded bg-white/5" style={{ width: `${90 - i * 13}%` }} />
        ))}
      </div>
    </Card>
  );
}

export function Notice({ tone, title, children }: { tone: "red" | "amber"; title: string; children: ReactNode }) {
  const c = tone === "red" ? "border-rose-400/30 bg-rose-400/[0.07]" : "border-amber-400/30 bg-amber-400/[0.07]";
  return (
    <div className={`rounded-2xl border p-5 ${c}`}>
      <p className="font-semibold">{title}</p>
      <div className="mt-1 text-sm text-zinc-300">{children}</div>
    </div>
  );
}
