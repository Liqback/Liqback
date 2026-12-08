/**
 * The judge document's address before the product was renamed (Dec 7 2026). Links to it are already out, so it
 * keeps serving: the same document as /why-liqback-works.md, from the same handler. Not a redirect, so a tool
 * that does not follow one still gets the text.
 */
export const dynamic = "force-static";

export { GET } from "../why-liqback-works.md/route";
