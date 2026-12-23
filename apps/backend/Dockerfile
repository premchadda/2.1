FROM node:22-alpine3.25@sha256:4e5e4d771c83a7427bf92fa7706b43a3bb0e0374ff2583319a4af2e46e05e694 AS builder
WORKDIR /repo

RUN npm install -g pnpm@11.25.0

# Copy monorepo lockfile and workspace manifests for frozen-lockfile production install
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY patches/ ./patches/
COPY apps/backend/package.json ./apps/backend/package.json
# Deploy derives and installs a frozen lock for this package alone. A workspace
# hoisted install copies unrelated UI toolchains into the backend runtime.
RUN pnpm --filter=trstprep-backend deploy --prod --ignore-scripts \
    --config.inject-workspace-packages=true /backend-runtime

# Ship the Node executable, not npm, Yarn, or the builder tooling.
FROM alpine:3.25@sha256:69447917796609cfd4bc55d0e4989e311549510ca3c5ee4eb768e25dce5f78bc
RUN apk upgrade --no-cache && apk add --no-cache ca-certificates libstdc++
COPY --from=builder /usr/local/bin/node /usr/local/bin/node
WORKDIR /app

# Create unprivileged application user
RUN addgroup -g 1001 appuser && \
    adduser -D -u 1001 -G appuser appuser

# Copy production node_modules from builder
COPY --from=builder --chown=appuser:appuser /backend-runtime/node_modules ./node_modules

# Copy package metadata
COPY --chown=appuser:appuser apps/backend/package.json ./package.json

# Copy essential application runtime directories
COPY --chown=appuser:appuser apps/backend/config/ ./config/
COPY --chown=appuser:appuser apps/backend/src/ ./src/
COPY --chown=appuser:appuser apps/backend/scripts/ ./scripts/

# Create runtime directories with correct unprivileged ownership
RUN mkdir -p uploads storage/tests .email-spool && \
    chown -R appuser:appuser uploads storage .email-spool

EXPOSE 5001
USER appuser

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -qO- http://localhost:5001/api/health || exit 1

CMD ["node", "src/app-port5001.js"]
