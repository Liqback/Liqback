/**
 * SECURITY_REVIEW L4: /health says whether the keeper trusts the client IP the site forwards (KEEPER_PROXY_SECRET
 * is set on the keeper), as a yes or no only. When it is unset, every visitor who comes through the site shares the
 * site's egress address in the per-network limits, and an operator should be able to see that from /health.
 */
import { describe, expect, it } from "vitest";
import { healthOf, type HealthInput } from "../keeper/health";

const NOW = 1_796_645_000;
const input: HealthInput = {
  configured: true,
  keeperPubkey: "KEEPER",
  lastTickTs: NOW - 2,
  now: NOW,
  sol: 8.5,
  usdc: 50_000,
  seedUsdc: 5000,
  openPools: 6,
  standingEnabled: true,
  standing: { wanted: 6, filled: 6, dropped: 0, next: null },
};

describe("/health: forwardedIpTrusted", () => {
  it("is true only when the keeper has the proxy secret, and false when it is not reported", () => {
    expect(healthOf({ ...input, forwardedIpTrusted: true }).forwardedIpTrusted).toBe(true);
    expect(healthOf({ ...input, forwardedIpTrusted: false }).forwardedIpTrusted).toBe(false);
    expect(healthOf(input).forwardedIpTrusted).toBe(false);
  });

  it("is a boolean, changes no colour and raises no alert", () => {
    const on = healthOf({ ...input, forwardedIpTrusted: true });
    const off = healthOf({ ...input, forwardedIpTrusted: false });
    expect(typeof on.forwardedIpTrusted).toBe("boolean");
    expect([on.status, off.status]).toEqual(["green", "green"]);
    expect(off.alerts).toEqual([]);
  });
});
