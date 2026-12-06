"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

export function SearchBox({ initial = "", placeholder, size = "lg" }: { initial?: string; placeholder: string; size?: "lg" | "sm" }) {
  const router = useRouter();
  const [value, setValue] = useState(initial);
  const [pending, start] = useTransition();
  const big = size === "lg";
  return (
    <form
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        const name = value.trim().toLowerCase();
        if (name) start(() => router.push(`/agent/${encodeURIComponent(name)}`));
      }}
      className={`flex w-full items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.04] focus-within:border-sky-400/50 ${big ? "p-2" : "p-1.5"}`}
    >
      <input
        aria-label="Agent ENS name"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder={placeholder}
        spellCheck={false}
        autoCapitalize="none"
        className={`min-w-0 flex-1 bg-transparent px-3 font-mono outline-none placeholder:text-zinc-600 ${big ? "py-3 text-lg" : "py-1.5 text-sm"}`}
      />
      <button
        type="submit"
        disabled={pending}
        className={`rounded-xl bg-sky-400 font-semibold text-black transition hover:bg-sky-300 disabled:opacity-60 ${big ? "px-5 py-3" : "px-3.5 py-1.5 text-sm"}`}
      >
        {pending ? "Resolving…" : "Resolve"}
      </button>
    </form>
  );
}
