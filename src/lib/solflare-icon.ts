/**
 * Solflare's own mark for the "Connect Solflare" keys (the header's, and the wallet menu's row): a 16px place
 * left of the label, drawn by components/SolflareMark.tsx.
 *
 * The value is the path, under /public, of Solflare's official app icon: the file is Solflare's, copied
 * unmodified (public/brand/solflare.svg), never recoloured, cropped or redrawn here, and shown only to identify
 * the wallet. Null takes the mark off both keys and leaves their labels.
 */
export const SOLFLARE_ICON: string | null = "/brand/solflare.svg";
