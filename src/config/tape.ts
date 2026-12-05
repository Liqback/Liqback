/**
 * Wick Tape numbers (F3): the keeper job that counts real Phoenix liquidation
 * fills for SOL, BTC and ETH over the last 24 hours.
 *
 * Phoenix's fills feed (`GET /v1/trades/{SYM}/fills`) returns at most 1,000
 * rows a page. On Dec 5, 2026 a page of 500 SOL rows spanned about 33 minutes,
 * so a 24-hour pass is about 22 SOL pages, 14 BTC and 7 ETH at 1,000 rows:
 * roughly 43 requests, inside the 80-request budget.
 */

/** How often the keeper re-reads the fills feed. Never on page load. */
export const TAPE_EVERY_MS = 10 * 60_000;
/** Look-back window. */
export const TAPE_WINDOW_SECS = 24 * 3600;
/** Hard cap on Phoenix requests in one pass, retries included. */
export const TAPE_MAX_REQUESTS = 80;
/** Rows per page (Phoenix's documented maximum). */
export const TAPE_PAGE_LIMIT = 1000;
/** Pause between two requests in a pass: a pass is gentle, not a burst. */
export const TAPE_SPACING_MS = 350;
/** A 429 that asks to wait longer than this ends the pass; the next one waits at least that long. */
export const TAPE_MAX_RETRY_AFTER_SECS = 60;
/** 429s waited out in one pass before it gives up. */
export const TAPE_MAX_RETRIES = 3;
/** Wait when Phoenix says 429 without a Retry-After header. */
export const TAPE_DEFAULT_RETRY_SECS = 5;
/** A snapshot older than this is shown as "stale", never as a current number. */
export const TAPE_STALE_SECS = 30 * 60;
/** Liquidations kept for the "Latest liquidations" list (one row per liquidation transaction). */
export const TAPE_LATEST_ROWS = 20;
/** Rows the list shows by default. */
export const TAPE_LIST_ROWS = 10;
/** Phoenix's instruction for a liquidation filled against the book. */
export const LIQUIDATION_INSTRUCTION = "LiquidateViaMarketOrder";
