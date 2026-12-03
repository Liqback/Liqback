/**
 * Keeper HTTP surface (node:http, no framework):
 *   GET  /health     liveness + last tick age
 *   GET  /state      touches / min-max / resolutions / traction
 *   POST /tick       run one idempotent pass now
 *   GET  /market     one pool by address (?pda=), including pools too old for /state
 *   POST /market     find-or-create a cover pool
 *   POST /sim/wick   DEMO TOOL — simulated touch on a ":D" pool
 */
import http from "node:http";
import { coverMarketSchema, gasSchema, simWickSchema } from "../src/lib/server/schemas";
import { findOrCreateMarket, getMarket, getState, simulateWick, sponsorGas, tick } from "./core";
import { isAddress } from "./public";
import { loadStore } from "./store";

function send(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readJson(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 16_384) throw new Error("body too large");
    chunks.push(c as Buffer);
  }
  if (chunks.length === 0) return null;
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export function startServer(port: number): http.Server {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://keeper");
    try {
      if (req.method === "GET" && url.pathname === "/health") {
        const last = loadStore().lastTickTs;
        const age = last == null ? null : Math.floor(Date.now() / 1000) - last;
        return send(res, age != null && age < 60 ? 200 : 503, { ok: age != null && age < 60, lastTickAgeSecs: age });
      }
      if (req.method === "GET" && url.pathname === "/state") return send(res, 200, await getState());
      if (req.method === "POST" && url.pathname === "/tick") return send(res, 200, await tick());
      if (req.method === "GET" && url.pathname === "/market") {
        const pda = url.searchParams.get("pda");
        if (!isAddress(pda)) return send(res, 400, { ok: false, error: "Invalid pool address." });
        const found = getMarket(pda);
        return found ? send(res, 200, { ok: true, ...found }) : send(res, 404, { ok: false, error: "Unknown pool." });
      }
      if (req.method === "POST" && url.pathname === "/market") {
        const parsed = coverMarketSchema.safeParse(await readJson(req));
        if (!parsed.success) return send(res, 400, { ok: false, code: "error", error: "Invalid request." });
        const r = await findOrCreateMarket(parsed.data);
        return send(res, r.ok || r.code === "not-found" ? 200 : r.code === "uninsurable" ? 422 : 503, r);
      }
      if (req.method === "POST" && url.pathname === "/gas") {
        const parsed = gasSchema.safeParse(await readJson(req));
        if (!parsed.success) return send(res, 400, { ok: false, error: "Invalid request." });
        const r = await sponsorGas(parsed.data.wallet);
        return send(res, r.ok ? 200 : r.status, r);
      }
      if (req.method === "POST" && url.pathname === "/sim/wick") {
        const parsed = simWickSchema.safeParse(await readJson(req));
        if (!parsed.success) return send(res, 400, { ok: false, error: "Invalid request." });
        const token = req.headers["x-admin-token"];
        const r = await simulateWick(parsed.data.market, typeof token === "string" ? token : undefined);
        return send(res, r.ok ? 200 : r.status, r);
      }
      return send(res, 404, { ok: false, error: "not found" });
    } catch (e) {
      return send(res, 500, { ok: false, error: (e as Error).message });
    }
  });
  server.listen(port, () => console.log(`[keeper] http on :${port}  (GET /health, GET /state)`));
  return server;
}
