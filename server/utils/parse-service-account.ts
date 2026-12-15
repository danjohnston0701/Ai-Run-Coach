/**
 * Parses a Google service-account key stored whole in an env var.
 *
 * Hosts differ in what they do with the key's "\n" escapes: Replit kept them, Railway turned the
 * private key's escapes into real line breaks (2026-12-15: "Bad control character in string literal",
 * so every push failed). Real line breaks are not allowed inside a JSON string, so if the plain parse
 * fails we escape control characters that sit inside string literals and try again. Line breaks
 * between keys (a pretty-printed file) are left alone, since they are valid JSON.
 */
export function parseServiceAccountJson(raw: string): any {
  try {
    return JSON.parse(raw);
  } catch (firstErr) {
    try {
      return JSON.parse(escapeControlCharsInStrings(raw));
    } catch {
      throw firstErr;
    }
  }
}

function escapeControlCharsInStrings(s: string): string {
  let out = "";
  let inString = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inString) {
      if (ch === "\\") {
        out += ch + (s[i + 1] ?? "");
        i++;
        continue;
      }
      if (ch === '"') inString = false;
      else if (ch === "\n") { out += "\\n"; continue; }
      else if (ch === "\r") { out += "\\r"; continue; }
      else if (ch === "\t") { out += "\\t"; continue; }
      else if (ch < " ") { out += "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0"); continue; }
    } else if (ch === '"') {
      inString = true;
    }
    out += ch;
  }
  return out;
}
