import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";

// The keeper image (Dockerfile) copies only some of the repository. A keeper import outside those
// folders works on this machine and in the smoke, then ends the hosted keeper at start-up
// ("Cannot find module"). That is what the integrated keeper's first deploy did with src/config/tape.ts.

/** Every source a `COPY` line of the Dockerfile puts in the image. */
function copiedSources(): string[] {
  const docker = readFileSync("Dockerfile", "utf8");
  return [...docker.matchAll(/^COPY\s+(.+?)\s*$/gm)].flatMap((m) => m[1].split(/\s+/).slice(0, -1));
}

describe("keeper image", () => {
  it("copies every file the keeper imports", async () => {
    const r = await build({ entryPoints: ["keeper/index.ts"], bundle: true, platform: "node", packages: "external", write: false, metafile: true, logLevel: "silent" });
    const sources = copiedSources();
    expect(sources).toEqual(expect.arrayContaining(["keeper", "src/lib"]));

    const inputs = Object.keys(r.metafile.inputs);
    expect(inputs).toContain("keeper/index.ts");
    const missing = inputs.filter((p) => !sources.some((s) => p === s || p.startsWith(`${s}/`)));
    expect(missing, "keeper imports the Dockerfile does not copy").toEqual([]);

    // A local path left unresolved would be marked external and slip past the check above.
    const unresolved = Object.values(r.metafile.inputs).flatMap((i) => i.imports.filter((im) => im.external && /^(\.|@\/)/.test(im.path)).map((im) => im.path));
    expect(unresolved).toEqual([]);
  });
});
