import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const secretPrefixes =
  /AKIA[0-9A-Z]{16}|rzp_live_[A-Za-z0-9]+|rk_live_[A-Za-z0-9]{16,}|sk-or-v1-[A-Za-z0-9_-]{20,}|sk_live_[A-Za-z0-9]{16,}|sk-live-[A-Za-z0-9]+|sk-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{30,}|xox[abp]-[A-Za-z0-9-]+|BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY/;
const placeholder =
  /^(?:password|postgres|changeme|change[-_]me|your[-_].*|example.*|placeholder.*|REDACTED|\$\{.*\}|<.*>)$/i;

export function containsSecret(content, filename = "") {
  if (secretPrefixes.test(content)) return true;
  // Decode both JSON segments to distinguish real token shapes from regexes/docs.
  for (const match of content.matchAll(
    /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{20,}\b/g,
  )) {
    try {
      const [header, payload] = match[0]
        .split(".")
        .slice(0, 2)
        .map((part) => JSON.parse(Buffer.from(part, "base64url").toString()));
      if (header.alg && payload && typeof payload === "object") return true;
    } catch {
      /* Not a JWT. */
    }
  }
  for (const match of content.matchAll(
    /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?):\/\/[^\s:'"/]+:([^\s@'"/]+)@[^\s'"<>]+/gi,
  )) {
    let password;
    try {
      password = decodeURIComponent(match[1]);
    } catch {
      return true;
    }
    if (!placeholder.test(password)) return true;
  }
  // Keep the existing test-fixture exemption only for assigned JWT signing keys.
  const fixture = /(?:^|\/)(?:__tests__|tests?|fixtures)(?:\/)|\.test\./.test(
    filename,
  );
  return (
    !fixture &&
    /JWT_(?:REFRESH_)?SECRET\s*[:=]\s*['"]?[A-Za-z0-9!@#$%^&*_+\-]{32,}/.test(
      content,
    )
  );
}

export function scanRepository({
  staged = false,
  runGit = (args, options = {}) => execFileSync("git", args, { maxBuffer: 64 * 1024 * 1024, ...options }),
} = {}) {
  const selected = staged ? new Set(runGit(["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"]).toString().split("\0").filter(Boolean)) : null;
  const records = runGit(["ls-files", "--stage", "-z"]).toString().split("\0").filter(Boolean);
  const findings = [];
  const candidates = [];
  for (const record of records) {
    const match = /^(\d+) ([a-f0-9]+) (\d+)\t([\s\S]+)$/.exec(record);
    if (!match || match[3] !== "0") throw new Error("Unmerged or invalid index entry");
    const [, mode, oid, , name] = match;
    if (selected && !selected.has(name)) continue;
    if (
      /^Dev Files\//i.test(name) ||
      (/(?:^|\/)(?:\.env(?:\.[^/]+)?|\.envrc(?:\.[^/]+)?|M3 Key\.txt)$/.test(name) &&
        !/(?:^|\/)\.env(?:rc)?(?:\.[^/]+)?\.example$/.test(name))
    ) {
      findings.push(name);
      continue;
    }
    if (mode === "160000" || /\.(?:png|jpe?g|gif|webp|ico|woff2?|ttf|pdf|zip|mp4|lock)$|(?:^|\/)pnpm-lock\.yaml$/.test(name)) continue;
    candidates.push({ oid, name });
  }
  // Read index object IDs in batches: no per-file subprocess and no path quoting
  // ambiguity (even filenames containing newlines never enter the batch protocol).
  for (let start = 0; start < candidates.length; start += 64) {
    const batch = candidates.slice(start, start + 64);
    const bytes = runGit(["cat-file", "--batch"], { input: batch.map(item => item.oid).join("\n") + "\n" });
    let offset = 0;
    for (const { oid, name } of batch) {
      const newline = bytes.indexOf(10, offset);
      if (newline < 0) throw new Error("Truncated Git batch response");
      const header = bytes.subarray(offset, newline).toString();
      const match = /^([a-f0-9]+) blob (\d+)$/.exec(header);
      if (!match || match[1] !== oid) throw new Error("Invalid Git blob response");
      const size = Number(match[2]);
      offset = newline + 1;
      if (offset + size >= bytes.length || bytes[offset + size] !== 10) throw new Error("Truncated Git blob");
      const content = bytes.subarray(offset, offset + size).toString("utf8");
      offset += size + 1;
      if (containsSecret(content, name)) findings.push(name);
    }
    if (offset !== bytes.length) throw new Error("Unexpected Git batch data");
  }
  return findings;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const findings = scanRepository({
      staged: process.argv.includes("--staged"),
    });
    if (findings.length) {
      console.error(
        "Secret scan blocked these files (values are never printed):",
      );
      for (const file of findings) console.error(JSON.stringify(file));
      process.exitCode = 1;
    } else console.log("Secret scan passed.");
  } catch {
    console.error(
      "Secret scan failed to read the Git index; refusing to skip the check.",
    );
    process.exitCode = 1;
  }
}
