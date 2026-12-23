FROM node:22-alpine AS builder
WORKDIR /app

# All VITE_* vars consumed at build time (env-validation.js / import.meta.env reads)
ARG VITE_API_URL
ARG VITE_SOCKET_URL
ARG VITE_ADMIN_URL
ARG VITE_GOOGLE_CLIENT_ID
ARG VITE_SUPPORT_EMAIL
ARG VITE_SITE_URL
ENV VITE_API_URL=${VITE_API_URL}
ENV VITE_SOCKET_URL=${VITE_SOCKET_URL}
ENV VITE_ADMIN_URL=${VITE_ADMIN_URL}
ENV VITE_GOOGLE_CLIENT_ID=${VITE_GOOGLE_CLIENT_ID}
ENV VITE_SUPPORT_EMAIL=${VITE_SUPPORT_EMAIL}
ENV VITE_SITE_URL=${VITE_SITE_URL}

RUN npm install -g pnpm@11.25.0

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches/ ./patches/
COPY apps/frontend/package.json apps/frontend/package.json
COPY apps/admin-panel/package.json apps/admin-panel/package.json
COPY apps/backend/package.json apps/backend/package.json
COPY packages/shared-config/package.json packages/shared-config/package.json
COPY packages/shared-hooks/package.json packages/shared-hooks/package.json
RUN CI=true pnpm --filter trstprep-frontend... install --frozen-lockfile

COPY apps/frontend apps/frontend
COPY packages/shared-config packages/shared-config
COPY packages/shared-hooks packages/shared-hooks
RUN pnpm --filter trstprep-frontend run build

# Pin nginx to a specific minor + digest for reproducible builds
FROM nginx:1.30.8-alpine-slim@sha256:e9eaa7298465eab06d618c51556fdcf3fb5061f9ff40bd28ee898fbd7ee7f900
RUN apk upgrade --no-cache

# nginx.conf is a full nginx.conf (with http{} wrapper), mount as /etc/nginx/nginx.conf
COPY apps/frontend/nginx.conf /etc/nginx/nginx.conf
COPY --from=builder /app/apps/frontend/dist /usr/share/nginx/html

RUN chown -R nginx:nginx /usr/share/nginx/html && \
    chown -R nginx:nginx /var/cache/nginx && \
    chown -R nginx:nginx /var/log/nginx && \
    touch /var/run/nginx.pid && \
    chown -R nginx:nginx /var/run/nginx.pid

USER nginx

EXPOSE 80

# Healthcheck so orchestrators (ECS/K8s) get a probe signal
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q --spider http://localhost/ || exit 1

CMD ["nginx", "-g", "daemon off;"]
