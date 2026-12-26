# ProofRun

**Your AI agent says "done." ProofRun shows the receipts.**

ProofRun wraps any command and records what actually happened — exit code,
duration, output, and git state before/after — into a hash-chained JSON
receipt that anyone can verify and nobody can quietly edit afterwards.

No server. No accounts. No paid infrastructure. One JSON file.

## Quick start

```bash
# from a source checkout (Node >= 22.6, zero runtime dependencies)
node src/cli.ts run -- npm test
node src/cli.ts verify receipt.json
```

Once published: `npx proofrun run -- npm test`.

`run` exits with the wrapped command's exit code (130 if interrupted), so it
drops into scripts and CI without masking failures.

## What the receipt contains

Two hash-chained entries:

- **start** — command (secret-redacted), cwd, start time, git snapshot before:
  branch, HEAD, staged / unstaged / untracked files, diff hash + diffstat.
- **result** — exit code, signal, interrupted flag, duration, stdout/stderr
  (redacted, size-capped, with total byte count and a SHA-256 of the *full*
  stream), git snapshot after, `changedPaths`, whether HEAD moved.

Options: `--out <file>` (default `receipt.json`), `--max-output <bytes>`
(default 65536 kept per stream).

## How verification works

Serialisation is deterministic (keys sorted at every depth), so the same
logical receipt always produces the same bytes. Each entry's hash is
`SHA-256(canonical({seq, type, data, prevHash}))`; entries chain to the
previous hash, and the receipt carries the final `headHash`.
`proofrun verify receipt.json` recomputes the whole chain — editing an exit
code, reordering entries, or swapping the head all fail.

**Honest limit:** the chain proves the receipt was not altered *after*
creation. It does not prove the recorded facts were true — a determined liar
can forge a receipt from scratch. Signing/anchoring (e.g. in CI, where the
runner is trusted) is the planned answer; see Limitations.

## Secret redaction

Captured output and command arguments are scrubbed for common secret shapes
(private keys, AWS/GitHub/OpenAI/Slack tokens, JWTs, bearer tokens,
`api_key=…`-style assignments, credentials in URLs) before entering the
receipt, and the receipt records how many redactions happened. This is a
best-effort safety net, not a guarantee — don't print secrets.

## Development

```bash
npm test          # node:test suite, no install needed
npm run build     # tsc -> dist/ (needs devDependencies installed)
```

Tests cover: successful commands, failed commands, staged/unstaged/untracked
tracking, missing git repo, tampered/reordered receipts, redaction,
output-size limits, deterministic serialisation, SIGINT interruption
(receipt still written, exit 130), and CLI verify exit codes.

## Limitations (M1)

- Hash chain ≠ signature: proves integrity since creation, not truth at creation.
- Redaction is pattern-based; novel secret formats can slip through.
- Output kept in the receipt is capped (full-stream hash is always recorded).
- A pre-existing `receipt.json` in the worktree appears in the before-snapshot.
- Windows: signal handling and git paths are untested.
- No HTML/Markdown report or GitHub Action yet (M2/M3).

## Roadmap

- **M1 (this):** CLI `run` + `verify`, hash-chain receipt, redaction, limits, tests.
- **M2:** HTML/Markdown report rendering a receipt.
- **M3:** GitHub Action (least-privilege permissions, fork-PR safe) attaching
  receipts to PRs.
- **M4:** README demo GIF, launch.

MIT licensed — see [LICENSE](LICENSE).
