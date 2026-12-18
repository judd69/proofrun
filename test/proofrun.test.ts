import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { runCommand } from "../src/run.ts";
import { verifyReceipt, serialiseReceipt, type Receipt } from "../src/receipt.ts";
import { canonicalStringify } from "../src/canonical.ts";
import { redact } from "../src/redact.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CLI = join(ROOT, "src", "cli.ts");
const node = process.execPath;

function tmp(): string { return mkdtempSync(join(tmpdir(), "proofrun-")); }
function gitRepo(): string {
  const dir = tmp();
  const g = (...a: string[]) => execFileSync("git", a, { cwd: dir, stdio: "ignore" });
  g("init", "-q"); g("config", "user.email", "t@t.t"); g("config", "user.name", "T");
  writeFileSync(join(dir, "a.txt"), "hello\n");
  g("add", "."); g("commit", "-qm", "init");
  return dir;
}
const result = (r: Receipt) => r.entries.find((e) => e.type === "result")!.data;

test("successful command: exit 0, output captured, receipt verifies", async () => {
  const dir = gitRepo();
  const r = await runCommand([node, "-e", "console.log('all good')"], { cwd: dir });
  assert.equal(r.exitCode, 0);
  assert.equal(r.interrupted, false);
  assert.match((result(r.receipt).stdout as any).text, /all good/);
  assert.deepEqual(result(r.receipt).changedPaths, []);
  assert.equal(verifyReceipt(r.receipt).ok, true);
});

test("failed command: exit code and stderr recorded faithfully", async () => {
  const dir = gitRepo();
  const r = await runCommand([node, "-e", "console.error('boom'); process.exit(3)"], { cwd: dir });
  assert.equal(r.exitCode, 3);
  assert.match((result(r.receipt).stderr as any).text, /boom/);
  assert.equal(verifyReceipt(r.receipt).ok, true);
});

test("git changes: staged, unstaged and untracked tracked separately", async () => {
  const dir = gitRepo();
  const script = `
    const fs=require('fs'),cp=require('child_process');
    fs.writeFileSync('staged.txt','s'); cp.execSync('git add staged.txt');
    fs.writeFileSync('a.txt','changed\\n');
    fs.writeFileSync('untracked.txt','u');`;
  const r = await runCommand([node, "-e", script], { cwd: dir });
  const after = result(r.receipt).gitAfter as any;
  assert.deepEqual(after.staged.map((f: any) => f.path), ["staged.txt"]);
  assert.deepEqual(after.unstaged.map((f: any) => f.path), ["a.txt"]);
  assert.deepEqual(after.untracked, ["untracked.txt"]);
  assert.deepEqual(result(r.receipt).changedPaths, ["a.txt", "staged.txt", "untracked.txt"]);
});

test("missing git repo: still produces a valid receipt, isRepo=false", async () => {
  const dir = tmp();
  const r = await runCommand([node, "-e", "console.log('no repo here')"], { cwd: dir });
  assert.equal(r.exitCode, 0);
  const start = r.receipt.entries[0]!.data;
  assert.equal((start.gitBefore as any).isRepo, false);
  assert.equal((result(r.receipt).gitAfter as any).isRepo, false);
  assert.equal(verifyReceipt(r.receipt).ok, true);
});

test("tampered receipt: edited exit code fails verification", async () => {
  const dir = gitRepo();
  const r = await runCommand([node, "-e", "process.exit(1)"], { cwd: dir });
  const tampered = JSON.parse(serialiseReceipt(r.receipt)) as Receipt;
  (tampered.entries[1]!.data as any).exitCode = 0; // lie: claim success
  const v = verifyReceipt(tampered);
  assert.equal(v.ok, false);
  assert.match(v.errors.join(" "), /hash mismatch/);
  // Reordering entries also fails.
  const reordered = JSON.parse(serialiseReceipt(r.receipt)) as Receipt;
  reordered.entries.reverse();
  assert.equal(verifyReceipt(reordered).ok, false);
});

test("secret redaction: tokens in output and command are removed and counted", async () => {
  const dir = tmp();
  const r = await runCommand(
    [node, "-e", "console.log('key sk-proj-abcdefghijklmnopqrstuvwxyz0123456789 and api_key=hunter2hunter2')"],
    { cwd: dir });
  const out = result(r.receipt).stdout as any;
  assert.doesNotMatch(out.text, /sk-proj-/);
  assert.doesNotMatch(out.text, /hunter2/);
  assert.ok(out.redactions >= 2);
  assert.equal(redact("https://user:p4ssw0rd@example.com/x").text, "https://user:[REDACTED:url-credentials]@example.com/x");
});

test("output-size limit: text capped, total bytes and full-stream hash kept", async () => {
  const dir = tmp();
  const r = await runCommand([node, "-e", "process.stdout.write('x'.repeat(100000))"],
    { cwd: dir, maxOutputBytes: 1000 });
  const out = result(r.receipt).stdout as any;
  assert.equal(out.text.length, 1000);
  assert.equal(out.totalBytes, 100000);
  assert.equal(out.truncated, true);
  assert.match(out.sha256, /^[0-9a-f]{64}$/);
});

test("deterministic serialisation: key order does not change bytes or hash", () => {
  assert.equal(canonicalStringify({ b: 1, a: { d: 4, c: 3 } }), canonicalStringify({ a: { c: 3, d: 4 }, b: 1 }));
  assert.equal(canonicalStringify({ a: [1, undefined, 2] }), '{"a":[1,null,2]}');
});

test("interrupted command: SIGINT forwarded, receipt records it, CLI exits 130", async () => {
  const dir = gitRepo();
  const receiptPath = join(dir, "receipt.json");
  const child = spawn(node, [CLI, "run", "--out", receiptPath, "--", node, "-e", "setTimeout(()=>{}, 30000)"],
    { cwd: dir, stdio: "ignore" });
  await new Promise((res) => setTimeout(res, 800)); // let it start
  child.kill("SIGINT");
  const code = await new Promise<number | null>((res) => child.on("close", res));
  assert.equal(code, 130);
  const receipt = JSON.parse(readFileSync(receiptPath, "utf8")) as Receipt;
  assert.equal(result(receipt).interrupted, true);
  assert.equal(verifyReceipt(receipt).ok, true);
});

test("CLI verify: exit 0 on intact receipt, 1 on tampered file", async () => {
  const dir = gitRepo();
  const receiptPath = join(dir, "receipt.json");
  execFileSync(node, [CLI, "run", "--out", receiptPath, "--", node, "-e", "console.log('hi')"], { cwd: dir, stdio: "ignore" });
  execFileSync(node, [CLI, "verify", receiptPath], { cwd: dir, stdio: "ignore" }); // throws if non-zero
  const tampered = JSON.parse(readFileSync(receiptPath, "utf8"));
  tampered.entries[1].data.durationMs = 1;
  writeFileSync(receiptPath, JSON.stringify(tampered));
  assert.throws(() => execFileSync(node, [CLI, "verify", receiptPath], { cwd: dir, stdio: "ignore" }));
});
