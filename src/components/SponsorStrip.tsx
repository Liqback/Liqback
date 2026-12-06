/**
 * Sponsor credits, shown once per page: under the hero on the home page, in the footer elsewhere.
 * Phoenix links out: "Powered by Phoenix".
 * Pyth's line follows the setting the keeper reports (./PythCredit): "off on this beta" while it is off.
 * Helius / OrbitFlare are hackathon RPC sponsors. "RPC · live" is claimed only for the one the configured
 * RPC URL actually points at; one that is not wired is thanked, and the strip says it is not in use.
 */
import { config } from "@/lib/config";
import { PythCredit } from "./PythCredit";

const PHOENIX_URL = "https://phoenix.trade";

type RpcSponsor = "Helius" | "OrbitFlare";
const RPC_SPONSORS: readonly RpcSponsor[] = ["Helius", "OrbitFlare"];

export function rpcProvider(url: string): RpcSponsor | null {
  if (/helius/i.test(url)) return "Helius";
  if (/orbitflare/i.test(url)) return "OrbitFlare";
  return null;
}

/** "Helius", "Helius and OrbitFlare": the sponsors not wired, with their names bold. */
function names(list: readonly RpcSponsor[]) {
  return list.map((n, i) => (
    <span key={n}>
      {i > 0 && " and "}
      <b className="font-semibold text-ink-2">{n}</b>
    </span>
  ));
}

export function SponsorStrip({ className = "", rpcUrl = config.rpcUrl }: { className?: string; rpcUrl?: string }) {
  const wired = rpcProvider(rpcUrl);
  const thanked = RPC_SPONSORS.filter((n) => n !== wired);
  return (
    <p className={`text-[12.5px] leading-relaxed text-ink-3 ${className}`} data-part="sponsors">
      <span className="mr-1">Powered by:</span>
      <a
        href={PHOENIX_URL}
        target="_blank"
        rel="noopener noreferrer"
        data-part="phoenix-link"
        className="underline decoration-orange decoration-[1.5px] underline-offset-[3px] hover:text-orange"
      >
        <b className="font-semibold text-ink-2">Phoenix</b>
      </a>{" "}
      (perp markets) ·{" "}
      <b className="font-semibold text-ink-2">Predict Spark</b> (pm-AMM risk pricing &amp; settlement) · <PythCredit />
      {wired && (
        <>
          {" "}
          · <b className="font-semibold text-ink-2">{wired}</b> (RPC · live)
        </>
      )}
      {thanked.length > 0 && (
        <span data-part="rpc-thanks">
          {" "}
          · Thanks to {names(thanked)} (hackathon RPC {thanked.length > 1 ? "sponsors" : "sponsor"}, not used on this beta)
        </span>
      )}
    </p>
  );
}
