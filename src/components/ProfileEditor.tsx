"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useApp } from "@/lib/app-context";
import { injectedSolflare } from "@/lib/solflare-core";
import { NAME_MAX, nameRefusal, normalizeClaim, profileMessage } from "@/lib/profile/name";
import { signWithSecretKey, signWithSolflare } from "@/lib/profile/sign";
import type { PublicProfile } from "@/lib/stats/activity";
import { AccentPanel, useAccentHex } from "./AccentPicker";

/**
 * On a wallet's own profile page, with that wallet active: an optional display name and profile colour, saved
 * by signing a message (no transaction, nothing spent). Anyone else sees the page as it is, and the site colour.
 */
export function ProfileEditor({ wallet, profile }: { wallet: string; profile: PublicProfile | null }) {
  const { burner, walletKind } = useApp();
  const router = useRouter();
  const accent = useAccentHex();
  const active = burner.publicKey?.toBase58() ?? null;
  const mine = active === wallet;
  const [name, setName] = useState(profile?.name ?? "");
  const [useColour, setUseColour] = useState(Boolean(profile?.colour));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  // Each claim must be newer than the last one saved (the server refuses replays): two saves in one second
  // (save, then remove) still go through.
  const lastIssued = useRef(profile?.issuedAt ?? 0);
  const nameWhy = nameRefusal(name);
  const colour = useColour ? (accent ?? profile?.colour ?? null) : null;

  const save = async (clear = false) => {
    setNote(null);
    const claim = normalizeClaim({ wallet, name: clear ? null : name, colour: clear ? null : colour, issuedAt: Math.max(Math.floor(Date.now() / 1000), lastIssued.current + 1) });
    const why = nameRefusal(claim.name);
    if (why) return setNote({ ok: false, text: why });
    setBusy(true);
    try {
      const message = profileMessage(claim);
      let signature: string;
      if (walletKind === "solflare") signature = await signWithSolflare(injectedSolflare(window), message);
      else {
        const secret = burner.exportKey();
        if (!secret) throw new Error("This wallet's key is not in this browser.");
        signature = await signWithSecretKey(secret, message);
      }
      const res = await fetch("/api/profile", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...claim, signature }),
      });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !body?.ok) throw new Error(body?.error ?? "Saving failed. Try again.");
      lastIssued.current = claim.issuedAt;
      setNote({ ok: true, text: clear ? "Name and colour removed." : "Saved. Signed by this wallet." });
      if (clear) {
        setName("");
        setUseColour(false);
      }
      router.refresh();
    } catch (e) {
      setNote({ ok: false, text: e instanceof Error ? e.message : "Saving failed. Try again." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card mt-5 px-4 py-5 sm:px-7" aria-labelledby="profile-settings" data-part="profile-settings">
      <h2 id="profile-settings" className="font-display text-[22px] font-semibold tracking-[-0.01em] text-ink">
        {mine ? "Your profile" : "Colour"}
      </h2>
      <div className="mt-4 grid gap-8 lg:grid-cols-2">
        {mine ? (
          <form
            className="min-w-0"
            data-part="profile-form"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <p className="text-[13px] leading-relaxed text-ink-2">
              Optional. With no name this page shows the shortened address. Saving asks your wallet to sign a short message: that proves the
              wallet is yours. It sends no transaction and moves no funds. No email, nothing personal.
            </p>
            <label className="mt-4 block">
              <span className="label">Display name</span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={NAME_MAX}
                autoComplete="off"
                spellCheck={false}
                placeholder="No name"
                aria-invalid={Boolean(nameWhy)}
                className="mt-1.5 h-11 w-full rounded-lg border-[1.5px] border-edge bg-card px-3 text-[15px] text-ink"
                data-part="profile-name"
              />
            </label>
            <p className="mt-1 text-[12px] text-ink-3">
              {nameWhy ? <span className="text-red">{nameWhy}</span> : `Up to ${NAME_MAX} characters: letters, digits, spaces and . _ ' -`}
            </p>
            <label className="mt-3 flex items-center gap-2 text-[13px] text-ink">
              <input type="checkbox" checked={useColour} onChange={(e) => setUseColour(e.target.checked)} data-part="profile-use-colour" />
              Show my site colour on my profile{" "}
              <span className="mono text-ink-3">({accent ?? profile?.colour ?? "default"})</span>
            </label>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button type="submit" className="key key-primary" disabled={busy || Boolean(nameWhy)} data-part="profile-save">
                {busy ? "Waiting for the signature…" : "Sign and save"}
              </button>
              {(profile?.name || profile?.colour) && (
                <button type="button" className="key key-outline" disabled={busy} onClick={() => void save(true)} data-part="profile-clear">
                  Remove name and colour
                </button>
              )}
            </div>
            {note && (
              <p role="status" className={`mt-3 text-[13px] ${note.ok ? "text-green" : "text-red"}`} data-part="profile-note">
                {note.text}
              </p>
            )}
          </form>
        ) : (
          <p className="text-[13px] leading-relaxed text-ink-2" data-part="profile-not-yours">
            Is this your wallet? Open your profile from the wallet menu while this wallet is active to set a display name. The site colour
            here is yours alone, kept in this browser.
          </p>
        )}
        <AccentPanel part="profile-accent" className="min-w-0" />
      </div>
    </section>
  );
}
