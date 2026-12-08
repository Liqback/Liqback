> Working spec from the build week (Dec 3–8, 2026), kept as written under the old name, Airbag; it may cite files no longer in the repo. For the product today, read the [README](../README.md), [TECHNICAL.md](TECHNICAL.md) and [WHY_LIQBACK_WORKS.md](WHY_LIQBACK_WORKS.md).

# Airbag: Social layer (profiles, one leaderboard page, light touches)

Written Sun Dec 6 2026 by Grok Bot for the owner (t79u: "social features … leaderboard, profile/history, etc — without cluttering the website!"). Read-only review of `main` = `e2ac717`.

**Principles:**
- **Lightweight and mobile-first.** It adds two pages (`/u/<wallet>` and `/leaderboard`) and **one** entry point in each of two places: the footer link "Leaderboard", and "My profile" in the wallet-pill menu. There is no new header tab, no pop-ups, and nothing on the home page except reusing the Wick Tape strip (§3).
- **Can't be farmed with free devnet mUSDC.** Dollar amounts never decide rank on their own.
- **Never rewards risk-taking or leverage.** No board ranks by leverage, size, PnL from trading, or premium spent.
- **Honest labels everywhere:** "Public Beta · Devnet · test money".
- **Server-verified records only.** The keeper store, chain reads, and `keeper/test-wallets.ts` exclusions. No client-reported numbers.
- Behind the flag `SOCIAL_ENABLED`, which defaults on for devnet once green. It's a nice-to-have for Dec 8. If it isn't green by about 1 PM Tue, it ships off.

---

## 1. Public profile `/u/<wallet>`

**Default:**
- The profile exists for any wallet with Airbag activity on live or sandbox pools. It's built from public chain data plus keeper records.
- It's shown with a **shortened wallet** (`7xKp…9fQ2`) and a generated identicon (deterministic from the pubkey, so there are no uploads and nothing to moderate).

**Opt-in profile settings** (signed with `signMessage`; burners sign silently):
- **Display name**, 3–20 characters `[A-Za-z0-9_ .-]`.
  - Run it through a profanity and impersonation blocklist: no "Airbag", "Phoenix", "Predict", "Solana", "admin", "official", "support", or `@` handles.
  - Names are unique, case-insensitive.
- **Avatar style**: pick 1 of 8 identicon palettes. No image upload.
- **Show on leaderboards**: on by default, because the data is on-chain anyway. One tap turns it off.
- **Hide amounts**: shows counts and ratios instead of $.
- **Private profile**: `/u/<wallet>` shows "This wallet keeps its Airbag profile private." The wallet also leaves every board and feed, and share cards (SHARE_CARD_SPEC) still work only when the owner creates them.

**Sections** (mobile: stacked cards; desktop: two columns):
1. **Header:**
   - the name or short wallet, the identicon, and "Since {Mon D}";
   - badges: `PUBLIC BETA · DEVNET · TEST mUSDC`, plus `LINKED PHOENIX WALLET ✓` if linked (§2.3);
   - buttons: **[Share profile]** (card E) and **[Watch]** (§3.3).
2. **Stats row:** covers bought · covers that paid · "Saved by Airbag $X" (live, verified only) · protected notional $Y (sum of max payouts held, live only) · current safety streak.
3. **Cover history:**
   - Each row: time CST, asset/side/leverage, window, liq line, premium, outcome (Paid $X at the touch · Covered and safe · Cashed out $Z · Open).
   - Each row links to its policy page `/cover/<pda>`.
   - Sandbox rows are greyed with a `SANDBOX` chip and are **excluded from every total**.
   - Paginated, 20 per page.
4. **Payouts:** a list of claimed and claimable payouts with tx links. "Claim" is shown only to the owner, and it links the Claim Center (MASTER G1).
5. **LP history** (when tranche deposits or direct LP exist):
   - epochs with Safe/Boost realized results, shown as "+$X this epoch" with the period;
   - never an APY.
6. **Share cards:** the wallet's last 6 snapshots from `/api/share` (owner-created only), each linking `/s/<id>`.

No raw PnL of the Phoenix account is shown, ever. That is the user's trading, not ours.

## 2. Leaderboard `/leaderboard` (one page, tabs)

**Header:**
- "Leaderboard · Public Beta · Devnet · test money";
- a period switch: **This week** (Mon 12:00 AM CST reset) or **Beta all-time**;
- a "How ranking works" disclosure that shows the eligibility rules below in plain words.

### 2.1 Boards (3 tabs)

