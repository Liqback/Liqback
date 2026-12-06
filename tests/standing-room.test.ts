import { describe, expect, it } from "vitest";
import { STANDING_MAX_OPEN_SHARE, STANDING_OPEN_ROOM, STANDING_SLOTS, standingHasRoom } from "../keeper/standing";

describe("standing pools leave visitors room under the open-pool cap", () => {
  const maxOpen = 16;

  it("the Dec 6 shape: 12 standing pools open (most pulled) leave no room for a 13th standing pool", () => {
    expect(standingHasRoom({ open: 12, standingOpen: 12, maxOpen })).toBe(false);
    // Under the old rule (total below cap less STANDING_OPEN_ROOM) it would have been the 12-of-16 limit only.
    expect(12 >= maxOpen - STANDING_OPEN_ROOM).toBe(true);
  });

  it("standing pools, pulled ones included, stop at half the cap, so visitors keep at least half", () => {
    const half = Math.floor(maxOpen * STANDING_MAX_OPEN_SHARE);
    expect(half).toBe(8);
    expect(standingHasRoom({ open: 7, standingOpen: 7, maxOpen })).toBe(true);
    expect(standingHasRoom({ open: 8, standingOpen: 8, maxOpen })).toBe(false);
    expect(standingHasRoom({ open: 9, standingOpen: 8, maxOpen })).toBe(false);
  });

  it("the full set of six slots, with one replacement for a pulled pool, still fits", () => {
    expect(STANDING_SLOTS.length).toBe(6);
    expect(standingHasRoom({ open: 6, standingOpen: 6, maxOpen })).toBe(true);
    expect(standingHasRoom({ open: 7, standingOpen: 7, maxOpen })).toBe(true);
  });

  it("the old room under the whole cap still holds: busy visitors keep the standing job out", () => {
    expect(standingHasRoom({ open: 11, standingOpen: 2, maxOpen })).toBe(true);
    expect(standingHasRoom({ open: maxOpen - STANDING_OPEN_ROOM, standingOpen: 2, maxOpen })).toBe(false);
    expect(standingHasRoom({ open: maxOpen, standingOpen: 0, maxOpen })).toBe(false);
  });

  it("a larger cap scales: half of 24 is 12", () => {
    expect(standingHasRoom({ open: 11, standingOpen: 11, maxOpen: 24 })).toBe(true);
    expect(standingHasRoom({ open: 12, standingOpen: 12, maxOpen: 24 })).toBe(false);
  });
});
