/**
 * MCP server for one agent (Streamable HTTP transport, JSON responses).
 * Supports initialize, tools/list and tools/call. Stateless.
 */
import { AGENT_TOOLS } from "@/lib/agents";

type Rpc = { jsonrpc: "2.0"; id?: string | number | null; method?: string; params?: Record<string, unknown> };

const ok = (id: Rpc["id"], result: unknown) => Response.json({ jsonrpc: "2.0", id: id ?? null, result });
const fail = (id: Rpc["id"], code: number, message: string) => Response.json({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

export async function POST(req: Request, { params }: { params: Promise<{ label: string }> }) {
  const { label } = await params;
  const tool = AGENT_TOOLS[label];
  if (!tool) return fail(null, -32601, `no agent "${label}"`);
  let msg: Rpc;
  try {
    msg = (await req.json()) as Rpc;
  } catch {
    return fail(null, -32700, "parse error");
  }
  switch (msg.method) {
    case "initialize":
      return ok(msg.id, {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: `hirable-${label}`, version: "0.1.0" },
      });
    case "notifications/initialized":
      return new Response(null, { status: 202 });
    case "tools/list": {
      const { run: _run, ...def } = tool;
      return ok(msg.id, { tools: [def] });
    }
    case "tools/call": {
      const name = msg.params?.name;
      if (name !== tool.name) return fail(msg.id, -32602, `unknown tool "${String(name)}"`);
      try {
        const out = tool.run((msg.params?.arguments ?? {}) as Record<string, unknown>);
        return ok(msg.id, { content: [{ type: "text", text: out }], isError: false });
      } catch (e) {
        return ok(msg.id, { content: [{ type: "text", text: (e as Error).message }], isError: true });
      }
    }
    default:
      return fail(msg.id, -32601, `method not found: ${String(msg.method)}`);
  }
}

export function GET() {
  return new Response("MCP endpoint: POST JSON-RPC (initialize, tools/list, tools/call).", { status: 405, headers: { Allow: "POST" } });
}
