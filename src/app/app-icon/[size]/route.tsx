import { ImageResponse } from "next/og";
import { APP_ICONS, appIconSvg } from "./icons";

/** /app-icon/192, /app-icon/512 and /app-icon/maskable-512: PNGs for the manifest and the Organization logo. Built once. */
export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return APP_ICONS.map((i) => ({ size: i.id }));
}

export async function GET(_req: Request, { params }: { params: Promise<{ size: string }> }) {
  const { size } = await params;
  const icon = APP_ICONS.find((i) => i.id === size);
  if (!icon) return new Response("Not found", { status: 404 });
  return new ImageResponse(appIconSvg(icon.px, icon.maskable), { width: icon.px, height: icon.px });
}
