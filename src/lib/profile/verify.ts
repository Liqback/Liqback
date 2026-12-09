/**
 * Server side of the opt-in profile (./name.ts): checks a signed claim. Used by POST /api/profile before it
 * forwards, and by the keeper before it keeps anything (keeper/profiles.ts). Node only (node:crypto).
 */
import { createPublicKey, verify } from "node:crypto";
import bs58 from "bs58";
import { accentRefusal } from "../accent";
import { CLAIM_MAX_AGE_SECS, CLAIM_MAX_SKEW_SECS, nameRefusal, normalizeClaim, profileMessage, type ProfileClaim } from "./name";

const b64url = (b: Uint8Array) => Buffer.from(b).toString("base64url");

/** Decodes base58 or base64; null when it is neither or the wrong length. */
function decode(s: string, length: number): Uint8Array | null {
  for (const read of [(v: string) => bs58.decode(v), (v: string) => new Uint8Array(Buffer.from(v, "base64"))]) {
    try {
      const out = read(s);
      if (out.length === length) return out;
    } catch {
      // try the next encoding
    }
  }
  return null;
}

/** True when `signature` (64 bytes, base58 or base64) is the wallet's Ed25519 signature of `message`. */
export function verifyWalletSignature(wallet: string, message: string, signature: string): boolean {
  let pub: Uint8Array;
  try {
    pub = bs58.decode(wallet);
  } catch {
    return false;
  }
  if (pub.length !== 32) return false;
  const sig = decode(signature, 64);
  if (!sig) return false;
  try {
    const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: b64url(pub) }, format: "jwk" });
    return verify(null, Buffer.from(message, "utf8"), key, sig);
  } catch {
    return false;
  }
}

export type ClaimCheck = { ok: true; claim: ProfileClaim } | { ok: false; status: number; error: string };

/**
 * A claim is kept when: its name and colour are allowed, it was made in the last ten minutes (and not more
 * than two ahead), it is newer than the one kept for this wallet (a replayed old signature cannot undo a
 * change), and the wallet signed exactly this text.
 */
export function checkClaim(
  input: { wallet: string; name?: string | null; colour?: string | null; issuedAt: number; signature: string },
  now: number,
  keptIssuedAt: number | null = null,
): ClaimCheck {
  const claim = normalizeClaim(input);
  const nameWhy = nameRefusal(claim.name);
  if (nameWhy) return { ok: false, status: 400, error: nameWhy };
  if (input.colour && !claim.colour) return { ok: false, status: 400, error: "Enter a colour as #RRGGBB." };
  if (claim.colour) {
    const why = accentRefusal(claim.colour);
    if (why) return { ok: false, status: 400, error: why };
  }
  if (!Number.isFinite(claim.issuedAt) || claim.issuedAt < now - CLAIM_MAX_AGE_SECS || claim.issuedAt > now + CLAIM_MAX_SKEW_SECS) {
    return { ok: false, status: 400, error: "That signature has expired. Sign again." };
  }
  if (keptIssuedAt != null && claim.issuedAt <= keptIssuedAt) return { ok: false, status: 409, error: "A newer profile is already saved for this wallet." };
  if (!verifyWalletSignature(claim.wallet, profileMessage(claim), input.signature)) {
    return { ok: false, status: 401, error: "The signature does not match this wallet." };
  }
  return { ok: true, claim };
}
