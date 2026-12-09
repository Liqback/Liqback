/**
 * Opt-in profile identity: a display name and a colour, set by signing a plain-text message with the wallet.
 * The signature proves the wallet's owner chose them; nothing else is asked (no email, nothing personal).
 * The message is rebuilt from the fields on the server and checked there (./verify.ts), and again by the keeper,
 * which keeps the result (keeper/profiles.ts). This file has no Node or browser dependency: both sides use it.
 */
import { normalizeHex } from "../accent";

export const NAME_MIN = 2;
export const NAME_MAX = 24;
/** A signed message is accepted for this long after it was made (and this far ahead, for a fast clock). */
export const CLAIM_MAX_AGE_SECS = 10 * 60;
export const CLAIM_MAX_SKEW_SECS = 2 * 60;

export interface ProfileClaim {
  wallet: string;
  /** null: no name (the profile shows the shortened address). */
  name: string | null;
  /** "#RRGGBB", or null for the site's default. */
  colour: string | null;
  /** Unix seconds when the message was made. A newer claim replaces an older one; an older one is refused. */
  issuedAt: number;
}

/** The name as it is kept: Unicode-normalised, trimmed, inner runs of spaces made one. Empty: no name. */
export function cleanName(raw: string | null | undefined): string {
  return (raw ?? "").normalize("NFKC").replace(/\s+/g, " ").trim();
}

/**
 * Words a name may not carry, matched after folding look-alike digits and symbols (0→o, 1→i, 3→e, 4→a, 5→s,
 * 7→t, @→a, $→s), dropping spaces and punctuation, and then by sound (`sound`: ph→f, c/q→k, v→u, y→i, z→s),
 * so "fvck", "phuck", "shyt" and "azzhole" are the words they spell. A few spellings sound alone does not reach are listed as they are (VARIANTS). Short words that sit inside ordinary
 * words are matched as whole words only (WHOLE). No list is complete: the operator can hide any profile
 * (keeper/profiles.ts).
 */
const BLOCKED = [
  "fuck", "shit", "cunt", "bitch", "bastard", "dick", "cock", "pussy", "asshole", "wank", "twat", "slut", "whore",
  "nigger", "nigga", "faggot", "retard", "kike", "spic", "chink", "tranny", "nazi", "hitler", "rape", "porn",
];
const VARIANTS = ["fck", "fuk", "fcuk", "fukc", "phuk", "biatch", "btch", "beotch", "sht", "cnt", "niga", "fagot", "hoe", "whor", "slvt", "pron", "prn", "azz", "dik", "cok"];
const WHOLE = new Set(["dick", "cock", "spic", "chink", "rape", "porn", "twat", "nazi", "hoe", "azz", "dik", "cok", "cnt", "sht", "prn", "pron", "fck"]);

/**
 * Names that would pass for the site, its operator, a partner or a wallet. Matched anywhere in the name
 * (substrings) after `identity` folding, so "Iiqback", "Admin1", "Keeper1" and "the_0fficial" are refused.
 */
export const RESERVED = ["liqback", "admin", "keeper", "official", "support", "mod", "phoenix", "solflare", "phantom", "backpack", "predict", "pmamm"];

function fold(s: string): string {
  return s
    .toLowerCase()
    .replace(/0/g, "o")
    .replace(/1/g, "i")
    .replace(/3/g, "e")
    .replace(/4/g, "a")
    .replace(/5/g, "s")
    .replace(/7/g, "t")
    .replace(/@/g, "a")
    .replace(/\$/g, "s");
}

/** By sound, after `fold` and with letters only: ph→f, c/q→k, v→u, y→i, z→s. */
function sound(lettersOnly: string): string {
  return lettersOnly
    .replace(/ph/g, "f")
    .replace(/[cq]/g, "k")
    .replace(/v/g, "u")
    .replace(/y/g, "i")
    .replace(/z/g, "s");
}

