/**
 * ENSIP-26 `agent-context` is free-form. Hirable writes a JSON document (shape
 * below) but must render whatever it finds, so parsing is lenient: JSON
 * objects are validated field by field, and anything else is kept as text.
 */
import type { Hex } from "viem";

export type HirableContext = {
  v?: number;
  name?: string;
  description?: string;
  capabilities?: string[];
  price?: { amount: string; asset: string; per?: string };
  status?: string;
  /** ENSIP-25 claims this agent makes (ENSIP-26 allows the context to reference them). */
  registrations?: { registry: Hex; agentId: string }[];
};

export type AgentContext =
  | { format: "json"; raw: string; data: HirableContext; warnings: string[] }
  | { format: "text"; raw: string };

const str = (v: unknown): v is string => typeof v === "string";

export function parseAgentContext(raw: string): AgentContext {
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    return { format: "text", raw };
  }
  if (typeof obj !== "object" || obj === null || Array.isArray(obj)) return { format: "text", raw };
  const o = obj as Record<string, unknown>;
  const warnings: string[] = [];
  const data: HirableContext = {};
  if (typeof o.v === "number") data.v = o.v;
  if (str(o.name)) data.name = o.name;
  if (str(o.description)) data.description = o.description;
  if (Array.isArray(o.capabilities)) {
    data.capabilities = o.capabilities.filter(str);
    if (data.capabilities.length !== o.capabilities.length) warnings.push("non-string capabilities ignored");
  }
  if (o.price && typeof o.price === "object") {
    const p = o.price as Record<string, unknown>;
    if (str(p.amount) && str(p.asset)) data.price = { amount: p.amount, asset: p.asset, ...(str(p.per) ? { per: p.per } : {}) };
    else warnings.push("price must have string amount and asset");
  }
  if (str(o.status)) data.status = o.status;
  if (Array.isArray(o.registrations)) {
    data.registrations = [];
    for (const r of o.registrations) {
      const x = r as Record<string, unknown> | null;
      if (x && str(x.registry) && /^0x[0-9a-fA-F]+$/.test(x.registry) && (str(x.agentId) || typeof x.agentId === "number")) {
        data.registrations.push({ registry: x.registry as Hex, agentId: String(x.agentId) });
      } else warnings.push("malformed registrations entry ignored");
    }
  }
  return { format: "json", raw, data, warnings };
}
