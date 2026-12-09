/**
 * The venue position reads are rate-limited per network (security review L4): src/lib/server/venue-limit.ts, on the
 * P0-1 limiter, and every venue's route counts the read before it reads anything.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { hashIp, netKeyOf, type Caller } from "../keeper/limits";
import { resetVenueReadLimits, takeVenueReadSlot, VENUE_READS_PER_MINUTE, venueReadLimits, venueReadRefusal } from "../src/lib/server/venue-limit";

const visitor = (ip: string): Caller => ({ ipKey: hashIp(ip), operator: false, netKey: netKeyOf(ip) });
const NOW = 1_800_000_000;

beforeEach(() => resetVenueReadLimits());

describe("venue position reads, per network", () => {
  it("30 a minute, then a 429 with how long to wait; a minute later it reads again", () => {
    const v = visitor("203.0.113.7");
    for (let i = 0; i < VENUE_READS_PER_MINUTE; i++) expect(takeVenueReadSlot(v, NOW + i).ok).toBe(true);
    const over = takeVenueReadSlot(v, NOW + 30);
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.retryAfter).toBeGreaterThan(0);
    expect(takeVenueReadSlot(v, NOW + 61 + VENUE_READS_PER_MINUTE).ok).toBe(true);
  });

  it("rotating addresses inside one IPv6 /64 shares one budget; another network has its own", () => {
    for (let i = 0; i < VENUE_READS_PER_MINUTE; i++) expect(takeVenueReadSlot(visitor(`2001:db8:1:2::${i + 1}`), NOW).ok).toBe(true);
    expect(takeVenueReadSlot(visitor("2001:db8:1:2::ffff"), NOW).ok).toBe(false);
    expect(takeVenueReadSlot(visitor("2001:db8:9:9::1"), NOW).ok).toBe(true);
  });

  it("the operator's own local server is not held to it", () => {
    expect(venueReadLimits({ ipKey: hashIp("127.0.0.1"), operator: true, netKey: netKeyOf("127.0.0.1") })).toEqual([]);
  });

  it("the refusal is a 429 with retry-after", async () => {
    const r = venueReadRefusal(12);
    expect(r.status).toBe(429);
    expect(r.headers.get("retry-after")).toBe("12");
    expect(await r.json()).toMatchObject({ ok: false, retrying: true, retryInSecs: 12 });
  });

  it("every venue's position route counts the read before it reads", () => {
    for (const v of ["hyperliquid", "jupiter", "pacifica"]) {
      const src = readFileSync(join(__dirname, "..", "src", "app", "api", "venues", v, "position", "route.ts"), "utf8");
      const slot = src.indexOf("const slot = takeVenueReadSlot(callerFromRequest(req));");
      expect(slot, v).toBeGreaterThan(-1);
      expect(src.indexOf("if (!slot.ok) return venueReadRefusal(slot.retryAfter);"), v).toBeGreaterThan(slot);
      expect(src.indexOf("Positions("), v).toBeGreaterThan(slot);
    }
  });
});
