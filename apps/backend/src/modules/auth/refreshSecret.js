/**
 * Refresh-token signing secret.
 *
 * Security (issue #85): the refresh secret must NEVER be derived from
 * JWT_SECRET. A derived value means anyone who learns the access-token secret
 * can forge refresh tokens offline, and the two secrets cannot be rotated
 * independently.
 *
 * Resolution order is intentionally trivial: only JWT_REFRESH_SECRET is
 * accepted. When it is missing we fail fast instead of falling back.
 */
export const getRefreshSecret = () => {
  const secret = process.env.JWT_REFRESH_SECRET;
  if (!secret) {
    throw new Error(
      "JWT_REFRESH_SECRET must be set. Deriving it from JWT_SECRET is not allowed for security reasons.",
    );
  }
  return secret;
};

export default getRefreshSecret;
