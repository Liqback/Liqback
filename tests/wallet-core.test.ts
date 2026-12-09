import { describe, expect, it } from "vitest";
import { ComputeBudgetProgram, Keypair, PublicKey, SystemProgram, Transaction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { errorText, neverSent, transportErrorCopy } from "@/lib/engine/guards";
import {
  asAddress,
  connectGate,
  DEVNET_CHAIN,
  LAST_WALLET_KEY,
  LAST_WALLET_NAME_KEY,
  missingWalletCopy,
  needsWalletReconnect,
  networkProblem,
  readRemembered,
  type WalletAccount,
  type WalletHandle,
} from "@/lib/wallet-core";
import { chainFromCluster } from "@/lib/wallet-standard";
import { adoptSigned, connectWallet, messageBytes, needsSignature, signChecked, signedBy, userRejected, walletError } from "@/lib/wallet-sign";

const BLOCKHASH = "11111111111111111111111111111111";
const owner = Keypair.generate();
const other = Keypair.generate();
const OWNER = owner.publicKey.toBase58();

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

/** A wallet whose connect() does whatever the test says. */
const fakeWallet = (connect: () => Promise<WalletAccount | null>, name = "Phantom"): Pick<WalletHandle, "name" | "connect"> => ({ name, connect });
const account = (address: string | null = OWNER, chains: string[] | null = [DEVNET_CHAIN]): WalletAccount => ({ address: address ?? "", chains });

describe("errorText: the message inside whatever a wallet threw", () => {
  it("reads Errors, strings and plain objects", () => {
    expect(errorText(new Error("boom"))).toBe("boom");
    expect(errorText("  plain  ")).toBe("plain");
    expect(errorText({ code: -32603, message: "Wallet is locked" })).toBe("Wallet is locked");
    expect(errorText({ error: { message: "inner reason" } })).toBe("inner reason");
  });
  it("names a code-4001 refusal that carries no message", () => {
    expect(errorText({ code: 4001 })).toBe("User rejected the request.");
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
      const e = walletError(thrown, "Backpack");
      expect(e).toBeInstanceOf(Error);
      expect(neverSent(e.message)).toBe(true);
      expect(transportErrorCopy(e.message)).toBe("Signature cancelled in the wallet. Nothing was sent.");
    }
  });
  it("other wallet errors keep their reason and the wallet's name, and count as never sent", () => {
    const e = walletError({ code: -32603, message: "Ledger device is locked" }, "Solflare");
    expect(e.message).toBe("Solflare: Ledger device is locked. Nothing was sent.");
    expect(neverSent(e.message)).toBe(true);
    expect(walletError({}, "Phantom").message).toBe("Phantom refused to sign and did not say why. Nothing was sent.");
    expect(neverSent(walletError(undefined, "Phantom").message)).toBe(true);
  });
  it("a wallet that refuses the devnet chain is told to switch to Devnet", () => {
    const e = walletError({ message: "Chain solana:devnet is not supported" }, "Phantom");
    expect(e.message).toMatch(/^Phantom refused the devnet network .*Switch Phantom to Devnet and try again\. Nothing was sent\.$/);
    expect(neverSent(e.message)).toBe(true);
  });
});

describe("the network check: devnet only", () => {
  it("passes an account that signs for devnet, and an injected one that names no chains", () => {
    expect(networkProblem("Phantom", ["solana:mainnet", "solana:devnet", "solana:testnet"])).toBeNull();
    expect(networkProblem("Solflare", null)).toBeNull();
    expect(networkProblem("Solflare", [])).toBeNull();
  });
  it("says plainly when a wallet is on mainnet, and that nothing was sent", () => {
    const m = networkProblem("Coinbase Wallet", ["solana:mainnet"]);
    expect(m).toBe("Coinbase Wallet reports Solana mainnet, not devnet. Liqback runs on devnet only: switch Coinbase Wallet to Devnet, or use the test wallet. Nothing was sent.");
    expect(neverSent(m!)).toBe(true);
    expect(networkProblem("Odd", ["solana:testnet"])).toMatch(/^Odd reports a network other than Solana devnet\./);
  });
});

