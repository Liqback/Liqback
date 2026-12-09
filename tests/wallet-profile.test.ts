// /profile/[wallet]: a wallet's covers from the keeper's index (src/lib/stats/activity.ts `walletHistory`), and the
// opt-in name and colour a wallet signs for (src/lib/profile, keeper/profiles.ts).
import { createPrivateKey, generateKeyPairSync, sign as nodeSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import bs58 from "bs58";
import { Keypair } from "@solana/web3.js";
import { describe, expect, it } from "vitest";
import type { Wallet } from "@wallet-standard/base";
import { markExcluded } from "../keeper/stats";
import { cleanName, CLAIM_MAX_AGE_SECS, NAME_MAX, nameKey, nameRefusal, normalizeClaim, profileMessage, RESERVED } from "../src/lib/profile/name";
import { signatureBytes, signWithSecretKey, signWithWallet } from "../src/lib/profile/sign";
import { checkClaim, verifyWalletSignature } from "../src/lib/profile/verify";
import { slimMarket, walletHistory, type Activity } from "../src/lib/stats/activity";
import { standardHandle } from "../src/lib/wallet-standard";
import type { KeeperMarket, PolicyEvent } from "../src/lib/types";

const KEEPER = "DQH1cskExLMDzM3gRcg9fULSB6z45oLwrGsoYqr9xDYn";
const TEST_WALLET = "AetVpuiWG7DT8qWx8psKysUevYXJTd9rEDfoW1ZwagW1";
const ME = "1imt7zeK3mE17dvdfztuEDhfoCUwnK8RVcjRzxnXLba";
const OTHER = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin";
const LIVE = "CZfatAuEmzvw4WChHZvQVyBhNcrcbToVw15bPLTiK9AX";
const LIVE_2 = "5GTZ3YfBkFgUZJMxjTXJ9CBaQ4pdtUkCnGqwR656gR3g";
const DEMO = "3fZofxPhUMFoM5sLB9EvjnNVgSoFkbaFP7fsuSVrbzec";
const OPEN = "4QJb5zGkppQVJ4dLbLJwAWzXu1fY7csvmSR335tR3BRY";
const T0 = 1_796_400_000;
const sig = (n: number) => `${n}`.padStart(4, "1") + "S".repeat(84);

const market = (pda: string, over: Partial<KeeperMarket> = {}): KeeperMarket => ({
  pda,
  marketId: 1,
  name: `ABG:SOL:DN:50.0000:${T0}`,
  symbol: "SOL",
  dir: "DN",
  strike: 50,
  endTs: T0 + 3600,
  demo: false,
  createdAt: T0,
  createSig: sig(900),
  minPx: 51,
  maxPx: 52,
  samples: 10,
  touch: null,
  resolved: null,
  ...over,
});
const touch = (simulated: boolean) => ({ price: 50, source: "phoenix-mark" as const, ts: T0 + 100, mark: 50, oracle: 50, min: 50, max: 52, simulated, memoSig: sig(950) });
const markets: Record<string, KeeperMarket> = {
  [LIVE]: market(LIVE, { touch: touch(false), resolved: { side: "yes", sig: sig(960), ts: T0 + 3700 } }),
  [LIVE_2]: market(LIVE_2, { dir: "UP", symbol: "BTC", strike: 100_000, endTs: T0 + 900, resolved: { side: "no", sig: sig(961), ts: T0 + 950 } }),
  [DEMO]: market(DEMO, { demo: true, touch: touch(true), endTs: T0 + 300 }),
  [OPEN]: market(OPEN, { symbol: "ETH", strike: 3000, createdAt: T0 + 5000, endTs: T0 + 5000 + 86_400 }),
};
let n = 0;
const ev = (kind: PolicyEvent["kind"], wallet: string, m: string, yes: number, usdc: number, ts = T0 + 10 + n): PolicyEvent => ({ sig: sig(++n), market: m, wallet, ts, kind, yes, usdc });

function activity(events: PolicyEvent[], exclude = [KEEPER, TEST_WALLET]): Activity {
  return {
    ok: true,
    now: T0 + 6000,
    scope: "window",
    keeper: KEEPER,
    markets: Object.fromEntries(Object.values(markets).map((m) => [m.pda, slimMarket(m)])),
    events: markExcluded(events, { exclude, markets, maxPayoutUsdc: 500 }),
    profiles: {},
  };
}

describe("a wallet's covers", () => {
  const events = [
    ev("buy", ME, LIVE, 100, 9.5, T0 + 20),
    ev("buy", ME, LIVE, 50, 5, T0 + 30),
    ev("claim", ME, LIVE, 0, 150, T0 + 3800),
    ev("buy", ME, LIVE_2, 80, 6, T0 + 40),
    ev("buy", ME, DEMO, 200, 12, T0 + 50),
    ev("buy", ME, OPEN, 60, 4, T0 + 5100),
    ev("buy", ME, LIVE_2, 10, 1, T0 + 41),
    ev("sell", ME, LIVE_2, 10, 0.5, T0 + 60),
    ev("buy", OTHER, LIVE, 400, 40, T0 + 25),
    ev("lp-deposit", ME, LIVE, 0, 1000, T0 + 15),
  ];
  const { rows, totals } = walletHistory(activity(events), ME);

  it("one row per pool the wallet bought cover in, newest first; liquidity and other wallets are not covers", () => {
    expect(rows.map((r) => r.market)).toEqual([OPEN, DEMO, LIVE_2, LIVE]);
  });

  it("maps date, asset, side, window, premium, cover, payout state and the Solscan signatures", () => {
    const live = rows.find((r) => r.market === LIVE)!;
    expect(live).toMatchObject({
      ts: T0 + 20,
      symbol: "SOL",
      side: "long",
      strike: 50,
      windowStart: T0,
      windowEnd: T0 + 3600,
      premium: 14.5,
      cover: 150,
      held: 150,
      locked: true,
      lockedUsd: 150,
      claimedUsd: 150,
      state: "claimed",
      sandbox: false,
      counted: true,
      notCounted: null,
      touchSig: sig(950),
      resolveSig: sig(960),
    });
    expect(live.buySigs).toHaveLength(2);
    expect(live.claimSigs).toHaveLength(1);
    const btc = rows.find((r) => r.market === LIVE_2)!;
    expect(btc).toMatchObject({ symbol: "BTC", side: "short", premium: 7, cover: 90, soldFor: 0.5, held: 80, locked: false, lockedUsd: 0, state: "expired" });
    expect(btc.sellSigs).toHaveLength(1);
    expect(rows.find((r) => r.market === OPEN)).toMatchObject({ symbol: "ETH", state: "open", locked: false, windowEnd: T0 + 5000 + 86_400 });
  });

  it("a sandbox cover is labelled sandbox and not counted, with its simulated touch said", () => {
    expect(rows.find((r) => r.market === DEMO)).toMatchObject({ sandbox: true, counted: false, notCounted: "sandbox, not counted", simulatedTouch: true, state: "locked", lockedUsd: 200 });
  });

  it("totals add every row, and say how many are not counted", () => {
    expect(totals).toEqual({ covers: 4, premium: 14.5 + 7 + 12 + 4, cover: 150 + 90 + 200 + 60, lockedUsd: 150 + 200, lockedCount: 2, claimedUsd: 150, claimedCount: 1, notCounted: 1, sandbox: 1 });
  });

  it("zero shows zero: a wallet with no covers has no rows and every total at 0", () => {
    expect(walletHistory(activity(events), "So11111111111111111111111111111111111111112")).toEqual({
      rows: [],
      totals: { covers: 0, premium: 0, cover: 0, lockedUsd: 0, lockedCount: 0, claimedUsd: 0, claimedCount: 0, notCounted: 0, sandbox: 0 },
    });
    expect(walletHistory(activity([]), ME).totals.covers).toBe(0);
  });

  it("a test wallet's covers are shown and marked as not counted", () => {
    const { rows: t } = walletHistory(activity([ev("buy", TEST_WALLET, LIVE, 100, 9)]), TEST_WALLET);
    expect(t[0]).toMatchObject({ counted: false, notCounted: "test wallet, not counted" });
  });

  it("a sale of the whole cover before any touch reads as sold back", () => {
    const { rows: s } = walletHistory(activity([ev("buy", OTHER, OPEN, 50, 4, T0 + 5100), ev("sell", OTHER, OPEN, 50, 3, T0 + 5200)]), OTHER);
    expect(s[0]).toMatchObject({ state: "sold", held: 0, soldFor: 3, locked: false });
  });

  it("the page labels every profile as devnet test money and sandbox rows as sandbox", () => {
    const page = readFileSync(join(__dirname, "..", "src/app/profile/[wallet]/page.tsx"), "utf8").replace(/\s+/g, " ");
    const view = readFileSync(join(__dirname, "..", "src/components/WalletProfileView.tsx"), "utf8").replace(/\s+/g, " ");
    expect(page).toContain("Wallet profile · {TEST_MONEY_LABEL}");
    expect(view).toContain('<span className="badge badge-muted" data-part="cover-sandbox"> Sandbox </span>');
    expect(view).toContain("No covers bought from this wallet yet.");
    expect(page).toContain("if (!isSolanaAddress(wallet)) notFound();");
  });
});

/** A wallet and a way to sign as it, the way the burner does (a web3.js Keypair's 64-byte secret). */
function wallet() {
  const kp = Keypair.generate();
  return { address: kp.publicKey.toBase58(), secret: bs58.encode(kp.secretKey) };
}

describe("names: cleaned, limited and filtered", () => {
  it("cleans whitespace and Unicode forms; empty is no name", () => {
    expect(cleanName("  Night   Owl ")).toBe("Night Owl");
    expect(cleanName("Ｄｅｇｅｎ")).toBe("Degen"); // full-width letters fold to ASCII
    expect(nameRefusal("")).toBeNull();
    expect(nameRefusal("   ")).toBeNull();
  });

  it("2 to 24 characters, letters, digits, spaces and . _ ' -", () => {
    expect(nameRefusal("Al")).toBeNull();
    expect(nameRefusal("A")).toMatch(/at least 2/);
    expect(nameRefusal("x".repeat(NAME_MAX))).toBeNull();
    expect(nameRefusal("x".repeat(NAME_MAX + 1))).toMatch(/at most 24/);
    expect(nameRefusal("wick_hunter-2")).toBeNull();
    expect(nameRefusal("O'Neil Jr.")).toBeNull();
    for (const bad of ["<script>", "name😀", "a/b", "semi;colon"]) expect(nameRefusal(bad), bad).toMatch(/letters, digits/);
    expect(nameRefusal("--__--")).toMatch(/letter or a digit/);
  });

  it("refuses profanity, including look-alike spellings, without catching ordinary words", () => {
    for (const bad of ["fuck", "Sh1t trader", "b1tch", "a$$hole", "dick", "big dicks", "n1gger"]) expect(nameRefusal(bad), bad).toBe("Pick another name.");
    for (const ok of ["Dickens fan", "Scrapbook", "Class act", "Cocktail", "Grape", "Nigeria fan", "Night Owl", "TheLiquidationHunter", "Quick Hands"]) expect(nameRefusal(ok), ok).toBeNull();
  });

  it("refuses leet and phonetic spellings of the same words", () => {
    const variants = ["fvck", "phuck", "fuq off", "fuk", "f u c k", "fcuk", "phuk", "shyt", "azzhole", "cvnt", "kunt", "biatch", "b1atch", "btch", "slvt", "wh0re", "p0rn", "nigga", "n1gg@", "phag0t"];
    for (const bad of variants) expect(nameRefusal(bad), bad).toBe("Pick another name.");
  });

  it("refuses names that pass for the site, its operator, partners or wallets: as substrings, after folding look-alikes", () => {
    for (const bad of ["Liqback team", "L1QBACK", "Iiqback", "lIqback", "LIQ BACK", "admin", "Admin1", "Keeper1", "Official", "Phoenix support", "PhantomUser", "Backpack Bob", "Solflare fan", "the m0d", "Real_Admin", "0fficial"]) {
      expect(nameRefusal(bad), bad).toBe("That name is reserved.");
    }
    expect(RESERVED).toEqual(expect.arrayContaining(["liqback", "admin", "keeper", "phoenix", "solflare", "phantom", "backpack", "support", "official", "mod"]));
    // Substring matching is deliberately broad: a word that only contains a reserved one is refused too.
    expect(nameRefusal("Badminton")).toBe("That name is reserved.");
    expect(nameRefusal("9xQeWvG816bUx9EPjHmaT2")).toMatch(/wallet address/);
    expect(nameRefusal("9xQe...VFin")).toMatch(/wallet address/);
    // A long word is not an address.
    expect(nameRefusal("TheLiquidationHunter")).toBeNull();
    expect(nameRefusal("visit my.xyz")).toMatch(/link/);
  });
});

describe("name keys: one name per wallet", () => {
  it("folds case, I/l/1/i together, O/0 together, and drops spaces and punctuation", () => {
    const key = nameKey("Night Owl");
    for (const same of ["night owl", "NIGHT OWL", "Nlght 0wl", "N1ght_Owl", "NIght-Owl", "night.owl"]) expect(nameKey(same), same).toBe(key);
    expect(nameKey("Iiqback")).toBe(nameKey("liqback"));
    expect(nameKey("Day Owl")).not.toBe(key);
  });
});

describe("signature verification for names", () => {
  const NOW = 1_800_000_000;

  it("the message names the wallet, the name, the colour and the time, and says it moves nothing", () => {
    const msg = profileMessage({ wallet: ME, name: "Night Owl", colour: "#3D6BFF", issuedAt: NOW });
    expect(msg.split("\n")).toEqual([
      "Liqback profile (Solana devnet)",
      `Wallet: ${ME}`,
      "Name: Night Owl",
      "Colour: #3D6BFF",
      `Issued at: ${NOW}`,
      "Signing proves you hold this wallet. It sends no transaction and moves no funds.",
    ]);
    expect(profileMessage({ wallet: ME, name: null, colour: null, issuedAt: NOW })).toContain("Name: (none)\nColour: (default)");
  });

  it("accepts the burner's own signature (WebCrypto Ed25519, as in the browser) and nothing else", async () => {
    const w = wallet();
    const claim = normalizeClaim({ wallet: w.address, name: "  Night  Owl ", colour: "#3d6bff", issuedAt: NOW });
    const signature = await signWithSecretKey(w.secret, profileMessage(claim));
    expect(verifyWalletSignature(w.address, profileMessage(claim), signature)).toBe(true);
    const ok = checkClaim({ ...claim, signature }, NOW + 5);
    expect(ok).toEqual({ ok: true, claim: { wallet: w.address, name: "Night Owl", colour: "#3D6BFF", issuedAt: NOW } });
    // The same signature over anything else fails: another name, another colour, another wallet, another time.
    expect(checkClaim({ ...claim, name: "Other", signature }, NOW)).toMatchObject({ ok: false, status: 401 });
    expect(checkClaim({ ...claim, colour: "#8B5CF6", signature }, NOW)).toMatchObject({ ok: false, status: 401 });
    expect(checkClaim({ ...claim, wallet: wallet().address, signature }, NOW)).toMatchObject({ ok: false, status: 401 });
    expect(checkClaim({ ...claim, issuedAt: NOW + 1, signature }, NOW)).toMatchObject({ ok: false, status: 401 });
  });

  it("a signature from another key, or junk, never verifies", () => {
    const w = wallet();
    const other = wallet();
    const msg = profileMessage({ wallet: w.address, name: "Owl", colour: null, issuedAt: NOW });
    const { privateKey } = generateKeyPairSync("ed25519");
    const foreign = bs58.encode(nodeSign(null, Buffer.from(msg), privateKey));
    expect(verifyWalletSignature(w.address, msg, foreign)).toBe(false);
    return signWithSecretKey(other.secret, msg).then((s) => {
      expect(verifyWalletSignature(w.address, msg, s)).toBe(false);
      for (const junk of ["", "x", "1".repeat(88), Buffer.alloc(63).toString("base64")]) expect(verifyWalletSignature(w.address, msg, junk)).toBe(false);
      expect(verifyWalletSignature("not-an-address", msg, s)).toBe(false);
    });
  });

  it("base64 signatures (some wallets answer that way) verify too", async () => {
    const w = wallet();
    const msg = profileMessage({ wallet: w.address, name: null, colour: null, issuedAt: NOW });
    const b58 = await signWithSecretKey(w.secret, msg);
    expect(verifyWalletSignature(w.address, msg, Buffer.from(bs58.decode(b58)).toString("base64"))).toBe(true);
  });

  it("refuses an old or future-dated claim, a replay of an older one, a bad name or a refused colour, before the signature", async () => {
    const w = wallet();
    const signed = async (c: { name?: string | null; colour?: string | null; issuedAt: number }) => {
      const claim = normalizeClaim({ wallet: w.address, ...c });
      return { ...claim, signature: await signWithSecretKey(w.secret, profileMessage(claim)) };
    };
    expect(checkClaim(await signed({ name: "Owl", issuedAt: NOW - CLAIM_MAX_AGE_SECS - 1 }), NOW)).toMatchObject({ ok: false, error: "That signature has expired. Sign again." });
    expect(checkClaim(await signed({ name: "Owl", issuedAt: NOW + 600 }), NOW)).toMatchObject({ ok: false, status: 400 });
    const first = await signed({ name: "Owl", issuedAt: NOW - 60 });
    expect(checkClaim(first, NOW, NOW - 30)).toMatchObject({ ok: false, status: 409 });
    expect(checkClaim(first, NOW, NOW - 120)).toMatchObject({ ok: true });
    expect(checkClaim(await signed({ name: "fuck", issuedAt: NOW }), NOW)).toMatchObject({ ok: false, error: "Pick another name." });
    expect(checkClaim(await signed({ name: "Owl", colour: "#34D399", issuedAt: NOW }), NOW)).toMatchObject({ ok: false, status: 400 });
    expect(checkClaim({ ...(await signed({ issuedAt: NOW })), colour: "blue" }, NOW)).toMatchObject({ ok: false, error: "Enter a colour as #RRGGBB." });
  });

  it("reads a wallet's answer whether it is the bytes or an object holding them", () => {
    const bytes = new Uint8Array(64).fill(7);
    expect(signatureBytes(bytes)).toBe(bytes);
    expect(signatureBytes({ signature: bytes })).toBe(bytes);
    expect(signatureBytes({ signature: Array.from(bytes) })).toEqual(bytes);
    expect(signatureBytes({ signature: { type: "Buffer", data: Array.from(bytes) } })).toEqual(bytes);
    expect(signatureBytes("nope")).toBeNull();
  });
});

describe("a connected wallet signs the name through Wallet Standard solana:signMessage", () => {
  const NOW = 1_800_000_000;

  /** A mock Wallet Standard wallet with only what message signing needs. */
  function mockStandard(opts: { change?: boolean; noFeature?: boolean } = {}) {
    const key = Keypair.generate();
    const b64url = (b: Uint8Array) => Buffer.from(b).toString("base64url");
    const privateKey = createPrivateKey({ key: { kty: "OKP", crv: "Ed25519", d: b64url(key.secretKey.slice(0, 32)), x: b64url(key.publicKey.toBytes()) }, format: "jwk" });
    const account = { address: key.publicKey.toBase58(), publicKey: key.publicKey.toBytes(), chains: ["solana:devnet"], features: ["solana:signTransaction", "solana:signMessage"] };
    const calls: Uint8Array[] = [];
    const features: Record<string, unknown> = {
      "standard:connect": { version: "1.0.0", connect: async () => ({ accounts: [account] }) },
    };
    if (!opts.noFeature) {
      features["solana:signMessage"] = {
        version: "1.0.0",
        signMessage: async (...inputs: { account: typeof account; message: Uint8Array }[]) =>
          inputs.map((i) => {
            calls.push(i.message);
            const signedMessage = opts.change ? new Uint8Array([...new TextEncoder().encode("prefix "), ...i.message]) : i.message;
            return { signedMessage, signature: new Uint8Array(nodeSign(null, Buffer.from(signedMessage), privateKey)) };
          }),
      };
    }
    const wallet = { version: "1.0.0", name: "Mock Wallet", icon: "data:image/svg+xml;base64,PHN2Zy8+", chains: ["solana:devnet"], accounts: [account], features };
    return { wallet: wallet as unknown as Wallet, key, calls };
  }

  it("the active handle signs the exact profile message; the keeper's check accepts it", async () => {
    const m = mockStandard();
    const handle = standardHandle(m.wallet);
    const claim = normalizeClaim({ wallet: m.key.publicKey.toBase58(), name: "Night Owl", colour: null, issuedAt: NOW });
    const message = profileMessage(claim);
    const signature = await signWithWallet((bytes) => handle.signMessage(bytes, m.key.publicKey), message, handle.name);
    expect(new TextDecoder().decode(m.calls[0])).toBe(message);
    expect(checkClaim({ ...claim, signature }, NOW)).toEqual({ ok: true, claim });
  });

  it("refuses a wallet that changed the message, or cannot sign messages", async () => {
    const changed = mockStandard({ change: true });
    await expect(standardHandle(changed.wallet).signMessage(new TextEncoder().encode("x"), changed.key.publicKey)).rejects.toThrow(/changed the message/);
    const none = mockStandard({ noFeature: true });
    await expect(standardHandle(none.wallet).signMessage(new TextEncoder().encode("x"), none.key.publicKey)).rejects.toThrow(/cannot sign messages/);
    await expect(signWithWallet(async () => new Uint8Array(10), "x", "Mock Wallet")).rejects.toThrow("Mock Wallet did not return a signature.");
  });

  it("the editor signs with the burner on the test wallet and through the wallet otherwise; no Solflare-only path is left", () => {
    const editor = readFileSync(join(__dirname, "..", "src/components/ProfileEditor.tsx"), "utf8").replace(/\s+/g, " ");
    expect(editor).toContain('if (walletKind === "connected") signature = await signWithWallet(external.signMessage, message, external.name ?? "The wallet");');
    expect(editor).toContain("signature = await signWithSecretKey(secret, message);");
    expect(editor).not.toMatch(/solflare/i);
  });
});
