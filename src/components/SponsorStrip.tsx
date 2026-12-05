/**
 * Sponsor credits, shown once per page: under the hero on the home page, in the footer elsewhere.
 * Phoenix links out: "Powered by Phoenix".
 * Helius / OrbitFlare are credited as hackathon RPC sponsors;
 * "wired" is only claimed for the one the configured RPC URL actually points at.
 */
import { config } from "@/lib/config";

const PHOENIX_URL = "https://phoenix.trade";

function rpcProvider(url: string): "Helius" | "OrbitFlare" | null {
  if (/helius/i.test(url)) return "Helius";
  if (/orbitflare/i.test(url)) return "OrbitFlare";
  return null;
}

export function SponsorStrip({ className = "" }: { className?: string }) {
  const wired = rpcProvider(config.rpcUrl);
  const rpc = (name: "Helius" | "OrbitFlare") => (wired === name ? "RPC · live" : "RPC");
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
      <b className="font-semibold text-ink-2">Predict Spark</b> (pm-AMM risk pricing &amp; settlement) ·{" "}
      <b className="font-semibold text-ink-2">Pyth</b> (optional price-feed verification) ·{" "}
      <b className="font-semibold text-ink-2">Helius</b> ({rpc("Helius")}) ·{" "}
      <b className="font-semibold text-ink-2">OrbitFlare</b> ({rpc("OrbitFlare")})
    </p>
  );
}
