import { describe, expect, it } from "vitest";
import { Keypair, PublicKey, SystemProgram, Transaction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { errorText, neverSent, transportErrorCopy } from "@/lib/engine/guards";
import {
  adoptSigned,
  asAddress,
  connectSolflare,
  injectedSolflare,
  missingSolflareCopy,
  needsSignature,
  needsSolflareReconnect,
  signedBy,
  userRejected,
  walletError,
  type SolflareProvider,
} from "@/lib/solflare-core";

const BLOCKHASH = "11111111111111111111111111111111";
const owner = Keypair.generate();
const other = Keypair.generate();

const legacyTx = (payer: PublicKey) => {
  const tx = new Transaction({ feePayer: payer, recentBlockhash: BLOCKHASH });
  tx.add(SystemProgram.transfer({ fromPubkey: payer, toPubkey: other.publicKey, lamports: 1 }));
  return tx;
};
const v0Tx = (payer: PublicKey) =>
  new VersionedTransaction(
    new TransactionMessage({
      payerKey: payer,
      recentBlockhash: BLOCKHASH,
      instructions: [SystemProgram.transfer({ fromPubkey: payer, toPubkey: other.publicKey, lamports: 1 })],
    }).compileToV0Message(),
  );

/** A stand-in for `window.solflare` whose connect() does whatever the test says. */
const fakeProvider = (connect: () => Promise<unknown>, address: string | null = owner.publicKey.toBase58()): SolflareProvider => ({
  isSolflare: true,
  publicKey: address ? { toString: () => address } : null,
  connect,
  disconnect: async () => undefined,
  signTransaction: async (tx) => tx,
  signAllTransactions: async (txs) => txs,
});

describe("errorText: the message inside whatever a wallet threw", () => {
  it("reads Errors, strings and plain objects", () => {
    expect(errorText(new Error("boom"))).toBe("boom");
    expect(errorText("  plain  ")).toBe("plain");
    expect(errorText({ code: -32603, message: "Wallet is locked" })).toBe("Wallet is locked");
    expect(errorText({ error: { message: "inner reason" } })).toBe("inner reason");
    expect(errorText({ error: "as a string" })).toBe("as a string");
  });
  it("names a code-4001 refusal that carries no message", () => {
    expect(errorText({ code: 4001 })).toBe("User rejected the request.");
    expect(errorText({ code: 4001, message: "" })).toBe("User rejected the request.");
  });
  it("never returns [object Object], and is empty when there is nothing to read", () => {
    for (const v of [{}, { code: 1 }, null, undefined, 42, [], { message: 7 }]) {
      const t = errorText(v);
      expect(t).toBe("");
    }
  });
});

describe("refusals in the wallet", () => {
  it("are recognised however they arrive", () => {
    expect(userRejected(new Error("User rejected the request."))).toBe(true);
    expect(userRejected({ code: 4001, message: "Something unusual" })).toBe(true);
    expect(userRejected({ message: "Transaction cancelled" })).toBe(true);
    expect(userRejected("Request declined")).toBe(true);
    expect(userRejected(new Error("Wallet is locked"))).toBe(false);
    expect(userRejected({})).toBe(false);
  });
  it("become one sentence that the app maps to 'nothing was sent', with no on-chain recovery wait", () => {
    for (const thrown of [{ code: 4001 }, { code: 4001, message: "nope" }, new Error("User denied"), "Transaction cancelled"]) {
      const e = walletError(thrown);
      expect(e).toBeInstanceOf(Error);
      expect(neverSent(e.message)).toBe(true);
      expect(transportErrorCopy(e.message)).toBe("Signature cancelled in the wallet. Nothing was sent.");
    }
  });
  it("other wallet errors keep their reason, as a real Error, and count as never sent", () => {
    const e = walletError({ code: -32603, message: "Ledger device is locked" });
    expect(e.message).toBe("Solflare: Ledger device is locked");
    expect(neverSent(e.message)).toBe(true);
    expect(walletError({}).message).toBe("Solflare refused to sign and did not say why.");
    expect(neverSent(walletError(undefined).message)).toBe(true);
  });
});

describe("connectSolflare", () => {
  it("connects when Solflare approves", async () => {
    expect(await connectSolflare(fakeProvider(async () => true))).toEqual({ ok: true, address: owner.publicKey.toBase58() });
    // Older builds resolve with nothing, or with the provider itself: the address is what counts.
    expect((await connectSolflare(fakeProvider(async () => undefined))).ok).toBe(true);
  });
  it("a resolved `false` is the user declining, not a missing address", async () => {
    expect(await connectSolflare(fakeProvider(async () => false))).toEqual({
      ok: false,
      reason: "cancelled",
      message: "Connection was cancelled in Solflare.",
    });
  });
  it("a thrown refusal, as an Error or as a plain object, is a cancellation", async () => {
    const asError = await connectSolflare(fakeProvider(async () => Promise.reject(new Error("User rejected the request."))));
    const asObject = await connectSolflare(fakeProvider(async () => Promise.reject({ code: 4001 })));
    expect(asError).toMatchObject({ ok: false, reason: "cancelled" });
    expect(asObject).toMatchObject({ ok: false, reason: "cancelled" });
  });
  it("any other failure keeps its reason and never reads 'undefined'", async () => {
    const locked = await connectSolflare(fakeProvider(async () => Promise.reject({ message: "Wallet is locked" })));
    expect(locked).toEqual({ ok: false, reason: "failed", message: "Solflare: Wallet is locked" });
    const mute = await connectSolflare(fakeProvider(async () => Promise.reject({})));
    expect(mute).toMatchObject({ ok: false, reason: "failed" });
    expect(mute.ok ? "" : mute.message).not.toMatch(/undefined|\[object/);
  });
  it("an approval with no usable address is a failure, not a connection", async () => {
    expect(await connectSolflare(fakeProvider(async () => true, null))).toMatchObject({ ok: false, reason: "failed" });
    expect(await connectSolflare(fakeProvider(async () => true, "not-an-address"))).toMatchObject({ ok: false, reason: "failed" });
  });
  it("stops waiting when Solflare never answers, and a late approval still connects", async () => {
    let approve: (v: boolean) => void = () => undefined;
    const late: string[] = [];
    const p = fakeProvider(() => new Promise<boolean>((r) => (approve = r)));
    const outcome = await connectSolflare(p, { waitMs: 15, onLate: (a) => late.push(a) });
    expect(outcome).toMatchObject({ ok: false, reason: "no-answer" });
    expect(late).toEqual([]);
    approve(true);
    await new Promise((r) => setTimeout(r, 5));
    expect(late).toEqual([owner.publicKey.toBase58()]);
  });
  it("a late refusal after the wait changes nothing", async () => {
    let answer: (v: boolean) => void = () => undefined;
    const late: string[] = [];
    await connectSolflare(fakeProvider(() => new Promise<boolean>((r) => (answer = r))), { waitMs: 10, onLate: (a) => late.push(a) });
    answer(false);
    await new Promise((r) => setTimeout(r, 5));
    expect(late).toEqual([]);
  });
});

describe("what the wallet signed is checked before anything is sent", () => {
  it("a legacy transaction signed by the connected account comes back as one of ours", () => {
    const original = legacyTx(owner.publicKey);
    const signed = legacyTx(owner.publicKey);
    signed.partialSign(owner);
    // The extension hands back an object from its own copy of web3.js: only `serialize` is common ground.
    const foreign = { serialize: (o?: object) => signed.serialize(o as never) };
    const adopted = adoptSigned(original, foreign, owner.publicKey);
    expect(adopted).toBeInstanceOf(Transaction);
    expect(signedBy(adopted, owner.publicKey)).toBe(true);
    expect(adopted.verifySignatures()).toBe(true);
  });
  it("a versioned transaction signed by the connected account comes back as one of ours", () => {
    const original = v0Tx(owner.publicKey);
    const signed = v0Tx(owner.publicKey);
    signed.sign([owner]);
    const adopted = adoptSigned(original, { serialize: () => signed.serialize() }, owner.publicKey);
    expect(adopted).toBeInstanceOf(VersionedTransaction);
    expect(signedBy(adopted, owner.publicKey)).toBe(true);
  });
  it("nothing, or something that is not a transaction, is refused", () => {
    for (const junk of [undefined, null, "signed", 7, {}, { serialize: "no" }]) {
      expect(() => adoptSigned(legacyTx(owner.publicKey), junk, owner.publicKey)).toThrow(/did not return a signed transaction/);
    }
  });
  it("a transaction handed back unsigned is refused (legacy and versioned)", () => {
    expect(() => adoptSigned(legacyTx(owner.publicKey), legacyTx(owner.publicKey), owner.publicKey)).toThrow(/did not sign as/);
    expect(() => adoptSigned(v0Tx(owner.publicKey), v0Tx(owner.publicKey), owner.publicKey)).toThrow(/did not sign as/);
  });
  it("a transaction signed by a different account is refused", () => {
    const swapped = legacyTx(other.publicKey);
    swapped.partialSign(other);
    expect(() => adoptSigned(legacyTx(owner.publicKey), swapped, owner.publicKey)).toThrow(/did not sign as/);
    const swappedV0 = v0Tx(other.publicKey);
    swappedV0.sign([other]);
    expect(() => adoptSigned(v0Tx(owner.publicKey), swappedV0, owner.publicKey)).toThrow(/did not sign as/);
  });
  it("every refusal says nothing was sent, and skips the on-chain recovery wait", () => {
    const messages: string[] = [];
    for (const bad of [undefined, legacyTx(owner.publicKey)]) {
      try {
        adoptSigned(legacyTx(owner.publicKey), bad, owner.publicKey);
      } catch (e) {
        messages.push((e as Error).message);
      }
    }
    expect(messages).toHaveLength(2);
    for (const m of messages) {
      expect(m).toMatch(/Nothing was sent\.$/);
      expect(neverSent(m)).toBe(true);
      expect(m.length).toBeLessThan(160);
    }
  });
  it("needsSignature and signedBy agree on who has to sign", () => {
    expect(needsSignature(legacyTx(owner.publicKey), owner.publicKey)).toBe(true);
    expect(needsSignature(legacyTx(owner.publicKey), other.publicKey)).toBe(false);
    expect(needsSignature(v0Tx(owner.publicKey), owner.publicKey)).toBe(true);
    expect(needsSignature(v0Tx(owner.publicKey), other.publicKey)).toBe(false);
    const signed = v0Tx(owner.publicKey);
    signed.sign([owner]);
    expect(signedBy(signed, other.publicKey)).toBeNull();
    expect(signedBy(v0Tx(owner.publicKey), owner.publicKey)).toBe(false);
  });
});

describe("small pieces", () => {
  it("injectedSolflare only accepts a provider that says it is Solflare", () => {
    const p = fakeProvider(async () => true);
    expect(injectedSolflare({ solflare: p })).toBe(p);
    expect(injectedSolflare({ solflare: { ...p, isSolflare: false } })).toBeNull();
    expect(injectedSolflare({})).toBeNull();
    expect(injectedSolflare(null)).toBeNull();
  });
  it("asAddress accepts addresses and key-like objects, and nothing else", () => {
    const a = owner.publicKey.toBase58();
    expect(asAddress(a)).toBe(a);
    expect(asAddress(owner.publicKey)).toBe(a);
    expect(asAddress({ toString: () => a })).toBe(a);
    for (const bad of [null, undefined, "", "abc", {}, 12]) expect(asAddress(bad)).toBeNull();
  });
  it("the missing-extension message fits the device", () => {
    expect(missingSolflareCopy(false)).toMatch(/Install the extension/);
    expect(missingSolflareCopy(true)).toMatch(/Solflare app's browser/);
    for (const touch of [true, false]) expect(missingSolflareCopy(touch)).toMatch(/keep using the burner wallet/);
  });
  it("the reconnect prompt shows only for cover bought with the remembered Solflare wallet, while on the burner", () => {
    const sol = owner.publicKey.toBase58();
    const burner = other.publicKey.toBase58();
    const base = { walletKind: "burner" as const, lastSolflare: sol, activeWallet: burner, policyWallet: sol };
    expect(needsSolflareReconnect(base)).toBe(true);
    expect(needsSolflareReconnect({ ...base, walletKind: "solflare" })).toBe(false);
    expect(needsSolflareReconnect({ ...base, lastSolflare: null })).toBe(false);
    expect(needsSolflareReconnect({ ...base, policyWallet: burner })).toBe(false);
    expect(needsSolflareReconnect({ ...base, policyWallet: Keypair.generate().publicKey.toBase58() })).toBe(false);
    expect(needsSolflareReconnect({ ...base, policyWallet: undefined })).toBe(false);
    // The burner happens to be the same address: it can already act, nothing to reconnect.
    expect(needsSolflareReconnect({ ...base, activeWallet: sol })).toBe(false);
  });
});
