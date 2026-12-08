/**
 * Solflare's own mark for the header's "Connect Solflare" key: a 16px place left of the label.
 *
 * The value is the path, under /public, of Solflare's official file (say "/solflare.svg"). It is null until
 * that file has been approved and added: nothing is drawn then, and the key is its label alone. The mark is
 * never redrawn by hand here.
 */
export const SOLFLARE_ICON: string | null = null;
