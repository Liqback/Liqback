/**
 * The Earn amount field (DECLUTTER_SPEC §8.2–8.5): any amount, never rewritten behind the user's back.
 * The field keeps the text as typed; this module reads it, says what is wrong with it (one message, in the
 * spec's priority order), and works out Max and the room left in Safe. Pure: no I/O, no React.
 *
 * The limits are the ledger's own, read from its constants, never typed in here:
 *   - the minimum deposit, MIN_DEPOSIT_USDC (params.ts), which the waterfall enforces (`requestDeposit`);
 *   - Safe's room, `safeDepositRoom` (waterfall.ts): Safe takes deposits only while Boost ≥ 0.5 × Safe;
 *   - the SOL a wallet keeps for network fees, LOW.sol (pmamm-kit/burner.ts), the level below which the
 *     wallet asks for a top-up.
 * No Boost maximum, per-wallet cap or mUSDC reserve exists in the code, so none is checked.
 */
import { fundsBlocker } from "@/lib/engine/guards";
import { LOW } from "@/lib/pmamm-kit/burner";
import type { Tranche } from "./backtest";
import { MIN_DEPOSIT_USDC } from "./params";
import type { YieldState } from "./state-types";
import { safeDepositRoom, type BookState } from "./waterfall";

/** Cents: the field takes up to two decimals (mUSDC has six; two is a display choice, §8.1). */
export const AMOUNT_DECIMALS = 2;
/** SOL a wallet needs on hand for network fees: below it, the wallet asks for a top-up. */
export const SOL_FEE_RESERVE = LOW.sol;
/** The muted example the preview shows before a usable amount is typed (§8.3). */
export const EXAMPLE_AMOUNT = 1000;
/** The quick-fill chips: optional, never preselected (§8.2). */
export const AMOUNT_CHIPS = [50, 100, 250] as const;

export type ParsedAmount =
  | { kind: "empty" }
  | { kind: "invalid" }
  /** `value` keeps at most two decimals; `extraDecimals` says digits past the second were typed (and are not used). */
  | { kind: "number"; value: number; extraDecimals: boolean };

const NUMBER = /^\$?(\d*)(?:\.(\d*))?$/;

/** Reads the field: digits, one ".", commas (ignored) and a leading "$". A minus sign, an "e" or letters are not a number. */
export function parseAmount(text: string): ParsedAmount {
  const t = text.trim().replace(/,/g, "");
  if (t === "") return { kind: "empty" };
  const m = NUMBER.exec(t);
  if (!m) return { kind: "invalid" };
  const whole = m[1];
  const frac = m[2] ?? "";
  if (whole === "" && frac === "") return { kind: "invalid" };
  const kept = frac.slice(0, AMOUNT_DECIMALS);
  const value = Number(`${whole || "0"}${kept ? `.${kept}` : ""}`);
  if (!Number.isFinite(value)) return { kind: "invalid" };
  return { kind: "number", value, extraDecimals: frac.length > AMOUNT_DECIMALS };
}

/**
 * The field's text without the digits past the second decimal, or null when there are none to drop. The one
 * edit the field ever makes to what was typed, and it says so ("Up to 2 decimals.").
 */
export function dropExtraDecimals(text: string): string | null {
  const m = /^(\s*\$?[\d,]*\.\d{2})\d+(\s*)$/.exec(text);
  return m ? `${m[1]}${m[2]}` : null;
}

/** Down to the cent, with float noise taken off first (16762.479999… is $16,762.48, not $16,762.47). */
export function floorCents(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.floor(Number((v * 100).toFixed(6))) / 100;
}

/** The text a chip or Max puts in the field: "50", "16762.48". */
export function amountText(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(AMOUNT_DECIMALS);
}

/** "$50" for whole dollars, "$12.50" with cents: the amount on a key or in a line (§8.5). */
export function fmtAmountUsd(v: number): string {
  const decimals = Number.isInteger(v) ? 0 : AMOUNT_DECIMALS;
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
}

