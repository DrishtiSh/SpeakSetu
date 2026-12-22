# Builds the React app, then serves it -- and proxies /api and /socket.io to
# the API -- with Caddy, which also gets the HTTPS certificate automatically.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# The app and the API share one address in production (Caddy routes /api
# and /socket.io), so the browser calls the same origin it loaded from.
ARG VITE_API_BASE
ENV VITE_API_BASE=${VITE_API_BASE}
RUN npx vite build

FROM caddy:2
# deploy/Caddyfile is mounted in by deploy/docker-compose.yml.
COPY --from=build /app/dist /srv
