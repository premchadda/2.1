import nodemailer from "nodemailer";

const POOLED_TRANSPORT = {
  connectionTimeout: 10000,
  greetingTimeout: 5000,
  socketTimeout: 15000,
  pool: true,
  maxConnections: 5,
  maxMessages: 100,
};

/**
 * Shared SMTP initialization. Keep the auth spool pooled and give the
 * transactional worker its existing single-send configuration. Preserve
 * each entry point's password precedence while supporting both env aliases.
 */
export function createSmtpDelivery({
  pooled = false,
  env = process.env,
  createTransport = nodemailer.createTransport.bind(nodemailer),
} = {}) {
  let transporter;
  let configuration;

  return {
    getTransporter() {
      const host = env.SMTP_HOST;
      const user = env.SMTP_USER;
      const pass = pooled
        ? env.SMTP_PASS || env.SMTP_PASSWORD
        : env.SMTP_PASSWORD || env.SMTP_PASS;

      if (!host || !user || !pass) {
        if (env.NODE_ENV === "production") {
          throw new Error(
            "SMTP credentials not configured. Set SMTP_HOST, SMTP_USER, and SMTP_PASS or SMTP_PASSWORD.",
          );
        }
        return null;
      }

      const explicitSecure = env.SMTP_SECURE;
      const inputPort = Number.parseInt(env.SMTP_PORT, 10);
      const secure = pooled
        ? inputPort === 465
        : explicitSecure
          ? explicitSecure === "true"
          : inputPort === 465;
      const port = inputPort || (secure ? 465 : 587);
      const nextConfiguration = [host, port, secure, user, pass];
      if (
        !transporter ||
        !nextConfiguration.every((value, i) => value === configuration[i])
      ) {
        transporter = createTransport({
          host,
          port,
          secure,
          auth: { user, pass },
          ...(pooled ? POOLED_TRANSPORT : {}),
        });
        configuration = nextConfiguration;
      }
      return transporter;
    },

    reset() {
      transporter = undefined;
      configuration = undefined;
    },
  };
}

export const getFrontendEmailUrl = () => {
  const protocol = process.env.ENFORCE_HTTPS === "true" ? "https" : "http";
  return process.env.FRONTEND_URL || `${protocol}://localhost:3000`;
};
