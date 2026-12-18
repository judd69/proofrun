import { createHash } from "node:crypto";
import { canonicalStringify } from "./canonical.ts";

export const RECEIPT_VERSION = 1;
export const GENESIS_HASH = "0".repeat(64);

export interface ReceiptEntry {
  seq: number;
  type: string;
  data: Record<string, unknown>;
  prevHash: string;
  hash: string;
}

export interface Receipt {
  version: number;
  tool: string;
  createdAt: string;
  entries: ReceiptEntry[];
  headHash: string;
}

export function entryHash(seq: number, type: string, data: Record<string, unknown>, prevHash: string): string {
  return createHash("sha256").update(canonicalStringify({ seq, type, data, prevHash })).digest("hex");
}

export class ReceiptBuilder {
  private entries: ReceiptEntry[] = [];
  add(type: string, data: Record<string, unknown>): ReceiptEntry {
    const seq = this.entries.length;
    const prevHash = seq === 0 ? GENESIS_HASH : this.entries[seq - 1]!.hash;
    const entry: ReceiptEntry = { seq, type, data, prevHash, hash: entryHash(seq, type, data, prevHash) };
    this.entries.push(entry);
    return entry;
  }
  build(createdAt: string = new Date().toISOString()): Receipt {
    const headHash = this.entries.length ? this.entries[this.entries.length - 1]!.hash : GENESIS_HASH;
    return { version: RECEIPT_VERSION, tool: "proofrun", createdAt, entries: this.entries, headHash };
  }
}

export interface VerifyResult { ok: boolean; errors: string[]; }

/**
 * Recompute the whole chain. Any edit to any entry's data, order, or linkage —
 * or to headHash — fails verification. Note: this proves the receipt has not
 * been altered since creation; it does not prove the recorded facts were true
 * (that needs signing/anchoring, a later milestone).
 */
export function verifyReceipt(receipt: unknown): VerifyResult {
  const errors: string[] = [];
  if (typeof receipt !== "object" || receipt === null) return { ok: false, errors: ["receipt is not an object"] };
  const r = receipt as Partial<Receipt>;
  if (r.version !== RECEIPT_VERSION) errors.push(`unsupported version: ${String(r.version)}`);
  if (!Array.isArray(r.entries) || r.entries.length === 0) {
    errors.push("entries missing or empty");
    return { ok: false, errors };
  }
  let prevHash = GENESIS_HASH;
  r.entries.forEach((e, i) => {
    if (e.seq !== i) errors.push(`entry ${i}: seq is ${e.seq}, expected ${i}`);
    if (e.prevHash !== prevHash) errors.push(`entry ${i} (${e.type}): prevHash does not match previous entry hash`);
    const recomputed = entryHash(e.seq, e.type, e.data, e.prevHash);
    if (recomputed !== e.hash) errors.push(`entry ${i} (${e.type}): hash mismatch — data was altered after recording`);
    prevHash = e.hash;
  });
  if (r.headHash !== prevHash) errors.push("headHash does not match final entry hash");
  return { ok: errors.length === 0, errors };
}

export function serialiseReceipt(receipt: Receipt): string {
  return canonicalStringify(receipt) + "\n";
}
