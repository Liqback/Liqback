/**
 * Sponsor credits, shown once per page: under the hero on the home page, in the footer elsewhere.
 * Phoenix links out: "Powered by Phoenix".
 * Pyth's line follows the setting the keeper reports (./PythCredit): "off on this beta" while it is off.
 * Helius / OrbitFlare are hackathon RPC sponsors (./RpcCredit). One is "live" only where it is wired: the
 * site's own RPC URL (the one visitors' browsers use), or the RPC the keeper reports it reads through.
 * One that is not wired is thanked, and said to be not in use once the keeper's RPC is known.
 */
import type { ComponentProps } from "react";
import { config } from "@/lib/config";
import { rpcSponsorOf } from "@/lib/rpc-sponsor";
import { PythCredit } from "./PythCredit";
import { RpcCredit } from "./RpcCredit";

const PHOENIX_URL = "https://phoenix.trade";

/** The sponsor an RPC URL belongs to, from its host; null for the public RPC. */
export const rpcProvider = rpcSponsorOf;

export function SponsorStrip({
  className = "",
  rpcUrl = config.rpcUrl,
  keeper,
}: {
  className?: string;
  rpcUrl?: string;
  /** A keeper answer to follow in place of the app's own (a test, a page outside the app's provider). */
  keeper?: ComponentProps<typeof RpcCredit>["keeper"];
}) {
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
      {/* Only the sponsor's name goes to the browser, never the URL. */}
      <RpcCredit site={rpcProvider(rpcUrl)} keeper={keeper} />
    </p>
  );
}
