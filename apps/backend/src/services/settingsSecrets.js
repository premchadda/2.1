import {
  createHash,
  randomBytes,
  createCipheriv,
  createDecipheriv,
} from "node:crypto";
const prefix = "settings:v1:";
const secretField =
  /(?:password|secret|privatekey|apikey|accesstoken|refreshtoken)$/i;
function encryptionKey() {
  const raw =
    process.env.SETTINGS_ENCRYPTION_KEY || process.env.DB_ENCRYPTION_KEY;
  if (!raw || raw.length < 32) {
    const error = new Error("Settings encryption key is unavailable");
    error.code = "SETTINGS_ENCRYPTION_UNAVAILABLE";
    throw error;
  }
  return createHash("sha256").update(raw).digest();
}
function transform(value, decrypt, path = "") {
  if (Array.isArray(value))
    return value.map((item, i) => transform(item, decrypt, `${path}.${i}`));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([name, item]) => {
      const location = `${path}.${name}`;
      if (
        typeof item === "string" &&
        item &&
        secretField.test(name.replaceAll("_", ""))
      ) {
        if (decrypt && item.startsWith(prefix)) {
          const packed = Buffer.from(item.slice(prefix.length), "base64");
          const cipher = createDecipheriv(
            "aes-256-gcm",
            encryptionKey(),
            packed.subarray(0, 12),
          );
          cipher.setAAD(Buffer.from(location));
          cipher.setAuthTag(packed.subarray(12, 28));
          return [
            name,
            Buffer.concat([
              cipher.update(packed.subarray(28)),
              cipher.final(),
            ]).toString(),
          ];
        }
        if (!decrypt && !item.startsWith(prefix)) {
          const nonce = randomBytes(12);
          const cipher = createCipheriv("aes-256-gcm", encryptionKey(), nonce);
          cipher.setAAD(Buffer.from(location));
          const ciphertext = Buffer.concat([
            cipher.update(item, "utf8"),
            cipher.final(),
          ]);
          return [
            name,
            prefix +
              Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]).toString(
                "base64",
              ),
          ];
        }
      }
      return [name, transform(item, decrypt, location)];
    }),
  );
}
export const encryptSettingsSecrets = (value) => transform(value, false);
export const decryptSettingsSecrets = (value) => transform(value, true);
