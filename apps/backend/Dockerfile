FROM node:22-alpine3.25@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS builder
WORKDIR /repo

RUN npm install -g pnpm@11.29.1

# Copy monorepo lockfile and workspace manifests for frozen-lockfile production install
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY patches/ ./patches/
COPY apps/backend/package.json ./apps/backend/package.json
# Deploy derives and installs a frozen lock for this package alone. A workspace
# hoisted install copies unrelated UI toolchains into the backend runtime.
RUN pnpm --filter=trstprep-backend deploy --prod --ignore-scripts \
    --config.inject-workspace-packages=true /backend-runtime

# Ship the Node executable, not npm, Yarn, or the builder tooling.
FROM alpine:3.25@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e
# Explicit patched package floors; no broad rolling upgrade of the pinned base.
RUN apk add --no-cache ca-certificates libstdc++ 'busybox>=1.38.0-r12' \
    'busybox-binsh>=1.38.0-r12' 'ssl_client>=1.38.0-r12'
COPY --from=builder /usr/local/bin/node /usr/local/bin/node
WORKDIR /app

# Create unprivileged application user
RUN addgroup -g 1001 appuser && \
    adduser -D -u 1001 -G appuser appuser

# Copy production node_modules from builder
COPY --from=builder /backend-runtime/node_modules ./node_modules

# Copy package metadata
COPY apps/backend/package.json ./package.json

# Copy essential application runtime directories
COPY apps/backend/config/ ./config/
COPY apps/backend/src/ ./src/
COPY apps/backend/scripts/ ./scripts/

# Create runtime directories with correct unprivileged ownership
RUN mkdir -p uploads storage/tests .email-spool && \
    chown -R appuser:appuser uploads storage .email-spool

ENV NODE_ENV=production
ENV PORT=5001
# Compose mounts /tmp as writable while the application root stays read-only.
ENV TRSTPREP_READY_FILE=/tmp/.backend-ready
EXPOSE 5001
USER appuser

# Validate native modules against the actual target musl runtime during build.
RUN node -e "require('bcrypt'); require('sharp')"

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||5001)+'/api/health',{headers:{'X-Forwarded-Proto':'https'},redirect:'manual'}).then(r=>process.exit(r.status===200?0:1)).catch(()=>process.exit(1))"]

CMD ["node", "src/app-port5001.js"]
