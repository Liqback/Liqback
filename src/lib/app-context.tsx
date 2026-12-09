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
import { useLazyBurner, type LazyWallet } from "./burner-wallet";
import { asKeeperState, feedHealth, settleQuietly, type FeedHealth } from "./engine/guards";
import type { FundingNotice, FundingStatus } from "./funding";
import { useFunding, type Funding } from "./use-funding";
import { SYMBOLS, type KeeperState, type PolicyReceipt, type PriceTick, type Sym, type VenueId } from "./types";
import { useWallet, type WalletChoice } from "./use-wallet";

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

/** Which wallet is active: the test (burner) wallet, or the visitor's own, connected through the picker. */
export type WalletKind = "burner" | "connected";

/** The active wallet as the page sees it: its funding status includes "waiting" (see ./funding). */
export type ActiveWallet = Omit<LazyWallet, "status" | "refresh"> & { status: FundingStatus; refresh: () => Promise<void> };

interface AppCtx {
  /** The ACTIVE wallet: the burner (funded on the first tap), or the visitor's own wallet once connected. */
  burner: ActiveWallet;
  /** Funding: lazy on the first tap, with Liqback's own test funds when Predict's faucet refuses (./use-funding). */
  funding: {
    notice: FundingNotice | null;
    /** The visitor wants to trade: fund the wallet now if it needs it. */
    request: () => void;
    /** Liqback's own test funds (POST /api/cover/faucet). */
    getTestFunds: () => void;
    /** The "Get test funds from Liqback" button on its own, and the toast after a claim (./use-funding). */
    testFunds: Funding["testFunds"];
    /** The cover card's quote: what one cover costs right now (null when none is on screen). */
    setCoverCost: (usdc: number | null) => void;
  };
  walletKind: WalletKind;
  /** The visitor's own wallet (Phantom, Solflare, Backpack, any Wallet Standard wallet): see ./use-wallet. */
  external: {
    /** The wallets found in this browser; null until the picker has looked. */
    wallets: WalletChoice[] | null;
    /** Look for wallets now (loads the discovery code the first time). */
    discover: () => Promise<unknown>;
    /** The wallet being asked to connect, by name, while it is asked. */
    connecting: string | null;
    connectError: string | null;
    /** The connected wallet's own name and icon; null on the test wallet. */
    name: string | null;
    icon: string | null;
    /** Set while the connected account is on a network other than devnet: nothing is asked of it then. */
    networkWarning: string | null;
    /** The wallet this browser used last (address and name); null once the user disconnects it here. */
    lastAddress: string | null;
    lastName: string | null;
    /** Connect a wallet by name, or the one remembered here. */
    connect: (name?: string) => Promise<boolean>;
    /** Stop waiting for a wallet's answer (the user chose the test wallet): a late yes is then ignored. */
    cancelPending: () => void;
    disconnect: () => Promise<void>;
    /** Re-run the faucet check for the connected wallet. */
    refund: () => void;
    /** Sign a plain message with the connected wallet (no transaction); throws a sentence on the test wallet. */
    signMessage: (message: Uint8Array) => Promise<unknown>;
    /** The wallet picker ("Connect wallet"): one for the whole page. */
    pickerOpen: boolean;
    openPicker: () => void;
    closePicker: () => void;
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
  /** Ask Predict's faucet again for the active wallet (the "Retry funding" buttons). */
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
  /** The venue of the position on screen (the hero and footer name it); Phoenix when none is. */
  shownVenue: VenueId;
  setShownVenue: (v: VenueId) => void;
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

function loadPolicies(): PolicyReceipt[] {
  try {
    const raw = localStorage.getItem(POLICY_KEY);
    return raw ? (JSON.parse(raw) as PolicyReceipt[]) : [];
  } catch {
    return [];
  }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const burnerWallet = useLazyBurner({ storageKey: "airbag", rpc: config.rpcUrl });
  const ext = useWallet(config.rpcUrl);
  const [pickerOpen, setPickerOpen] = useState(false);
  const openPicker = useCallback(() => setPickerOpen(true), []);
  const closePicker = useCallback(() => setPickerOpen(false), []);
  const walletKind: WalletKind = ext.connected ? "connected" : "burner";
  const rawBurner: LazyWallet = ext.connected ? ext.wallet : burnerWallet;
  const [historySymbol, setHistorySymbol] = useState<Sym>("SOL");
  const [history, setHistory] = useState<HistoryPoint[]>([]);
  const [policies, setPolicies] = useState<PolicyReceipt[]>([]);
  const [shownVenue, setShownVenue] = useState<VenueId>("phoenix");
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  // What one cover costs (the cover card's quote, to the cent): under it, Liqback's test funds are on offer.
  const [coverCost, setCoverCostRaw] = useState<number | null>(null);
  const setCoverCost = useCallback(
    (usdc: number | null) => setCoverCostRaw(usdc != null && Number.isFinite(usdc) && usdc > 0 ? Math.ceil(usdc * 100) / 100 : null),
    [],
  );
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

  // ---- wallet funding ------------------------------------------------------
  // Lazy (the first tap to trade asks Predict's faucet, not the page load), with Liqback's own test
  // funds when the faucet refuses, and the keeper's fee grant for mUSDC without SOL. Connecting
  // a wallet is itself a tap, so it funds at once.
  const fundingState = useFunding(rawBurner, {
    keeperConfigured: keeper ? Boolean(keeper.configured) : null,
    alwaysWanted: ext.connected,
    coverCostUsdc: coverCost,
  });
  // Every caller fires the balance refresh without awaiting it (after a buy, a claim, a deposit, from the
  // wallet menu). The raw one rejects when the RPC rate-limits, which surfaced as an uncaught page error.
  const rawRefresh = rawBurner.refresh;
  const refresh = useCallback(() => settleQuietly(rawRefresh), [rawRefresh]);
  const burner: ActiveWallet = { ...rawBurner, status: fundingState.status, error: fundingState.error, refresh };
  const { retryFunding, requestFunds, getTestFunds } = fundingState;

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
    funding: { notice: fundingState.notice, request: requestFunds, getTestFunds, testFunds: fundingState.testFunds, setCoverCost },
    walletKind,
    external: {
      wallets: ext.wallets,
      discover: ext.discover,
      connecting: ext.connecting,
      connectError: ext.connectError,
      name: ext.name,
      icon: ext.icon,
      networkWarning: ext.networkWarning,
      lastAddress: ext.lastAddress,
      lastName: ext.lastName,
      connect: ext.connect,
      cancelPending: ext.cancelPending,
      disconnect: ext.disconnect,
      refund: ext.refund,
      signMessage: ext.signMessage,
      pickerOpen,
      openPicker,
      closePicker,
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
    shownVenue,
    setShownVenue,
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
