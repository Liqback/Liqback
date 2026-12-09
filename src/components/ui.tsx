import { Fragment, useId, type ReactNode } from "react";

/** Instrument card with the four corner "+" registration marks. */
export function Card({
  children,
  className = "",
  crosshairs = true,
  id,
  part,
  labelledBy,
}: {
  children: ReactNode;
  className?: string;
  crosshairs?: boolean;
  id?: string;
  /** `data-part`, the hook tests find the card by. */
  part?: string;
  /** `aria-labelledby`: names the card as a region. */
  labelledBy?: string;
}) {
  return (
    <section id={id} className={`card ${className}`} data-part={part} aria-labelledby={labelledBy}>
      {crosshairs && (
        <>
          <span className="crosshair tl" aria-hidden />
          <span className="crosshair tr" aria-hidden />
          <span className="crosshair bl" aria-hidden />
          <span className="crosshair br" aria-hidden />
        </>
      )}
      {children}
    </section>
  );
}

/** Hardware-style pill toggle group. */
/**
 * A warning said in small text (DECLUTTER_SPEC §6): ink words, the accent as an underline. Orange text is
 * for 18px bold and larger only (on paper #FF4D00 on #F4F1EA is 2.95:1).
 */
export const WARN_TEXT = "text-ink underline decoration-orange decoration-2 underline-offset-[3px]";

export function Pills<T extends string | number>({
  options,
  value,
  onChange,
  label,
  disabled,
  className = "",
}: {
  options: { value: T; label: string; disabled?: boolean; title?: string; description?: string }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  disabled?: boolean;
  className?: string;
}) {
  const uid = useId();
  return (
    <div className={`pill-group ${className}`.trim()} role="group" aria-label={label}>
      {options.map((o, i) => {
        // A description is read out with the pill, even while it is shut (where a title's tooltip may not show).
        const descId = o.description ? `${uid}-d${i}` : undefined;
        return (
          <Fragment key={String(o.value)}>
            <button
              type="button"
              className="pill"
              aria-pressed={o.value === value}
              disabled={disabled || o.disabled}
              title={o.title}
              aria-describedby={descId}
              onClick={() => onChange(o.value)}
            >
              {o.label}
            </button>
            {descId && (
              <span id={descId} hidden>
                {o.description}
              </span>
            )}
          </Fragment>
        );
      })}
    </div>
  );
}

export function Stat({
  label,
  value,
  tone,
  sub,
}: {
  label: string;
  value: ReactNode;
  tone?: "green" | "red" | "orange";
  sub?: ReactNode;
}) {
  const color =
    tone === "green" ? "text-green" : tone === "red" ? "text-red" : tone === "orange" ? "text-orange" : "text-ink";
  return (
    <div className="min-w-0">
      <div className="label">{label}</div>
      <div className={`mono mt-1 text-[15px] font-medium ${color}`}>{value}</div>
      {sub && <div className="mono mt-0.5 text-[11px] text-ink-3">{sub}</div>}
    </div>
  );
}

export function TxLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      // A 44px place to tap around a 17px line (`.hit`, trader walkthrough #19).
      className="hit mono text-[12px] text-ink underline decoration-ink/30 underline-offset-2 hover:decoration-orange"
    >
      {children}
    </a>
  );
}
