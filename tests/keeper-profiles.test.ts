// The keeper keeps opt-in profiles (keeper/profiles.ts): only for a wallet that traded here, a signed claim is
// checked again there, an older one never replaces a newer one (a cleared name leaves a tombstone), a name is
// kept for one wallet, callers are rate-limited per network and all together (a forged request costs no one
// anything), and the operator can hide a profile behind the kill switch's gate. GET /activity is cached and
// lists only the profiles of wallets in its events.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bs58 from "bs58";
import { Keypair } from "@solana/web3.js";
import { afterAll, describe, expect, it, vi } from "vitest";
import { hashIp, netKeyOf, type Caller } from "../keeper/limits";
import { normalizeClaim, profileMessage } from "../src/lib/profile/name";
import { signWithSecretKey } from "../src/lib/profile/sign";
import type { PolicyEvent } from "../src/lib/types";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "liqback-profiles-"));
const saved = { ...process.env };
const ADMIN_SECRET = "s".repeat(40);
const ADMIN_IP = "203.0.113.7";

const kp = Keypair.generate();
const WALLET = kp.publicKey.toBase58();
const other = Keypair.generate();
const OTHER = other.publicKey.toBase58();
const POOL = Keypair.generate().publicKey.toBase58();

const buy = (wallet: string, ts: number): PolicyEvent => ({ sig: bs58.encode(Keypair.generate().secretKey), market: POOL, wallet, ts, kind: "buy", yes: 100, usdc: 5 });

/** A fresh keeper store with a trade from each of `traded`. */
const load = async (traded: string[] = [WALLET, OTHER]) => {
  vi.resetModules();
  delete (globalThis as { __airbagStore?: unknown }).__airbagStore;
  for (const k of ["NEXT_PUBLIC_SOLANA_CLUSTER", "NEXT_PUBLIC_USDC_MINT", "KEEPER_SECRET_KEY"]) delete process.env[k];
  Object.assign(process.env, { KEEPER_STORE_PATH: path.join(dir, `store-${Math.random()}.json`), KEEPER_ADMIN_TOKEN: ADMIN_SECRET, ADMIN_IP_ALLOWLIST: ADMIN_IP });
  const p = await import("../keeper/profiles");
  const store = await import("../keeper/store");
  const now = Math.floor(Date.now() / 1000);
  store.loadStore().events.push(...traded.map((w, i) => buy(w, now - 1000 + i)));
  return { p, store };
};
afterAll(() => {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
  delete (globalThis as { __airbagStore?: unknown }).__airbagStore;
  fs.rmSync(dir, { recursive: true, force: true });
});

const visitor = (ip: string): Caller => ({ ipKey: hashIp(ip), operator: false, netKey: netKeyOf(ip) });
const signedBy = async (key: Keypair, c: { name?: string | null; colour?: string | null; issuedAt: number }) => {
  const claim = normalizeClaim({ wallet: key.publicKey.toBase58(), ...c });
  return { ...claim, signature: await signWithSecretKey(bs58.encode(key.secretKey), profileMessage(claim)) };
};
const signed = (c: { name?: string | null; colour?: string | null; issuedAt: number }) => signedBy(kp, c);

