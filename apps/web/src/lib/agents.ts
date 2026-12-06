/**
 * The agents' own software (Phase 3, minimal). Each agent is served as an MCP
 * server at /api/agents/<label>/mcp; its ENS record agent-endpoint[mcp] points
 * there. The work is deterministic and runs locally (no LLM key needed).
 */

export type AgentTool = {
  name: string;
  description: string;
  inputSchema: { type: "object"; properties: Record<string, { type: string; description: string }>; required: string[] };
  run: (args: Record<string, unknown>) => string;
};

const text = (args: Record<string, unknown>, key: string) => {
  const v = args[key];
  if (typeof v !== "string" || !v.trim()) throw new Error(`"${key}" must be a non-empty string`);
  return v.slice(0, 20_000);
};

// ── audit: pattern-based Solidity review, findings ranked by severity ──────────
const AUDIT_RULES: { sev: "HIGH" | "MEDIUM" | "LOW"; re: RegExp; msg: string }[] = [
  { sev: "HIGH", re: /tx\.origin/, msg: "tx.origin used for auth: phishable, use msg.sender" },
  { sev: "HIGH", re: /\.delegatecall\s*\(/, msg: "delegatecall: callee runs with this contract's storage" },
  { sev: "HIGH", re: /selfdestruct\s*\(/, msg: "selfdestruct: contract can be destroyed" },
  { sev: "HIGH", re: /\.call\{?[^;]*value/, msg: "low-level call sending ETH: check reentrancy and return value" },
  { sev: "MEDIUM", re: /block\.timestamp/, msg: "block.timestamp: miner-influenced, avoid for randomness" },
  { sev: "MEDIUM", re: /\.send\s*\(|\.transfer\s*\(/, msg: "send/transfer: 2300 gas stipend can break receivers" },
  { sev: "MEDIUM", re: /unchecked\s*\{/, msg: "unchecked block: overflow checks disabled" },
  { sev: "LOW", re: /pragma solidity\s*\^/, msg: "floating pragma: pin the compiler version" },
  { sev: "LOW", re: /\bpublic\b[^;{]*\bfunction|function[^{]*\bpublic\b/, msg: "public function: use external if not called internally" },
];
function audit(args: Record<string, unknown>) {
  const code = text(args, "code");
  const lines = code.split("\n");
  const findings: string[] = [];
  for (const rule of AUDIT_RULES) {
    lines.forEach((l, i) => {
      if (rule.re.test(l)) findings.push(`[${rule.sev}] line ${i + 1}: ${rule.msg}`);
    });
  }
  const order = { HIGH: 0, MEDIUM: 1, LOW: 2 } as const;
  findings.sort((a, b) => order[a.slice(1, a.indexOf("]")) as keyof typeof order] - order[b.slice(1, b.indexOf("]")) as keyof typeof order]);
  return findings.length ? `${findings.length} finding(s):\n${findings.join("\n")}` : "No known risky patterns found.";
}

// ── summarize: extractive, scores sentences by word frequency ──────────────────
const STOP = new Set("the a an and or of to in on for is are was were be by with as at it this that from has have not but its into than then so".split(" "));
function summarize(args: Record<string, unknown>) {
  const input = text(args, "text");
  const sentences = input.replace(/\s+/g, " ").match(/[^.!?]+[.!?]?/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
  if (sentences.length <= 2) return sentences.join(" ");
  const freq = new Map<string, number>();
  for (const w of input.toLowerCase().match(/[a-z0-9']+/g) ?? []) if (!STOP.has(w)) freq.set(w, (freq.get(w) ?? 0) + 1);
  const score = (s: string) => (s.toLowerCase().match(/[a-z0-9']+/g) ?? []).reduce((n, w) => n + (freq.get(w) ?? 0), 0) / Math.max(4, s.split(" ").length);
  const keep = new Set(sentences.map((s, i) => [i, score(s)] as const).sort((a, b) => b[1] - a[1]).slice(0, Math.min(3, Math.ceil(sentences.length / 3))).map(([i]) => i));
  return sentences.filter((_, i) => keep.has(i)).map((s) => `• ${s}`).join("\n");
}

// ── translate: small built-in English → Spanish / French word list ─────────────
const DICT: Record<string, Record<string, string>> = {
  es: { hello: "hola", world: "mundo", agent: "agente", hire: "contratar", pay: "pagar", name: "nombre", the: "el", is: "es", my: "mi", good: "bueno", thanks: "gracias", thank: "gracias", you: "tú", and: "y", ai: "IA", any: "cualquier", by: "por", its: "su", money: "dinero", work: "trabajo", fast: "rápido", trust: "confianza", find: "encontrar" },
  fr: { hello: "bonjour", world: "monde", agent: "agent", hire: "embaucher", pay: "payer", name: "nom", the: "le", is: "est", my: "mon", good: "bon", thanks: "merci", thank: "merci", you: "vous", and: "et", ai: "IA", any: "n'importe quel", by: "par", its: "son", money: "argent", work: "travail", fast: "rapide", trust: "confiance", find: "trouver" },
};
function translate(args: Record<string, unknown>) {
  const input = text(args, "text");
  const to = typeof args.to === "string" && args.to in DICT ? args.to : "es";
  const dict = DICT[to]!;
  return input.replace(/[A-Za-z']+/g, (w) => {
    const t = dict[w.toLowerCase()];
    if (!t) return w;
    return w[0] === w[0]!.toUpperCase() ? t[0]!.toUpperCase() + t.slice(1) : t;
  }) + `\n(→ ${to}, built-in word list)`;
}

export const AGENT_TOOLS: Record<string, AgentTool> = {
  audit: {
    name: "audit",
    description: "Reviews Solidity code and returns findings ranked by severity.",
    inputSchema: { type: "object", properties: { code: { type: "string", description: "Solidity source" } }, required: ["code"] },
    run: audit,
  },
  summarize: {
    name: "summarize",
    description: "Summarizes text into its key sentences.",
    inputSchema: { type: "object", properties: { text: { type: "string", description: "Text to summarize" } }, required: ["text"] },
    run: summarize,
  },
  translate: {
    name: "translate",
    description: "Translates English text to Spanish (es) or French (fr).",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string", description: "English text" }, to: { type: "string", description: "es or fr" } },
      required: ["text"],
    },
    run: translate,
  },
};

/** The argument name each tool reads its main input from. */
export const MAIN_ARG: Record<string, string> = { audit: "code", summarize: "text", translate: "text" };
