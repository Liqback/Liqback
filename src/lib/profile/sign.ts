/**
 * Browser side of the opt-in profile (./name.ts): the active wallet signs the profile message. The test wallet
 * (burner) signs here with WebCrypto's Ed25519 (its key never leaves the page); a connected wallet signs in its
 * own window through Wallet Standard `solana:signMessage` (src/lib/wallet-standard.ts). Nothing is sent on-chain.
 */
import bs58 from "bs58";

const b64url = (b: Uint8Array) => {
  let s = "";
  for (const v of b) s += String.fromCharCode(v);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

/** Signs `message` with a burner's 64-byte secret key (base58, as the burner keeps it). Returns the signature, base58. */
export async function signWithSecretKey(secretBase58: string, message: string): Promise<string> {
  const secret = bs58.decode(secretBase58.trim());
  if (secret.length !== 64) throw new Error("This wallet's key could not be read.");
  if (!globalThis.crypto?.subtle) throw new Error("This browser cannot sign messages here.");
  let key: CryptoKey;
  try {
    key = await crypto.subtle.importKey(
      "jwk",
      { kty: "OKP", crv: "Ed25519", d: b64url(secret.slice(0, 32)), x: b64url(secret.slice(32)), ext: false },
      { name: "Ed25519" },
      false,
      ["sign"],
    );
  } catch {
    throw new Error("This browser cannot sign with Ed25519. Try a current Chrome, Edge, Firefox or Safari.");
  }
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, key, new TextEncoder().encode(message)));
  return bs58.encode(sig);
}

/** What a wallet's `signMessage` may answer: the bytes, or an object holding them. */
export function signatureBytes(answer: unknown): Uint8Array | null {
  if (answer instanceof Uint8Array) return answer;
  if (answer && typeof answer === "object") {
    const s = (answer as { signature?: unknown }).signature;
    if (s instanceof Uint8Array) return s;
    if (Array.isArray(s)) return Uint8Array.from(s as number[]);
    if (s && typeof s === "object" && "data" in s && Array.isArray((s as { data: unknown }).data)) return Uint8Array.from((s as { data: number[] }).data);
  }
  return null;
}

/**
 * Signs with the connected wallet: `sign` is the app's `external.signMessage` (the active Wallet Standard
 * handle's `solana:signMessage`). Returns the signature, base58.
 */
export async function signWithWallet(sign: (message: Uint8Array) => Promise<unknown>, message: string, walletName = "The wallet"): Promise<string> {
  const bytes = signatureBytes(await sign(new TextEncoder().encode(message)));
  if (!bytes || bytes.length !== 64) throw new Error(`${walletName} did not return a signature.`);
  return bs58.encode(bytes);
}
