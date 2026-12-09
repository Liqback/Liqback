// A mock Wallet Standard wallet, driven through the same pieces the page uses: discovery, connect, sign,
// reject, disconnect, an account switch, and a wallet on the wrong network.
import { describe, expect, it } from "vitest";
import type { Wallet, WalletAccount as StandardAccount } from "@wallet-standard/base";
import { ComputeBudgetProgram, Keypair, SystemProgram, Transaction, TransactionMessage, VersionedTransaction, type PublicKey } from "@solana/web3.js";
import { neverSent, transportErrorCopy } from "@/lib/engine/guards";
import { DEVNET_CHAIN, networkProblem, type WalletAccount } from "@/lib/wallet-core";
import { connectWallet, signChecked } from "@/lib/wallet-sign";
import { injectedProviders, isSolanaWallet, solanaWallets, standardHandle, watchWallets, type WalletsApi } from "@/lib/wallet-standard";
import { catalogEntry, MORE_CATALOG, walletCatalog, walletsToGet, WALLET_CATALOG } from "@/lib/wallet-catalog";

const BLOCKHASH = "11111111111111111111111111111111";
const ALL_CHAINS = ["solana:mainnet", "solana:devnet", "solana:testnet"];

type SignMode = "approve" | "reject" | "tamper" | "blank" | "throw";

/** A Wallet Standard wallet with the features Liqback uses, whose answers each test sets. */
function mockWallet(opts: { name?: string; chains?: string[]; versions?: ("legacy" | 0)[]; trusted?: boolean } = {}) {
  const keys = [Keypair.generate(), Keypair.generate()];
  let chains = opts.chains ?? ALL_CHAINS;
  const listeners = new Set<(p: { accounts?: readonly StandardAccount[]; chains?: readonly string[] }) => void>();
  const ctl = { sign: "approve" as SignMode, connect: "approve" as "approve" | "reject" | "nothing", prompts: 0, signCalls: 0, inputs: [] as { chain?: string; account: StandardAccount }[] };
  let current = 0;
  let accounts: StandardAccount[] = [];
  const accountFor = (k: Keypair): StandardAccount => ({
    address: k.publicKey.toBase58(),
    publicKey: k.publicKey.toBytes(),
    chains: chains as `${string}:${string}`[],
    features: ["solana:signTransaction"],
  });
  const emit = (p: { accounts?: readonly StandardAccount[]; chains?: readonly string[] }) => listeners.forEach((l) => l(p));
  let trusted = opts.trusted ?? false;

  const signOne = (bytes: Uint8Array): Uint8Array => {
    const k = keys[current];
    if (ctl.sign === "blank") return bytes;
    if (ctl.sign === "tamper") {
      // What a wallet that adds a priority fee would hand back: signed, but not the transaction it was given.
      const tx = Transaction.from(bytes);
      tx.instructions.unshift(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 10_000 }));
      tx.signatures = [];
      tx.partialSign(k);
      return new Uint8Array(tx.serialize({ requireAllSignatures: false }));
    }
    const tx = VersionedTransaction.deserialize(bytes);
    tx.sign([k]);
    return tx.serialize();
  };

  const wallet = {
    version: "1.0.0" as const,
    name: opts.name ?? "Mock Wallet",
    icon: "data:image/svg+xml;base64,PHN2Zy8+" as const,
    get chains() {
      return chains as `${string}:${string}`[];
    },
    get accounts() {
      return accounts;
    },
    features: {
      "standard:connect": {
        version: "1.0.0",
        connect: async (input?: { silent?: boolean }) => {
          if (input?.silent) return { accounts: trusted ? (accounts = [accountFor(keys[current])]) : [] };
          ctl.prompts += 1;
          if (ctl.connect === "reject") throw { code: 4001, message: "User rejected the request." };
          if (ctl.connect === "nothing") return { accounts: [] };
          trusted = true;
          accounts = [accountFor(keys[current])];
          emit({ accounts });
          return { accounts };
        },
      },
      "standard:disconnect": {
        version: "1.0.0",
        disconnect: async () => {
          accounts = [];
          emit({ accounts });
        },
      },
      "standard:events": {
        version: "1.0.0",
        on: (_event: "change", l: (p: { accounts?: readonly StandardAccount[] }) => void) => {
          listeners.add(l);
          return () => listeners.delete(l);
        },
      },
      "solana:signTransaction": {
        version: "1.0.0",
        supportedTransactionVersions: opts.versions ?? ["legacy", 0],
        signTransaction: async (...inputs: { account: StandardAccount; transaction: Uint8Array; chain?: string }[]) => {
          ctl.signCalls += 1;
          ctl.inputs.push(...inputs);
          if (ctl.sign === "reject") throw { code: 4001, message: "User rejected the request." };
          if (ctl.sign === "throw") throw { code: -32603, message: "Ledger device is locked" };
          return inputs.map((i) => ({ signedTransaction: signOne(i.transaction) }));
        },
      },
    },
  };

  return {
    wallet: wallet as unknown as Wallet,
    ctl,
    key: () => keys[current].publicKey,
    /** The user picks the other account in the wallet. */
    switchAccount() {
      current = 1 - current;
      accounts = [accountFor(keys[current])];
      emit({ accounts });
    },
    /** The user switches the wallet's network. */
    switchChains(next: string[]) {
      chains = next;
      accounts = accounts.map((a) => ({ ...a, chains: next as `${string}:${string}`[] }));
      emit({ accounts, chains: next });
    },
  };
}

