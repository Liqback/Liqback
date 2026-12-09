import { describe, expect, it } from "vitest";
import { MORE_WALLETS, moreWalletsCatalogOn } from "@/lib/config";

/** LIQBACK_MORE_WALLETS_HANDOFF §6: one flag per phase, all off through judging. */
describe("the MORE_WALLETS flags", () => {
  it("are all off in the code, and cannot be changed at run time", () => {
    expect(MORE_WALLETS).toEqual({ CATALOG: false, MWA: false, COINBASE: false });
    expect(Object.isFrozen(MORE_WALLETS)).toBe(true);
    expect(moreWalletsCatalogOn({})).toBe(false);
  });
  it("a local build can turn the catalog rows on, but never a build with a hosted keeper", () => {
    expect(moreWalletsCatalogOn({ flag: "1", keeperUrl: "" })).toBe(true);
    expect(moreWalletsCatalogOn({ flag: "1", keeperUrl: "https://keeper.example" })).toBe(false);
    expect(moreWalletsCatalogOn({ flag: "true", keeperUrl: "" })).toBe(false);
  });
});
