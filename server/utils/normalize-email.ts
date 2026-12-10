// Emails typed on Chinese/Japanese keyboards can carry the ideographic full stop "。" (and
// full-width "．", "＠", letters and digits) instead of ASCII. Apple's reviewer typed
// "review。airuncoach@ios。com" three times on 2026-12-03 and was refused. NFKC folds the
// full-width forms to ASCII ("｡" to "。"); the ideographic stops are mapped to "." by hand.
export function normalizeEmail(email: unknown): string {
  if (typeof email !== "string") return "";
  return email
    .normalize("NFKC")
    .replace(/[。．｡]/g, ".")
    .replace(/[​-‍﻿]/g, "") // zero-width characters pasted with an address
    .trim()
    .toLowerCase();
}