/**
 * A name as it identifies someone: lower case, letters and digits only, and the look-alikes one reader cannot
 * tell apart folded together (I, l, 1, | and i read as one; O and 0 as one; 3, 4, 5, 7, @, $ as the letters
 * they stand for). Two names with the same key are the same name: the keeper keeps each key for one wallet.
 */
export function nameKey(raw: string | null | undefined): string {
  return cleanName(raw)
    .toLowerCase()
    .replace(/[1|!i]/g, "l")
    .replace(/0/g, "o")
    .replace(/3/g, "e")
    .replace(/4|@/g, "a")
    .replace(/5|\$/g, "s")
    .replace(/7/g, "t")
    .replace(/[^a-z0-9]/g, "");
}

const RESERVED_KEYS = RESERVED.map((w) => nameKey(w));

/** Why this name cannot be used, or null when it can (an empty name is allowed: it means no name). */
export function nameRefusal(raw: string | null | undefined): string | null {
  const name = cleanName(raw);
  if (name === "") return null;
  if (name.length < NAME_MIN) return `A name is at least ${NAME_MIN} characters.`;
  if (name.length > NAME_MAX) return `A name is at most ${NAME_MAX} characters.`;
  // Words first, so a spelling with symbols in it ("a$$") is refused as a word, not as a character.
  const folded = fold(name);
  const squashed = folded.replace(/[^a-z]/g, "");
  const words = folded.split(/[^a-z]+/).filter(Boolean);
  const heard = sound(squashed);
  const heardWords = words.map(sound);
  for (const w of [...BLOCKED, ...VARIANTS]) {
    const h = sound(w);
    const hit = WHOLE.has(w)
      ? words.includes(w) || words.includes(`${w}s`) || heardWords.includes(h) || heardWords.includes(`${h}s`)
      : squashed.includes(w) || heard.includes(h);
    if (hit) return "Pick another name.";
  }
  const key = nameKey(name);
  if (RESERVED_KEYS.some((w) => key.includes(w))) return "That name is reserved.";
  if (!/^[A-Za-z0-9 ._'-]+$/.test(name)) return "Use letters, digits, spaces and . _ ' - only.";
  if (!/[A-Za-z0-9]/.test(name)) return "A name needs a letter or a digit.";
  // Another wallet's address, or its shortened form ("9xQe...VFin"): a long run of base58 with digits and both
  // cases in it, or two short runs around dots.
  const run = name.replace(/\s/g, "").match(/[1-9A-HJ-NP-Za-km-z]{20,}/)?.[0];
  if (run && /\d.*\d/.test(run) && /[a-z]/.test(run) && /[A-Z]/.test(run)) return "A name cannot look like a wallet address.";
  if (/^[1-9A-HJ-NP-Za-km-z]{3,6}\.{2,3}[1-9A-HJ-NP-Za-km-z]{3,6}$/.test(name)) return "A name cannot look like a wallet address.";
  if (/\b(https?|www)\b|\.(com|io|xyz|fun|app|net|org|gg)\b/i.test(name)) return "A name cannot be a link.";
  return null;
}

/** The exact text the wallet signs. Every field is on it, so a signature covers what is kept and nothing else. */
export function profileMessage(c: ProfileClaim): string {
  return [
    "Liqback profile (Solana devnet)",
    `Wallet: ${c.wallet}`,
    `Name: ${c.name ?? "(none)"}`,
    `Colour: ${c.colour ?? "(default)"}`,
    `Issued at: ${c.issuedAt}`,
    "Signing proves you hold this wallet. It sends no transaction and moves no funds.",
  ].join("\n");
}

/** The claim as it is kept: the name cleaned (empty becomes null), the colour as #RRGGBB (or null). */
export function normalizeClaim(c: { wallet: string; name?: string | null; colour?: string | null; issuedAt: number }): ProfileClaim {
  const name = cleanName(c.name);
  return { wallet: c.wallet, name: name === "" ? null : name, colour: c.colour ? normalizeHex(c.colour) : null, issuedAt: Math.floor(c.issuedAt) };
}
