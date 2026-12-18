import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { gitSnapshot, changedPaths, type GitSnapshot } from "./git.ts";
import { redact } from "./redact.ts";
import { ReceiptBuilder, type Receipt } from "./receipt.ts";

export const DEFAULT_MAX_OUTPUT = 64 * 1024; // bytes kept per stream in the receipt

export interface RunOptions {
  cwd?: string;
  maxOutputBytes?: number;
  env?: NodeJS.ProcessEnv;
}

export interface RunResult {
  receipt: Receipt;
  exitCode: number | null;
  signal: string | null;
  interrupted: boolean;
  durationMs: number;
}

interface Captured { text: string; totalBytes: number; truncated: boolean; sha256: string; }

class StreamCapture {
  private chunks: Buffer[] = [];
  private kept = 0;
  totalBytes = 0;
  private hash = createHash("sha256");
  private limit: number;
  constructor(limit: number) { this.limit = limit; }
  push(chunk: Buffer): void {
    this.totalBytes += chunk.length;
    this.hash.update(chunk); // hash covers the FULL stream, even the truncated part
    if (this.kept < this.limit) {
      const take = chunk.subarray(0, this.limit - this.kept);
      this.chunks.push(take);
      this.kept += take.length;
    }
  }
  finish(): Captured {
    return {
      text: Buffer.concat(this.chunks).toString("utf8"),
      totalBytes: this.totalBytes,
      truncated: this.totalBytes > this.limit,
      sha256: this.hash.digest("hex"),
    };
  }
}

function streamEntry(c: Captured): Record<string, unknown> {
  const r = redact(c.text);
  return {
    text: r.text, totalBytes: c.totalBytes, truncated: c.truncated,
    sha256: c.sha256, redactions: r.redactions, redactionKinds: r.kinds,
  };
}

export async function runCommand(command: string[], opts: RunOptions = {}): Promise<RunResult> {
  if (command.length === 0) throw new Error("no command given");
  const cwd = opts.cwd ?? process.cwd();
  const limit = opts.maxOutputBytes ?? DEFAULT_MAX_OUTPUT;
  const builder = new ReceiptBuilder();
  const before: GitSnapshot = gitSnapshot(cwd);
  const startedAt = new Date();
  builder.add("start", {
    command: command.map((a) => redact(a).text),
    cwd, startedAt: startedAt.toISOString(), gitBefore: before as unknown as Record<string, unknown>,
  });

  const stdout = new StreamCapture(limit);
  const stderr = new StreamCapture(limit);
  const t0 = process.hrtime.bigint();
  let interrupted = false;

  const { exitCode, signal } = await new Promise<{ exitCode: number | null; signal: string | null }>((resolve) => {
    const child = spawn(command[0]!, command.slice(1), { cwd, env: opts.env ?? process.env, stdio: ["inherit", "pipe", "pipe"] });
    child.stdout.on("data", (d: Buffer) => { stdout.push(d); process.stdout.write(d); });
    child.stderr.on("data", (d: Buffer) => { stderr.push(d); process.stderr.write(d); });

    // Forward interrupts to the child and record that it happened, instead of
    // dying silently and leaving no receipt.
    const onSigint = () => { interrupted = true; child.kill("SIGINT"); };
    const onSigterm = () => { interrupted = true; child.kill("SIGTERM"); };
    process.on("SIGINT", onSigint);
    process.on("SIGTERM", onSigterm);

    let settled = false;
    const done = (exitCode: number | null, signal: string | null) => {
      if (settled) return;
      settled = true;
      process.off("SIGINT", onSigint);
      process.off("SIGTERM", onSigterm);
      resolve({ exitCode, signal });
    };
    child.on("error", (err) => { stderr.push(Buffer.from(`proofrun: failed to start: ${err.message}\n`)); done(null, null); });
    child.on("close", (code, sig) => done(code, sig));
  });

  const durationMs = Number(process.hrtime.bigint() - t0) / 1e6;
  const after: GitSnapshot = gitSnapshot(cwd);
  builder.add("result", {
    exitCode, signal, interrupted,
    durationMs: Math.round(durationMs * 1000) / 1000,
    finishedAt: new Date().toISOString(),
    stdout: streamEntry(stdout.finish()),
    stderr: streamEntry(stderr.finish()),
    gitAfter: after as unknown as Record<string, unknown>,
    changedPaths: changedPaths(before, after),
    headMoved: before.head !== after.head,
  });

  return { receipt: builder.build(), exitCode, signal, interrupted, durationMs };
}