| Board | Metric (rank order) | Why it can't be farmed |
|---|---|---|
| **Saved by Airbag** | Number of **verified saves**: covers on **live** pools, bought ≥5 min before the touch, whose pool touched, held by the wallet, on a **linked Phoenix position**. Tie-break: earliest. The $ saved is shown but not ranked. | The position must be a real Phoenix **mainnet** position (real money, ≥ $10 collateral) owned by the linked wallet. One Phoenix position counts once per 24 h, at most 3 saves per wallet per week. Free mUSDC can't fake a Phoenix touch. |
| **Safety streak** | Consecutive CST days with ≥1 active live cover on a linked Phoenix position, with premium ≥ $1 and held ≥ 30 min. | One count per day, whatever was spent. A linked position is required, and streaks need a real position each day. It rewards being covered, not leverage or size. |
| **Top underwriters** (hidden until ≥5 eligible wallets; flag `SOCIAL_LP_BOARD`) | **Realized net % per closed epoch**, averaged over ≥2 epochs (never deposits, never unrealized). Min $250 average balance. | Ranked by realized % after payouts, not $. Keeper, treasury and house-book wallets are excluded. A wallet that both LPs and buys cover in the same pool is excluded for that epoch. |

Ranking uses counts and %, never premium spent, payout size, leverage or notional, so a bigger bet never ranks higher. Show "Top 25" plus "Your rank" (if in the board), and an empty state: "No verified saves yet this week. That's the good kind of quiet."

