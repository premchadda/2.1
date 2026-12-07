import { styleText } from "node:util";

const MAX_PATH_LENGTH = 120;
export const SLOW_REQUEST_MS = 1000;

export const formatDevelopmentRequest = (tokens, req, res) => {
  const method = tokens.method(req, res);
  const status = Number(tokens.status(req, res));
  const duration = Number(tokens["response-time"](req, res));
  const path = tokens["url-sanitize"](req, res).split("?")[0];
  const displayPath =
    path.length > MAX_PATH_LENGTH
      ? `${path.slice(0, MAX_PATH_LENGTH - 1)}…`
      : path;
  const statusColor =
    status >= 500
      ? "red"
      : status >= 400
        ? "yellow"
        : status >= 300
          ? "cyan"
          : "green";
  const displayStatus = status ? styleText(statusColor, String(status)) : "-";
  const slow =
    duration > SLOW_REQUEST_MS && req.headers["x-request-id"] !== "warmup";
  const elapsed = Number.isFinite(duration)
    ? `${Math.round(duration)} ms`
    : "-";
  const timing = slow ? styleText("yellow", `${elapsed} slow`) : elapsed;

  return `${method} ${displayPath} ${displayStatus}  ${timing}`;
};
