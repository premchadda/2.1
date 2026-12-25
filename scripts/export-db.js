/**
 * Encrypted PostgreSQL backup. Requires pg_dump on PATH and EXPORT_ENCRYPTION_KEY
 * (base64 encoding of 32 random bytes, held separately from the backup).
 * Format: ASCII TRSTDB01 | 12-byte nonce | AES-256-GCM ciphertext | 16-byte tag.
 * The authenticated plaintext is a pg_dump custom archive suitable for pg_restore.
 * Never decrypt to a normal repo directory; authenticate the entire archive before
 * restoring it. There are deliberately no plaintext CSV or SQL output modes.
 */
import { createCipheriv, randomBytes } from "node:crypto";
import { open, mkdir, unlink } from "node:fs/promises";
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { buildLibpqConnectionEnv } from "../apps/backend/src/infrastructure/database/libpqConnectionEnv.js";

export const ARCHIVE_MAGIC = Buffer.from("TRSTDB01");

export function readExportKey(value) {
  if (!/^[A-Za-z0-9+/]{43}=$/.test(value || "")) {
    throw new Error(
      "EXPORT_ENCRYPTION_KEY must be a base64-encoded 32-byte random key",
    );
  }
  const key = Buffer.from(value, "base64");
  if (key.length !== 32 || key.toString("base64") !== value) {
    throw new Error(
      "EXPORT_ENCRYPTION_KEY must be a base64-encoded 32-byte random key",
    );
  }
  return key;
}

export async function writeEncryptedArchive(
  source,
  output,
  key,
  sourceCompleted = Promise.resolve(),
) {
  if (!Buffer.isBuffer(key) || key.length !== 32)
    throw new Error("Invalid archive key");
  if (!output.endsWith(".enc"))
    throw new Error("Backup output must end in .enc");
  await mkdir(dirname(output), { recursive: true, mode: 0o700 });
  const file = await open(output, "wx", 0o600); // Never overwrite an existing backup.
  try {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    cipher.setAAD(ARCHIVE_MAGIC);
    await file.writeFile(Buffer.concat([ARCHIVE_MAGIC, nonce]));
    for await (const chunk of source)
      await file.writeFile(cipher.update(chunk));
    await sourceCompleted; // A failed pg_dump must never look like a valid backup.
    await file.writeFile(cipher.final());
    await file.writeFile(cipher.getAuthTag());
    await file.sync();
  } catch (error) {
    await file.close();
    await unlink(output);
    throw error;
  } finally {
    await file.close();
  }
}

export async function exportDatabase(env = process.env) {
  const key = readExportKey(env.EXPORT_ENCRYPTION_KEY);
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  const output = resolve(
    env.EXPORT_OUTPUT ||
      `Dev Files/database-backups/database-${Date.now()}.dump.enc`,
  );
  if (!output.endsWith(".enc"))
    throw new Error("Backup output must end in .enc");
  // Use explicit libpq variables, never credential-bearing command arguments.
  const child = spawn("pg_dump", ["--format=custom", "--no-password"], {
    env: buildLibpqConnectionEnv(env.DATABASE_URL, env),
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  // Drain stderr without logging server details, connection strings or row values.
  child.stderr.resume();
  const completed = new Promise((done, reject) => {
    child.once("error", () =>
      reject(new Error("Unable to start pg_dump; verify it is installed")),
    );
    child.once("close", (code) =>
      code === 0
        ? done()
        : reject(new Error("pg_dump failed; no backup retained")),
    );
  });
  completed.catch(() => {}); // May reject while the encrypted stream is being written.
  try {
    await writeEncryptedArchive(child.stdout, output, key, completed);
    return output;
  } finally {
    child.kill();
    key.fill(0);
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  dotenv.config({
    path: fileURLToPath(new URL("../apps/backend/.env", import.meta.url)),
    quiet: true,
  });
  exportDatabase()
    .then(() => console.log("Encrypted database backup completed."))
    .catch(() => {
      console.error(
        "Database backup failed. Check DATABASE_URL, EXPORT_ENCRYPTION_KEY, EXPORT_OUTPUT and pg_dump availability.",
      );
      process.exitCode = 1;
    });
}