/** A `getWallets()` stand-in. */
function walletsApi(initial: Wallet[]) {
  const list = [...initial];
  const on = { register: new Set<() => void>(), unregister: new Set<() => void>() };
  const api: WalletsApi = {
    get: () => list,
    on: (event, l) => {
      on[event].add(l as () => void);
      return () => on[event].delete(l as () => void);
    },
  };
  return {
    api,
    register(w: Wallet) {
      list.push(w);
      on.register.forEach((l) => l());
    },
  };
}

const cover = (payer: PublicKey) => {
  // Shaped like the pm-AMM SDK's transactions: a compute-unit limit first, then the instruction.
  const tx = new Transaction({ feePayer: payer, recentBlockhash: BLOCKHASH });
  tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }));
  tx.add(SystemProgram.transfer({ fromPubkey: payer, toPubkey: Keypair.generate().publicKey, lamports: 1 }));
  return tx;
};

async function connected(m: ReturnType<typeof mockWallet>) {
  const h = standardHandle(m.wallet);
  const out = await connectWallet(h);
  if (!out.ok) throw new Error(out.message);
  return { h, account: out.account };
}

describe("discovery: any Solana wallet that registers", () => {
  it("keeps standard wallets that connect, sign Solana transactions and offer a Solana chain", () => {
    expect(isSolanaWallet(mockWallet().wallet)).toBe(true);
    const evmOnly = mockWallet({ chains: ["eip155:1"] }).wallet;
    expect(isSolanaWallet(evmOnly)).toBe(false);
    const noSign = { ...mockWallet().wallet, features: { "standard:connect": { version: "1.0.0", connect: async () => ({ accounts: [] }) } } } as unknown as Wallet;
    expect(isSolanaWallet(noSign)).toBe(false);
  });
  it("lists each wallet once, in the order it registered, with its own name and icon, and follows new ones", () => {
    const { api, register } = walletsApi([mockWallet({ name: "Phantom" }).wallet, mockWallet({ name: "Backpack" }).wallet]);
    expect(solanaWallets(api, null).map((h) => [h.name, h.kind, h.icon?.slice(0, 10)])).toEqual([
      ["Phantom", "standard", "data:image"],
      ["Backpack", "standard", "data:image"],
    ]);
    let seen = 0;
    const off = watchWallets(() => (seen += 1), api);
    register(mockWallet({ name: "Solflare" }).wallet);
    expect(seen).toBe(1);
    expect(solanaWallets(api, null).map((h) => h.name)).toEqual(["Phantom", "Backpack", "Solflare"]);
    off();
    register(mockWallet({ name: "Glow" }).wallet);
    expect(seen).toBe(1);
  });
  it("uses an injected provider only for a wallet that did not register, and only one that says which wallet it is", () => {
    const solflare = { isSolflare: true, connect: async () => true, disconnect: async () => undefined, signTransaction: async (t: unknown) => t, signAllTransactions: async (t: unknown) => t };
    const phantom = { ...solflare, isSolflare: undefined, isPhantom: true };
    const win = { solflare, phantom: { solana: phantom } };
    expect(injectedProviders(win).map((p) => p.name)).toEqual(["Solflare", "Phantom"]);
    expect(injectedProviders({ solflare: { ...solflare, isSolflare: false } })).toEqual([]);
    expect(injectedProviders(null)).toEqual([]);
    // Phantom registers as a standard wallet: its injected provider is not listed a second time.
    const { api } = walletsApi([mockWallet({ name: "Phantom" }).wallet]);
    expect(solanaWallets(api, win).map((h) => [h.name, h.kind])).toEqual([
      ["Phantom", "standard"],
      ["Solflare", "injected"],
    ]);
  });
  it("a remembered wallet is picked up silently only if it already trusts the site: no window opens either way", async () => {
    const fresh = mockWallet();
    expect(await standardHandle(fresh.wallet).connect(true)).toBeNull();
    const trusted = mockWallet({ trusted: true });
    expect(await standardHandle(trusted.wallet).connect(true)).toEqual({ address: trusted.key().toBase58(), chains: ALL_CHAINS });
    expect(fresh.ctl.prompts + trusted.ctl.prompts).toBe(0);
  });
});

