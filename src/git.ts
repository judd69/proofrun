import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

export interface FileChange { status: string; path: string; }
export interface GitSnapshot {
  isRepo: boolean;
  branch: string | null;
  head: string | null;
  staged: FileChange[];
  unstaged: FileChange[];
  untracked: string[];
  /** SHA-256 of `git diff HEAD` (staged+unstaged content), null when clean/no repo. */
  diffHash: string | null;
  diffStat: string | null;
}

const EMPTY: GitSnapshot = { isRepo: false, branch: null, head: null, staged: [], unstaged: [], untracked: [], diffHash: null, diffStat: null };

function git(cwd: string, args: string[]): string | null {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 32 * 1024 * 1024 });
  } catch { return null; }
}

function parseNameStatus(out: string | null): FileChange[] {
  if (!out) return [];
  return out.split("\n").filter(Boolean).map((line) => {
    const parts = line.split("\t");
    return { status: parts[0] ?? "?", path: parts[parts.length - 1] ?? "" };
  }).sort((a, b) => a.path.localeCompare(b.path));
}

export function gitSnapshot(cwd: string): GitSnapshot {
  if (git(cwd, ["rev-parse", "--is-inside-work-tree"])?.trim() !== "true") return { ...EMPTY };
  const branch = git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"])?.trim() || null;
  const head = git(cwd, ["rev-parse", "HEAD"])?.trim() || null; // null on unborn branch
  const staged = parseNameStatus(git(cwd, ["diff", "--cached", "--name-status"]));
  const unstaged = parseNameStatus(git(cwd, ["diff", "--name-status"]));
  const untracked = (git(cwd, ["ls-files", "--others", "--exclude-standard"]) ?? "")
    .split("\n").filter(Boolean).sort();
  const diff = git(cwd, ["diff", "HEAD"]);
  const diffStat = git(cwd, ["diff", "HEAD", "--stat"])?.trim() || null;
  return {
    isRepo: true, branch, head, staged, unstaged, untracked,
    diffHash: diff ? createHash("sha256").update(diff).digest("hex") : null,
    diffStat,
  };
}

/** Paths whose state differs between two snapshots (added/removed/changed category). */
export function changedPaths(before: GitSnapshot, after: GitSnapshot): string[] {
  const sig = (s: GitSnapshot) => {
    const m = new Map<string, string>();
    for (const f of s.staged) m.set(f.path, (m.get(f.path) ?? "") + "S" + f.status);
    for (const f of s.unstaged) m.set(f.path, (m.get(f.path) ?? "") + "U" + f.status);
    for (const p of s.untracked) m.set(p, (m.get(p) ?? "") + "?");
    return m;
  };
  const a = sig(before), b = sig(after);
  const paths = new Set([...a.keys(), ...b.keys()]);
  return [...paths].filter((p) => a.get(p) !== b.get(p)).sort();
}
