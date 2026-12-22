# SpeakSetu API (Express + Socket.IO). Built by deploy/docker-compose.yml.
FROM node:22-bookworm-slim AS deps
WORKDIR /app
# Build tools only in this stage, in case bcrypt has no prebuilt binary for
# the server's CPU; the final image doesn't carry them.
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PORT=4000
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
USER node
EXPOSE 4000
CMD ["node", "src/index.js"]
