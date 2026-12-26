import { createRequire } from "node:module";
import http from "node:http";
import { describe, it, expect } from "@jest/globals";
import express from "express";
import helmet from "helmet";
import cors from "cors";
import rateLimit from "express-rate-limit";
import compressionMiddleware from "../middleware/compression.js";
import { normalizeFields } from "../middleware/normalize-fields.js";
import {
  errorHandler,
  notFoundHandler,
} from "../middleware/error.middleware.js";
import { installExpressAsyncErrors } from "../middleware/expressAsyncErrors.js";

const require = createRequire(import.meta.url);
const expressPkg = require("express/package.json");
const bodyParserPkg = require("body-parser/package.json");

const request = (port, path, { method = "GET", headers = {}, body } = {}) =>
  new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, path, method, headers },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try {
            json = JSON.parse(raw);
          } catch {
            // non-JSON
          }
          resolve({ status: res.statusCode, headers: res.headers, raw, json });
        });
      },
    );
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });

describe("Express 5.3.0 runtime compatibility", () => {
  it("resolves express@5.x and body-parser@2.x", () => {
    expect(expressPkg.version).toMatch(/^5\./);
    expect(bodyParserPkg.version).toMatch(/^2\./);
  });

  it("parses nested queries with extended parser, handles getter req.query, routes array paths, and forwards async errors natively", async () => {
    installExpressAsyncErrors();
    const app = express();
    app.set("query parser", "extended");
    app.use(helmet());
    app.use(cors());
    app.use(compressionMiddleware);
    app.use(express.json({ limit: "1mb" }));
    app.use(express.urlencoded({ extended: true, limit: "1mb" }));
    // Mirrors app-port5001.js guard for Express 5 / body-parser 2 empty bodies
    app.use((req, _res, next) => {
      if (req.body === undefined) req.body = {};
      next();
    });
    app.use(
      "/limited",
      rateLimit({
        windowMs: 60_000,
        max: 10,
        standardHeaders: true,
        legacyHeaders: false,
      }),
      (_req, res) => res.json({ ok: true }),
    );

    app.get("/q", (req, res) => {
      const protoDesc = Object.getOwnPropertyDescriptor(
        express.request,
        "query",
      );
      res.json({
        query: req.query,
        isPrototypeGetter:
          typeof protoDesc?.get === "function" && protoDesc.set === undefined,
      });
    });

    app.get(
      "/q-norm",
      normalizeFields({ methods: ["GET"], normalizeQuery: true }),
      (req, res) => res.json({ query: req.query }),
    );

    const subRouter = express.Router();
    subRouter.get(["/weak-topics", "/weak-topics/:testId"], (req, res) =>
      res.json({ testId: req.params.testId ?? null }),
    );
    subRouter.get(["/analytics", "/analytics/:testId"], (req, res) =>
      res.json({ testId: req.params.testId ?? null }),
    );
    app.use("/api/subscriptions", subRouter);

    app.get("/async-boom", async () => {
      const err = new Error("boom");
      err.statusCode = 418;
      err.isOperational = true;
      throw err;
    });

    app.post("/echo", (req, res) => res.status(201).json({ body: req.body }));
    app.use(notFoundHandler);
    app.use(errorHandler);

    const server = await new Promise((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const port = server.address().port;
    try {
      // 1. Extended query parser (qs) parity
      const q = await request(port, "/q?filter[a]=1&ids[]=2&ids[]=3");
      expect(q.status).toBe(200);
      expect(q.json.isPrototypeGetter).toBe(true);
      expect(q.json.query).toEqual({ filter: { a: "1" }, ids: ["2", "3"] });

      // 2. normalizeFields shadows getter-only req.query cleanly
      const qn = await request(port, "/q-norm?parentCategoryId=42");
      expect(qn.status).toBe(200);
      expect(qn.json.query.parent_category_id).toBe("42");
      expect(qn.json.query.parentCategoryId).toBe("42");

      // 3. Array routes (Express 4 & 5 safe replacement for /:testId?)
      expect(
        (await request(port, "/api/subscriptions/weak-topics")).json,
      ).toEqual({ testId: null });
      expect(
        (await request(port, "/api/subscriptions/weak-topics/99")).json,
      ).toEqual({ testId: "99" });
      expect(
        (await request(port, "/api/subscriptions/analytics")).json,
      ).toEqual({ testId: null });
      expect(
        (await request(port, "/api/subscriptions/analytics/77")).json,
      ).toEqual({ testId: "77" });

      // 4. Rate limiter, JSON body parser, 404 handler, native async error forwarding
      expect((await request(port, "/limited")).status).toBe(200);
      const echo = await request(port, "/echo", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ hello: "world" }),
      });
      expect(echo.status).toBe(201);
      expect(echo.json.body).toEqual({ hello: "world" });

      // 5. POST without Content-Type normalizes req.body to {} (no 500 destructure crash)
      const emptyNoCt = await request(port, "/echo", { method: "POST" });
      expect(emptyNoCt.status).toBe(201);
      expect(emptyNoCt.json.body).toEqual({});

      const missing = await request(port, "/does-not-exist");
      expect(missing.status).toBe(404);

      const boom = await request(port, "/async-boom");
      expect(boom.status).toBe(418);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