### 2.2 Who is excluded (server-side, before scoring)
- **Sandbox/demo pools** (`:D`), simulated wicks, and Guardian demo buys.
- **Test wallets:** `keeper/test-wallets.ts` (e2e burners such as `AetV…agW1`, smoke wallets, `GNnP…`, the dev's wallets), plus anything they fund.
- **Keeper/treasury/LP-house wallets:** `DQH1…xDYn` and the house book.
- **Private-profile and opted-out wallets.**
- **Flagged wallets** (§2.4). Shown to the owner as "Not ranked: {reason}", never to the public.

### 2.3 Linking a Phoenix wallet (needed for Saved and Streak)
- The owner signs `airbag-link:{airbagWallet}:{phoenixWallet}:{ts}` **from the Phoenix wallet** (Solflare/Phantom; it's a message signature with no transaction and no funds). The server verifies the ed25519 signature.
- Rule: 1 Phoenix wallet ↔ 1 Airbag wallet, with re-linking allowed once per 7 days.
- If the user covers the same wallet they trade from (common with Solflare), the link is automatic.
- "Try a real trader" and pasted wallets that the user doesn't own **still work for buying cover**. They just don't count for boards. The UI says so, in one line under the board.

### 2.4 Sybil, faucet-farming and wash-trading defenses
1. **Real-money anchor:** Saved and Streak need a linked Phoenix mainnet position with ≥ $10 collateral (`MIN_COLLATERAL_USD`), opened ≥ 1 h before the cover was bought.
2. **One human-ish unit = one Phoenix wallet:** the link uniqueness and the weekly cap (3 saves) bound any farm by the number of funded mainnet Phoenix accounts.
3. **Funding graph:** flag wallets whose first SOL or mUSDC came from the same non-faucet funder as ≥3 other ranked wallets, or from a test/keeper wallet.
4. **Self-dealing:** exclude a cover when the buyer, or any wallet sharing its funder, provided LP liquidity to that pool, or when YES was bought from a counterparty in the funder cluster.
5. **Timing:** a cover counts only if bought ≥5 min before the touch, outside the halt zone (already enforced), and held to the touch. Covers bought in SURGE count the same; covers in HARD are impossible. (SURGE and HARD are PAUSE_REDUCTION_SPEC's proposed risk modes: not live, `RISK_MODES_V2` is off.)
6. **Minimums:** premium ≥ $1, ≥ 1 live cover in the period, and the wallet is ≥ 24 h old on Airbag before it appears on any board.
7. **Rate limits:** profile writes 10/h per wallet; leaderboard API 60/min per IP (cached 60 s).
8. **Audit:** every board row carries `sources[]` (tx signatures), so anyone can verify a rank via "Why this rank?".

### 2.5 What we never do
- No board for PnL, leverage, volume, premium spent or biggest payout.
- No prizes, airdrops, points or token mentions.
- No "degen" copy.
- Weekly reset only, with no streak-loss guilt notifications.

## 3. Light social touches (no clutter)
1. **Share to X from the profile:** card E plus each history row's "Share" (SHARE_CARD_SPEC routes).
2. **"Recent payouts" in the Wick Tape strip:** interleave at most 1 in 5 items: "Airbag paid $X on a SOL long · 3 min ago". Rules:
   - live pools only, verified touch plus a claim or claimable;
   - shortened wallet or display name; private wallets are shown as "a trader";
   - none if none (never filler).
   - Labelled `AIRBAG · DEVNET` next to the Phoenix `MAINNET` items, so they're never confused.
3. **Watch a wallet (optional):**
   - "Watch" stores up to 10 wallets **in localStorage only** (no account, nothing server-side).
   - A small "Watching" drawer in the wallet-pill menu shows their public Airbag events (new cover, paid, safe).
   - Optional browser notifications reuse `src/lib/alerts.ts`.
   - Private profiles can't be watched.

## 4. API
- `GET /api/social/profile/{wallet}` → `{ wallet, short, name?, identicon, visibility, linkedPhoenix?, stats{coversLive, coversSandbox, paid, savedUsdc, protectedUsdc, streak}, history[page], payouts[], lp[], shares[] }`. Totals are live-only, and sandbox rows are flagged. 404 if no activity; a 200 `private` stub if private.
- `POST /api/social/profile` → body `{ wallet, name?, palette?, showOnBoards, hideAmounts, private, ts, sig }` over `airbag-profile:{json}:{ts}`. ts ≤ 5 min. Returns the profile.
- `POST /api/social/link` → the Phoenix link (signature from the Phoenix wallet).
- `GET /api/social/leaderboard?board=saved|streak|lp&period=week|all` → `{ board, period, resetsAt, rows[{rank, wallet, short, name?, metric, savedUsdc?, sources[]}], you? }`. Cached 60 s.
- `GET /api/social/feed?limit=20` → recent verified live payouts, for the Wick Tape interleave.
- **Storage:** the keeper store `social.json` (profiles, links, flags), archived like FIX-6. Scores are derived on read from the existing pool and event records plus chain reads (cache 60 s). No duplicate ledger.
- **Exclusions:** a single `isRankable(wallet, record)` function used by every board and feed, with unit tests.

## 5. Tests
- **Unit:**
  - `isRankable`: each exclusion in §2.2 and §2.4 rejects;
  - saves cap (3/week), the one-per-position-per-24 h rule, and the 5-minute-before-touch rule;
  - streak day boundaries in CST, including DST;
  - LP board realized only, ≥2 epochs, ≥ $250, self-dealing excluded;
  - name validation and blocklist;
  - signature verification (good, bad, stale, replayed);
  - Phoenix link uniqueness.
- **API:**
  - profile 404/200/private;
  - leaderboard shape, `resetsAt` = next Monday 12:00 AM CST;
  - sandbox pools never appear;
  - a test wallet never appears;
  - the feed has live-only items;
  - rate limits.
- **Playwright (desktop + phone):**
  - from the wallet pill → "My profile" → set a name → it appears on `/u/<wallet>`;
  - toggle Private → the page shows the private stub and the wallet leaves the board;
  - `/leaderboard` tabs and period switch; the empty state; "How ranking works" expands; the label "Public Beta · Devnet · test money" is visible;
  - the footer has exactly one "Leaderboard" link, and the header has no new tab (a clutter guard: count of header nav items unchanged);
  - Watch → it appears in the drawer after a reload (localStorage);
  - no horizontal overflow at 390 px, 44 px tap targets, axe clean.
- **Fixture:** seed a store with 30 wallets (live, sandbox, test, keeper, farm cluster, self-dealer) and assert the exact rank output (golden file).

## 6. Paste-ready Claude session block

```
SESSION SO — Social layer (site + keeper read paths). Spec: docs/SOCIAL_SPEC.md. Flag SOCIAL_ENABLED (devnet on once
green; ship OFF if not green by ~1 PM Tue). Depends on SESSION S (share snapshots) for card E/profile shares only.
Ground rules: one branch; merge on green (typecheck, lint, vitest, playwright desktop+phone); data only from keeper
records + chain reads; every page labelled "Public Beta · Devnet · test money"; no board ranks by $, leverage, PnL,
volume or premium; no new header tab (footer "Leaderboard" + wallet-pill "My profile" only).

1. src/lib/social/eligibility.ts: isRankable(wallet, record) — excludes :D/sandbox/sim wicks/Guardian demo,
   keeper/test-wallets.ts (+ wallets they fund), keeper/house wallets, private/opted-out, flagged (funder cluster ≥4,
   self-dealing LP+buy same pool, <24h old), premium < $1, bought <5 min before touch. Unit tests per rule.
2. Profiles: POST /api/social/profile (signMessage, ≤5 min, 10/h), name rules + blocklist, identicon palettes, toggles
   showOnBoards/hideAmounts/private; keeper store social.json (archive like FIX-6). GET /api/social/profile/{wallet}.
3. Phoenix link: POST /api/social/link (ed25519 sig from the Phoenix wallet; 1↔1; relink 7 days; auto when same wallet).
4. Boards: GET /api/social/leaderboard?board=saved|streak|lp&period=week|all (weekly reset Mon 00:00 CST; caps 3
   saves/wallet/week, 1 per Phoenix position per 24h; streak = CST days with ≥1 live linked cover ≥$1 held ≥30 min;
   LP = realized % per closed epoch, ≥2 epochs, ≥$250, hidden until ≥5 eligible, flag SOCIAL_LP_BOARD). 60 s cache,
   sources[] per row, "Why this rank?".
5. Pages: /u/[wallet] (header, stats, cover history 20/page with sandbox chips excluded from totals, payouts → Claim
   Center, LP epochs, shares), /leaderboard (3 tabs, period switch, How ranking works, empty states, Your rank).
   Mobile-first stacked cards.
6. Light touches: GET /api/social/feed → Wick Tape interleave ≤1 in 5, "AIRBAG · DEVNET" label, none if none;
   Watch (localStorage, ≤10) + "Watching" drawer in the wallet-pill menu, optional alerts via src/lib/alerts.ts.
7. Tests: spec §5 incl. the 30-wallet golden fixture and the clutter guard.
```
