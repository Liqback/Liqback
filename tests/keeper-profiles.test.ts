// The keeper keeps opt-in profiles (keeper/profiles.ts): a signed claim is checked again there, an older one never
// replaces a newer one, callers are rate-limited, and the operator can hide a profile behind the kill switch's gate.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import bs58 from "bs58";
import { Keypair } from "@solana/web3.js";
import { afterAll, describe, expect, it, vi } from "vitest";
import { hashIp, type Caller } from "../keeper/limits";
import { normalizeClaim, profileMessage } from "../src/lib/profile/name";
import { signWithSecretKey } from "../src/lib/profile/sign";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "liqback-profiles-"));
const saved = { ...process.env };
const ADMIN_SECRET = "s".repeat(40);
const ADMIN_IP = "203.0.113.7";

const load = async () => {
  vi.resetModules();
  delete (globalThis as { __airbagStore?: unknown }).__airbagStore;
  for (const k of ["NEXT_PUBLIC_SOLANA_CLUSTER", "NEXT_PUBLIC_USDC_MINT", "KEEPER_SECRET_KEY"]) delete process.env[k];
  Object.assign(process.env, { KEEPER_STORE_PATH: path.join(dir, `store-${Math.random()}.json`), KEEPER_ADMIN_TOKEN: ADMIN_SECRET, ADMIN_IP_ALLOWLIST: ADMIN_IP });
  return import("../keeper/profiles");
};
afterAll(() => {
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
  delete (globalThis as { __airbagStore?: unknown }).__airbagStore;
  fs.rmSync(dir, { recursive: true, force: true });
});

const visitor = (ip: string): Caller => ({ ipKey: hashIp(ip), operator: false });
const kp = Keypair.generate();
const WALLET = kp.publicKey.toBase58();
const SECRET = bs58.encode(kp.secretKey);
const signed = async (c: { name?: string | null; colour?: string | null; issuedAt: number }) => {
  const claim = normalizeClaim({ wallet: WALLET, ...c });
  return { ...claim, signature: await signWithSecretKey(SECRET, profileMessage(claim)) };
};

describe("keeper profiles", () => {
  it("keeps a signed name and colour, refuses a replay of an older claim, and clears on an empty claim", async () => {
    const p = await load();
    const now = Math.floor(Date.now() / 1000);
    const older = await signed({ name: "First", issuedAt: now - 60 });
    const newer = await signed({ name: "Night Owl", colour: "#3D6BFF", issuedAt: now - 10 });
    expect(p.saveProfile(newer, visitor("198.51.100.1"), now)).toEqual({ ok: true, profile: { name: "Night Owl", colour: "#3D6BFF", issuedAt: now - 10 } });
    expect(p.saveProfile(older, visitor("198.51.100.1"), now)).toMatchObject({ ok: false, status: 409 });
    expect(p.publicProfiles()).toEqual({ [WALLET]: { name: "Night Owl", colour: "#3D6BFF", issuedAt: now - 10 } });
    // A claim with a tampered name is refused, and changes nothing.
    expect(p.saveProfile({ ...(await signed({ name: "Owl", issuedAt: now - 5 })), name: "Someone else" }, visitor("198.51.100.1"), now)).toMatchObject({ ok: false, status: 401 });
    expect(p.saveProfile(await signed({ name: null, colour: null, issuedAt: now - 1 }), visitor("198.51.100.1"), now)).toEqual({ ok: true, profile: null });
    expect(p.publicProfiles()).toEqual({});
  }, 60_000);

  it("limits each caller to 5 saves a minute", async () => {
    const p = await load();
    const now = Math.floor(Date.now() / 1000);
    const who = visitor("198.51.100.2");
    for (let i = 0; i < 5; i++) expect(p.saveProfile(await signed({ name: `Owl ${i}`, issuedAt: now - 50 + i }), who, now).ok).toBe(true);
    expect(p.saveProfile(await signed({ name: "Owl 9", issuedAt: now - 1 }), who, now)).toMatchObject({ ok: false, status: 429 });
    // Another visitor is not held to it.
    expect(p.saveProfile(await signed({ name: "Owl 10", issuedAt: now }), visitor("198.51.100.3"), now).ok).toBe(true);
  }, 60_000);

  it("the operator hides a profile (the admin secret, from an allow-listed address); hidden stays hidden through new claims", async () => {
    const p = await load();
    const now = Math.floor(Date.now() / 1000);
    expect(p.saveProfile(await signed({ name: "Rude Name", issuedAt: now - 30 }), visitor("198.51.100.4"), now).ok).toBe(true);
    expect(p.adminHideProfile({ caller: visitor("198.51.100.4"), token: ADMIN_SECRET, wallet: WALLET, hidden: true, now })).toMatchObject({ ok: false, status: 403 });
    expect(p.adminHideProfile({ caller: visitor(ADMIN_IP), token: "wrong", wallet: WALLET, hidden: true, now })).toMatchObject({ ok: false, status: 401 });
    expect(p.adminHideProfile({ caller: visitor(ADMIN_IP), token: ADMIN_SECRET, wallet: WALLET, hidden: true, now })).toEqual({ ok: true, wallet: WALLET, hidden: true });
    expect(p.publicProfiles()).toEqual({});
    expect(p.saveProfile(await signed({ name: "Another", issuedAt: now - 5 }), visitor("198.51.100.4"), now)).toEqual({ ok: true, profile: null });
    expect(p.publicProfiles()).toEqual({});
    expect(p.adminHideProfile({ caller: visitor(ADMIN_IP), token: ADMIN_SECRET, wallet: WALLET, hidden: false, now }).ok).toBe(true);
    expect(p.publicProfiles()[WALLET]?.name).toBe("Another");
  }, 60_000);
});
