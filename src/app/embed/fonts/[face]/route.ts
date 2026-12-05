import { readFile } from "node:fs/promises";
import path from "node:path";

/**
 * The three brand faces for the embed card, at stable URLs (/embed/fonts/inter.woff2 …). The app
 * loads them through next/font under hashed names; the card is plain HTML outside the app, so it
 * needs names it can write down. Built once at build time from the same files; served as static.
 */
export const dynamic = "force-static";
export const dynamicParams = false;

const FACES: Record<string, string> = {
  "space-grotesk.woff2": "space-grotesk-latin.woff2",
  "inter.woff2": "inter-latin.woff2",
  "jetbrains-mono.woff2": "jetbrains-mono-latin.woff2",
};

export function generateStaticParams() {
  return Object.keys(FACES).map((face) => ({ face }));
}

export async function GET(_req: Request, { params }: { params: Promise<{ face: string }> }) {
  const file = FACES[(await params).face];
  if (!file) return new Response("Not found", { status: 404 });
  const bytes = await readFile(path.join(process.cwd(), "src", "assets", "webfonts", file));
  return new Response(new Uint8Array(bytes), {
    headers: { "content-type": "font/woff2", "cache-control": "public, max-age=31536000, immutable" },
  });
}
