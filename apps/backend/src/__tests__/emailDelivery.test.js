import { afterAll, beforeAll, describe, expect, it, jest } from "@jest/globals";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const sendMail = jest.fn().mockResolvedValue({ messageId: "mock-smtp-id" });
const createTransport = jest.fn(() => ({ sendMail }));
jest.unstable_mockModule("nodemailer", () => ({
  default: { createTransport },
}));

const { createSmtpDelivery } =
  await import("../infrastructure/email/smtpDelivery.js");

const settings = () => ({
  SMTP_HOST: "localhost",
  SMTP_PORT: "465",
  SMTP_USER: "smtp-user",
  SMTP_PASS: "legacy-password",
  SMTP_PASSWORD: "worker-password",
});

describe("shared SMTP delivery", () => {
  it("preserves legacy auth pooling and password precedence", () => {
    const build = jest.fn(() => ({ sendMail }));
    const delivery = createSmtpDelivery({
      pooled: true,
      env: settings(),
      createTransport: build,
    });
    expect(delivery.getTransporter()).toBe(delivery.getTransporter());
    expect(build).toHaveBeenCalledTimes(1);
    expect(build).toHaveBeenCalledWith(
      expect.objectContaining({
        host: "localhost",
        port: 465,
        secure: true,
        pool: true,
        auth: { user: "smtp-user", pass: "legacy-password" },
      }),
    );
    delivery.reset();
    delivery.getTransporter();
    expect(build).toHaveBeenCalledTimes(2);
  });

  it("rebuilds on an effective configuration change and supports the alternate password alias", () => {
    const build = jest.fn(() => ({ sendMail }));
    const env = settings();
    const delivery = createSmtpDelivery({ env, createTransport: build });
    delivery.getTransporter();
    expect(build).toHaveBeenLastCalledWith({
      host: "localhost",
      port: 465,
      secure: true,
      auth: { user: "smtp-user", pass: "worker-password" },
    });

    delete env.SMTP_PASSWORD;
    env.SMTP_PORT = "587";
    env.SMTP_SECURE = "false";
    delivery.getTransporter();
    expect(build).toHaveBeenCalledTimes(2);
    expect(build).toHaveBeenLastCalledWith({
      host: "localhost",
      port: 587,
      secure: false,
      auth: { user: "smtp-user", pass: "legacy-password" },
    });
  });

  it("does not attempt SMTP with incomplete settings", () => {
    const build = jest.fn();
    expect(
      createSmtpDelivery({ env: {}, createTransport: build }).getTransporter(),
    ).toBeNull();
    expect(() =>
      createSmtpDelivery({
        env: { NODE_ENV: "production" },
        createTransport: build,
      }).getTransporter(),
    ).toThrow(/SMTP credentials not configured/);
    expect(build).not.toHaveBeenCalled();
  });
});

describe("backward-compatible email entry points", () => {
  const ORIGINAL = {};
  let spool;
  let authEmail;
  let transactionalEmail;

  beforeAll(async () => {
    spool = mkdtempSync(join(tmpdir(), "mock-email-spool-"));
    const env = {
      ...settings(),
      SMTP_FROM: "Legacy <legacy@example.test>",
      FROM_EMAIL: "worker@example.test",
      FROM_NAME: "Worker",
      EMAIL_PROVIDER: "smtp",
      EMAIL_SPOOL_DIR: spool,
    };
    for (const key in env) {
      ORIGINAL[key] = process.env[key];
      process.env[key] = env[key];
    }
    authEmail = await import("../infrastructure/email/emailService.js");
    transactionalEmail = (await import("../services/EmailService.js")).default;
  });

  afterAll(() => {
    for (const [key, value] of Object.entries(ORIGINAL)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (spool) rmSync(spool, { recursive: true, force: true });
  });

  it("keeps each sender address, queue contract, and direct send return shape", async () => {
    const recipient = "recipient@example.test";
    const payload = "<p>Mock fixture</p>";
    expect(await authEmail.sendDirect(recipient, "Verify", payload)).toEqual({
      messageId: "mock-smtp-id",
    });
    expect(sendMail).toHaveBeenLastCalledWith({
      from: "Legacy <legacy@example.test>",
      to: recipient,
      subject: "Verify",
      html: payload,
    });

    expect(
      await transactionalEmail.sendDirect(recipient, "Receipt", payload),
    ).toEqual({ success: true, messageId: "mock-smtp-id" });
    expect(sendMail).toHaveBeenLastCalledWith({
      from: "Worker <worker@example.test>",
      to: recipient,
      subject: "Receipt",
      html: payload,
    });
    expect(authEmail.queueEmail).toEqual(expect.any(Function));
    expect(transactionalEmail.queueEmail).toEqual(expect.any(Function));
  });
});
