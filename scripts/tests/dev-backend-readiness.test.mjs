import test from "node:test";
import assert from "node:assert/strict";
import { checkHealth } from "../dev-sequential.mjs";

test("rejects HTTP errors and a successful HTML startup page", async () => {
  const url = "http://127.0.0.1:5001/api/health";
  for (const reply of [
    new Response("Not found", { status: 404 }),
    new Response("<html>Waking</html>"),
  ]) {
    assert.equal(await checkHealth(url, async () => reply), false);
  }
});

test("requires healthy database evidence and falls back to IPv4 for localhost", async () => {
  const hosts = [];
  const url = "http://localhost:5001/api/health";
  const ready = await checkHealth(url, async ({ hostname }) => {
    hosts.push(hostname);
    return hostname === "localhost"
      ? Response.json(
          { status: "degraded", dbHealth: { healthy: false } },
          { status: 503 },
        )
      : Response.json(
          { status: "degraded", dbHealth: { healthy: true } },
          { status: 206 },
        );
  });
  assert.equal(ready, true);
  assert.deepEqual(hosts, ["localhost", "127.0.0.1"]);
});