describe("connect", () => {
  it("connects an account that signs for devnet", async () => {
    const m = mockWallet({ name: "Phantom" });
    const { h, account } = await connected(m);
    expect(account).toEqual({ address: m.key().toBase58(), chains: ALL_CHAINS });
    expect(h.current()).toEqual(account);
    expect(m.ctl.prompts).toBe(1);
  });
  it("a refusal in the wallet, or no account back, is a cancellation named after the wallet", async () => {
    const m = mockWallet({ name: "Backpack" });
    m.ctl.connect = "reject";
    expect(await connectWallet(standardHandle(m.wallet))).toEqual({ ok: false, reason: "cancelled", message: "Connection was cancelled in Backpack." });
    m.ctl.connect = "nothing";
    expect(await connectWallet(standardHandle(m.wallet))).toMatchObject({ ok: false, reason: "cancelled" });
  });
});

describe("sign", () => {
  it("signs exactly the transaction Liqback built, for devnet, as the connected account", async () => {
    const m = mockWallet({ name: "Phantom" });
    const { h, account } = await connected(m);
    const tx = cover(m.key());
    const before = tx.serializeMessage();
    const [signed] = await signChecked(h, account, m.key(), [tx]);
    expect(signed).toBeInstanceOf(Transaction);
    expect(signed.verifySignatures()).toBe(true);
    expect(Buffer.from(signed.serializeMessage()).equals(before)).toBe(true);
    // One request, for devnet, with the account the wallet connected.
    expect(m.ctl.signCalls).toBe(1);
    expect(m.ctl.inputs.map((i) => [i.chain, i.account.address])).toEqual([[DEVNET_CHAIN, m.key().toBase58()]]);
  });
  it("signs several in one request, and versioned transactions too", async () => {
    const m = mockWallet();
    const { h, account } = await connected(m);
    const v0 = new VersionedTransaction(
      new TransactionMessage({ payerKey: m.key(), recentBlockhash: BLOCKHASH, instructions: cover(m.key()).instructions }).compileToV0Message(),
    );
    const out = await signChecked(h, account, m.key(), [cover(m.key()), v0]);
    expect(out[0]).toBeInstanceOf(Transaction);
    expect(out[1]).toBeInstanceOf(VersionedTransaction);
    expect(m.ctl.signCalls).toBe(1);
  });
  it("a refusal says so and that nothing was sent", async () => {
    const m = mockWallet();
    const { h, account } = await connected(m);
    m.ctl.sign = "reject";
    const err = await signChecked(h, account, m.key(), [cover(m.key())]).catch((e: Error) => e);
    expect((err as Error).message).toBe("User rejected the request.");
    expect(transportErrorCopy((err as Error).message)).toBe("Signature cancelled in the wallet. Nothing was sent.");
  });
  it("any other wallet error keeps its reason and counts as never sent", async () => {
    const m = mockWallet({ name: "Solflare" });
    const { h, account } = await connected(m);
    m.ctl.sign = "throw";
    await expect(signChecked(h, account, m.key(), [cover(m.key())])).rejects.toThrow("Solflare: Ledger device is locked. Nothing was sent.");
  });
  it("a changed transaction, or one handed back unsigned, is refused before anything is sent", async () => {
    const m = mockWallet({ name: "Phantom" });
    const { h, account } = await connected(m);
    m.ctl.sign = "tamper";
    await expect(signChecked(h, account, m.key(), [cover(m.key())])).rejects.toThrow(/^Phantom changed the transaction before signing it\./);
    m.ctl.sign = "blank";
    await expect(signChecked(h, account, m.key(), [cover(m.key())])).rejects.toThrow(/^Phantom did not sign as /);
  });
  it("a wallet that cannot sign versioned transactions says so, and is not asked", async () => {
    const m = mockWallet({ versions: ["legacy"] });
    const { h, account } = await connected(m);
    const v0 = new VersionedTransaction(new TransactionMessage({ payerKey: m.key(), recentBlockhash: BLOCKHASH, instructions: [] }).compileToV0Message());
    const err = (await signChecked(h, account, m.key(), [v0]).catch((e: Error) => e)) as Error;
    expect(err.message).toMatch(/cannot sign this kind of transaction.*Nothing was sent\.$/);
    expect(neverSent(err.message)).toBe(true);
    expect(m.ctl.signCalls).toBe(0);
  });
});

