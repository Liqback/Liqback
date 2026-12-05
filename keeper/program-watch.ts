/**
 * Program-upgrade monitor (REAL_MONEY_TEST_PLAN I11). pm-AMM is a third party's upgradeable program,
 * so the keeper pins the build it was tested against: the programdata account, its deploy slot and
 * the sha256 of its bytes. An upgrade always rewrites the deploy slot, so the regular check reads
 * only the 45-byte header (cheap on a public RPC); the 1.5 MB body is hashed once at start-up.
 * A mismatch turns /api/health red.
 */
import { createHash } from "node:crypto";
import { PublicKey, type Connection } from "@solana/web3.js";

/** The pm-AMM build Airbag runs against (devnet, read 2026-12-05). */
export const PM_AMM_PIN = {
  programId: "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y",
  programData: "4wBVEijk6s6F9NuYmTRxbMWPfAaFXRsNq54haAf88piF",
  deploySlot: 511_269_300,
  sha256: "f8c52a12d4355fd6f1b9d82fd1e593513d7492791ec47f7e293cf697f5063460",
} as const;

/** Upgradeable-loader programdata header: tag (4) + slot (8) + authority option (1) + authority (32). */
export const PROGRAMDATA_HEADER = 45;
export const PROGRAM_CHECK_EVERY_MS = 2 * 60_000;

export interface ProgramCheck {
  ok: boolean | null;
  checkedAt: number | null;
  deploySlot: number | null;
  /** Only set by the full check (start-up). */
  sha256?: string;
  detail?: string;
}

/** The deploy slot in a programdata header, or null if it is not one. */
export function deploySlotOf(header: Uint8Array): number | null {
  if (header.length < 12) return null;
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  if (view.getUint32(0, true) !== 3) return null;
  return Number(view.getBigUint64(4, true));
}

export const codeHash = (data: Uint8Array): string =>
  createHash("sha256").update(data.subarray(PROGRAMDATA_HEADER)).digest("hex");

/** Compare what chain says with the pin. A read that fails is unknown (null), never "ok". */
export function judgeProgram(
  read: { programData: string | null; deploySlot: number | null; sha256?: string } | null,
  pin: { programData: string; deploySlot: number; sha256: string } = PM_AMM_PIN,
  now = Date.now(),
): ProgramCheck {
  if (!read || read.programData == null || read.deploySlot == null) {
    return { ok: null, checkedAt: now, deploySlot: null, detail: "The program account could not be read." };
  }
  if (read.programData !== pin.programData) {
    return { ok: false, checkedAt: now, deploySlot: read.deploySlot, detail: "The program points at a different programdata account." };
  }
  if (read.deploySlot !== pin.deploySlot) {
    return { ok: false, checkedAt: now, deploySlot: read.deploySlot, detail: `pm-AMM was redeployed at slot ${read.deploySlot} (pinned ${pin.deploySlot}).` };
  }
  if (read.sha256 != null && read.sha256 !== pin.sha256) {
    return { ok: false, checkedAt: now, deploySlot: read.deploySlot, sha256: read.sha256, detail: "pm-AMM's code hash differs from the pinned build." };
  }
  return { ok: true, checkedAt: now, deploySlot: read.deploySlot, ...(read.sha256 ? { sha256: read.sha256 } : {}) };
}

/** Read the program's programdata header (or, with `full`, the whole account and its hash). */
export async function readProgram(
  conn: Connection,
  programId: string,
  full = false,
): Promise<{ programData: string | null; deploySlot: number | null; sha256?: string } | null> {
  const prog = await conn.getAccountInfo(new PublicKey(programId));
  if (!prog || prog.data.length < 36 || prog.data.readUInt32LE(0) !== 2) return { programData: null, deploySlot: null };
  const programData = new PublicKey(prog.data.subarray(4, 36));
  const pd = await conn.getAccountInfo(programData, full ? undefined : { dataSlice: { offset: 0, length: PROGRAMDATA_HEADER } });
  if (!pd) return { programData: programData.toBase58(), deploySlot: null };
  const bytes = new Uint8Array(pd.data);
  return {
    programData: programData.toBase58(),
    deploySlot: deploySlotOf(bytes),
    ...(full ? { sha256: codeHash(bytes) } : {}),
  };
}
