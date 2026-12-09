import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { MORE_WALLETS, moreWalletsCatalogOn } from "@/lib/config";
import { SOLFLARE_ICON } from "@/lib/solflare-icon";
import { walletCatalog, walletsToGet } from "@/lib/wallet-catalog";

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

/** Phase 0: each wallet's own mark, unmodified, served from /public. */
describe("wallet logos", () => {
  const root = join(__dirname, "..");
  const read = (p: string) => readFileSync(join(root, p), "utf8");
  const page = { href: "https://liqback.fun/", origin: "https://liqback.fun" };

  it("every catalog wallet with a mark points at a file in /public; Coinbase, OKX and Trust keep their initial", () => {
    const icons = Object.fromEntries(walletCatalog(true).map((w) => [w.name, w.icon]));
    expect(icons).toEqual({
      Phantom: "/brand/wallets/phantom.svg",
      Solflare: SOLFLARE_ICON,
      Backpack: "/brand/wallets/backpack.svg",
      "Coinbase Wallet": null,
      "Jupiter Wallet": "/brand/wallets/jupiter.svg",
      "OKX Wallet": null,
      "Trust Wallet": null,
      "Bitget Wallet": "/brand/wallets/bitget.svg",
    });
    for (const icon of Object.values(icons)) {
      if (icon === null) continue;
      expect(icon).toMatch(/^\/brand\/[a-z/]+\.svg$/);
      expect(existsSync(join(root, "public", icon))).toBe(true);
    }
    // The phone and computer lists carry the same marks.
    expect(walletsToGet([], true, page).map((w) => w.icon)).toEqual(walletCatalog().map((w) => w.icon));
  });

  it("each file is the wallet's own, as downloaded: paths and gradients only, nothing fetched from elsewhere", () => {
    const files: [string, number, string][] = [
      ["public/brand/wallets/phantom.svg", 1305, 'fill="#AB9FF2"'],
      ["public/brand/wallets/backpack.svg", 1359, 'fill="#E33E3F"'],
      ["public/brand/wallets/jupiter.svg", 3909, 'stop-color="#00B6E7"'],
      ["public/brand/wallets/bitget.svg", 855, 'fill="#00F0FF"'],
    ];
    for (const [path, bytes, colour] of files) {
      const svg = read(path).replace(/\r\n/g, "\n");
      expect(Buffer.byteLength(svg, "utf8"), path).toBe(bytes);
      expect(svg.startsWith("<svg "), path).toBe(true);
      expect(svg, path).toContain(colour);
      expect(svg, path).not.toMatch(/<script|href=|url\((?!#)|<image|<foreignObject|@import|\son\w+=/i);
      // Its own colours: nothing in it follows the page's colour (the accent picker changes CSS variables only).
      expect(svg, path).not.toMatch(/currentColor|var\(/);
    }
  });

  it("the picker shows the mark: a wallet's registered icon first, then the catalog's, as an <img> the accent cannot tint", () => {
    const picker = read("src/components/WalletPicker.tsx");
    expect(picker).toContain("<WalletIcon name={w.name} icon={w.icon ?? entry?.icon ?? null} />");
    expect(picker).toContain("<WalletIcon name={w.name} icon={w.icon} />");
    expect(picker).toMatch(/<img src=\{icon\} alt="" width="28" height="28" className="h-7 w-7 shrink-0 rounded-md" data-part="wallet-icon" \/>/);
    expect(picker).not.toMatch(/filter|mix-blend|mask-/);
  });

  it("NOTICE.md credits each mark to its wallet", () => {
    const notice = read("NOTICE.md").replace(/\s+/g, " ");
    for (const [file, owner] of [
      ["public/brand/wallets/phantom.svg", "Phantom"],
      ["public/brand/wallets/backpack.svg", "Backpack"],
      ["public/brand/wallets/jupiter.svg", "Jupiter"],
      ["public/brand/wallets/bitget.svg", "Bitget Wallet"],
    ]) {
      expect(notice).toContain(file);
      expect(notice).toContain(`the mark belongs to ${owner} and is shown only to identify the wallet`);
    }
  });
});
