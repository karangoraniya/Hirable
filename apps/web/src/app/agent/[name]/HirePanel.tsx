"use client";

import { useActionState } from "react";
import { hireAgent, type HireResult } from "./actions";

const EXAMPLES: Record<string, string> = {
  audit: `pragma solidity ^0.8.0;
contract Vault {
  address owner = msg.sender;
  function withdraw() public {
    require(tx.origin == owner);
    (bool ok,) = msg.sender.call{value: address(this).balance}("");
  }
}`,
  translate: "Hello world, hire any AI agent by its name. Thanks!",
  summarize:
    "ENS names make AI agents easy to find. Each agent publishes its endpoint and price as records. Hirable verifies the agent against the ERC-8004 registry in both directions. Payment preferences come from ENSIP-31. The payee must be an owned account with a signed consent. Nothing is hard-coded, so the name alone is enough to hire an agent.",
};

export function HirePanel({ name, label, explorer }: { name: string; label: string; explorer: string }) {
  const [state, action, pending] = useActionState<HireResult | null, FormData>(hireAgent, null);
  return (
    <section className="rounded-2xl border border-sky-400/30 bg-sky-400/[0.04] p-5 sm:p-6">
      <header className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold uppercase tracking-[0.14em] text-zinc-300">Hire this agent</h2>
        <span className="text-xs text-zinc-500">endpoint, price and payee read from ENS</span>
      </header>
      <form action={action} className="space-y-3">
        <input type="hidden" name="name" value={name} />
        <textarea
          name="input"
          defaultValue={EXAMPLES[label] ?? ""}
          rows={label === "audit" ? 8 : 4}
          className="w-full rounded-xl border border-white/10 bg-black/40 p-3 font-mono text-sm text-zinc-200 outline-none focus:border-sky-400/60"
        />
        <div className="flex items-center gap-3">
          {label === "translate" && (
            <select name="to" className="rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-sm">
              <option value="es">Spanish</option>
              <option value="fr">French</option>
            </select>
          )}
          <button
            disabled={pending}
            className="rounded-lg bg-sky-400 px-5 py-2 text-sm font-semibold text-black transition hover:bg-sky-300 disabled:opacity-50"
          >
            {pending ? "Hiring…" : `Hire ${name}`}
          </button>
        </div>
      </form>

      {state && !state.ok && <p className="mt-4 rounded-lg bg-red-500/10 p-3 text-sm text-red-300">✗ {state.error}</p>}
      {state?.ok && (
        <div className="mt-5 space-y-4 text-sm">
          {state.quote && (
            <div className="rounded-xl border border-white/10 p-4">
              <div className="mb-2 text-xs uppercase tracking-[0.14em] text-zinc-500">Payment quote (x402, from ENS)</div>
              <div className="text-zinc-200">
                {state.quote.amount} {state.quote.asset} on chain {state.quote.chainId} →{" "}
                <span className="font-mono">{state.quote.payTo}</span>
              </div>
              <div className={state.quote.payeeVerified ? "mt-1 text-emerald-300" : "mt-1 text-amber-300"}>
                {state.quote.payeeVerified ? "✓ payee is an ENSIP-28 owned account with signed consent" : "! payee is not a verified owned account"}
              </div>
            </div>
          )}
          <div className="rounded-xl border border-emerald-400/30 bg-emerald-400/[0.04] p-4">
            <div className="mb-2 flex justify-between text-xs uppercase tracking-[0.14em] text-zinc-500">
              <span>
                Result · MCP tools/call <span className="font-mono normal-case">{state.tool}</span>
              </span>
              <span>{state.ms} ms</span>
            </div>
            <pre className={`whitespace-pre-wrap font-mono text-[13px] ${state.isError ? "text-red-300" : "text-zinc-100"}`}>{state.output}</pre>
            <div className="mt-2 truncate text-xs text-zinc-500">via {state.endpoint}</div>
          </div>
        </div>
      )}
      <p className="sr-only">{explorer}</p>
    </section>
  );
}
