/**
 * Keeper HTTP surface (node:http, no framework):
 *   GET  /health     green/amber/red with the alerts behind it (./health); 503 when red
 *   GET  /live       liveness only (a pass in the last 60 s): Fly's machine check
 *   GET  /state      touches / min-max / resolutions / traction
 *   GET  /stats      all-time public numbers: pools, settlement, traction (R-TRACT-1), pm-AMM, proof (./stats)
 *   POST /tick       run one idempotent pass now (shared with a pass that just ended; KEEPER_TICK_SECRET when set)
 *   GET  /market     one pool by address (?pda=), including pools too old for /state
 *   POST /market     find-or-create a cover pool
 *   POST /gas        fee sponsorship for a burner out of devnet SOL
 *   POST /faucet     Airbag's test funds (100 mUSDC + 0.02 SOL for fees) from the test-funds wallet (./test-funds)
 *   POST /sim/wick   DEMO TOOL — simulated touch on a ":D" pool
 *   GET  /yield/state the devnet house book, Safe/Boost (./yield); read-only, 503 when unavailable
 *   POST /admin/kill kill switch on/off (KEEPER_ADMIN_TOKEN from an ADMIN_IP_ALLOWLIST address; ./kill)
 *   GET  /activity   the kept events (the newest 2,000) flagged by the traction rule, their pools and the
 *                    profiles of their wallets (./core getActivity, cached 10 s; 60 a minute per network)
 *   POST /profile    a wallet's signed display name and colour (./profiles)
 *   POST /admin/profile hide or show a wallet's name and colour (the kill switch's gate; ./profiles)
 *
 * Bodies are capped at 4 KB. The spending endpoints are rate-limited per caller
 * and globally (./limits); a refusal carries `retryAfter` and a Retry-After header.
 */
import http from "node:http";
import { adminKillSchema, adminProfileSchema, coverMarketSchema, gasSchema, MAX_BODY_BYTES, profileSchema, simWickSchema } from "../src/lib/server/schemas";
import { findOrCreateMarket, getActivity, getHealth, getMarket, getState, getStats, requestTick, sendTestFunds, simulateWick, sponsorGas } from "./core";
import { activityBreach, adminHideProfile, saveProfile } from "./profiles";
import { healthHttpStatus, liveness } from "./health";
import { loadStore } from "./store";
import { keeperEnv } from "./env";
import { adminKill } from "./kill";
import { identifyCaller, type Caller } from "./limits";
import { coverMarketStatus, isAddress, redactError } from "./public";
import { getYieldState } from "./yield/epoch";

function send(res: http.ServerResponse, status: number, body: unknown) {
  const headers: Record<string, string> = { "content-type": "application/json", "cache-control": "no-store" };
  const wait = (body as { retryAfter?: unknown } | null)?.retryAfter;
  if (typeof wait === "number" && Number.isFinite(wait) && wait > 0) headers["retry-after"] = String(Math.ceil(wait));
  res.writeHead(status, headers);
  res.end(JSON.stringify(body));
}

class BodyTooLarge extends Error {}

/** The JSON body, or null when there is none or it is not JSON. Throws BodyTooLarge past MAX_BODY_BYTES. */
async function readJson(req: http.IncomingMessage): Promise<unknown> {
  const declared = Number(req.headers["content-length"]);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) throw new BodyTooLarge();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new BodyTooLarge();
    chunks.push(c as Buffer);
  }
  if (chunks.length === 0) return null;
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
}

const header = (req: http.IncomingMessage, name: string): string | null => {
  const v = req.headers[name];
  return typeof v === "string" ? v : Array.isArray(v) ? (v[0] ?? null) : null;
};

/** Who is calling: the visitor IP the site forwards (with the proxy secret), else the address that reached us. */
function callerOf(req: http.IncomingMessage): Caller {
  return identifyCaller({
    proxySecret: keeperEnv().proxySecret,
    presentedSecret: header(req, "x-airbag-proxy"),
    forwardedIp: header(req, "x-airbag-client-ip"),
    directIp: header(req, "fly-client-ip") ?? req.socket.remoteAddress ?? null,
  });
}

