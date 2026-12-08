import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

export class ResetConfigurationError extends Error {
  constructor(message) {
    super(message);
    this.name = "ResetConfigurationError";
  }
}

export function validateResetConfiguration(env) {
  // DB_ENCRYPTION_KEY is the app's canonical name; PGCRYPTO_KEY is the legacy
  // alias migrationRunner still accepts. Never fall back to a literal key.
  const cryptoKey = (env.DB_ENCRYPTION_KEY || env.PGCRYPTO_KEY || "").trim();
  if (cryptoKey.length < 32) {
    throw new ResetConfigurationError(
      "DB_ENCRYPTION_KEY (or legacy PGCRYPTO_KEY) must be configured with at least 32 characters before resetting an admin. Add it to apps/backend/.env or export it in the shell.",
    );
  }
  const password = env.ADMIN_PASSWORD || env.ADMIN_DEFAULT_PASSWORD;
  if (!password || password.length < 12) {
    throw new ResetConfigurationError(
      "Provide ADMIN_PASSWORD (or ADMIN_DEFAULT_PASSWORD) with at least 12 characters through the environment.",
    );
  }
  return { cryptoKey, password };
}

async function resetAdminPassword() {
  const { cryptoKey, password: newPassword } = validateResetConfiguration(
    process.env,
  );
  const bcrypt = createRequire(
    new URL("../apps/backend/package.json", import.meta.url),
  )("bcrypt");
  // Validate before importing the database module or opening any connection.
  const { pool } =
    await import("../apps/backend/src/infrastructure/database/postgres-helpers.js");
  const email = (process.env.ADMIN_EMAIL || "admin@trstprep.com")
    .toLowerCase()
    .trim();
  const role = process.env.ADMIN_ROLE || "admin";

  try {
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(newPassword, salt);

    // Use a single keyed connection for the whole operation: the users table's
    // PII trigger requires app.pgcrypto_key to be set in the session.
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT set_config('app.pgcrypto_key', $1, true);", [
        cryptoKey,
      ]);

      // Upsert: update if the account exists, otherwise create it.
      // The users table stores the hash in the `password` column (generic reads
      // strip it for security, but login fetches it explicitly).
      const updateRes = await client.query(
        "UPDATE users SET password = $1, role = $2, is_active = true, updated_at = NOW() WHERE email = $3",
        [hashedPassword, role, email],
      );

      if (updateRes.rowCount === 0) {
        await client.query(
          `INSERT INTO users (email, password, name, role, is_active, is_email_verified, created_at, updated_at)
           VALUES ($1, $2, $3, $4, true, true, NOW(), NOW())`,
          [email, hashedPassword, "Admin", role],
        );
        console.log("Created admin account.");
      } else {
        console.log("Updated admin account.");
      }

      // Verify the hash is valid (same keyed connection)
      const result = await client.query(
        "SELECT password FROM users WHERE email = $1",
        [email],
      );
      const isValid = await bcrypt.compare(
        newPassword,
        result.rows[0].password,
      );
      if (!isValid) throw new Error("Password verification failed");
      await client.query("COMMIT");
      console.log("Admin password verification: PASS");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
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
  resetAdminPassword().catch((error) => {
    if (error instanceof ResetConfigurationError) {
      // Configuration messages are authored locally and never include secrets.
      console.error(error.message);
    } else {
      console.error(
        "Admin reset failed. Check the database configuration and try again.",
      );
    }
    process.exitCode = 1;
  });
}
