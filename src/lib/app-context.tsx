"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import useSWR from "swr";
import { config } from "./config";
import { useBurnerWallet } from "./pmamm-kit/useBurnerWallet";
import { asKeeperState, faucetErrorCopy, feedHealth, settleQuietly, type FeedHealth } from "./engine/guards";
import { SYMBOLS, type KeeperState, type PolicyReceipt, type PriceTick, type Sym } from "./types";
import { useSolflare } from "./use-solflare";

export interface HistoryPoint {
  t: number;
  mark: number;
  oracle: number | null;
}

interface PriceResponse {
  ok: boolean;
  ticks: Partial<Record<Sym, PriceTick>>;
  pyth: boolean;
  history?: HistoryPoint[];
  /** Server clock, ms. Price age is measured against it, not the browser's clock. */
  now?: number;
}

export type WalletKind = "burner" | "solflare";

interface AppCtx {
  /** The ACTIVE wallet: the auto-funded burner, or Solflare once connected. */
  burner: ReturnType<typeof useBurnerWallet>;
  walletKind: WalletKind;
  solflare: {
    available: boolean;
    connecting: boolean;
    connectError: string | null;
    /** The Solflare address this browser used last; null once the user disconnects it here. */
    lastAddress: string | null;
    connect: () => Promise<boolean>;
    disconnect: () => Promise<void>;
    /** Re-run the faucet check for the connected Solflare wallet. */
    refund: () => void;
  };
  prices: Partial<Record<Sym, PriceTick>>;
  history: HistoryPoint[];
  historySymbol: Sym;
  setHistorySymbol: (s: Sym) => void;
  priceError: boolean;
  /** Per-symbol health of the Phoenix feed: live, stale (with its age), or down. */
  feed: Record<Sym, FeedHealth>;
  /** Ask for the prices now, instead of at the next 2-second poll. */
  refreshPrices: () => void;
  /** Run the faucet check for the active wallet again (the wallet menu's "Retry funding"). */
  retryFunding: () => void;
  keeper: KeeperState | undefined;
  /** The last keeper read failed: `keeper` is the last good state, not the current one. */
  keeperUnreachable: boolean;
  refreshKeeper: () => void;
  policies: PolicyReceipt[];
  addPolicy: (p: PolicyReceipt) => void;
  updatePolicy: (id: string, patch: Partial<PolicyReceipt>) => void;
  /** Unix seconds, ticking once a second. */
  now: number;
}

const Ctx = createContext<AppCtx | null>(null);

const fetcher = async <T,>(url: string): Promise<T> => {
  const res = await fetch(url, { cache: "no-store" });
  return (await res.json()) as T;
};

const keeperFetcher = async (url: string): Promise<KeeperState> => {
  const res = await fetch(url, { cache: "no-store" });
  const body: unknown = await res.json().catch(() => null);
  const state = asKeeperState<KeeperState>(body);
  if (!res.ok || !state) {
    const why = typeof body === "object" && body !== null && typeof (body as { error?: unknown }).error === "string" ? (body as { error: string }).error : `keeper state ${res.status}`;
    throw new Error(why);
  }
  return state;
};

const POLICY_KEY = "airbag.policies.v1";
const HISTORY_MAX = 600;
/** Below this a burner cannot reliably pay for a first trade (new token account + fee). */
const GAS_LOW_SOL = 0.003;
const GAS_MAX_TRIES = 8;
const GAS_RETRY_MS = 12_000;

