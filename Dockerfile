# Standalone container image for @cmoniq/cmoniq-rizzstructions.
# Build context: this package directory (or the mirrored cmoniq/cmoniq-rizzstructions repository).
# Only compiled dist/src and production dependencies cross into the runtime stage under /app.
FROM node:22-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS builder

WORKDIR /app
COPY package.json tsconfig.json ./
COPY src ./src

RUN npm install --ignore-scripts --no-audit --no-fund \
 && npx --no-install tsc \
 && npm prune --omit=dev

FROM node:22-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS runtime

ENV NODE_ENV=production
WORKDIR /app

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist/src ./dist/src
COPY design-system ./design-system
COPY assets ./assets

ARG VERSION=0.0.0
ARG REVISION=unknown
ARG SOURCE_URL=https://github.com/cmoniq/cmoniq-rizzstructions

LABEL org.opencontainers.image.title="rizzstructions" \
      org.opencontainers.image.description="Conditional, event-driven instruction injection engine" \
      org.opencontainers.image.source="${SOURCE_URL}" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${REVISION}" \
      org.opencontainers.image.licenses="Apache-2.0"

USER node

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.RIZZSTRUCTIONS_PORT||'4174')+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["node", "dist/src/cli.js"]