describe("disconnect and account switches", () => {
  it("disconnecting in the wallet tells the page, and nothing can be signed as that account after it", async () => {
    const m = mockWallet();
    const { h, account } = await connected(m);
    const seen: (WalletAccount | null)[] = [];
    const off = h.onChange((a) => seen.push(a));
    await h.disconnect();
    expect(seen).toEqual([null]);
    expect(h.current()).toBeNull();
    await expect(signChecked(h, account, m.key(), [cover(m.key())])).rejects.toThrow(/is no longer connected\. Reconnect it\. Nothing was sent\.$/);
    expect(m.ctl.signCalls).toBe(0);
    off();
  });
  it("an account switch inside the wallet is followed, and the old account can no longer sign", async () => {
    const m = mockWallet();
    const { h, account } = await connected(m);
    const old = m.key();
    const seen: (string | null)[] = [];
    h.onChange((a) => seen.push(a?.address ?? null));
    m.switchAccount();
    expect(seen).toEqual([m.key().toBase58()]);
    await expect(signChecked(h, account, old, [cover(old)])).rejects.toThrow(/no longer connected/);
  });
});

describe("network mismatch: devnet only", () => {
  it("a wallet that offers mainnet only never connects, and says why", async () => {
    const m = mockWallet({ name: "Coinbase Wallet", chains: ["solana:mainnet"] });
    const out = await connectWallet(standardHandle(m.wallet));
    expect(out).toMatchObject({ ok: false, reason: "network" });
    expect(out.ok ? "" : out.message).toMatch(/^Coinbase Wallet reports Solana mainnet, not devnet\. Liqback runs on devnet only/);
  });
  it("a wallet switched to mainnet after connecting is said to be on mainnet, and is asked to sign nothing", async () => {
    const m = mockWallet({ name: "Phantom" });
    const { h } = await connected(m);
    let latest: WalletAccount | null = null;
    h.onChange((a) => (latest = a));
    m.switchChains(["solana:mainnet"]);
    expect(latest).not.toBeNull();
    expect(networkProblem(h.name, latest!.chains)).toMatch(/^Phantom reports Solana mainnet, not devnet\./);
    await expect(signChecked(h, latest!, m.key(), [cover(m.key())])).rejects.toThrow(/^Phantom reports Solana mainnet, not devnet\..*Nothing was sent\.$/);
    expect(m.ctl.signCalls).toBe(0);
  });
});

