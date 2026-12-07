import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes, createDecipheriv } from "node:crypto";
import { Readable } from "node:stream";
import { mkdir, mkdtemp, readFile, readdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import {
  ARCHIVE_MAGIC,
  readExportKey,
  writeEncryptedArchive,
} from "../export-db.js";
import { validateResetConfiguration } from "../reset-admin.js";
import { containsSecret, scanRepository } from "../scan-secrets.mjs";

async function directory() {
  const base = resolve("Dev Files/open46/tooling/tests");
  await mkdir(base, { recursive: true });
  return mkdtemp(join(base, "case-"));
}

function decrypt(bytes, key) {
  assert.deepEqual(bytes.subarray(0, 8), ARCHIVE_MAGIC);
  const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(8, 20));
  decipher.setAAD(ARCHIVE_MAGIC);
  decipher.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([
    decipher.update(bytes.subarray(20, -16)),
    decipher.final(),
  ]);
}

test("export rejects missing and malformed keys before database access", () => {
  for (const value of [
    undefined,
    "",
    "weak",
    randomBytes(31).toString("base64"),
  ]) {
    assert.throws(() => readExportKey(value));
  }
  const key = randomBytes(32);
  assert.deepEqual(readExportKey(key.toString("base64")), key);
});

test("backup contains only encrypted bytes, round trips and rejects tampering/wrong key", async () => {
  const dir = await directory();
  const output = join(dir, "backup.enc");
  const key = randomBytes(32);
  const data = Buffer.from("fixture-private-database-record");
  await writeEncryptedArchive(Readable.from([data]), output, key);
  const encrypted = await readFile(output);
  assert.equal(encrypted.includes(data), false);
  assert.deepEqual(decrypt(encrypted, key), data);
  assert.throws(() => decrypt(encrypted, randomBytes(32)));
  const damaged = Buffer.from(encrypted);
  damaged[21] ^= 1;
  assert.throws(() => decrypt(damaged, key));
  assert.deepEqual(await readdir(dir), ["backup.enc"]);
  await assert.rejects(
    writeEncryptedArchive(Readable.from([data]), output, key),
    { code: "EEXIST" },
  );
  assert.deepEqual(await readFile(output), encrypted);
});

test("failed dump or input stream removes partial encrypted backup", async () => {
  const dir = await directory();
  const key = randomBytes(32);
  const failed = Promise.reject(new Error("dump failure"));
  failed.catch(() => {});
  await assert.rejects(
    writeEncryptedArchive(
      Readable.from(["partial"]),
      join(dir, "failed.enc"),
      key,
      failed,
    ),
  );
  async function* broken() {
    yield "partial";
    throw new Error("stream failure");
  }
  await assert.rejects(
    writeEncryptedArchive(
      Readable.from(broken()),
      join(dir, "broken.enc"),
      key,
    ),
  );
  assert.deepEqual(await readdir(dir), []);
});

test("admin reset fails closed without operator crypto key and password", () => {
  assert.throws(() => validateResetConfiguration({}));
  assert.throws(() =>
    validateResetConfiguration({ ADMIN_PASSWORD: "fixture-password" }),
  );
  assert.throws(() =>
    validateResetConfiguration({ PGCRYPTO_KEY: "x".repeat(32) }),
  );
  const settings = {
    PGCRYPTO_KEY: "x".repeat(32),
    ADMIN_PASSWORD: "fixture-password",
  };
  assert.equal(
    validateResetConfiguration(settings).cryptoKey,
    settings.PGCRYPTO_KEY,
  );
});

const token = [
  Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString(
    "base64url",
  ),
  Buffer.from(JSON.stringify({ role: "service_role" })).toString("base64url"),
  "s".repeat(43),
].join(".");
const databaseUrl = [
  "postgresql://operator:",
  "not-a-real-secret",
  "@database.invalid/app",
].join("");

test("scanner detects JWT service keys, password URLs and existing secret prefixes", () => {
  assert.equal(containsSecret(token), true);
  assert.equal(containsSecret(databaseUrl), true);
  assert.equal(containsSecret(["sk-or-v1-", "x".repeat(30)].join("")), true);
  assert.equal(
    containsSecret("postgresql://user:YOUR_PASSWORD@host/db"),
    false,
  );
  assert.equal(containsSecret("const pattern = /eyJ[A-Za-z0-9]+/"), false);
});

test("staged scanner reads whole index blobs, preserves spaces, and returns only paths", () => {
  const calls = [];
  const files = {
    "space directory/config.js": token,
    "clean.js": "safe",
    "connection.json": databaseUrl,
  };
  const findings = scanRepository({
    staged: true,
    runGit(args, options) {
      calls.push(args);
      if (args[0] === "diff")
        return Buffer.from(Object.keys(files).join("\0") + "\0");
      const entries = Object.entries(files);
      if(args[0] === "ls-files") return Buffer.from(entries.map(([name],i)=>`100644 ${String(i+1).repeat(40)} 0\t${name}\0`).join(""));
      assert.equal(args[0], "cat-file");
      return Buffer.concat(options.input.trim().split("\n").map(oid => {
        const data=Buffer.from(entries[Number(oid[0])-1][1]);
        return Buffer.concat([Buffer.from(`${oid} blob ${data.length}\n`),data,Buffer.from("\n")]);
      }));
    },
  });
  assert.deepEqual(findings, ["space directory/config.js", "connection.json"]);
  assert.ok(calls[0].includes("-z"));
  assert.ok(calls.some((args) => args[0] === "cat-file"));
  assert.equal(JSON.stringify(findings).includes(token), false);
});

test("scanner blocks secret files and local artifacts and fails on unreadable blobs", () => {
  assert.deepEqual(
    scanRepository({
      runGit: () => Buffer.from(`100644 ${"a".repeat(40)} 0\t.env\0` + `100644 ${"b".repeat(40)} 0\tDev Files/private.json\0`),
    }),
    [".env", "Dev Files/private.json"],
  );
  assert.throws(() =>
    scanRepository({
      runGit(args) {
        if (args[0] === "ls-files") return Buffer.from(`100644 ${"a".repeat(40)} 0\tconfig.js\0`);
        throw new Error("index unavailable");
      },
    }),
  );
});

test("both CI workflows and staged hook invoke the shared scanner", async () => {
  for (const file of [
    ".github/workflows/no-env.yml",
    ".github/workflows/data-guard.yml",
  ]) {
    assert.match(
      await readFile(file, "utf8"),
      /run: node scripts\/scan-secrets\.mjs/,
    );
  }
  const hook = await readFile(".husky/pre-commit", "utf8");
  assert.match(hook, /node scripts\/scan-secrets\.mjs --staged \|\| exit 1/);
  assert.doesNotMatch(hook, /echo "\$SECRET_HIT"/);
});
