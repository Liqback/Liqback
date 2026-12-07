import { readFile } from "node:fs/promises";
import path from "node:path";

/**
 * `docs/WHY_AIRBAG_WORKS.md` at a stable URL, for the link in the judge card on /guide. The site serves nothing
 * under docs/, and a second copy under public/ could drift from the document the README links, so this reads the
 * committed file itself. Built once at build time; served as static plain text (UTF-8, so σ, × and − read right).
 */
export const dynamic = "force-static";

export async function GET() {
  const text = await readFile(path.join(process.cwd(), "docs", "WHY_AIRBAG_WORKS.md"), "utf8");
  return new Response(text, { headers: { "content-type": "text/plain; charset=utf-8" } });
}