/** Cents always, with thousands commas: "1,000.00". */
export const fmtCents = (v: number): string =>
  v.toLocaleString("en-US", { minimumFractionDigits: AMOUNT_DECIMALS, maximumFractionDigits: AMOUNT_DECIMALS });

/**
 * USDC of Safe deposits the book would take now: the waterfall's own `safeDepositRoom` on the book
 * GET /api/yield/state describes, down to the cent, and 0 whenever the book says Safe deposits are shut.
 * The state carries no queued withdrawal and no pending Safe deposit (outside deposits are switched off),
 * so each tranche's active capital is its NAV.
 */
export function safeRoomFromState(s: YieldState): number {
  if (!s.safeDepositsOpen) return 0;
  const book: BookState = {
    v: 1,
    epoch: 0,
    lastCloseTs: null,
    safe: { nav: s.safe.nav, principal: s.safe.principal, shares: s.safe.shares },
    boost: { nav: s.boost.nav, principal: s.boost.principal, shares: s.boost.shares },
    reserve: s.reserve,
    safeDebt: s.safeDebt,
    holders: [],
    pending: [],
    withdrawals: [],
    journal: [],
  };
  return floorCents(safeDepositRoom(book));
}

/**
 * Max for a Safe or Boost deposit (§8.2): the wallet's balance, and for Safe no more than its room, down to
 * the cent. No dollar is held back: the deposit is mUSDC and its network fee is SOL. Null while the
 * balance (or, for Safe, the room) has not been read.
 */
export function trancheMax(o: { tranche: Tranche; balanceUsdc: number | null; safeRoomUsdc: number | null }): number | null {
  if (o.balanceUsdc == null || !Number.isFinite(o.balanceUsdc)) return null;
  const cap = o.tranche === "safe" ? o.safeRoomUsdc : Number.POSITIVE_INFINITY;
  if (cap == null) return null;
  return Math.max(0, floorCents(Math.min(o.balanceUsdc, cap)));
}

/**
 * Max for a direct pool deposit: the balance less one dollar, in whole dollars, as it has been since v0.1
 * (UnderwriteView). Nothing in the code says why the dollar is held back; it is kept until someone does.
 */
export function directPoolMax(balanceUsdc: number | null): number | null {
  if (balanceUsdc == null || !Number.isFinite(balanceUsdc)) return null;
  return Math.max(0, Math.floor(balanceUsdc - 1));
}

export type AmountIssue =
  | "invalid"
  | "not-positive"
  | "below-min"
  | "extra-decimals"
  | "balance-unread"
  | "no-funds"
  | "over-balance"
  | "low-sol"
  | "safe-full"
  | "safe-room";

/** What a message offers to do: fill the field with Max, pick Boost, or ask for Liqback's test funds. */
export type AmountAction = "use-max" | "switch-boost" | "get-test-funds";

export interface AmountMessage {
  issue: AmountIssue;
  text: string;
  /** "error": drawn with the red bar. "note": calm ink (a wallet waiting on funds, the decimals note). */
  tone: "error" | "note";
  /** Under the minimum or at zero: said once the field is left or the form is sent, not while typing "1" on the way to "100". */
  soft: boolean;
  /** Blocks a deposit. The decimals note does not: the digits past the second were dropped, and it says so. */
  blocks: boolean;
  action?: AmountAction;
}

export interface AmountCheck {
  /** The field is empty: no message, and the key reads "Enter an amount". */
  empty: boolean;
  /** Every message that applies, in the spec's priority order; the first one is shown. */
  messages: AmountMessage[];
  /** No blocking message: a deposit of this amount would pass every check the page can make. */
  ok: boolean;
}

/** The balance as the messages say it, never rounded up: 999.996 is "999.99", which a deposit can match. */
const balanceWords = (usdc: number) => fmtCents(floorCents(usdc));

