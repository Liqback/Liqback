/** A grey bar where a number is about to be: never a bare "—" while the first read is in flight. */
export function Skeleton({ w = "3.5em" }: { w?: string }) {
  return (
    <span
      aria-hidden
      className="inline-block h-[1em] rounded-[3px] bg-ink/12 align-middle motion-safe:animate-pulse"
      style={{ width: w }}
      data-part="skeleton"
    />
  );
}
