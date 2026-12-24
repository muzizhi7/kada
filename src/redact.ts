const token = /\b(?:sk-[a-z0-9_-]{16,}|(?:gh[pousr]|github_pat|xox[baprs])[_-][a-z0-9_-]{12,}|AIza[a-z0-9_-]{16,})\b/i;
const credential = /(?:kada_memory_token|api[ _-]?key|access[ _-]?key|secret|token|password|authorization|credential|密钥|密码)["'`]?\s*[=:：]|\bbearer\s+\S+|https?:\/\/[^\s/@]+:[^\s/@]+@/i;

/** A redacted snapshot is traceable but is not claimed to be the original bytes. */
export function redact(text: string): string {
  let privateKey = false;
  return text.split(/\r?\n/).map(line => {
    if (/-----BEGIN .*PRIVATE KEY-----/.test(line)) privateKey = true;
    if (privateKey) { if (/-----END .*PRIVATE KEY-----/.test(line)) privateKey = false; return "[凭据内容已省略]"; }
    return token.test(line) || credential.test(line) ? "[凭据内容已省略]" : line;
  }).join("\n");
}