/** The minimum deposit's message, from the ledger's constant. */
export const MIN_DEPOSIT_TEXT = `The minimum deposit is $${MIN_DEPOSIT_USDC}.`;
/** The wallet's balance was never read: fundsBlocker's own words (src/lib/engine/guards.ts). Unknown, never 0. */
export const BALANCE_UNREAD_TEXT = fundsBlocker(null, 1) as string;
/** The wallet was read and holds no mUSDC: the way past it is Liqback's own test funds (src/lib/test-funds.ts). */
export const NO_FUNDS_TEXT = "Your test wallet has no mUSDC yet.";
export const SAFE_FULL_TEXT = "Safe is full. Boost is what lets Safe grow.";
/** The Safe card's face and key when the book has no room in Safe: said before anyone types an amount. */
export const SAFE_FULL_FACE = "Full right now · $0 room";
export const SAFE_FULL_PICK = "Safe is full — see Boost";
/** The Max chip's tooltip and accessible description, for Safe (where the room caps it). */
export const MAX_CHIP_TITLE = "Max is your balance or the room left, whichever is smaller.";

/**
 * Safe has no room for a deposit: the same test as the form's "safe-full" message (`!(room > 0)`), so the card
 * and the form never disagree. Unread (null) is not full.
 */
export const safeIsFull = (safeRoomUsdc: number | null): boolean => safeRoomUsdc != null && !(safeRoomUsdc > 0);

/**
 * Safe and Boost (§8.4). The rows, top one shown:
 *   not a number · $0 or less · under the minimum · more than two decimals (a note) · balance not read ·
 *   no mUSDC · more than the balance · too little SOL · Safe full · Safe's room under the amount.
 * Two places differ from the spec's table, both so a row can show at all: an unread balance (not in the
 * table) sits with the balance rows and says what fundsBlocker says; and "no mUSDC" comes before "more
 * than the balance", which would otherwise always win ("You have 0.00 mUSDC").
 */
export function checkTrancheAmount(o: {
  parsed: ParsedAmount;
  tranche: Tranche;
  balanceUsdc: number | null;
  balanceSol: number | null;
  /** null when the house book could not be read: Safe's room is then not checked here (the key stays shut anyway). */
  safeRoomUsdc: number | null;
}): AmountCheck {
  const { parsed } = o;
  if (parsed.kind === "empty") return { empty: true, messages: [], ok: false };
  const out: AmountMessage[] = [];
  const add = (m: AmountMessage) => out.push(m);
  if (parsed.kind === "invalid") {
    add({ issue: "invalid", text: "Enter a number, like 25 or 25.50.", tone: "error", soft: false, blocks: true });
    return { empty: false, messages: out, ok: false };
  }
  const v = parsed.value;
  if (!(v > 0)) add({ issue: "not-positive", text: "Enter more than $0.", tone: "error", soft: true, blocks: true });
  else if (v < MIN_DEPOSIT_USDC) add({ issue: "below-min", text: MIN_DEPOSIT_TEXT, tone: "error", soft: true, blocks: true });
  if (parsed.extraDecimals) add({ issue: "extra-decimals", text: "Up to 2 decimals.", tone: "note", soft: false, blocks: false });
  const balance = o.balanceUsdc;
  if (balance == null || !Number.isFinite(balance)) {
    add({ issue: "balance-unread", text: BALANCE_UNREAD_TEXT, tone: "note", soft: false, blocks: true });
  } else if (!(balance > 0)) {
    add({ issue: "no-funds", text: NO_FUNDS_TEXT, tone: "note", soft: false, blocks: true, action: "get-test-funds" });
  } else if (v > balance) {
    add({
      issue: "over-balance",
      text: `You have ${balanceWords(balance)} mUSDC. Enter that or less.`,
      tone: "error",
      soft: false,
      blocks: true,
      action: "use-max",
    });
  }
  if (o.balanceSol != null && Number.isFinite(o.balanceSol) && o.balanceSol < SOL_FEE_RESERVE) {
    add({ issue: "low-sol", text: "Not enough SOL for network fees.", tone: "error", soft: false, blocks: true });
  }
  if (o.tranche === "safe" && o.safeRoomUsdc != null) {
    const room = o.safeRoomUsdc;
    if (!(room > 0)) {
      add({ issue: "safe-full", text: SAFE_FULL_TEXT, tone: "error", soft: false, blocks: true, action: "switch-boost" });
    } else if (v > room) {
      add({
        issue: "safe-room",
        text: `Safe has room for $${fmtCents(room)} right now. Enter that or less, or add Boost.`,
        tone: "error",
        soft: false,
        blocks: true,
      });
    }
  }
  return { empty: false, messages: out, ok: !out.some((m) => m.blocks) };
}