describe("connectWallet", () => {
  it("connects when the wallet approves an account on devnet", async () => {
    expect(await connectWallet(fakeWallet(async () => account()))).toEqual({ ok: true, account: { address: OWNER, chains: [DEVNET_CHAIN] } });
  });
  it("nothing back is the user declining, named after the wallet", async () => {
    expect(await connectWallet(fakeWallet(async () => null, "Backpack"))).toEqual({
      ok: false,
      reason: "cancelled",
      message: "Connection was cancelled in Backpack.",
    });
  });
  it("a thrown refusal, as an Error or as a plain object, is a cancellation", async () => {
    expect(await connectWallet(fakeWallet(async () => Promise.reject(new Error("User rejected the request."))))).toMatchObject({ ok: false, reason: "cancelled" });
    expect(await connectWallet(fakeWallet(async () => Promise.reject({ code: 4001 })))).toMatchObject({ ok: false, reason: "cancelled" });
  });
  it("any other failure keeps its reason and never reads 'undefined'", async () => {
    expect(await connectWallet(fakeWallet(async () => Promise.reject({ message: "Wallet is locked" }), "Solflare"))).toEqual({
      ok: false,
      reason: "failed",
      message: "Solflare: Wallet is locked",
    });
    const mute = await connectWallet(fakeWallet(async () => Promise.reject({})));
    expect(mute.ok ? "" : mute.message).not.toMatch(/undefined|\[object/);
  });
  it("an account with no usable address is a failure, not a connection", async () => {
    expect(await connectWallet(fakeWallet(async () => account(null)))).toMatchObject({ ok: false, reason: "failed" });
    expect(await connectWallet(fakeWallet(async () => account("not-an-address")))).toMatchObject({ ok: false, reason: "failed" });
  });
  it("an account on mainnet only never connects, and the wallet is told why", async () => {
    const out = await connectWallet(fakeWallet(async () => account(OWNER, ["solana:mainnet"]), "Coinbase Wallet"));
    expect(out).toEqual({
      ok: false,
      reason: "network",
      message: "Coinbase Wallet reports Solana mainnet, not devnet. Liqback runs on devnet only: switch Coinbase Wallet to Devnet, or use the test wallet. Nothing was connected.",
    });
  });
  it("stops waiting when the wallet never answers, and a late approval still connects", async () => {
    let approve: (v: WalletAccount) => void = () => undefined;
    const late: string[] = [];
    const outcome = await connectWallet(fakeWallet(() => new Promise((r) => (approve = r))), { waitMs: 15, onLate: (a) => late.push(a.address) });
    expect(outcome).toMatchObject({ ok: false, reason: "no-answer", message: "Phantom did not answer. Open it and try again." });
    approve(account());
    await new Promise((r) => setTimeout(r, 5));
    expect(late).toEqual([OWNER]);
  });
  it("a late refusal after the wait changes nothing", async () => {
    let answer: (v: WalletAccount | null) => void = () => undefined;
    const late: string[] = [];
    await connectWallet(fakeWallet(() => new Promise((r) => (answer = r))), { waitMs: 10, onLate: (a) => late.push(a.address) });
    answer(null);
    await new Promise((r) => setTimeout(r, 5));
    expect(late).toEqual([]);
  });
});

describe("what the wallet signed is checked before anything is sent", () => {
  it("a legacy transaction signed by the connected account comes back as one of ours (object or bytes)", () => {
    const original = legacyTx(owner.publicKey);
    const expected = messageBytes(original);
    const signed = legacyTx(owner.publicKey);
    signed.partialSign(owner);
    // An injected wallet hands back an object from its own copy of web3.js: only `serialize` is common ground.
    const foreign = { serialize: (o?: object) => signed.serialize(o as never) };
    const adopted = adoptSigned(original, expected, foreign, owner.publicKey, "Solflare");
    expect(adopted).toBeInstanceOf(Transaction);
    expect(signedBy(adopted, owner.publicKey)).toBe(true);
    expect(adopted.verifySignatures()).toBe(true);
    // A Wallet Standard wallet hands back bytes.
    expect(adoptSigned(original, expected, new Uint8Array(signed.serialize()), owner.publicKey, "Phantom").verifySignatures()).toBe(true);
  });
  it("a versioned transaction signed by the connected account comes back as one of ours", () => {
    const original = v0Tx(owner.publicKey);
    const signed = v0Tx(owner.publicKey);
    signed.sign([owner]);
    const adopted = adoptSigned(original, messageBytes(original), signed.serialize(), owner.publicKey, "Phantom");
    expect(adopted).toBeInstanceOf(VersionedTransaction);
    expect(signedBy(adopted, owner.publicKey)).toBe(true);
  });
  it("nothing, or something that is not a transaction, is refused", () => {
    const tx = legacyTx(owner.publicKey);
    for (const junk of [undefined, null, "signed", 7, {}, { serialize: "no" }, new Uint8Array()]) {
      expect(() => adoptSigned(tx, messageBytes(tx), junk, owner.publicKey, "Phantom")).toThrow(/^Phantom did not return a signed transaction/);
    }
    expect(() => adoptSigned(tx, messageBytes(tx), new Uint8Array([1, 2, 3]), owner.publicKey, "Phantom")).toThrow(/could not read/);
  });
  it("a transaction the wallet changed is refused, even when it is signed: a fee instruction added, or the payee swapped", () => {
    const original = legacyTx(owner.publicKey);
    const expected = messageBytes(original);
    const withFee = legacyTx(owner.publicKey);
    withFee.instructions.unshift(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 50_000 }));
    withFee.partialSign(owner);
    expect(() => adoptSigned(original, expected, withFee.serialize(), owner.publicKey, "Phantom")).toThrow(
      "Phantom changed the transaction before signing it. Liqback sends only what it showed you. Nothing was sent.",
    );
    const redirected = new Transaction({ feePayer: owner.publicKey, recentBlockhash: BLOCKHASH });
    redirected.add(SystemProgram.transfer({ fromPubkey: owner.publicKey, toPubkey: Keypair.generate().publicKey, lamports: 1 }));
    redirected.partialSign(owner);
    expect(() => adoptSigned(original, expected, redirected.serialize(), owner.publicKey, "Phantom")).toThrow(/changed the transaction/);
  });
  it("a transaction handed back unsigned is refused (legacy and versioned)", () => {
    const l = legacyTx(owner.publicKey);
    expect(() => adoptSigned(l, messageBytes(l), legacyTx(owner.publicKey), owner.publicKey, "Solflare")).toThrow(/^Solflare did not sign as/);
    const v = v0Tx(owner.publicKey);
    expect(() => adoptSigned(v, messageBytes(v), v0Tx(owner.publicKey).serialize(), owner.publicKey, "Phantom")).toThrow(/did not sign as/);
  });
  it("a transaction signed by a different account is refused", () => {
    const l = legacyTx(owner.publicKey);
    const swapped = legacyTx(other.publicKey);
    swapped.partialSign(other);
    // Another payer is another message as well: refused before the signature is even looked at.
    expect(() => adoptSigned(l, messageBytes(l), swapped, owner.publicKey, "Phantom")).toThrow(/changed the transaction|did not sign as/);
  });
  it("every refusal says nothing was sent, and skips the on-chain recovery wait", () => {
    const messages: string[] = [];
    const tx = legacyTx(owner.publicKey);
    for (const bad of [undefined, legacyTx(owner.publicKey), new Uint8Array([9])]) {
      try {
        adoptSigned(tx, messageBytes(tx), bad, owner.publicKey, "Backpack");
      } catch (e) {
        messages.push((e as Error).message);
      }
    }
    expect(messages).toHaveLength(3);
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
    const signed = v0Tx(owner.publicKey);
    signed.sign([owner]);
    expect(signedBy(signed, other.publicKey)).toBeNull();
    expect(signedBy(v0Tx(owner.publicKey), owner.publicKey)).toBe(false);
  });
});

