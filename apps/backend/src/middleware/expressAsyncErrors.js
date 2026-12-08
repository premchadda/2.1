import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const patched = Symbol.for("trstprep.express4.asyncErrors");

export function installExpressAsyncErrors() {
  if (!require("express/package.json").version.startsWith("4.")) return; // Express 5 handles promise rejection natively.
  const Layer = require("express/lib/router/layer");
  if (Layer.prototype[patched]) return;

  function invoke(fn, args, next) {
    try {
      const result = fn(...args, next);
      if (result && typeof result.then === "function") {
        Promise.resolve(result).catch((error) =>
          next(error || new Error("Async route rejected without a reason")),
        );
      }
    } catch (error) {
      next(error || new Error("Route threw without a reason"));
    }
  }

  Layer.prototype.handle_request = function (req, res, next) {
    const fn = this.handle;
    if (fn.length > 3) return next();
    return invoke(fn, [req, res], next);
  };
  Layer.prototype.handle_error = function (err, req, res, next) {
    const fn = this.handle;
    if (fn.length !== 4) return next(err);
    return invoke(fn, [err, req, res], next);
  };
  Object.defineProperty(Layer.prototype, patched, { value: true });
}

installExpressAsyncErrors();