/**
 * A direct pool deposit (§8.5): only the amount and the balance; the pool's own state (touched, closed,
 * closing) is said on its card. The client enforces nothing beyond more than $0, as before.
 */
export function checkPoolAmount(o: { parsed: ParsedAmount; balanceUsdc: number | null }): AmountCheck {
  const { parsed } = o;
  if (parsed.kind === "empty") return { empty: true, messages: [], ok: false };
  if (parsed.kind === "invalid") {
    return { empty: false, ok: false, messages: [{ issue: "invalid", text: "Enter a number, like 25 or 25.50.", tone: "error", soft: false, blocks: true }] };
  }
  const out: AmountMessage[] = [];
  if (!(parsed.value > 0)) out.push({ issue: "not-positive", text: "Enter more than $0.", tone: "error", soft: true, blocks: true });
  if (parsed.extraDecimals) out.push({ issue: "extra-decimals", text: "Up to 2 decimals.", tone: "note", soft: false, blocks: false });
  const balance = o.balanceUsdc;
  if (balance == null || !Number.isFinite(balance)) {
    out.push({ issue: "balance-unread", text: BALANCE_UNREAD_TEXT, tone: "note", soft: false, blocks: true });
  } else if (!(balance > 0)) {
    out.push({ issue: "no-funds", text: NO_FUNDS_TEXT, tone: "note", soft: false, blocks: true, action: "get-test-funds" });
  } else if (parsed.value > balance) {
    out.push({ issue: "over-balance", text: `You have ${balanceWords(balance)} mUSDC. Enter that or less.`, tone: "error", soft: false, blocks: true, action: "use-max" });
  }
  return { empty: false, messages: out, ok: !out.some((m) => m.blocks) };
}

/**
 * The one message the line under the field shows: the first that applies, except that the soft ones (zero,
 * under the minimum) wait until the field is left or the form is sent. Waiting shows nothing in their place.
 */
export function shownMessage(check: AmountCheck, touched: boolean): AmountMessage | null {
  const first = check.messages[0] ?? null;
  if (!first) return null;
  return first.soft && !touched ? null : first;
}

/** The Safe/Boost key's label (§8.4): it names the amount only once deposits are open. */
export function trancheKeyLabel(parsed: ParsedAmount, open: boolean): string {
  if (parsed.kind !== "number") return "Enter an amount";
  return open ? `Deposit ${fmtAmountUsd(parsed.value)}` : "Deposit (not open yet)";
}

/** "Your share of Safe" after this deposit: amount ÷ (NAV + amount), as a percent. */
export function trancheSharePct(amount: number, nav: number): number | null {
  if (!(amount > 0) || !Number.isFinite(nav) || nav < 0) return null;
  return (amount / (nav + amount)) * 100;
}

/** "2.3%", "0.02%", "under 0.01%": a share small enough to need its decimals, never rounded to 0. */
export function fmtSharePct(pct: number): string {
  if (pct >= 10) return `${pct.toFixed(1)}%`;
  if (pct >= 0.01) return `${pct.toFixed(2)}%`;
  return "under 0.01%";
}
