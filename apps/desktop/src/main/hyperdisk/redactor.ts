const REDACTION_PATTERNS: Array<[RegExp, string]> = [
  [/dbk_hd_[a-zA-Z0-9]+_[a-zA-Z0-9_-]+/g, "[REDACTED_HYPERDISK_CREDENTIAL]"],
  [/dbk_(?:muse|agent)_[a-zA-Z0-9_-]+/g, "[REDACTED_CONNECTOR_TOKEN]"],
  [/Bearer\s+[A-Za-z0-9\-_.~+/]+=*/gi, "Bearer [REDACTED]"],
  [/Basic\s+[A-Za-z0-9+/=]+/gi, "Basic [REDACTED]"],
  [/(https?:\/\/)([^:@/\s]+):([^@/\s]+)@/gi, "$1[REDACTED_USER]:[REDACTED_PASS]@"],
  [/("?(?:token|secret|password|authorization|access_token|refresh_token|pass)"?\s*[:=]\s*)"?[^",\s}]+"?/gi, "$1[REDACTED]"],
];

export function redactHyperDiskText(input: string): string {
  if (!input) return input;
  let out = input;
  for (const [pattern, replacement] of REDACTION_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}