describe("keeper profiles", () => {
  it("keeps a signed name and colour, refuses a replay of an older claim, and keeps a tombstone when cleared", async () => {
    const { p } = await load();
    const now = Math.floor(Date.now() / 1000);
    const older = await signed({ name: "First", issuedAt: now - 60 });
    const newer = await signed({ name: "Night Owl", colour: "#3D6BFF", issuedAt: now - 10 });
    expect(p.saveProfile(newer, visitor("198.51.100.1"), now)).toEqual({ ok: true, profile: { name: "Night Owl", colour: "#3D6BFF", issuedAt: now - 10 } });
    expect(p.saveProfile(older, visitor("198.51.100.1"), now)).toMatchObject({ ok: false, status: 409 });
    expect(p.publicProfiles([WALLET])).toEqual({ [WALLET]: { name: "Night Owl", colour: "#3D6BFF", issuedAt: now - 10 } });
    // A claim with a tampered name is refused, and changes nothing.
    expect(p.saveProfile({ ...(await signed({ name: "Owl", issuedAt: now - 5 })), name: "Someone else" }, visitor("198.51.100.1"), now)).toMatchObject({ ok: false, status: 401 });
    expect(p.saveProfile(await signed({ name: null, colour: null, issuedAt: now - 1 }), visitor("198.51.100.1"), now)).toEqual({ ok: true, profile: null });
    expect(p.publicProfiles([WALLET])).toEqual({});
    // The tombstone: a claim signed before the removal cannot bring the name back.
    const between = await signed({ name: "Night Owl", issuedAt: now - 3 });
    expect(p.saveProfile(between, visitor("198.51.100.1"), now)).toMatchObject({ ok: false, status: 409 });
    expect(p.publicProfiles([WALLET])).toEqual({});
  }, 60_000);

  it("keeps nothing for a wallet that never traded here", async () => {
    const { p, store } = await load([OTHER]);
    const now = Math.floor(Date.now() / 1000);
    expect(p.saveProfile(await signed({ name: "Drive By", issuedAt: now }), visitor("198.51.100.9"), now)).toMatchObject({ ok: false, status: 403 });
    expect(store.loadStore().profiles ?? {}).toEqual({});
  }, 60_000);

  it("keeps each name for one wallet: duplicates and look-alikes (I/l/1, O/0, case) are taken", async () => {
    const { p } = await load();
    const now = Math.floor(Date.now() / 1000);
    expect(p.saveProfile(await signed({ name: "Night Owl", issuedAt: now - 20 }), visitor("198.51.100.5"), now).ok).toBe(true);
    for (const copy of ["Night Owl", "night owl", "NIGHT OWL", "Night 0wl", "NIght Owl", "N1ght Owl", "Nlght Owl", "Night-Owl"]) {
      expect(p.saveProfile(await signedBy(other, { name: copy, issuedAt: now - 10 }), visitor("198.51.100.6"), now)).toMatchObject({ ok: false, status: 409, error: "That name is taken. Pick another name." });
    }
    // Its own wallet may sign the same name again (a new colour, say).
    expect(p.saveProfile(await signed({ name: "night owl", colour: "#3D6BFF", issuedAt: now - 5 }), visitor("198.51.100.5"), now).ok).toBe(true);
    // Once the first wallet lets it go, the name is free.
    expect(p.saveProfile(await signed({ name: null, issuedAt: now - 2 }), visitor("198.51.100.5"), now).ok).toBe(true);
    expect(p.saveProfile(await signedBy(other, { name: "Night Owl", issuedAt: now - 1 }), visitor("198.51.100.6"), now).ok).toBe(true);
  }, 60_000);

  it("limits each network to 5 saves a minute: an IPv6 /64 is one network", async () => {
    const { p } = await load();
    const now = Math.floor(Date.now() / 1000);
    // Five addresses in one /64, one save each: the sixth is refused.
    for (let i = 0; i < 5; i++) expect(p.saveProfile(await signed({ name: `Owl ${i}`, issuedAt: now - 50 + i }), visitor(`2001:db8:1:2::${i + 1}`), now).ok).toBe(true);
    expect(p.saveProfile(await signed({ name: "Owl 9", issuedAt: now - 1 }), visitor("2001:db8:1:2::ffff"), now)).toMatchObject({ ok: false, status: 429 });
    // Another network is not held to it.
    expect(p.saveProfile(await signed({ name: "Owl 10", issuedAt: now }), visitor("2001:db8:1:3::1"), now).ok).toBe(true);
  }, 60_000);

  it("a request with a bad signature spends no allowance", async () => {
    const { p } = await load();
    const now = Math.floor(Date.now() / 1000);
    const who = visitor("198.51.100.7");
    for (let i = 0; i < 20; i++) {
      const forged = { ...(await signed({ name: "Owl", issuedAt: now - 30 + i })), name: `Forged ${i}` };
      expect(p.saveProfile(forged, who, now)).toMatchObject({ ok: false, status: 401 });
    }
    expect(p.saveProfile(await signed({ name: "Real Owl", issuedAt: now }), who, now).ok).toBe(true);
  }, 60_000);

  it("caps saves from everyone together at 30 a minute", async () => {
    const { p, store } = await load([WALLET]);
    const now = Math.floor(Date.now() / 1000);
    const keys = Array.from({ length: 31 }, () => Keypair.generate());
    store.loadStore().events.push(...keys.map((k, i) => buy(k.publicKey.toBase58(), now - 500 + i)));
    for (let i = 0; i < 30; i++) expect(p.saveProfile(await signedBy(keys[i], { name: `Caller ${i}`, issuedAt: now }), visitor(`198.18.${i}.1`), now).ok).toBe(true);
    expect(p.saveProfile(await signedBy(keys[30], { name: "Caller 30", issuedAt: now }), visitor("198.18.99.1"), now)).toMatchObject({ ok: false, status: 429 });
    expect(p.PROFILE_ALL_PER_HOUR).toBe(300);
  }, 60_000);

  it("marks the store dirty for the keeper's next flush rather than writing it on every save", async () => {
    const { p } = await load();
    const now = Math.floor(Date.now() / 1000);
    const file = process.env.KEEPER_STORE_PATH!;
    expect(p.saveProfile(await signed({ name: "Quiet Owl", issuedAt: now }), visitor("198.51.100.8"), now).ok).toBe(true);
    expect(fs.existsSync(file)).toBe(false);
    expect((globalThis as { __airbagStore?: { dirty: boolean } }).__airbagStore?.dirty).toBe(true);
  }, 60_000);

  it("the operator hides a profile (the admin secret, from an allow-listed address); hidden stays hidden through new claims", async () => {
    const { p } = await load();
    const now = Math.floor(Date.now() / 1000);
    expect(p.saveProfile(await signed({ name: "Rude Name", issuedAt: now - 30 }), visitor("198.51.100.4"), now).ok).toBe(true);
    expect(p.adminHideProfile({ caller: visitor("198.51.100.4"), token: ADMIN_SECRET, wallet: WALLET, hidden: true, now })).toMatchObject({ ok: false, status: 403 });
    expect(p.adminHideProfile({ caller: visitor(ADMIN_IP), token: "wrong", wallet: WALLET, hidden: true, now })).toMatchObject({ ok: false, status: 401 });
    expect(p.adminHideProfile({ caller: visitor(ADMIN_IP), token: ADMIN_SECRET, wallet: WALLET, hidden: true, now })).toEqual({ ok: true, wallet: WALLET, hidden: true });
    expect(p.publicProfiles([WALLET])).toEqual({});
    expect(p.saveProfile(await signed({ name: "Another", issuedAt: now - 5 }), visitor("198.51.100.4"), now)).toEqual({ ok: true, profile: null });
    expect(p.publicProfiles([WALLET])).toEqual({});
    expect(p.adminHideProfile({ caller: visitor(ADMIN_IP), token: ADMIN_SECRET, wallet: WALLET, hidden: false, now }).ok).toBe(true);
    expect(p.publicProfiles([WALLET])[WALLET]?.name).toBe("Another");
  }, 60_000);

  it("GET /activity: limited per network, cached 10 s (rebuilt at once after a profile changes), profiles of its wallets only", async () => {
    const { p, store } = await load([WALLET]);
    const core = await import("../keeper/core");
    const now = Math.floor(Date.now() / 1000);
    // A profile kept for a wallet whose trades have left the window is not listed.
    store.loadStore().profiles = { [OTHER]: { name: "Gone Owl", colour: null, issuedAt: now - 100 } };
    expect(p.saveProfile(await signed({ name: "Here Owl", issuedAt: now }), visitor("198.51.100.10"), now).ok).toBe(true);
    const a = core.getActivity(1_000_000);
    expect(a.scope).toBe("window");
    expect(Object.keys(a.profiles)).toEqual([WALLET]);
    // Within 10 s the same answer is served, even with a new trade in the store.
    store.loadStore().events.push(buy(OTHER, now));
    expect(core.getActivity(1_000_000 + 9_000)).toBe(a);
    expect(core.getActivity(1_000_000 + 10_000)).not.toBe(a);
    // A profile change is seen at once.
    const b = core.getActivity(1_000_000 + 10_500);
    expect(p.saveProfile(await signed({ name: "Here Owl Two", issuedAt: now + 1 }), visitor("198.51.100.10"), now).ok).toBe(true);
    const c = core.getActivity(1_000_000 + 10_600);
    expect(c).not.toBe(b);
    expect(c.profiles[WALLET]?.name).toBe("Here Owl Two");
    expect(c.profiles[OTHER]?.name).toBe("Gone Owl");

    const scraper = visitor("2001:db8:9:9::1");
    for (let i = 0; i < p.ACTIVITY_PER_NET_PER_MINUTE; i++) expect(p.activityBreach(scraper, now)).toBeNull();
    expect(p.activityBreach(visitor("2001:db8:9:9::2"), now)).toMatchObject({ retryAfter: expect.any(Number) });
    expect(p.activityBreach(visitor("198.51.100.11"), now)).toBeNull();
    expect(p.activityBreach({ ipKey: "operator", operator: true }, now)).toBeNull();
  }, 60_000);
});
