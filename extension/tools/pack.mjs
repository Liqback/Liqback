/**
 * Liqback for Phoenix: the Chrome Web Store upload, built from this folder.
 *
 *   node extension/tools/pack.mjs <out.zip>
 *
 * The zip holds what the extension runs and nothing else: no tests, no recorded fixtures (they hold real
 * traders' public wallets, which the extension does not need), no README, no tooling. `manifest.json` sits at
 * the zip's root, as the store requires. The build is deterministic (sorted names, one fixed timestamp), so the
 * same folder always gives the same bytes. No dependency: Node's own zlib.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

export const EXTENSION_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Paths (relative, with "/") that are part of the repository's extension folder but never of the upload. */
export function leftOut(rel) {
  return (
    rel === "README.md" ||
    rel === "vitest.config.js" ||
    rel.endsWith(".test.js") ||
    rel.startsWith("fixtures/") ||
    rel.startsWith("tools/") ||
    rel.startsWith("node_modules/") ||
    rel.split("/").some((part) => part.startsWith("."))
  );
}

function walk(dir, base = dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, base));
    else if (entry.isFile()) out.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return out;
}

/** The files that go in the upload, sorted. */
export function packList(dir = EXTENSION_DIR) {
  return walk(dir)
    .filter((rel) => !leftOut(rel))
    .sort();
}

// 2026-12-08 00:00:00 in MS-DOS form, for every entry.
const DOS_TIME = 0;
const DOS_DATE = ((2026 - 1980) << 9) | (12 << 5) | 8;

/** A zip (deflate, no directory entries) of `files`: [{ name, data: Buffer }]. */
export function zipFiles(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of files) {
    const nameBytes = Buffer.from(name, "utf8");
    const deflated = zlib.deflateRawSync(data, { level: 9 });
    const stored = deflated.length >= data.length;
    const body = stored ? data : deflated;
    const crc = zlib.crc32(data) >>> 0;
    const method = stored ? 0 : 8;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBytes, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // made by
    central.writeUInt16LE(20, 6); // version needed
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    // extra, comment, disk, internal attrs: 0
    central.writeUInt32LE(0, 38); // external attrs
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBytes);

    offset += local.length + nameBytes.length + body.length;
  }
  const centralSize = centrals.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

/** The upload's bytes and its file list. */
export function buildPackage(dir = EXTENSION_DIR) {
  const names = packList(dir);
  const zip = zipFiles(names.map((name) => ({ name, data: readFileSync(path.join(dir, name)) })));
  return { names, zip };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = process.argv[2];
  if (!out) {
    console.error("usage: node extension/tools/pack.mjs <out.zip>");
    process.exit(2);
  }
  const { names, zip } = buildPackage();
  writeFileSync(out, zip);
  const version = JSON.parse(readFileSync(path.join(EXTENSION_DIR, "manifest.json"), "utf8")).version;
  console.log(`Liqback for Phoenix ${version}: ${names.length} files, ${zip.length} bytes -> ${out}`);
  for (const n of names) console.log(`  ${n}`);
}
