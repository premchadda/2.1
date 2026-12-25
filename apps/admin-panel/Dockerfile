FROM node:22-alpine AS builder
WORKDIR /app

ARG VITE_API_URL
ARG VITE_MAIN_SITE_URL
ARG VITE_SOCKET_URL
ARG VITE_FRONTEND_URL
ENV VITE_API_URL=${VITE_API_URL}
ENV VITE_MAIN_SITE_URL=${VITE_MAIN_SITE_URL}
ENV VITE_SOCKET_URL=${VITE_SOCKET_URL}
ENV VITE_FRONTEND_URL=${VITE_FRONTEND_URL}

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
RUN apk upgrade --no-cache
COPY --from=builder /app/apps/admin-panel/dist /usr/share/nginx/html
COPY apps/admin-panel/nginx.conf /etc/nginx/conf.d/default.conf
RUN chown -R nginx:nginx /usr/share/nginx/html && \
    chown -R nginx:nginx /var/cache/nginx && \
    chown -R nginx:nginx /var/log/nginx && \
    touch /var/run/nginx.pid && \
    chown -R nginx:nginx /var/run/nginx.pid

USER nginx

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q --spider http://localhost/ || exit 1

CMD ["nginx", "-g", "daemon off;"]
