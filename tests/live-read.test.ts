import { describe, expect, it } from "vitest";
import { isRetrying, KEEP_READ_MS, nextReadMs, positionsInHand, type KeptRead, type LiveRead } from "@/lib/engine/live-read";
import type { PerpPosition } from "@/lib/types";

const A = "1imt7zeK3mE17dvdfztuEDhfoCUwnK8RVcjRzxnXLba";
const B = "DQH1cskExLMDzM3gRcg9fULSB6z45oLwrGsoYqr9xDYn";
const pos = (id: string) => ({ id, symbol: "SOL", side: "long" }) as unknown as PerpPosition;
const busy = (over: Partial<LiveRead> = {}): LiveRead => ({ ok: false, authority: A, error: "Phoenix is busy. Reading again in a few seconds.", retrying: true, ...over });

describe("how soon the page reads a Phoenix wallet again", () => {
  it("every ten seconds while reads are answered, and before the first answer", () => {
    expect(nextReadMs(undefined)).toBe(10_000);
    expect(nextReadMs(null)).toBe(10_000);
    expect(nextReadMs({ ok: true, authority: A, positions: [] })).toBe(10_000);
  });

  it("three seconds after a 'wait', or as long as Phoenix asked for, never more than fifteen", () => {
    expect(nextReadMs(busy())).toBe(3000);
    expect(nextReadMs(busy({ retryInSecs: 1 }))).toBe(3000);
    expect(nextReadMs(busy({ retryInSecs: 9 }))).toBe(9000);
    expect(nextReadMs(busy({ retryInSecs: 600 }))).toBe(15_000);
  });

  it("a figure that is not a number of seconds is not obeyed", () => {
    for (const bad of [0, -5, Number.NaN, Number.POSITIVE_INFINITY, "soon" as unknown as number]) {
      expect(nextReadMs(busy({ retryInSecs: bad }))).toBe(3000);
    }
  });

  it("a failure that is not a 'wait' keeps the usual pace", () => {
    expect(nextReadMs({ ok: false, error: "Enter a valid Solana wallet address." })).toBe(10_000);
  });
});

describe("which answer counts as 'Phoenix asked us to wait'", () => {
  it("only a retrying answer for the wallet now asked about", () => {
    expect(isRetrying(busy(), A)).toBe(true);
    expect(isRetrying(busy(), B)).toBe(false); // the previous wallet's answer, still in hand
    expect(isRetrying({ ok: true, authority: A, positions: [] }, A)).toBe(false);
    expect(isRetrying({ ok: false, error: "Enter a valid Solana wallet address." }, A)).toBe(false);
    expect(isRetrying(undefined, A)).toBe(false);
  });

  it("an answer that names no wallet is taken to be for the one asked about", () => {
    expect(isRetrying(busy({ authority: undefined }), B)).toBe(true);
  });
});

describe("the positions the page has in hand", () => {
  const now = 1_800_000_000_000;
  const kept: KeptRead = { authority: A, positions: [pos("a1"), pos("a2")], at: now - 20_000 };

  it("a good answer is the list, an empty one included", () => {
    expect(positionsInHand({ ok: true, authority: A, positions: [pos("x")] }, A, null, now)).toEqual([pos("x")]);
    expect(positionsInHand({ ok: true, authority: A, positions: [] }, A, kept, now)).toEqual([]);
    expect(positionsInHand({ ok: true, authority: A }, A, null, now)).toEqual([]);
  });

  it("nothing before the first answer, and nothing from another wallet's answer", () => {
    expect(positionsInHand(undefined, A, kept, now)).toBeNull();
    expect(positionsInHand({ ok: true, authority: B, positions: [pos("b1")] }, A, kept, now)).toBeNull();
    expect(positionsInHand({ ok: true, authority: A, positions: [pos("x")] }, "", null, now)).toBeNull();
  });

  it("a 'wait' leaves the last good read of the same wallet on screen", () => {
    expect(positionsInHand(busy(), A, kept, now)).toBe(kept.positions);
  });

  it("but not another wallet's, not one older than two minutes, and not when there is none", () => {
    expect(positionsInHand(busy({ authority: B }), B, kept, now)).toBeNull();
    expect(positionsInHand(busy(), A, { ...kept, at: now - KEEP_READ_MS }, now)).toBeNull();
    expect(positionsInHand(busy(), A, null, now)).toBeNull();
  });

  it("a failure that is not a 'wait' shows nothing: old rows are not passed off as a read", () => {
    expect(positionsInHand({ ok: false, authority: A, error: "Could not read Phoenix." }, A, kept, now)).toBeNull();
  });
});

describe("polling intervals given to SWR as functions", () => {
  // SWR's polling effect depends on the identity of `refreshInterval`. A function written inline is a
  // new one on every render, so in a view that renders every second or two (every view here: the
  // price ticks) the timer is restarted before it can fire, and the data is never read again. This
  // was caught by hand on 2026-12-04, in three places. A named, module-level function is stable.
  it("no source file passes an inline function as refreshInterval", async () => {
    const { readdirSync, readFileSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.tsx?$/.test(name)) files.push(full);
      }
    };
    walk(join(process.cwd(), "src"));
    expect(files.length).toBeGreaterThan(20);
    const inline = files.filter((f) => /refreshInterval:\s*(\(|function\b|async\b|[A-Za-z_$][\w$]*\s*=>)/.test(readFileSync(f, "utf8")));
    expect(inline.map((f) => f.replace(process.cwd(), ""))).toEqual([]);
  });
});
