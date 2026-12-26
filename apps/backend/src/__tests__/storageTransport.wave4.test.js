import {
  jest,
  describe,
  test,
  expect,
  beforeEach,
  afterEach,
} from "@jest/globals";
const send = jest.fn(),
  configs = [];
class Command {
  constructor(input) {
    this.input = input;
  }
}
class S3Client {
  constructor(config) {
    configs.push(config);
  }
  send(...args) {
    return send(...args);
  }
}
jest.unstable_mockModule("@aws-sdk/client-s3", () => ({
  S3Client,
  PutObjectCommand: Command,
  GetObjectCommand: Command,
  DeleteObjectCommand: Command,
  HeadObjectCommand: Command,
  ListObjectsV2Command: Command,
}));
jest.unstable_mockModule("@aws-sdk/s3-request-presigner", () => ({
  getSignedUrl: jest.fn(async () => "https://fixture.invalid/signed"),
}));
const { storeUploadedAssetFile, deleteStoredAssetFile } =
  await import("../infrastructure/storage/storageProvider.js");
const { readTestContent, saveTestContent, readTestContentByPath } =
  await import("../services/import/testContentStorage.js");
const originalEnv = { ...process.env };
describe("bounded storage calls and key rotation", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Object.assign(process.env, {
      STORAGE_PROVIDER: "s3",
      TEST_CONTENT_PROVIDER: "s3",
      S3_BUCKET: "fixture-bucket",
      AWS_ACCESS_KEY_ID: "fixture-id-" + Date.now(),
      AWS_SECRET_ACCESS_KEY: "fixture-secret",
      AWS_REGION: "auto",
      AWS_SESSION_TOKEN: "fixture-token",
    });
  });
  afterEach(() => {
    for (const key of [
      "STORAGE_PROVIDER",
      "TEST_CONTENT_PROVIDER",
      "S3_BUCKET",
      "AWS_ACCESS_KEY_ID",
      "AWS_SECRET_ACCESS_KEY",
      "AWS_REGION",
      "AWS_SESSION_TOKEN",
    ]) {
      if (originalEnv[key] === undefined) delete process.env[key];
      else process.env[key] = originalEnv[key];
    }
    jest.restoreAllMocks();
  });
  test("asset upload and delete use a bounded SDK handler, a signal, and reuse only matching credentials", async () => {
    const before = configs.length;
    send.mockResolvedValue({});
    const file = {
      buffer: Buffer.from("local fixture"),
      originalname: "fixture.txt",
      mimetype: "text/plain",
    };
    const saved = await storeUploadedAssetFile(file, { requireRemote: true });
    expect(saved.provider).toBe("s3");
    expect(configs[before].requestHandler).toMatchObject({
      connectionTimeout: 5000,
      requestTimeout: 60000,
      throwOnRequestTimeout: true,
      socketTimeout: 60000,
    });
    expect(configs[before].credentials.sessionToken).toBe("fixture-token");
    expect(send.mock.calls[0][1].abortSignal).toBeInstanceOf(AbortSignal);
    await deleteStoredAssetFile({
      metadata: { provider: "s3", storageKey: saved.storageKey },
    });
    expect(send.mock.calls[1][1].abortSignal).toBeInstanceOf(AbortSignal);
    expect(configs.length).toBe(before + 1);
    process.env.AWS_SECRET_ACCESS_KEY = "rotated-fixture-secret";
    await deleteStoredAssetFile({
      metadata: { provider: "s3", storageKey: saved.storageKey },
    });
    expect(configs.length).toBe(before + 2);
    expect(configs[before + 1].credentials.secretAccessKey).toBe(
      "rotated-fixture-secret",
    );
  });
  test("test paper reads time out during streaming body and clean up the stream", async () => {
    const controller = new AbortController();
    jest.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
    const destroy = jest.fn(),
      transformToString = jest.fn(() => new Promise(() => {}));
    send.mockResolvedValue({ Body: { destroy, transformToString } });
    const pending = readTestContent(981);
    const expectation = expect(pending).rejects.toMatchObject({
      name: "TimeoutError",
    });
    // Wait until the actual body starts consuming, then trip deadline.
    for (
      let attempt = 0;
      attempt < 10 && !transformToString.mock.calls.length;
      attempt++
    )
      await new Promise((resolve) => setImmediate(resolve));
    expect(transformToString).toHaveBeenCalledTimes(1);
    controller.abort(new DOMException("Fixture deadline", "TimeoutError"));
    await expectation;
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][1].abortSignal).toBe(controller.signal);
  });
  test("successful S3 content read/write returns unchanged data with abort options", async () => {
    const fixture = { testId: 981, sections: [] };
    send
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({
        Body: { transformToString: async () => JSON.stringify(fixture) },
      });
    const path = await saveTestContent(981, fixture);
    expect(path).toBe("tests/981.json");
    expect(await readTestContentByPath(path, 981)).toEqual(fixture);
    expect(
      send.mock.calls.every(
        (args) => args[1].abortSignal instanceof AbortSignal,
      ),
    ).toBe(true);
  });
});
