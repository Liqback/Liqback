"use client";

import { useAppMaybe } from "@/lib/app-context";
import { asRpcSponsor, RPC_SPONSORS, type RpcSponsor } from "@/lib/rpc-sponsor";
import type { KeeperState } from "@/lib/types";

type KeeperRpcAnswer = Pick<KeeperState, "ok" | "lastTickTs" | "chainProvider">;

/**
 * The sponsor whose RPC the keeper reads through, from the name the keeper itself reports (`chainProvider` on
 * /api/keeper/state, also on /health): a sponsor's name, or null for any other RPC (the public devnet one).
 * `undefined` is "not known": no keeper answer yet, the route's stand-in when the keeper could not be
 * read, or a keeper too old to report it. The same evidence rule as ./PythCredit.
 */
export function keeperRpcSponsor(keeper: KeeperRpcAnswer | null | undefined): RpcSponsor | null | undefined {
  if (!keeper || keeper.ok === false || keeper.lastTickTs == null) return undefined;
  return asRpcSponsor(keeper.chainProvider);
}

export interface RpcCreditParts {
  /** Sponsors in use, each with what it is used for. */
  live: { name: RpcSponsor; note: string }[];
  /** Sponsors not known to be in use. */
  thanked: RpcSponsor[];
  /** What is said of the thanked ones; "not used" only once the keeper's RPC is known. */
  thanksNote: string;
}

/**
 * What the sponsor strip says about the RPC sponsors. `site` is the sponsor the site's own RPC (the one
 * visitors' browsers use) belongs to; `keeper` is the keeper's, `undefined` while it is not known.
 * - A sponsor is "live" only where it is wired: "RPC · live" for the site's, "keeper RPC · live" for one
 *   only the keeper reads through.
 * - The rest are thanked. They are said to be "not used on this beta" only when the keeper's RPC is known:
 *   until then the strip claims nothing about the keeper, so a later answer adds a claim and never flips one.
 */
export function rpcCredit(site: RpcSponsor | null, keeper: RpcSponsor | null | undefined): RpcCreditParts {
  const live: RpcCreditParts["live"] = [];
  const thanked: RpcSponsor[] = [];
  for (const name of RPC_SPONSORS) {
    if (name === site) live.push({ name, note: "RPC · live" });
    else if (name === keeper) live.push({ name, note: "keeper RPC · live" });
    else thanked.push(name);
  }
  const noun = thanked.length > 1 ? "RPC sponsors" : "RPC sponsor";
  return { live, thanked, thanksNote: keeper === undefined ? noun : `${noun}, not used on this beta` };
}

/** "Helius", "Helius and OrbitFlare", with the names bold. */
function names(list: readonly RpcSponsor[]) {
  return list.map((n, i) => (
    <span key={n}>
      {i > 0 && " and "}
      <b className="font-semibold text-ink-2">{n}</b>
    </span>
  ));
}

/**
 * The RPC part of the sponsor strip. `site` is a name worked out on the server (the URL itself never
 * reaches the browser through here). `keeper` is for a page or a test that has its own keeper answer;
 * left out, the app's keeper state is followed, as ./PythCredit does.
 */
export function RpcCredit({ site, keeper }: { site: RpcSponsor | null; keeper?: KeeperRpcAnswer | null }) {
  const app = useAppMaybe();
  const { live, thanked, thanksNote } = rpcCredit(site, keeperRpcSponsor(keeper !== undefined ? keeper : app?.keeper));
  return (
    <>
      {live.map((s) => (
        <span key={s.name} data-part="rpc-live">
          {" "}
          · <b className="font-semibold text-ink-2">{s.name}</b> ({s.note})
        </span>
      ))}
      {thanked.length > 0 && (
        <span data-part="rpc-thanks">
          {" "}
          · Thanks to {names(thanked)} ({thanksNote})
        </span>
      )}
    </>
  );
}
