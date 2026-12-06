/**
 * The keeper's entry points survive a stray rejection (keeper/stray.ts). web3.js's confirm starts a
 * getSignatureStatus read nobody awaits; a 429 on it is an unhandled rejection, and Node exits on
 * one (the smoke, 5 Dec 17:59 CST). With the handler the process logs it, redacted, and runs on.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { onStrayRejection, redactStray, strayRejections } from "../keeper/stray";

function runChild(...args: string[]) {
  const tsx = path.resolve("node_modules/tsx/dist/cli.mjs");
  const r = spawnSync(process.execPath, [tsx, "tests/support/stray-child.ts", ...args], { encoding: "utf8", timeout: 60_000 });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

describe("a stray rejection does not end the keeper", () => {
  it("without the handler, Node exits on it (what ended the 17:59 smoke)", () => {
    const r = runChild();
    expect(r.status).not.toBe(0);
    expect(r.out).not.toContain("ALIVE");
  }, 60_000);

  it("with it, the process logs the rejection once, redacted, and runs on", () => {
    const r = runChild("install");
    expect(r.status).toBe(0);
    expect(r.out).toContain("ALIVE 1");
    expect(r.out).toMatch(/LOG unhandled rejection #1, running on: 429 Too Many Requests/);
    expect(r.out).not.toContain("SECRETVALUE");
    expect(r.out).not.toContain("rpc.example.test");
  }, 60_000);

  it("the log line never carries a URL or a key", () => {
    expect(redactStray(new Error("fetch failed https://devnet.helius-rpc.com/?api-key=abc123 and token=xyz"))).toBe("fetch failed [url] and token=[redacted]");
    expect(redactStray("plain")).toBe("plain");
    expect(redactStray({ code: 429 })).toBe('{"code":429}');
    const lines: string[] = [];
    const before = strayRejections().count;
    onStrayRejection(new Error("x\n  y"), (l) => lines.push(l), 1);
    expect(strayRejections()).toMatchObject({ count: before + 1, lastMessage: "x y", lastAtMs: 1 });
    expect(lines).toEqual([`unhandled rejection #${before + 1}, running on: x y`]);
  });
});
