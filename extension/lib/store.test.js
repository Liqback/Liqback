// The Chrome Web Store listing's rules, checked against the files: the upload's contents (tools/pack.mjs),
// the manifest fields the store reads, no remote code, and the privacy policy link.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { describe, expect, it } from "vitest";
import { buildPackage, leftOut, packList } from "../tools/pack.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const ext = (...p) => join(here, "..", ...p);
const read = (...p) => readFileSync(ext(...p), "utf8");
const manifest = JSON.parse(read("manifest.json"));

const PRIVACY = "https://liqback.fun/extension/privacy";

/** Every entry of a zip, from its central directory: { name, method, data (inflated) }. */
function unzip(buf) {
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  expect(end, "end of central directory").toBeGreaterThan(-1);
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const out = [];
  for (let i = 0; i < count; i++) {
    expect(buf.readUInt32LE(at)).toBe(0x02014b50);
    const method = buf.readUInt16LE(at + 10);
    const crc = buf.readUInt32LE(at + 16);
    const size = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28);
    const extraLen = buf.readUInt16LE(at + 30);
    const commentLen = buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.subarray(at + 46, at + 46 + nameLen).toString("utf8");
    expect(buf.readUInt32LE(local)).toBe(0x04034b50);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const body = buf.subarray(start, start + size);
    const data = method === 8 ? zlib.inflateRawSync(body) : Buffer.from(body);
    expect(zlib.crc32(data) >>> 0, `${name} crc`).toBe(crc);
    out.push({ name, method, data });
    at += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

describe("the store upload (tools/pack.mjs)", () => {
  it("holds exactly the files the extension runs", () => {
    // A new file joins the upload only by being added here too.
    expect(packList()).toEqual([
      "background.js",
      "content/pill.js",
      "fonts/LICENSE.md",
      "fonts/inter-latin.woff2",
      "fonts/jetbrains-mono-latin.woff2",
      "fonts/space-grotesk-latin.woff2",
      "icons/icon-128.png",
      "icons/icon-16.png",
      "icons/icon-32.png",
      "icons/icon-48.png",
      "lib/airbag.js",
      "lib/watch.js",
      "manifest.json",
      "popup.css",
      "popup.html",
      "popup.js",
    ]);
  });

  it("leaves out tests, recorded fixtures, the README and the tooling", () => {
    for (const rel of ["README.md", "vitest.config.js", "lib/watch.test.js", "fixtures/keeper-state.json", "tools/pack.mjs", ".DS_Store", "lib/.x"]) {
      expect(leftOut(rel), rel).toBe(true);
    }
    for (const rel of ["manifest.json", "lib/watch.js", "icons/icon-16.png"]) expect(leftOut(rel), rel).toBe(false);
  });

  it("carries every file the manifest, the popup and the content script name", () => {
    const list = new Set(packList());
    const named = [
      manifest.action.default_popup,
      ...Object.values(manifest.icons),
      ...Object.values(manifest.action.default_icon),
      manifest.background.service_worker,
      ...manifest.content_scripts.flatMap((c) => [...(c.js ?? []), ...(c.css ?? [])]),
      ...manifest.web_accessible_resources.flatMap((w) => w.resources),
    ];
    // Local files the popup loads, the fonts its stylesheet loads, and what the content script imports.
    const html = read("popup.html");
    for (const m of html.matchAll(/(?:src|href)="([^"#:]+)"/g)) named.push(m[1]);
    for (const m of read("popup.css").matchAll(/url\(([^)]+)\)/g)) named.push(m[1].replace(/["']/g, ""));
    for (const m of read("content/pill.js").matchAll(/getURL\("([^"]+)"\)/g)) named.push(m[1]);
    // The modules' own imports.
    for (const f of ["popup.js", "background.js"]) {
      for (const m of read(f).matchAll(/from "\.\/([^"]+)"/g)) named.push(m[1]);
    }
    expect(named.length).toBeGreaterThan(15);
    for (const f of named) expect(list.has(f), f).toBe(true);
  });

  it("is a valid zip with manifest.json at its root and the files byte for byte, the same every build", () => {
    const { names, zip } = buildPackage();
    const entries = unzip(zip);
    expect(entries.map((e) => e.name)).toEqual(names);
    expect(entries.some((e) => e.name === "manifest.json")).toBe(true);
    for (const e of entries) {
      expect(e.name).not.toMatch(/^\/|\\|\.\./);
      expect(e.data.equals(readFileSync(ext(e.name))), e.name).toBe(true);
    }
    expect(buildPackage().zip.equals(zip)).toBe(true);
    // Well under the store's limit; the fonts are most of it.
    expect(zip.length).toBeLessThan(400_000);
  });
});

describe("what the store reads from the manifest", () => {
  it("names the beta, and fits the store's limits", () => {
    expect(manifest.name.length).toBeLessThanOrEqual(75);
    expect(manifest.short_name.length).toBeLessThanOrEqual(12);
    expect(manifest.description.length).toBeLessThanOrEqual(132);
    expect(manifest.description).toMatch(/^Public Beta · Devnet · test money\./);
    expect(manifest.version).toMatch(/^\d+(\.\d+){0,3}$/);
    expect(manifest.icons["128"]).toBe("icons/icon-128.png");
  });

  it("each icon is a PNG of the size its key says", () => {
    for (const [size, file] of Object.entries(manifest.icons)) {
      const png = readFileSync(ext(file));
      expect(png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), file).toBe(true);
      expect(png.readUInt32BE(16), `${file} width`).toBe(Number(size));
      expect(png.readUInt32BE(20), `${file} height`).toBe(Number(size));
    }
  });

  it("runs no remote code: every script is packaged, the policy allows only the package's own", () => {
    const csp = manifest.content_security_policy.extension_pages;
    expect(csp).toContain("script-src 'self';");
    expect(csp).toContain("object-src 'none'");
    // The one web page an extension page may load is Liqback's own card, in a frame.
    expect(csp).toContain("frame-src https://liqback.fun;");
    expect(csp).toContain("connect-src https://liqback.fun;");
    expect(csp).not.toMatch(/vercel\.app|unsafe|\*/);
    // No script tag loads from the web, and the popup's only script is its own module.
    const html = read("popup.html");
    expect([...html.matchAll(/<script\b[^>]*>/g)].map((m) => m[0])).toEqual(['<script type="module" src="popup.js">']);
    for (const f of ["popup.js", "background.js", "content/pill.js", "lib/airbag.js", "lib/watch.js"]) {
      const js = read(f);
      expect(js, f).not.toMatch(/import\s*\(\s*["'`]https?:|from\s+["']https?:|importScripts|new Function|\beval\(|setTimeout\(\s*["'`]/);
    }
    expect(manifest.sandbox).toBeUndefined();
  });

  it("has a single purpose: one content script, on Phoenix's app only, and no permission beyond the four", () => {
    expect(manifest.permissions).toEqual(["storage", "alarms"]);
    expect(manifest.host_permissions).toEqual(["https://liqback.fun/*"]);
    expect(manifest.content_scripts.map((c) => c.matches)).toEqual([["https://www.phoenix.trade/*"]]);
    for (const key of ["optional_permissions", "optional_host_permissions", "externally_connectable", "chrome_url_overrides", "omnibox", "declarative_net_request", "commands", "side_panel", "devtools_page", "options_page", "options_ui"]) {
      expect(manifest[key], key).toBeUndefined();
    }
  });
});

describe("the privacy policy", () => {
  it("is linked from the popup (and so from the panel on Phoenix), in a new tab", () => {
    const html = read("popup.html");
    expect(html).toContain(`<a id="privacy" href="${PRIVACY}" target="_blank" rel="noopener noreferrer">Privacy policy ↗</a>`);
  });
});