function loadPolicies(): PolicyReceipt[] {
  try {
    const raw = localStorage.getItem(POLICY_KEY);
    return raw ? (JSON.parse(raw) as PolicyReceipt[]) : [];
  } catch {
    return [];
  }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const burnerWallet = useBurnerWallet({ storageKey: "airbag", rpc: config.rpcUrl });
  const sf = useSolflare(config.rpcUrl);
  const walletKind: WalletKind = sf.connected ? "solflare" : "burner";
  const rawBurner: ReturnType<typeof useBurnerWallet> = sf.connected ? sf.wallet : burnerWallet;
  const [historySymbol, setHistorySymbol] = useState<Sym>("SOL");
  const [history, setHistory] = useState<HistoryPoint[]>([]);
  const [policies, setPolicies] = useState<PolicyReceipt[]>([]);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const seeded = useRef<Sym | null>(null);

  useEffect(() => setPolicies(loadPolicies()), []);
  useEffect(() => {
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, []);

  // One-off history seed per symbol (server ring buffer + Phoenix 1m candles).
  useEffect(() => {
    let cancelled = false;
    seeded.current = null;
    setHistory([]);
    fetcher<PriceResponse>(`/api/price?symbols=${historySymbol}&history=${historySymbol}`)
      .then((r) => {
        if (cancelled) return;
        seeded.current = historySymbol;
        setHistory((cur) => {
          const merged = [...(r.history ?? []), ...cur].sort((a, b) => a.t - b.t);
          return merged.slice(-HISTORY_MAX);
        });
      })
      .catch(() => {
        seeded.current = historySymbol;
      });
    return () => {
      cancelled = true;
    };
  }, [historySymbol]);

  const { data: priceData, error: priceErr, mutate: mutatePrices } = useSWR<PriceResponse>(
    "/api/price?symbols=SOL,BTC,ETH",
    fetcher,
    { refreshInterval: 2000, dedupingInterval: 1000, revalidateOnFocus: true },
  );
  const refreshPrices = useCallback(() => void mutatePrices(), [mutatePrices]);
  const prices = useMemo(() => priceData?.ticks ?? {}, [priceData]);

  // Feed health. The server keeps answering with its last good tick when Phoenix
  // stops, so the tick's own timestamp (against the server's clock) is the truth.
  const [clockSkewMs, setClockSkewMs] = useState(0);
  useEffect(() => {
    if (priceData?.now) setClockSkewMs(priceData.now - Date.now());
  }, [priceData]);
  const feedAnswered = priceData !== undefined || priceErr !== undefined;
  const feed = useMemo(() => {
    const serverNow = now * 1000 + clockSkewMs;
    const out = {} as Record<Sym, FeedHealth>;
    for (const s of SYMBOLS) out[s] = feedHealth(prices[s]?.ts, serverNow, feedAnswered);
    return out;
  }, [prices, now, clockSkewMs, feedAnswered]);

  useEffect(() => {
    const t = prices[historySymbol];
    if (!t) return;
    setHistory((cur) => {
      const last = cur[cur.length - 1];
      if (last && last.t >= t.ts) return cur;
      const next = [...cur, { t: t.ts, mark: t.mark, oracle: t.oracle }];
      return next.length > HISTORY_MAX ? next.slice(-HISTORY_MAX) : next;
    });
  }, [prices, historySymbol]);

  // A failed or malformed read throws, so SWR keeps the last good state on screen
  // (a 502 body used as state crashed the page) and `keeperErr` says it is not current.
  const { data: keeper, error: keeperErr, mutate } = useSWR<KeeperState>("/api/keeper/state", keeperFetcher, {
    refreshInterval: 3000,
    dedupingInterval: 1500,
    // After an error SWR stops its interval polling and backs off (5s, 10s, 20s, …), which would leave
    // touches and resolutions a minute or more behind once the keeper is back. Keep the normal cadence.
    // A hidden tab does not retry; coming back to it revalidates.
    onErrorRetry: (_err, _key, _config, revalidate, { retryCount }) => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      setTimeout(() => void revalidate({ retryCount }), 3000);
    },
  });
  const refreshKeeper = useCallback(() => void mutate(), [mutate]);

  // ---- burner readiness ---------------------------------------------------
  // The kit hook only knows about Predict's faucet. Two gaps are closed here
  // without touching it: (1) it reports "error" whenever the faucet refuses,
  // even if a parallel request already funded the wallet, and (2) the faucet's
  // devnet-SOL drip can be off, leaving a burner with mUSDC it cannot spend.
  // In that case the keeper sponsors the fee SOL (POST /api/cover/gas).
  const { status: rawStatus, balances: rawBalances, refresh: rawRefresh, client: rawClient, publicKey: burnerKey } = rawBurner;
  const settled = rawStatus === "ready" || rawStatus === "error";
  const hasUsdc = Boolean(rawBalances && rawBalances.usdc > 0);
  const needsGas = Boolean(rawBalances && rawBalances.sol < GAS_LOW_SOL);
  const funded = hasUsdc && !needsGas;
  const keeperReady = Boolean(keeper?.configured);
  const gasWallet = useRef<unknown>(null);
  const gasTries = useRef(0);
  const [gasRetryAt, setGasRetryAt] = useState(0);
  const [gasError, setGasError] = useState<string | null>(null);

  useEffect(() => {
    if (!settled || !burnerKey || !rawClient || !hasUsdc || !needsGas || !keeperReady) return;
    if (gasWallet.current !== rawClient) {
      gasWallet.current = rawClient; // a new wallet load ("Retry funding" reloads it) starts over
      gasTries.current = 0;
    } else if (gasRetryAt === 0 || gasTries.current >= GAS_MAX_TRIES) {
      return; // already asked for this wallet and no retry is due
    }
    gasTries.current += 1;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const retryLater = (msg: string) => {
      // Public devnet RPC rate-limits hard; a refusal is usually transient.
      if (gasTries.current < GAS_MAX_TRIES) timer = setTimeout(() => setGasRetryAt(Date.now()), GAS_RETRY_MS);
      else setGasError(msg);
    };
    fetch("/api/cover/gas", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: burnerKey.toBase58() }),
    })
      .then((r) => r.json() as Promise<{ ok: boolean; error?: string }>)
      .then((r) => {
        if (r.ok) setGasError(null);
        else retryLater(r.error ?? "The keeper could not sponsor fees.");
        return rawRefresh();
      })
      .catch(() => retryLater("Fee sponsorship is unreachable."));
    // The timer is deliberately not cleared on re-render: it only bumps state.
    void timer;
  }, [settled, burnerKey, rawClient, hasUsdc, needsGas, keeperReady, rawRefresh, gasRetryAt]);

  useEffect(() => {
    if (!settled || funded) return;
    const id = setInterval(() => void rawRefresh().catch(() => undefined), 5000);
    return () => clearInterval(id);
  }, [settled, funded, rawRefresh]);

  // The faucet's raw refusal ("faucet 429") becomes a sentence a person can act on.
  let burner: typeof rawBurner = rawBurner.status === "error" ? { ...rawBurner, error: faucetErrorCopy(rawBurner.error) } : rawBurner;
  if (settled && funded) {
    burner = { ...rawBurner, status: "ready", error: null };
  } else if (settled && hasUsdc && needsGas) {
    const stuck = gasError ?? (keeper && !keeperReady ? "It holds mUSDC but no devnet SOL for fees, and the keeper that sponsors fees is offline" : null);
    burner = { ...rawBurner, status: stuck ? "error" : "funding", error: stuck };
  }

  // Every caller fires the balance refresh without awaiting it (after a buy, a claim, a deposit, from the
  // wallet menu). The raw one rejects when the RPC rate-limits, which surfaced as an uncaught page error.
  const refresh = useCallback(() => settleQuietly(rawRefresh), [rawRefresh]);
  burner = { ...burner, refresh };

  const { exportKey, importKey } = burnerWallet;
  const sfRefund = sf.refund;
  const sfConnected = sf.connected;
  const retryFunding = useCallback(() => {
    if (sfConnected) return sfRefund();
    const k = exportKey();
    if (k) importKey(k); // re-runs the faucet check for the same wallet
  }, [sfConnected, sfRefund, exportKey, importKey]);

  const persist = useCallback((next: PolicyReceipt[]) => {
    try {
      localStorage.setItem(POLICY_KEY, JSON.stringify(next.slice(-50)));
    } catch {
      // storage full / disabled: the on-chain YES balance is still the policy
    }
  }, []);

  const addPolicy = useCallback(
    (p: PolicyReceipt) =>
      setPolicies((cur) => {
        const next = [...cur.filter((x) => x.id !== p.id), p];
        persist(next);
        return next;
      }),
    [persist],
  );

  const updatePolicy = useCallback(
    (id: string, patch: Partial<PolicyReceipt>) =>
      setPolicies((cur) => {
        const next = cur.map((x) => (x.id === id ? { ...x, ...patch } : x));
        persist(next);
        return next;
      }),
    [persist],
  );

  const value: AppCtx = {
    burner,
    walletKind,
    solflare: {
      available: sf.available,
      connecting: sf.connecting,
      connectError: sf.connectError,
      lastAddress: sf.lastAddress,
      connect: sf.connect,
      disconnect: sf.disconnect,
      refund: sf.refund,
    },
    prices,
    history,
    historySymbol,
    setHistorySymbol,
    priceError: Boolean(priceErr) || priceData?.ok === false,
    feed,
    refreshPrices,
    retryFunding,
    keeper,
    keeperUnreachable: Boolean(keeperErr),
    refreshKeeper,
    policies,
    addPolicy,
    updatePolicy,
    now,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp must be used inside <AppProvider>");
  return v;
}

/** The app state when there is a provider, else null: for small read-only parts (the footer's credits) that also render on their own. */
export function useAppMaybe(): AppCtx | null {
  return useContext(Ctx);
}