describe("the wallets to get", () => {
  const page = { href: "https://liqback.fun/cover?x=1", origin: "https://liqback.fun" };
  it("names the four, minus the ones installed", () => {
    expect(WALLET_CATALOG.map((w) => w.name)).toEqual(["Phantom", "Solflare", "Backpack", "Coinbase Wallet"]);
    expect(walletsToGet(["phantom", "Backpack"], false, page).map((w) => w.name)).toEqual(["Solflare", "Coinbase Wallet"]);
  });
  it("on a phone, opens this page in the wallet's own browser where the wallet documents a link", () => {
    const links = Object.fromEntries(walletsToGet([], true, page).map((w) => [w.name, w.openUrl]));
    expect(links.Phantom).toBe("https://phantom.com/ul/browse/https%3A%2F%2Fliqback.fun%2Fcover%3Fx%3D1?ref=https%3A%2F%2Fliqback.fun");
    expect(links.Solflare).toBe("https://solflare.com/ul/v1/browse/https%3A%2F%2Fliqback.fun%2Fcover%3Fx%3D1?ref=https%3A%2F%2Fliqback.fun");
    expect(links.Backpack).toBe("https://backpack.app/ul/v1/browse/https%3A%2F%2Fliqback.fun%2Fcover%3Fx%3D1?ref=https%3A%2F%2Fliqback.fun");
    expect(links["Coinbase Wallet"]).toBeNull();
    // On a computer, no app links: the download pages only.
    expect(walletsToGet([], false, page).every((w) => w.openUrl === null && w.getUrl.startsWith("https://"))).toBe(true);
  });
  it("says which wallet has no Solana devnet", () => {
    expect(catalogEntry("coinbase wallet")?.devnet).toBeNull();
    expect(catalogEntry("Phantom")?.devnet).toMatch(/Testnet Mode/);
    expect(catalogEntry("Unknown")).toBeNull();
  });
});

