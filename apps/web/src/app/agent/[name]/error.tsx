"use client";
export default function AgentError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mt-6 rounded-2xl border border-rose-400/30 bg-rose-400/[0.07] p-5">
      <p className="font-semibold">Could not read from the chain</p>
      <p className="mt-1 text-sm text-zinc-300">{error.message || "RPC error"}. Nothing is cached, so trying again re-reads the chain.</p>
      <button onClick={reset} className="mt-3 rounded-lg bg-white/10 px-3 py-1.5 text-sm hover:bg-white/20">
        Try again
      </button>
    </div>
  );
}
