import { SOLFLARE_ICON } from "@/lib/solflare-icon";

/**
 * Solflare's own app icon at 16px, beside a "Connect Solflare" label. Decorative: the label names the wallet,
 * so the image has no text of its own. A plain <img> of the unmodified file; nothing when no file is named.
 */
export function SolflareMark() {
  if (!SOLFLARE_ICON) return null;
  // A 1.6 kB local SVG shown at 16px: there is nothing for next/image to resize or optimise. Lazy, so the page
  // carries no preload for it and a phone, where the header's key is hidden, fetches it only when the wallet menu opens.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={SOLFLARE_ICON} alt="" width="16" height="16" loading="lazy" className="shrink-0" data-part="solflare-icon" />;
}
