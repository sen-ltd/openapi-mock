# syntax=docker/dockerfile:1.6

# --- builder: install all deps, compile TS, keep tests around --------------
FROM node:20-alpine AS builder

WORKDIR /build

COPY package.json package-lock.json* ./
RUN npm install --no-audit --no-fund

COPY tsconfig.json vitest.config.ts ./
COPY src ./src
COPY tests ./tests

RUN npm run build

# --- runtime: production deps only + compiled JS ---------------------------
FROM node:20-alpine AS runtime

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm install --omit=dev --no-audit --no-fund \
    && npm cache clean --force \
    && rm -rf /root/.npm

COPY --from=builder /build/dist ./dist
COPY LICENSE ./

# non-root
RUN addgroup -S app && adduser -S app -G app \
    && chown -R app:app /app
USER app

ENV NODE_ENV=production

EXPOSE 3000

ENTRYPOINT ["node", "dist/main.js"]
