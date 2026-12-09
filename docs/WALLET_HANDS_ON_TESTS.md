# Wallet hands-on tests (owner only)

These are the more-wallets handoff steps that need a real wallet extension. Installing wallets and creating wallet
accounts is the owner's job, so no session runs them. Each one is a few minutes in Chrome DevTools.

Ground rules for every test here:

- Use a **fresh Chrome profile** for each wallet, and a **new throwaway wallet account** in it (a recovery-phrase
  wallet, not a passkey wallet: Coinbase's passkey smart wallets are EVM only). Never your main wallet.
- Signing needs no SOL, and nothing below sends a transaction: the console steps sign and stop.
- Use a preview deploy or a local build (`npm run build && npm start`), as the handoff's §5 says. Any Liqback page
  will do: the console steps go straight to the wallet and do not use Liqback's own wallet code.

## Phase C: can Coinbase Wallet sign a Solana devnet transaction?

Install the Coinbase Wallet extension in the fresh profile, create a recovery-phrase wallet, open a Liqback page,
then open DevTools → Console. Paste each block in turn and copy what it prints into the results table below.

### Step 1: which wallets registered, and which chains each lists

```js
const found = [];
window.dispatchEvent(new CustomEvent("wallet-standard:app-ready", {
  detail: { register: (...ws) => { found.push(...ws); return () => {}; } },
}));
found.map((w) => ({ name: w.name, version: w.version, chains: [...w.chains], features: Object.keys(w.features) }));
```

Write down Coinbase's exact `name`, its `chains`, and whether `features` has `solana:signTransaction`.

### Step 2: connect (Coinbase opens a window: approve it)

```js
const cb = found.find((w) => /coinbase/i.test(w.name));
const { accounts } = await cb.features["standard:connect"].connect();
const acct = accounts[0];
({ address: acct.address, chains: [...acct.chains], features: [...acct.features] });
```

If the account's `chains` hold only `solana:mainnet`, Liqback's picker refuses this wallet today, with "Coinbase
Wallet reports Solana mainnet, not devnet". Steps 3 and 4 show whether it could sign anyway.

### Step 3: build a devnet transaction (nothing is sent)

A transfer of 0 lamports from the account to itself, with a fresh **devnet** blockhash. The block builds the bytes
by hand, so it needs no library.

```js
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const b58 = (s) => {
  let n = 0n;
  for (const c of s) { const i = B58.indexOf(c); if (i < 0) throw new Error("bad base58"); n = n * 58n + BigInt(i); }
  const out = [];
  while (n > 0n) { out.unshift(Number(n % 256n)); n /= 256n; }
  for (const c of s) { if (c !== "1") break; out.unshift(0); }
  if (out.length !== 32) throw new Error("expected 32 bytes");
  return out;
};
const rpc = await fetch("https://api.devnet.solana.com", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLatestBlockhash", params: [{ commitment: "finalized" }] }),
}).then((r) => r.json());
const blockhash = rpc.result.value.blockhash;
const message = [
  1, 0, 1,                                   // 1 signer, 0 read-only signers, 1 read-only account (System Program)
  2, ...b58(acct.address), ...b58("11111111111111111111111111111111"),
  ...b58(blockhash),
  1,                                         // one instruction:
  1, 2, 0, 0,                                // System Program, accounts [you, you]
  12, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,    // transfer 0 lamports
];
const tx = Uint8Array.from([1, ...new Array(64).fill(0), ...message]);
const check = (out) => {
  const s = out.signedTransaction;
  return {
    sameMessage: s.length === tx.length && s.slice(65).every((b, i) => b === tx[65 + i]),
    signed: s.slice(1, 65).some((b) => b !== 0),
  };
};
({ blockhash, bytes: tx.length });
```

### Step 4: ask Coinbase to sign it, the way Liqback does (with `chain: "solana:devnet"`)

Coinbase opens a window. Approve it if it lets you, then note anything it says about the network.

```js
const sign = (chain) => cb.features["solana:signTransaction"].signTransaction({ account: acct, transaction: tx, ...(chain ? { chain } : {}) });
try { const [out] = await sign("solana:devnet"); check(out); } catch (e) { ({ refused: String(e?.message ?? e) }); }
```

- `{ sameMessage: true, signed: true }`: Coinbase signs a devnet transaction unchanged, as Liqback needs.
- `{ sameMessage: false, ... }`: Coinbase changed the transaction. Liqback refuses that for every wallet.
- `{ refused: "..." }`: copy the message, then run step 5.

### Step 5 (only if step 4 was refused): the same, without the devnet `chain`

```js
try { const [out] = await sign(null); check(out); } catch (e) { ({ refused: String(e?.message ?? e) }); }
```

This splits the two causes. If step 5 signs, Coinbase refuses the `chain: "solana:devnet"` we pass. If step 5 is
also refused, Coinbase refuses the devnet blockhash, or the transaction itself.

Then disconnect: `await cb.features["standard:disconnect"]?.disconnect()`. Close the profile.

### Results

| Step | What it printed |
|---|---|
| 1: name, chains, has `solana:signTransaction` | |
| 2: account chains | |
| 4: with `chain: "solana:devnet"` | |
| 5: without `chain` (if run) | |
| Mobile: same steps in the Coinbase Wallet app's own browser (DevTools are not available there, so note only whether Liqback's picker lists it and what the refusal says) | |

What the results decide (handoff §4 Phase C):

- **Step 4 gives `sameMessage: true, signed: true`.** A later change can let Coinbase connect, for Coinbase only, by
  name, behind `MORE_WALLETS.COINBASE`. The byte-identical and signer checks stay. The catalog line becomes
  "Coinbase has no devnet switch. Liqback still sends on devnet, so nothing touches mainnet."
- **Steps 4 and 5 are refused, or the message changed.** The refusal stays. The catalog line becomes "Coinbase
  Wallet: Solana mainnet only, can't sign on devnet. Use the test wallet."
- Either way, `networkProblem()` does not change for other wallets.

## Phase A: Jupiter Wallet, OKX Wallet, Trust Wallet and Bitget Wallet

Same ground rules: one fresh profile per wallet, a throwaway account in each.

1. Install the extension and run **step 1** above. Write down the exact `name` and `chains`. The catalog matches by
   name. Jupiter Wallet is listed as "Jupiter Wallet" (with "Jupiter" also accepted) and Trust Wallet as "Trust
   Wallet" (with "Trust"), but neither registered name is confirmed yet.
2. Build locally with the rows on (the flag only works in a build with no hosted keeper):
   `NEXT_PUBLIC_MORE_WALLETS_CATALOG=1 NEXT_PUBLIC_KEEPER_URL= npm run build && npm start`.
3. Open the picker. The wallet should be under "In this browser" with its own name. Connect, buy the cheapest cover,
   then sell it back. Note whether it is refused as "reports Solana mainnet".
4. Send the results back. Each row's `devnet` line, and the picker's wording for a wallet with no devnet switch, change
   only for a wallet that signed. A wallet that did not sign stays out of the catalog, or is labelled honestly.