describe("signChecked: the one way a connected wallet signs", () => {
  const signer = (behave: (txs: (Transaction | VersionedTransaction)[]) => Promise<unknown[]>) => ({ name: "Phantom", signTransactions: behave });
  it("asks nothing of a wallet whose account is on mainnet", async () => {
    let asked = 0;
    const w = signer(async (txs) => {
      asked += 1;
      return txs;
    });
    await expect(signChecked(w, account(OWNER, ["solana:mainnet"]), owner.publicKey, [legacyTx(owner.publicKey)])).rejects.toThrow(/^Phantom reports Solana mainnet, not devnet\./);
    expect(asked).toBe(0);
  });
  it("measures the transaction before the wallet sees it: a change made in place is caught", async () => {
    const w = signer(async (txs) => {
      const tx = txs[0] as Transaction;
      tx.instructions.unshift(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1 }));
      tx.partialSign(owner);
      return [tx];
    });
    await expect(signChecked(w, account(), owner.publicKey, [legacyTx(owner.publicKey)])).rejects.toThrow(/changed the transaction/);
  });
  it("a short answer for several transactions sends none of them", async () => {
    const w = signer(async (txs) => txs.slice(1));
    await expect(signChecked(w, account(), owner.publicKey, [legacyTx(owner.publicKey), legacyTx(owner.publicKey)])).rejects.toThrow(
      "Phantom did not return every signed transaction. Nothing was sent.",
    );
  });
});

