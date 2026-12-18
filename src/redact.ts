/**
 * Secret redaction for captured output and command lines.
 * Best-effort pattern matching — a safety net, not a guarantee.
 * Every replacement is counted so the receipt can state what was removed.
 */
export interface RedactionResult { text: string; redactions: number; kinds: string[]; }

const PATTERNS: Array<{ kind: string; re: RegExp; replace: string }> = [
  { kind: "private-key", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, replace: "[REDACTED:private-key]" },
  { kind: "aws-access-key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, replace: "[REDACTED:aws-access-key]" },
  { kind: "github-token", re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, replace: "[REDACTED:github-token]" },
  { kind: "github-pat", re: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, replace: "[REDACTED:github-pat]" },
  { kind: "openai-key", re: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/g, replace: "[REDACTED:openai-key]" },
  { kind: "slack-token", re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, replace: "[REDACTED:slack-token]" },
  { kind: "jwt", re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, replace: "[REDACTED:jwt]" },
  { kind: "bearer", re: /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, replace: "$1[REDACTED:bearer]" },
  // key=value / key: value assignments for sensitive names
  { kind: "assignment", re: /\b(api[_-]?key|access[_-]?token|auth[_-]?token|secret|password|passwd|pwd|client[_-]?secret)\b(\s*[:=]\s*)(["']?)[^\s"']{4,}\3/gi, replace: "$1$2[REDACTED:assignment]" },
  // credentials embedded in URLs: https://user:pass@host
  { kind: "url-credentials", re: /(\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:)[^\s/@]+(@)/gi, replace: "$1[REDACTED:url-credentials]$2" },
];

export function redact(input: string): RedactionResult {
  let text = input;
  let redactions = 0;
  const kinds = new Set<string>();
  for (const p of PATTERNS) {
    text = text.replace(p.re, (...args: unknown[]) => {
      redactions += 1;
      kinds.add(p.kind);
      // Support $1/$2 group references in the replacement template.
      return p.replace.replace(/\$(\d)/g, (_m, n: string) => String(args[Number(n)] ?? ""));
    });
  }
  return { text, redactions, kinds: [...kinds].sort() };
}
