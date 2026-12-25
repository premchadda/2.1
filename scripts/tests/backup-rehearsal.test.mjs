import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildLibpqConnectionEnv } from "../../apps/backend/src/infrastructure/database/libpqConnectionEnv.js";
import {
  requireBackupRehearsalUrl,
  decryptSyntheticArchive,
} from "../rehearse-db-backup.mjs";
import { writeEncryptedArchive } from "../export-db.js";

const fixture =
  "postgresql://fixture:" +
  encodeURIComponent("not@a#secret") +
  "@127.0.0.1:6543/postgres";
const flags = {
  TRSTPREP_BACKUP_REHEARSAL: "1",
  TRSTPREP_DISPOSABLE_BOOTSTRAP: "1",
  DATABASE_URL: fixture,
};

test("libpq uses explicit database fields without URI argv or inherited alternate host", () => {
  const env = buildLibpqConnectionEnv(
    fixture + "?sslmode=require&connect_timeout=7",
    {
      PATH: "/test/bin",
      PGHOST: "not-the-target",
      PGHOSTADDR: "192.0.2.1",
      PGSERVICE: "wrong",
      EXPORT_ENCRYPTION_KEY: "separate",
      JWT_SECRET: "other-credential",
    },
  );
  assert.deepEqual(env, {
    PATH: "/test/bin",
    PGHOST: "127.0.0.1",
    PGPORT: "6543",
    PGUSER: "fixture",
    PGPASSWORD: "not@a#secret",
    PGDATABASE: "postgres",
    PGSSLMODE: "require",
    PGCONNECT_TIMEOUT: "7",
  });
  assert.equal(
    buildLibpqConnectionEnv("postgresql://fixture@localhost/example", {})
      .PGPORT,
    "5432",
  );
});

test("invalid URLs and unexpected query overrides fail closed without exposing values", () => {
  for (const raw of [
    undefined,
    "invalid",
    "https://fixture@example.invalid/db",
    "postgresql://localhost/db",
    fixture + "?host=remote.invalid",
    fixture + "?sslmode=require&sslmode=disable",
    fixture + "#fragment",
  ])
    assert.throws(
      () => buildLibpqConnectionEnv(raw, {}),
      /PostgreSQL.*(?:URL|option)/,
    );
});

test("synthetic rehearsal refuses absent consent, remote, mismatched or nonmaintenance targets", () => {
  assert.equal(requireBackupRehearsalUrl(flags).port, "6543");
  for (const env of [
    { ...flags, TRSTPREP_BACKUP_REHEARSAL: "0" },
    { ...flags, TRSTPREP_DISPOSABLE_BOOTSTRAP: "0" },
    { ...flags, DATABASE_URL: fixture.replace("127.0.0.1", "remote.invalid") },
    { ...flags, DATABASE_URL: fixture.replace("/postgres", "/existing") },
    { ...flags, DATABASE_URL: fixture + "?sslmode=disable" },
    { ...flags, DATABASE_READ_URL: fixture + "-other" },
    { ...flags, DATABASE_APP_URL: fixture },
  ])
    assert.throws(() => requireBackupRehearsalUrl(env));
});

test("rehearsal authentically decrypts custom archive and rejects tampering, wrong key, non-PGDMP", async () => {
  const dir = await mkdtemp(join(tmpdir(), "trstprep-backup-test-"));
  const key = randomBytes(32);
  try {
    const output = join(dir, "archive.enc");
    const archive = Buffer.from("PGDMPsynthetic-data");
    await writeEncryptedArchive(Readable.from([archive]), output, key);
    const encrypted = await readFile(output);
    assert.deepEqual(decryptSyntheticArchive(encrypted, key), archive);
    const altered = Buffer.from(encrypted);
    altered[25] ^= 1;
    assert.throws(() => decryptSyntheticArchive(altered, key));
    assert.throws(() => decryptSyntheticArchive(encrypted, randomBytes(32)));
    assert.throws(() => decryptSyntheticArchive(Buffer.from("bad"), key));
    const invalid = join(dir, "invalid.enc");
    await writeEncryptedArchive(
      Readable.from(["Not a custom PostgreSQL archive"]),
      invalid,
      key,
    );
    const invalidBytes = await readFile(invalid);
    assert.throws(
      () => decryptSyntheticArchive(invalidBytes, key),
      /custom archive/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