describe("small pieces", () => {
  it("asAddress accepts addresses and key-like objects, and nothing else", () => {
    expect(asAddress(OWNER)).toBe(OWNER);
    expect(asAddress(owner.publicKey)).toBe(OWNER);
    expect(asAddress({ toString: () => OWNER })).toBe(OWNER);
    for (const bad of [null, undefined, "", "abc", {}, 12]) expect(asAddress(bad)).toBeNull();
  });
  it("the missing-wallet message names the wallet and fits the device", () => {
    expect(missingWalletCopy("Backpack", false)).toBe("Backpack was not found in this browser. Install it, or keep using the test wallet.");
    expect(missingWalletCopy("Phantom", true)).toMatch(/open this page in the Phantom app's browser/);
  });
  it("the remembered wallet keeps the Solflare-only key, and a bare address from then reads as Solflare", () => {
    expect(LAST_WALLET_KEY).toBe("airbag.solflare.last");
    const store = (m: Record<string, string>) => (k: string) => m[k] ?? null;
    expect(readRemembered(store({ [LAST_WALLET_KEY]: OWNER }))).toEqual({ address: OWNER, name: "Solflare" });
    expect(readRemembered(store({ [LAST_WALLET_KEY]: OWNER, [LAST_WALLET_NAME_KEY]: "Backpack" }))).toEqual({ address: OWNER, name: "Backpack" });
    expect(readRemembered(store({ [LAST_WALLET_KEY]: "junk", [LAST_WALLET_NAME_KEY]: "Backpack" }))).toBeNull();
    expect(readRemembered(store({}))).toBeNull();
    expect(
      readRemembered(() => {
        throw new Error("storage disabled");
      }),
    ).toBeNull();
  });
  it("the reconnect prompt shows only for cover bought with the remembered wallet, while on the test wallet", () => {
    const mine = OWNER;
    const burner = other.publicKey.toBase58();
    const base = { walletKind: "burner" as const, lastWallet: mine, activeWallet: burner, policyWallet: mine };
    expect(needsWalletReconnect(base)).toBe(true);
    expect(needsWalletReconnect({ ...base, walletKind: "connected" })).toBe(false);
    expect(needsWalletReconnect({ ...base, lastWallet: null })).toBe(false);
    expect(needsWalletReconnect({ ...base, policyWallet: burner })).toBe(false);
    expect(needsWalletReconnect({ ...base, policyWallet: undefined })).toBe(false);
    expect(needsWalletReconnect({ ...base, activeWallet: mine })).toBe(false);
  });
});

describe("a late yes connects only while that wallet is still the user's choice", () => {
  it("lets the wallet the user is waiting on connect, including after asking it again", () => {
    const gate = connectGate();
    expect(gate.idle()).toBe(true);
    expect(gate.mayAdopt("Phantom")).toBe(false);
    gate.begin("Phantom");
    expect(gate.idle()).toBe(false);
    expect(gate.mayAdopt("Phantom")).toBe(true);
    expect(gate.mayAdopt("phantom ")).toBe(true);
    gate.begin("Phantom");
    expect(gate.mayAdopt("Phantom")).toBe(true);
  });
  it("ignores the first wallet's yes once the user has picked another wallet", () => {
    const gate = connectGate();
    gate.begin("Phantom");
    gate.begin("Backpack");
    expect(gate.mayAdopt("Phantom")).toBe(false);
    expect(gate.mayAdopt("Backpack")).toBe(true);
  });
  it("ignores it once the user chose the test wallet, disconnected, or another wallet connected", () => {
    const gate = connectGate();
    gate.begin("Phantom");
    gate.cancel();
    expect(gate.mayAdopt("Phantom")).toBe(false);
    expect(gate.idle()).toBe(true);
  });
  it("the hook adopts a late or slow yes only through the gate, and the picker's test wallet cancels it", async () => {
    const { readFileSync } = await import("node:fs");
    const hook = readFileSync("src/lib/use-wallet.ts", "utf8");
    expect(hook).toMatch(/onLate:\s*\(account\)\s*=>\s*\{\s*if \(inFlightCount\("tx:"\) === 0 && gate\.mayAdopt\(h\.name\)\) adopt\(h, account\);/);
    expect(hook).toMatch(/if \(outcome\.ok\) \{\s*\/\/[^\n]*\s*if \(!gate\.mayAdopt\(h\.name\)\) return false;\s*adopt\(h, outcome\.account\);/);
    expect(hook).toMatch(/const cancelPending = useCallback\(\(\) => \{\s*attempt\.current \+= 1;\s*gate\.cancel\(\);/);
    expect(hook).toMatch(/const disconnect = useCallback\(async \(\) => \{\s*attempt\.current \+= 1;\s*gate\.cancel\(\);/);
    const picker = readFileSync("src/components/WalletPicker.tsx", "utf8");
    expect(picker).toMatch(/const useTestWallet = \(\) => \{\s*\/\/[^\n]*\s*cancelPending\(\);/);
  });
  it("a late yes from a wallet the user moved away from is dropped; one from the wallet still chosen is kept", async () => {
    // The same wiring as the hook: connectWallet's onLate goes through the gate.
    const gate = connectGate();
    const adopted: string[] = [];
    let approve: (a: WalletAccount) => void = () => undefined;
    const slow = fakeWallet(() => new Promise<WalletAccount>((r) => (approve = r)), "Phantom");
    gate.begin("Phantom");
    const first = connectWallet(slow, { waitMs: 5, onLate: (a) => gate.mayAdopt("Phantom") && adopted.push(`Phantom ${a.address}`) });
    expect(await first).toMatchObject({ ok: false, reason: "no-answer" });
    gate.begin("Backpack"); // the user moved on
    approve(account());
    await new Promise((r) => setTimeout(r, 0));
    expect(adopted).toEqual([]);

    let approveAgain: (a: WalletAccount) => void = () => undefined;
    const slowAgain = fakeWallet(() => new Promise<WalletAccount>((r) => (approveAgain = r)), "Phantom");
    gate.begin("Phantom");
    expect(await connectWallet(slowAgain, { waitMs: 5, onLate: (a) => gate.mayAdopt("Phantom") && adopted.push(`Phantom ${a.address}`) })).toMatchObject({ ok: false });
    approveAgain(account());
    await new Promise((r) => setTimeout(r, 0));
    expect(adopted).toEqual([`Phantom ${OWNER}`]);
  });
});

describe("the network a wallet names for itself", () => {
  it("reads genesis hashes, cluster words, chains and { genesisHash } answers", () => {
    expect(chainFromCluster("EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG")).toBe(DEVNET_CHAIN);
    expect(chainFromCluster({ genesisHash: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d" })).toBe("solana:mainnet");
    expect(chainFromCluster("mainnet-beta")).toBe("solana:mainnet");
    expect(chainFromCluster("Devnet")).toBe(DEVNET_CHAIN);
    expect(chainFromCluster({ cluster: "testnet" })).toBe("solana:testnet");
    expect(chainFromCluster("solana:devnet")).toBe(DEVNET_CHAIN);
    expect(chainFromCluster("localnet")).toBeNull();
    expect(chainFromCluster(undefined)).toBeNull();
    expect(chainFromCluster(42)).toBeNull();
  });
  it("a wallet that names mainnet is refused even when its account lists every chain", async () => {
    const w = { ...fakeWallet(async () => account(OWNER, [DEVNET_CHAIN, "solana:mainnet"]), "Solflare"), network: async () => ["solana:mainnet"] };
    expect(await connectWallet(w)).toMatchObject({ ok: false, reason: "network", message: expect.stringMatching(/^Solflare reports Solana mainnet, not devnet\..*Nothing was connected\.$/) });
    const signer = { name: "Solflare", signTransactions: async <T,>(t: T[]) => t, network: async () => ["solana:mainnet"] };
    await expect(signChecked(signer, account(OWNER, null), owner.publicKey, [legacyTx(owner.publicKey)])).rejects.toThrow(/^Solflare reports Solana mainnet, not devnet\./);
  });
  it("a wallet that names devnet connects even when its account lists no chains; one that cannot say is taken at its word", async () => {
    const devnet = { ...fakeWallet(async () => account(OWNER, null), "Solflare"), network: async () => [DEVNET_CHAIN] };
    expect(await connectWallet(devnet)).toMatchObject({ ok: true });
    const broken = { ...fakeWallet(async () => account(OWNER, null), "Solflare"), network: async () => Promise.reject(new Error("no")) };
    expect(await connectWallet(broken)).toMatchObject({ ok: true });
  });
  it("the refusal says what the wallet reports, not that Liqback knows its network", () => {
    expect(networkProblem("Phantom", ["solana:mainnet"])).toMatch(/^Phantom reports Solana mainnet, not devnet\./);
    expect(networkProblem("Phantom", ["solana:mainnet"])).not.toMatch(/ is on /);
  });
});
