// @vitest-environment happy-dom
import { describe, test, expect, beforeEach } from "vitest";
import {
  REFRESH_LEASE_KEY,
  REFRESH_LOCK_NAME,
  withRefreshLock,
} from "../../lib/refreshLock.js";

const tick = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));

const deferred = () => {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

describe("withRefreshLock (cross-tab refresh single-flight)", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  test("uses the Web Locks API when available", async () => {
    const calls = [];
    const locks = {
      request: (name, options, callback) => {
        calls.push({ name, options });
        return callback();
      },
    };

    const result = await withRefreshLock(async () => "done", { locks });

    expect(result).toBe("done");
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe(REFRESH_LOCK_NAME);
    expect(calls[0].options).toEqual({ mode: "exclusive" });
  });

  test("serializes concurrent refreshes through the Web Locks queue", async () => {
    // Minimal Web Locks behavior: exclusive requests run one at a time.
    let tail = Promise.resolve();
    const locks = {
      request: (_name, _options, callback) => {
        const run = tail.then(() => callback());
        tail = run.catch(() => {});
        return run;
      },
    };

    const order = [];
    const gate = deferred();

    const first = withRefreshLock(
      async () => {
        order.push("first:start");
        await gate.promise;
        order.push("first:end");
      },
      { locks },
    );

    const second = withRefreshLock(
      async () => {
        order.push("second:start");
      },
      { locks },
    );

    await tick();
    expect(order).toEqual(["first:start"]);

    gate.resolve();
    await Promise.all([first, second]);
    expect(order).toEqual(["first:start", "first:end", "second:start"]);
  });

  test("falls back to the localStorage lease when navigator.locks is unavailable", async () => {
    // How a browser without navigator.locks resolves the default: no locks.
    let leaseWhileHeld = null;
    const result = await withRefreshLock(
      async () => {
        leaseWhileHeld = JSON.parse(localStorage.getItem(REFRESH_LEASE_KEY));
        return "fallback";
      },
      { locks: null, pollMs: 1 },
    );

    expect(result).toBe("fallback");
    expect(leaseWhileHeld.owner).toEqual(expect.any(String));
    expect(leaseWhileHeld.expiresAt).toBeGreaterThan(Date.now() - 1000);
    expect(localStorage.getItem(REFRESH_LEASE_KEY)).toBeNull();
  });

  test("serializes on the lease and the waiter re-reads the rotated token", async () => {
    const sharedTokenKey = "trstprep_shared_refresh_token";
    localStorage.setItem(sharedTokenKey, "token-1");

    const order = [];
    const observed = [];
    const gate = deferred();

    const first = withRefreshLock(
      async () => {
        order.push("first:start");
        await gate.promise;
        // Simulate the server rotating the refresh token while tab A holds
        // the lock (tab B's pre-lock read would be stale from here on).
        localStorage.setItem(sharedTokenKey, "token-2");
        order.push("first:end");
      },
      { locks: null, pollMs: 1 },
    );

    const second = withRefreshLock(
      async () => {
        // The token MUST be read inside the locked task.
        observed.push(localStorage.getItem(sharedTokenKey));
        order.push("second:start");
      },
      { locks: null, pollMs: 1 },
    );

    await tick(20);
    expect(order).toEqual(["first:start"]);

    gate.resolve();
    await Promise.all([first, second]);

    expect(order).toEqual(["first:start", "first:end", "second:start"]);
    expect(observed).toEqual(["token-2"]);
  });

  test("always releases the lease (success, failure and expiry takeover)", async () => {
    await withRefreshLock(async () => "ok", { locks: null });
    expect(localStorage.getItem(REFRESH_LEASE_KEY)).toBeNull();

    await expect(
      withRefreshLock(
        async () => {
          throw new Error("refresh failed");
        },
        { locks: null },
      ),
    ).rejects.toThrow("refresh failed");
    expect(localStorage.getItem(REFRESH_LEASE_KEY)).toBeNull();

    // A crashed tab's expired lease is taken over instead of blocking forever.
    localStorage.setItem(
      REFRESH_LEASE_KEY,
      JSON.stringify({ owner: "dead-tab", expiresAt: Date.now() - 1 }),
    );
    const result = await withRefreshLock(async () => "recovered", {
      locks: null,
      pollMs: 1,
    });
    expect(result).toBe("recovered");
    expect(localStorage.getItem(REFRESH_LEASE_KEY)).toBeNull();
  });

  test("never removes a lease owned by another tab", async () => {
    const otherLease = { owner: "other-tab", expiresAt: Date.now() + 5000 };

    await withRefreshLock(
      async () => {
        // Simulate our lease expiring and another tab taking over mid-task.
        localStorage.setItem(REFRESH_LEASE_KEY, JSON.stringify(otherLease));
      },
      { locks: null, renewMs: 0 },
    );

    expect(JSON.parse(localStorage.getItem(REFRESH_LEASE_KEY))).toEqual(
      otherLease,
    );
  });

  test("times out instead of refreshing when another tab holds a live lease", async () => {
    localStorage.setItem(
      REFRESH_LEASE_KEY,
      JSON.stringify({ owner: "other-tab", expiresAt: Date.now() + 60_000 }),
    );

    await expect(
      withRefreshLock(async () => "should not run", {
        locks: null,
        pollMs: 1,
        acquireTimeoutMs: 10,
      }),
    ).rejects.toMatchObject({ code: "REFRESH_LOCK_TIMEOUT" });

    // The other tab's lease is untouched.
    expect(JSON.parse(localStorage.getItem(REFRESH_LEASE_KEY)).owner).toBe(
      "other-tab",
    );
  });
});
