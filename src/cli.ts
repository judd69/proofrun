#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { runCommand, DEFAULT_MAX_OUTPUT } from "./run.ts";
import { verifyReceipt, serialiseReceipt, type Receipt } from "./receipt.ts";

const HELP = `proofrun — your AI agent says "done." ProofRun shows the receipts.

Usage:
  proofrun run [--out receipt.json] [--max-output BYTES] -- <command...>
  proofrun verify <receipt.json>
  proofrun --help

run     Wrap a command; capture exit code, duration, output (redacted, capped)
        and git state before/after into a hash-chained JSON receipt.
        Exits with the wrapped command's exit code (130 if interrupted).
verify  Recompute the receipt's hash chain. Exit 0 = intact, 1 = tampered/invalid.
`;

async function cmdRun(args: string[]): Promise<number> {
  let out = "receipt.json";
  let maxOutput = DEFAULT_MAX_OUTPUT;
  let i = 0;
  while (i < args.length && args[i] !== "--") {
    if (args[i] === "--out" && args[i + 1]) { out = args[++i]!; }
    else if (args[i] === "--max-output" && args[i + 1]) {
      maxOutput = Number(args[++i]);
      if (!Number.isFinite(maxOutput) || maxOutput < 0) { console.error("proofrun: --max-output must be a non-negative number"); return 2; }
    } else { console.error(`proofrun: unknown option ${args[i]} (command must follow --)`); return 2; }
    i++;
  }
  const command = args.slice(i + 1);
  if (command.length === 0) { console.error("proofrun: no command. Usage: proofrun run -- <command...>"); return 2; }

  const result = await runCommand(command, { maxOutputBytes: maxOutput });
  writeFileSync(out, serialiseReceipt(result.receipt));
  const res = result.receipt.entries[1]!.data;
  console.error(`\nproofrun: exit=${result.exitCode ?? "none"}${result.signal ? ` signal=${result.signal}` : ""} duration=${Math.round(result.durationMs)}ms changed=${(res.changedPaths as string[]).length} file(s) receipt=${out} head=${result.receipt.headHash.slice(0, 12)}…`);
  if (result.interrupted) return 130;
  return result.exitCode ?? 1;
}

function cmdVerify(args: string[]): number {
  const path = args[0];
  if (!path) { console.error("proofrun: usage: proofrun verify <receipt.json>"); return 2; }
  let receipt: Receipt;
  try { receipt = JSON.parse(readFileSync(path, "utf8")) as Receipt; }
  catch (e) { console.error(`proofrun: cannot read/parse ${path}: ${(e as Error).message}`); return 1; }
  const { ok, errors } = verifyReceipt(receipt);
  if (ok) {
    const res = receipt.entries.find((e) => e.type === "result")?.data;
    console.log(`proofrun: receipt OK — ${receipt.entries.length} entries, head=${receipt.headHash.slice(0, 12)}… exit=${String(res?.exitCode)} changed=${(res?.changedPaths as string[] | undefined)?.length ?? 0} file(s)`);
    return 0;
  }
  console.error("proofrun: receipt INVALID");
  for (const e of errors) console.error(`  - ${e}`);
  return 1;
}

const [sub, ...rest] = process.argv.slice(2);
let code: number;
if (sub === "run") code = await cmdRun(rest);
else if (sub === "verify") code = cmdVerify(rest);
else if (sub === "--help" || sub === "-h" || sub === undefined) { console.log(HELP); code = sub === undefined ? 2 : 0; }
else { console.error(`proofrun: unknown command ${sub}\n`); console.error(HELP); code = 2; }
process.exit(code);
