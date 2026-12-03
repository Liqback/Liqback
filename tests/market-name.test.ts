import { describe, expect, it } from "vitest";
import { decodeMarketName, encodeMarketName, nameFromBytes } from "@/lib/market-name";

describe("market-name", () => {
  it("encodes the spec example", () => {
    expect(encodeMarketName({ symbol: "SOL", dir: "DN", strike: 67.59, endTs: 1765238400, demo: false })).toBe(
      "ABG:SOL:DN:67.5900:1765238400",
    );
  });

  it("round-trips losslessly, with and without the demo flag", () => {
    const cases = [
      { symbol: "SOL", dir: "DN", strike: 67.59, endTs: 1765238400, demo: false },
      { symbol: "SOL", dir: "UP", strike: 73.01, endTs: 1796266200, demo: true },
      { symbol: "BTC", dir: "DN", strike: 91234, endTs: 1796266200, demo: false },
      { symbol: "ETH", dir: "UP", strike: 3120.4, endTs: 1796352600, demo: true },
    ] as const;
    for (const c of cases) {
      const name = encodeMarketName(c);
      expect(decodeMarketName(name)).toEqual(c);
      expect(encodeMarketName(decodeMarketName(name)!)).toBe(name);
    }
  });

  it("stays within 64 bytes even for a seven-figure strike", () => {
    const name = encodeMarketName({ symbol: "BTC", dir: "UP", strike: 1234567.8901, endTs: 9999999999, demo: true });
    expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(64);
  });

  it("rejects foreign and malformed names", () => {
    for (const bad of [
      "Will X ship?",
      "ABG:DOGE:DN:1.0000:1765238400",
      "ABG:SOL:SIDEWAYS:1.0000:1765238400",
      "ABG:SOL:DN:67.59:1765238400",
      "ABG:SOL:DN:67.5900:soon",
      "ABG:SOL:DN:67.5900:1765238400:X",
      "XBG:SOL:DN:67.5900:1765238400",
    ]) {
      expect(decodeMarketName(bad)).toBeNull();
    }
  });

  it("refuses to encode nonsense", () => {
    expect(() => encodeMarketName({ symbol: "SOL", dir: "DN", strike: -1, endTs: 1, demo: false })).toThrow();
    expect(() => encodeMarketName({ symbol: "SOL", dir: "DN", strike: 1, endTs: 1.5, demo: false })).toThrow();
  });

  it("reads the zero-padded on-chain byte array", () => {
    const text = "ABG:SOL:DN:67.5900:1765238400:D";
    const bytes = [...new TextEncoder().encode(text), ...new Array(64 - text.length).fill(0)];
    expect(nameFromBytes(bytes)).toBe(text);
  });
});
