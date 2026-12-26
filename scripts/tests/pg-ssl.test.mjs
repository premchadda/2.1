import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildPgSslConfig,
  isLocalPostgresUrl,
  stripSslQueryParams,
} from "../lib/pg-ssl.mjs";

test("disables TLS only for loopback and docker-host URLs", () => {
  for (const url of [
    "postgresql://user:placeholder@localhost:5432/db",
    "postgresql://user:placeholder@127.0.0.1:5432/db",
    "postgresql://user:placeholder@[::1]:5432/db",
    "postgresql://user:placeholder@host.docker.internal:5432/db",
  ]) {
    assert.equal(isLocalPostgresUrl(url), true);
    assert.equal(buildPgSslConfig(url, {}), false);
  }
  assert.equal(
    isLocalPostgresUrl("postgresql://user:placeholder@aws-0-ap-south-1.pooler.supabase.com:6543/postgres"),
    false,
  );
});

test("enforces certificate verification by default and forwards normalized PG_SSL_CA", () => {
  const remote = "postgresql://user:placeholder@aws-0-ap-south-1.pooler.supabase.com:6543/postgres";
  assert.deepEqual(buildPgSslConfig(remote, {}), {
    rejectUnauthorized: true,
  });

  const cfg = buildPgSslConfig(remote, {
    PG_SSL_CA: "-----BEGIN CERTIFICATE-----\\nabc\\n-----END CERTIFICATE-----",
  });
  assert.equal(cfg.rejectUnauthorized, true);
  assert.equal(
    cfg.ca,
    "-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----",
  );
});

test("refuses PG_SSL_REJECT_UNAUTHORIZED=false in production and allows explicit non-prod opt-out", () => {
  const remote = "postgresql://user:placeholder@db.example.com:5432/postgres";
  assert.throws(
    () =>
      buildPgSslConfig(remote, {
        NODE_ENV: "production",
        PG_SSL_REJECT_UNAUTHORIZED: "false",
      }),
    /Refusing PG_SSL_REJECT_UNAUTHORIZED=false in production/,
  );
  assert.deepEqual(
    buildPgSslConfig(remote, {
      NODE_ENV: "development",
      PG_SSL_REJECT_UNAUTHORIZED: "false",
    }),
    { rejectUnauthorized: false },
  );
});

test("stripSslQueryParams removes sslmode and sslrootcert without dropping other params", () => {
  const stripped = stripSslQueryParams(
    "postgresql://user:placeholder@db.example.com:5432/postgres?sslmode=require&sslrootcert=/tmp/ca.crt&application_name=audit",
  );
  const parsed = new URL(stripped);
  assert.equal(parsed.searchParams.has("sslmode"), false);
  assert.equal(parsed.searchParams.has("sslrootcert"), false);
  assert.equal(parsed.searchParams.get("application_name"), "audit");
});
