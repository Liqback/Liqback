import { Card } from "./ui";

const BULLETS = [
  {
    n: "01",
    title: "One-touch wick protection.",
    body: "Pick a window and cover size in one click. If the Phoenix mark (or two price feeds that agree) reaches your strike during the window and is still there 2 seconds later, your payout locks in.",
  },
  {
    n: "02",
    title: "Priced by live on-chain markets.",
    body: "Premiums and payouts run on Predict pm-AMM pools backed by underwriter liquidity — no black-box spreads.",
  },
  {
    n: "03",
    title: "Verifiable settlement, zero custody.",
    body: "Your Phoenix perp stays in your wallet. The keeper publishes a price-proof receipt. Shareable payout cards are ready for X.",
  },
];

const ROWS: { alt: string; why: string; win?: boolean }[] = [
  { alt: "Stop-loss", why: "Closes the perp on a wick and kills the rebound. Airbag pays the lost margin and the position can still be re-entered." },
  { alt: "Options / order book", why: "Short-dated, exact-strike insurance is illiquid. Spreads eat the hedge." },
  { alt: "CPMM (Uniswap-style)", why: "Underwriters bleed to LVR as expiry nears and volatility explodes." },
  {
    alt: "pm-AMM",
    why: "Liquidity decays as L·√(T−t), so loss-versus-rebalancing is uniform to expiry. Underwriters are not wiped at the bell, and traders get instant fixed-cost cover with no book.",
    win: true,
  },
];

export function HowItWorks() {
  return (
    <section id="how-it-works" className="mt-14">
      <span className="label">How it works</span>
      <h2 className="font-display mt-2 text-[32px] font-bold leading-tight tracking-tight sm:text-[40px]">
        Insurance that triggers before the liquidation does.
      </h2>

      <ol className="mt-7 grid grid-cols-1 gap-4 md:grid-cols-3">
        {BULLETS.map((b) => (
          <li key={b.n} className="card p-5">
            <span className="mono text-[12px] font-bold text-orange">{b.n}</span>
            <h3 className="font-display mt-2 text-[18px] font-bold leading-snug">{b.title}</h3>
            <p className="mt-2 text-[14px] leading-relaxed text-ink-2">{b.body}</p>
          </li>
        ))}
      </ol>

      <Card className="mt-5 p-5 sm:p-7">
        <div className="px-3">
          <span className="label">Why a pm-AMM</span>
          <h3 className="font-display mt-2 text-[22px] font-bold leading-tight">
            A stop-loss sells your position. Airbag pays you for it.
          </h3>
          {/* Phone: each alternative stacks over its verdict, so nothing hides behind a sideways scroll. */}
          <dl className="mt-5 border-t-[1.5px] border-ink sm:hidden">
            {ROWS.map((r) => (
              <div key={r.alt} className="border-b border-ink/15 py-3 last:border-0">
                <dt className={`font-display text-[15px] font-bold ${r.win ? "text-orange" : "text-ink"}`}>{r.alt}</dt>
                <dd className={`mt-1 text-[13.5px] leading-relaxed ${r.win ? "text-ink" : "text-ink-2"}`}>{r.why}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-5 hidden sm:block">
            <table className="w-full border-collapse text-left text-[13.5px]">
              <thead>
                <tr className="border-b-[1.5px] border-ink">
                  <th scope="col" className="label w-[190px] py-2 pr-4 font-semibold">Alternative</th>
                  <th scope="col" className="label py-2 font-semibold">For short-dated liquidation cover</th>
                </tr>
              </thead>
              <tbody>
                {ROWS.map((r) => (
                  <tr key={r.alt} className="border-b border-ink/15 last:border-0">
                    <th scope="row" className={`py-3 pr-4 align-top font-display text-[15px] font-bold ${r.win ? "text-orange" : "text-ink"}`}>
                      {r.alt}
                    </th>
                    <td className={`py-3 leading-relaxed ${r.win ? "text-ink" : "text-ink-2"}`}>{r.why}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </Card>

      <Card className="mt-5 p-5 sm:p-7" crosshairs={false}>
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <div>
            <span className="label">Who resolves it</span>
            <p className="mt-2 text-[14px] leading-relaxed text-ink-2">
              pm-AMM has no on-chain oracle and no barrier-touch market type. The Airbag keeper is that missing piece: it
              creates each cover pool, records the running min/max of Phoenix mark and oracle, stamps a proof receipt
              on-chain at the first touch, and resolves the pool at expiry. On devnet the keeper is the market authority —
              you are trusting its recorded price path, and it publishes that path so you can check it.
            </p>
          </div>
          <div>
            <span className="label">What is real here</span>
            <ul className="mt-2 flex flex-col gap-1.5 text-[14px] leading-relaxed text-ink-2">
              <li>· Prices and positions are read live from Phoenix on mainnet.</li>
              <li>· Cover is bought, resolved and claimed on Solana devnet with test mUSDC.</li>
              <li>· The wick simulator is labelled and only works on sandbox pools.</li>
              <li>· Traction counts come from on-chain Airbag pools, with our own test wallets left out. If it is zero, it says zero.</li>
            </ul>
          </div>
        </div>
      </Card>
    </section>
  );
}
