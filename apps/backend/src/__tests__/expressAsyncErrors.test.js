import { describe, expect, it } from "@jest/globals";
import express from "express";
import { once } from "node:events";
import "../middleware/expressAsyncErrors.js";

describe("Express 4 async error bridge", () => {
  it("forwards failure before a handler's try block, without taking down other requests", async () => {
    const app = express();
    const routes = express.Router();
    const pool = {
      connect: async () => {
        throw new Error("pool unavailable");
      },
    };
    routes.get("/work", async (_req, res) => {
      await pool.connect();
      res.sendStatus(200);
    });
    routes.get("/fallback", (_req, _res, next) => next("route"));
    routes.get("/fallback", (_req, res) => res.send("ok"));
    routes.use(async (error, _req, _res, _next) => {
      throw error;
    });
    app.use(routes);
    app.use((error, _req, res, _next) => res.status(503).send(error.message));
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    try {
      const base = `http://127.0.0.1:${server.address().port}`;
      const failed = await fetch(base + "/work");
      expect(failed.status).toBe(503);
      expect(await failed.text()).toBe("pool unavailable");
      const worked = await fetch(base + "/fallback");
      expect(worked.status).toBe(200);
      expect(await worked.text()).toBe("ok");
    } finally {
      const closed = once(server, "close");
      server.close();
      await closed;
    }
  });
});
