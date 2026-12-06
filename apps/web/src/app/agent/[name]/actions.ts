"use server";

import { getAgent, getCtx } from "@/lib/server";
import { isAddressEqual, type Address } from "viem";

export type HireResult =
  | { ok: false; error: string; endpoint?: string }
  | {
      ok: true;
      endpoint: string;
      tool: string;
      output: string;
      isError: boolean;
      quote: { amount: string; asset: string; chainId: number; token: Address | null; payTo: Address; payeeVerified: boolean } | null;
      ms: number;
    };

async function rpc(endpoint: string, id: number, method: string, params?: unknown) {
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) }),
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`${method}: HTTP ${res.status}`);
  const body = (await res.json()) as { result?: any; error?: { message: string } };
  if (body.error) throw new Error(`${method}: ${body.error.message}`);
  return body.result;
}

/**
 * Hire an agent by name: everything comes from ENS at call time.
 * 1. resolve agent-endpoint[mcp] and agent-context (ENSIP-26)
 * 2. build the payment quote: price from agent-context, asset + chain from
 *    ENSIP-31, payee = addr(chain) and it must be an ENSIP-28 owned account
 * 3. call the agent over MCP: initialize → tools/list → tools/call
 */
export async function hireAgent(_prev: HireResult | null, form: FormData): Promise<HireResult> {
  const name = String(form.get("name") ?? "");
  const input = String(form.get("input") ?? "").trim();
  const to = String(form.get("to") ?? "es");
  if (!input) return { ok: false, error: "Enter something for the agent to work on." };
  const started = Date.now();
  try {
    const { r } = getCtx();
    const p = await getAgent(name);
    if (p.status !== "agent") return { ok: false, error: `${name} has no agent records` };
    const endpoint = p.endpoints.mcp;
    if (!endpoint) return { ok: false, error: `${name} has no agent-endpoint[mcp] record` };

    // Payment quote, all from ENS
    let quote: Extract<HireResult, { ok: true }>["quote"] = null;
    const prefs = await r.getPaymentPrefs(name);
    const first = prefs.status === "ok" ? prefs.entries.find((e) => e.chainId !== null) : undefined;
    const price = p.context?.format === "json" ? p.context.data.price : undefined;
    if (first && first.chainId !== null && price) {
      const payTo = await r.getPayee(name, first.chainId);
      if (payTo) {
        const owned = await r.getOwnedAccounts(name);
        const payeeVerified = owned.accounts.some((a) => a.verified && Number(a.chainId) === first.chainId && isAddressEqual(a.address, payTo));
        quote = { amount: price.amount, asset: price.asset, chainId: first.chainId, token: first.address ?? null, payTo, payeeVerified };
      }
    }

    // Call the agent over MCP
    await rpc(endpoint, 1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "hirable-web", version: "0.1.0" } });
    const { tools } = (await rpc(endpoint, 2, "tools/list")) as { tools: { name: string; inputSchema?: { required?: string[] } }[] };
    const tool = tools[0];
    if (!tool) return { ok: false, error: "agent exposes no tools", endpoint };
    const key = tool.inputSchema?.required?.[0] ?? "text";
    const result = (await rpc(endpoint, 3, "tools/call", { name: tool.name, arguments: { [key]: input, to } })) as {
      content: { type: string; text?: string }[];
      isError?: boolean;
    };
    const output = result.content.map((c) => c.text ?? "").join("\n");
    return { ok: true, endpoint, tool: tool.name, output, isError: !!result.isError, quote, ms: Date.now() - started };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}
