import { readFile } from "node:fs/promises";
import path from "node:path";
import { SIM_DOC } from "@/config/proof";

/**
 * `docs/WHY_LIQBACK_WORKS.md` at a stable URL, for the link in the judge card on /guide. The site serves nothing
 * under docs/, and a second copy under public/ could drift from the document the README links, so this reads the
 * committed file itself. Built once at build time; served as static plain text (UTF-8, so σ, × and − read right).
 *
 * The address it had before the rename, /why-airbag-works.md, serves the same document (its route re-exports GET).
 */
export const dynamic = "force-static";

// The document's repo path is SIM_DOC (src/config/proof.ts), the one /proof names and the README links. A route
// file may export only route fields (here `dynamic` and `GET`), or `next build` fails its type check.
export async function GET() {
  const text = await readFile(path.join(process.cwd(), ...SIM_DOC.split("/")), "utf8");
  return new Response(text, { headers: { "content-type": "text/plain; charset=utf-8" } });
}