export function startServer(port: number): http.Server {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://keeper");
    try {
      if (req.method === "GET" && url.pathname === "/health") {
        // `ok` (the loop is alive) is kept for older readers; `status` is the full picture.
        const h = await getHealth();
        const alive = h.lastTickAgeSecs != null && h.lastTickAgeSecs < 60;
        return send(res, healthHttpStatus(h), { ok: alive, ...h });
      }
      if (req.method === "GET" && url.pathname === "/live") {
        const l = liveness(loadStore().lastTickTs, Math.floor(Date.now() / 1000));
        return send(res, l.status, l.body);
      }
      if (req.method === "GET" && url.pathname === "/state") return send(res, 200, await getState());
      if (req.method === "GET" && url.pathname === "/stats") return send(res, 200, await getStats());
      if (req.method === "GET" && url.pathname === "/activity") {
        const wait = activityBreach(callerOf(req), Math.floor(Date.now() / 1000));
        if (wait) return send(res, 429, { ok: false, error: "Too many requests. Try again shortly.", retryAfter: wait.retryAfter });
        return send(res, 200, getActivity());
      }
      if (req.method === "POST" && url.pathname === "/profile") {
        const parsed = profileSchema.safeParse(await readJson(req));
        if (!parsed.success) return send(res, 400, { ok: false, error: "Invalid request." });
        const r = saveProfile(parsed.data, callerOf(req), Math.floor(Date.now() / 1000));
        return send(res, r.ok ? 200 : r.status, r);
      }
      if (req.method === "POST" && url.pathname === "/admin/profile") {
        const parsed = adminProfileSchema.safeParse(await readJson(req));
        if (!parsed.success) return send(res, 400, { ok: false, error: "Invalid request." });
        const r = adminHideProfile({ caller: callerOf(req), token: header(req, "x-admin-token"), wallet: parsed.data.wallet, hidden: parsed.data.hidden, now: Math.floor(Date.now() / 1000) });
        return send(res, r.ok ? 200 : r.status, r);
      }
      if (req.method === "GET" && url.pathname === "/yield/state") {
        const y = getYieldState();
        return y.ok ? send(res, 200, y.state) : send(res, y.status, { ok: false, error: y.error });
      }
      if (req.method === "POST" && url.pathname === "/tick") {
        const r = await requestTick(callerOf(req), header(req, "x-tick-secret"));
        return r.ok ? send(res, r.result.ok ? 200 : 503, r.result) : send(res, r.status, r);
      }
      if (req.method === "GET" && url.pathname === "/market") {
        const pda = url.searchParams.get("pda");
        if (!isAddress(pda)) return send(res, 400, { ok: false, error: "Invalid pool address." });
        const found = getMarket(pda);
        return found ? send(res, 200, { ok: true, ...found }) : send(res, 404, { ok: false, error: "Unknown pool." });
      }
      if (req.method === "POST" && url.pathname === "/market") {
        const parsed = coverMarketSchema.safeParse(await readJson(req));
        if (!parsed.success) return send(res, 400, { ok: false, code: "error", error: "Invalid request." });
        const r = await findOrCreateMarket(parsed.data, callerOf(req));
        return send(res, coverMarketStatus(r), r);
      }
      if (req.method === "POST" && url.pathname === "/gas") {
        const parsed = gasSchema.safeParse(await readJson(req));
        if (!parsed.success) return send(res, 400, { ok: false, error: "Invalid request." });
        const r = await sponsorGas(parsed.data.wallet, callerOf(req));
        return send(res, r.ok ? 200 : r.status, r);
      }
      if (req.method === "POST" && url.pathname === "/faucet") {
        const parsed = gasSchema.safeParse(await readJson(req));
        if (!parsed.success) return send(res, 400, { ok: false, error: "Invalid request." });
        const r = await sendTestFunds(parsed.data.wallet, callerOf(req));
        return send(res, r.ok ? 200 : r.status, r);
      }
      if (req.method === "POST" && url.pathname === "/sim/wick") {
        const parsed = simWickSchema.safeParse(await readJson(req));
        if (!parsed.success) return send(res, 400, { ok: false, error: "Invalid request." });
        const r = await simulateWick(parsed.data.market, callerOf(req), header(req, "x-admin-token") ?? undefined, parsed.data.wallet);
        return send(res, r.ok ? 200 : r.status, r);
      }
      if (req.method === "POST" && url.pathname === "/admin/kill") {
        const parsed = adminKillSchema.safeParse(await readJson(req));
        if (!parsed.success) return send(res, 400, { ok: false, error: "Invalid request." });
        const r = adminKill({ caller: callerOf(req), token: header(req, "x-admin-token"), on: parsed.data.on, reason: parsed.data.reason, now: Math.floor(Date.now() / 1000) });
        return send(res, r.ok ? 200 : r.status, r);
      }
      return send(res, 404, { ok: false, error: "not found" });
    } catch (e) {
      if (e instanceof BodyTooLarge) return send(res, 413, { ok: false, error: "Request body too large." });
      console.error("[keeper] request failed:", redactError((e as Error).message ?? String(e)));
      return send(res, 500, { ok: false, error: "The keeper could not complete that request." });
    }
  });
  server.listen(port, () => console.log(`[keeper] http on :${port}  (GET /health, GET /state)`));
  return server;
}
