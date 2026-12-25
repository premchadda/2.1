import { EventEmitter } from "node:events";
import { jest } from "@jest/globals";
import logBuffer from "../infrastructure/logger/logBuffer.js";
import { attachLogStream } from "../infrastructure/logger/logStream.js";

function client(blockAt = null) {
  const req = new EventEmitter();
  req.user = { id: 42 };
  const res = new EventEmitter();
  res.setHeader = jest.fn();
  res.flushHeaders = jest.fn();
  const frames = [];
  res.write = jest.fn((frame) => {
    frames.push(JSON.parse(frame.slice(6)));
    return frames.length !== blockAt;
  });
  res.end = jest.fn(() => { res.writableEnded = true; });
  return { req, res, frames };
}

test("same-admin concurrent streams have unique IDs and cleanup removes only one", () => {
  const a = client();
  const b = client();
  attachLogStream(a.req, a.res);
  attachLogStream(b.req, b.res);
  expect(logBuffer.activeSSEClients.size).toBe(2);
  a.req.emit("close");
  expect(logBuffer.activeSSEClients.size).toBe(1);
  const entry = logBuffer.push({ message: "fixture stream permission" });
  expect(b.frames.at(-1)).toEqual(expect.objectContaining({ type: "log", data: expect.objectContaining({ id: entry.id }) }));
  b.res.emit("close");
  expect(logBuffer.activeSSEClients.size).toBe(0);
});

test("false write is accepted; no additional writes until drain, then bounded exact catch-up", () => {
  const { req, res, frames } = client(2);
  attachLogStream(req, res);
  const expected = [];
  for (let n = 0; n < 12; n++) expected.push(logBuffer.push({ message: `fixture ${n}` }).id);
  expect(frames.filter(x => x.type === "log").map(x => x.data.id)).toEqual(expected.slice(0, 1));
  res.emit("drain");
  expect(frames.filter(x => x.type === "log").map(x => x.data.id)).toEqual(expected);
  req.emit("close");
  expect(logBuffer.activeSSEClients.size).toBe(0);
});

test("a slow observer receives a visible gap not an unbounded private backlog", () => {
  const { req, res, frames } = client(1);
  attachLogStream(req, res);
  for (let n = 0; n < 1100; n++) logBuffer.push({ message: "fixture gap" });
  expect(frames.length).toBe(1);
  res.emit("drain");
  expect(frames.find(x => x.type === "gap")?.skipped).toBe(100);
  expect(frames.filter(x => x.type === "log")).toHaveLength(1000);
  req.emit("close");
});
