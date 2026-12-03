// LOCKED Logo #4 — rescue-orange app icon, white geometric A cradling a circular cushion core.
export function AirbagLogo({
  size = 32,
  className,
  title = "Airbag",
}: {
  size?: number;
  className?: string;
  title?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 128 128"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      role="img"
      aria-label={title}
    >
      <title>{title}</title>
      <rect width="128" height="128" rx="20" fill="#FF4D00" />
      {/* Geometric A — left leg, right leg, short crossbar */}
      <polygon fill="#FFFFFF" points="64,16 20,110 40,110 64,48" />
      <polygon fill="#FFFFFF" points="64,16 108,110 88,110 64,48" />
      <polygon fill="#FFFFFF" points="48,58 80,58 82,70 46,70" />
      {/* Circular cushion core, cradled in the lower A */}
      <circle cx="64" cy="88" r="18" fill="#FFFFFF" />
      <circle cx="64" cy="88" r="10" fill="none" stroke="#FF4D00" strokeWidth="3.5" />
    </svg>
  );
}

/** Navbar lockup: logo + AIRBAG wordmark (Space Grotesk 700, 0.08em). */
export function AirbagLockup({ size = 36 }: { size?: number }) {
  return (
    <span className="inline-flex items-center gap-3">
      <AirbagLogo size={size} />
      <span
        className="font-display font-bold text-ink"
        style={{ letterSpacing: "0.08em", fontSize: Math.round(size * 0.56) }}
      >
        AIRBAG
      </span>
    </span>
  );
}
