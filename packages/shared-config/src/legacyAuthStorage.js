const retiredKeys = [
  "trstprep_token",
  "trstprep_auth_token",
  "trstprep_refresh_token",
];

// Remove credentials left by older web builds. Never read a token from these
// keys. A denied storage area must not prevent cleanup of the other one.
export function clearLegacyAuthStorage() {
  for (const store of ["sessionStorage", "localStorage"]) {
    try {
      for (const key of retiredKeys) globalThis[store]?.removeItem(key);
    } catch {
      // A browser can deny storage access.
    }
  }
}
