import { createHash } from "node:crypto";
import { crc32, inflateRaw } from "node:zlib";
import { promisify } from "node:util";

const inflate = promisify(inflateRaw);
const LIMIT = 50 * 1024 * 1024;

function check(condition) {
  if (!condition) throw new Error("Invalid or unsupported TRST v1 package");
}

// TRST 1.0 uses single-disk ZIP32, known local sizes and no data descriptors.
// Never extract paths. Limit both declared and actual output before parsing.
export async function readTrstPackage(buffer) {
  const files = new Map();
  const end = buffer.length - 22;
  check(end >= 0 && buffer.length <= LIMIT);
  const u16 = (at) => buffer.readUInt16LE(at);
  const u32 = (at) => buffer.readUInt32LE(at);
  check(u32(end) === 0x06054b50 && u32(end + 4) === 0 && !u16(end + 20));
  const count = u16(end + 10);
  check(count >= 2 && count <= 64 && count === u16(end + 8));
  const directory = u32(end + 16);
  check(directory + u32(end + 12) === end);
  let pos = directory;
  let remaining = LIMIT;
  let offset = 0;
  for (let i = 0; i < count; i++) {
    check(pos + 46 <= end && u32(pos) === 0x02014b50);
    const method = u16(pos + 10);
    const packed = u32(pos + 20);
    const size = u32(pos + 24);
    const length = u16(pos + 28);
    const flags = u16(pos + 8);
    check(!(flags & ~0x800) && (method === 0 || method === 8));
    check(size > 0 && size <= remaining && !u16(pos + 34));
    check(u32(pos + 42) === offset && offset + 30 <= directory);
    check(u32(offset) === 0x04034b50 && u16(offset + 6) === flags);
    check(u16(offset + 8) === method && u16(offset + 26) === length);
    check(u32(offset + 18) === packed && u32(offset + 22) === size);
    const name = buffer.subarray(pos + 46, pos + 46 + length);
    check(name.equals(buffer.subarray(offset + 30, offset + 30 + length)));
    const key = name.toString("utf8");
    check(/^(?:[\w-]+\/)*[\w.-]+\.(json|csv)$/i.test(key) && !files.has(key));
    const start = offset + 30 + length + u16(offset + 28);
    check(start + packed <= directory);
    const raw = buffer.subarray(start, start + packed);
    const bytes = method === 8 ? await inflate(raw, { maxOutputLength: size }) : raw;
    check(bytes.length === size && crc32(bytes) === u32(pos + 16));
    check(u32(offset + 14) === u32(pos + 16));
    files.set(key, bytes);
    remaining -= size;
    offset = start + packed;
    pos += 46 + length + u16(pos + 30) + u16(pos + 32);
  }
  check(pos === end && offset === directory && files.has("manifest.json"));
  const decode = (bytes) => JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(bytes));
  const manifest = decode(files.get("manifest.json"));
  files.delete("manifest.json");
  check(manifest?.format === "TRST" && manifest.version === "1.0");
  check(manifest.container === "zip" && files.has(manifest.entrypoint));
  check(manifest.entrypoint.endsWith(".json") && manifest.sha256);
  check(Object.keys(manifest.sha256).length === files.size);
  for (const [key, bytes] of files) {
    check(createHash("sha256").update(bytes).digest("hex") === manifest.sha256[key]);
  }
  const bytes = files.get(manifest.entrypoint);
  const json = decode(bytes);
  const tests = Array.isArray(json) ? json : (json?.tests ?? [json]);
  check(Array.isArray(tests) && tests.length > 0 && tests.length === manifest.tests);
  let questions = 0;
  for (const test of tests) {
    check(Array.isArray(test?.sections) && test.sections.length);
    for (const section of test.sections) {
      check(Array.isArray(section?.questions));
      questions += section.questions.length;
    }
  }
  check(questions === manifest.questions);
  return { json, bytes };
}