describe("the wallets to get, with MORE_WALLETS.CATALOG on (Phase A)", () => {
  const page = { href: "https://liqback.fun/cover?x=1", origin: "https://liqback.fun" };
  const more = walletCatalog(true);
  it("with the flag off (as built), the catalog is the four and nothing else", () => {
    expect(walletCatalog()).toBe(WALLET_CATALOG);
    expect(walletCatalog(false)).toBe(WALLET_CATALOG);
    expect(walletsToGet([], false, page).map((w) => w.name)).toEqual(["Phantom", "Solflare", "Backpack", "Coinbase Wallet"]);
    expect(catalogEntry("OKX Wallet")).toBeNull();
    expect(catalogEntry("Jupiter Wallet")).toBeNull();
  });
  it("adds Jupiter, OKX, Trust and Bitget Wallet after the four, with their own download pages and no devnet claim", () => {
    expect(more.map((w) => w.name)).toEqual(["Phantom", "Solflare", "Backpack", "Coinbase Wallet", "Jupiter Wallet", "OKX Wallet", "Trust Wallet", "Bitget Wallet"]);
    expect(Object.isFrozen(MORE_CATALOG)).toBe(true);
    const got = walletsToGet([], true, page, more);
    expect(got.slice(4)).toEqual([
      expect.objectContaining({ name: "Jupiter Wallet", getUrl: "https://jup.ag/wallet", openUrl: null, devnet: null }),
      expect.objectContaining({ name: "OKX Wallet", getUrl: "https://web3.okx.com/download", openUrl: null, devnet: null }),
      expect.objectContaining({ name: "Trust Wallet", getUrl: "https://trustwallet.com/download", openUrl: null, devnet: null }),
      expect.objectContaining({ name: "Bitget Wallet", getUrl: "https://web3.bitget.com/en/wallet-download", openUrl: null, devnet: null }),
    ]);
    // The four keep their phone links exactly as before.
    expect(got.slice(0, 4).map((w) => w.openUrl === null)).toEqual([false, false, false, true]);
  });
  it("an installed wallet leaves the list under its own name or the name it registers under", () => {
    expect(walletsToGet(["okx wallet", "Jupiter", "Trust", "Bitget Wallet"], false, page, more).map((w) => w.name)).toEqual(["Phantom", "Solflare", "Backpack", "Coinbase Wallet"]);
    expect(walletsToGet(["Jupiter Wallet"], false, page, more).map((w) => w.name)).not.toContain("Jupiter Wallet");
    expect(catalogEntry("jupiter", more)?.name).toBe("Jupiter Wallet");
    expect(catalogEntry(" OKX Wallet ", more)?.getUrl).toBe("https://web3.okx.com/download");
  });
  it("mock Jupiter and OKX wallets are discovered, connect on devnet and sign through the same checks", async () => {
    for (const name of ["Jupiter Wallet", "OKX Wallet", "Trust Wallet", "Bitget Wallet"]) {
      const m = mockWallet({ name });
      const { api } = walletsApi([m.wallet]);
      const [h] = solanaWallets(api, null);
      expect([h.name, h.kind]).toEqual([name, "standard"]);
      const out = await connectWallet(h);
      expect(out.ok).toBe(true);
      if (!out.ok) continue;
      const tx = cover(m.key());
      const signed = await signChecked(h, out.account, m.key(), [tx]);
      expect(signed).toHaveLength(1);
      expect(m.ctl.inputs.every((i) => i.chain === DEVNET_CHAIN)).toBe(true);
      // A wallet that changes what it signs is refused, whatever its name.
      m.ctl.sign = "tamper";
      await expect(signChecked(h, out.account, m.key(), [cover(m.key())])).rejects.toThrow(/changed the transaction/);
    }
  });
  it("a mock OKX Wallet that reports Solana mainnet only is refused at connect, like Coinbase Wallet", async () => {
    const out = await connectWallet(standardHandle(mockWallet({ name: "OKX Wallet", chains: ["solana:mainnet"] }).wallet));
    expect(out).toMatchObject({ ok: false, reason: "network" });
    expect(out.ok ? "" : out.message).toMatch(/^OKX Wallet reports Solana mainnet, not devnet\./);
  });
});

describe("an injected provider that names its network", () => {
  const provider = (extra: Record<string, unknown>) => {
    const key = Keypair.generate().publicKey;
    return {
      isSolflare: true,
      publicKey: key,
      isConnected: false,
      connect: async () => true,
      disconnect: async () => undefined,
      signTransaction: async (t: unknown) => t,
      signAllTransactions: async (t: unknown) => t,
      ...extra,
    };
  };
  const handleFor = (p: object) => solanaWallets(walletsApi([]).api, { solflare: p })[0];
  it("is refused when getNetwork() gives the mainnet genesis hash", async () => {
    const h = handleFor(provider({ getNetwork: async () => ({ genesisHash: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d" }) }));
    expect(h.kind).toBe("injected");
    expect(await h.network?.()).toEqual(["solana:mainnet"]);
    expect(await connectWallet(h)).toMatchObject({ ok: false, reason: "network" });
  });
  it("connects when it names devnet, by genesis hash or by a cluster field", async () => {
    const byHash = handleFor(provider({ getNetwork: async () => ({ genesisHash: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG" }) }));
    expect(await connectWallet(byHash)).toMatchObject({ ok: true });
    const byField = handleFor(provider({ cluster: "devnet" }));
    expect(await byField.network?.()).toEqual([DEVNET_CHAIN]);
  });
  it("names nothing when it has neither, or when asking fails: it is then taken at its word", async () => {
    expect(await handleFor(provider({})).network?.()).toBeNull();
    const failing = handleFor(provider({ getNetwork: async () => Promise.reject(new Error("locked")) }));
    expect(await failing.network?.()).toBeNull();
    expect(await connectWallet(failing)).toMatchObject({ ok: true });
  });
});
