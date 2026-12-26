FROM node:22-alpine3.25@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS builder
WORKDIR /app

ARG VITE_API_URL
ARG VITE_MAIN_SITE_URL
ARG VITE_SOCKET_URL
ARG VITE_FRONTEND_URL
ARG VITE_BACKEND_URL
ARG VITE_ADMIN_SITE_URL
ARG VITE_STUDENT_PORTAL_URL
ARG VITE_SENTRY_DSN
ARG VITE_APP_VERSION
ARG VITE_ADMIN_BASE
ENV VITE_API_URL=${VITE_API_URL}
ENV VITE_MAIN_SITE_URL=${VITE_MAIN_SITE_URL}
ENV VITE_SOCKET_URL=${VITE_SOCKET_URL}
ENV VITE_FRONTEND_URL=${VITE_FRONTEND_URL}
ENV VITE_BACKEND_URL=${VITE_BACKEND_URL}
ENV VITE_ADMIN_SITE_URL=${VITE_ADMIN_SITE_URL}
ENV VITE_STUDENT_PORTAL_URL=${VITE_STUDENT_PORTAL_URL}
ENV VITE_SENTRY_DSN=${VITE_SENTRY_DSN}
ENV VITE_APP_VERSION=${VITE_APP_VERSION}
ENV VITE_ADMIN_BASE=${VITE_ADMIN_BASE}

RUN npm install -g pnpm@11.29.1

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches/ ./patches/
COPY apps/frontend/package.json apps/frontend/package.json
COPY apps/admin-panel/package.json apps/admin-panel/package.json
COPY apps/backend/package.json apps/backend/package.json
COPY packages/shared-config/package.json packages/shared-config/package.json
COPY packages/shared-hooks/package.json packages/shared-hooks/package.json
RUN CI=true pnpm --filter trstprep-admin... install --frozen-lockfile

COPY apps/admin-panel apps/admin-panel
COPY packages/shared-config packages/shared-config
COPY packages/shared-hooks packages/shared-hooks
RUN pnpm --filter trstprep-admin run build

# FIX 2.17: Run as non-root user in production
FROM nginx:1.30.8-alpine-slim@sha256:e9eaa7298465eab06d618c51556fdcf3fb5061f9ff40bd28ee898fbd7ee7f900

# Keep the pinned base, but require patched runtime package floors from
# Alpine 3.24. Fail closed if a mirror cannot supply the security fixes.
RUN apk add --no-cache 'busybox>=1.37.0-r35' 'busybox-binsh>=1.37.0-r35' \
    'ssl_client>=1.37.0-r35' 'libcrypto3>=3.5.10-r0' 'libssl3>=3.5.10-r0'
COPY --from=builder /app/apps/admin-panel/dist /usr/share/nginx/html
COPY apps/admin-panel/nginx.conf /etc/nginx/nginx.conf
# Static files/config remain root-owned and read-only. The only mutable nginx
# paths are explicitly under /tmp (tmpfs in Compose).
USER nginx
EXPOSE 8080

# Skip the base entrypoint scripts; they try to modify /etc/nginx at startup.
ENTRYPOINT []
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD ["wget", "-q", "-O", "/dev/null", "http://127.0.0.1:8080/index.html"]

CMD ["nginx", "-g", "daemon off;"]
