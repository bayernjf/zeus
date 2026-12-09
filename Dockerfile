# ---- builder: install full deps and compile TypeScript ----
FROM node:22-slim AS builder
WORKDIR /app
# registry.npmjs.org drops TLS connections at random from this network; the
# mirror serves the same packages.
ENV npm_config_registry=https://registry.npmmirror.com
# @bayjf/model-kit comes from the registry, so there is no sibling checkout to
# fetch. The apt/git clone that used to live here was removed with the switch to
# the published package.
COPY package.json package-lock.json ./
# The mirror's CDN answers 404 for this private scope (its metadata advertises
# the version but the tarball is never cached), and npm ci follows the lock's
# resolved URL through the mirror anyway. Prime the cache from npmjs first so
# npm ci hits content-addressable storage instead of the network for this one.
RUN npm cache add @bayjf/model-kit@0.5.0 --registry=https://registry.npmjs.org \
 && npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY packages ./packages
COPY src ./src
RUN npm run build

# ---- runner: production dependencies only, non-root ----
# node:22-slim (Debian): no extra OS packages needed.
# The server never spawns child processes, so node running as PID 1 receives
# SIGTERM directly and its graceful-shutdown handler (runtime state save) runs;
# add `docker run --init` (or init: true in compose) only if that changes.
#
# Required on first run: a roster signing key, or the runtime refuses to start
# (by design - an unsigned runtime would publish a roster nothing can pin).
# Provide either ZEUS_RSK_KEY (inline PEM) or ZEUS_RSK_KEY_FILE (path to a
# mounted PEM), plus ZEUS_RSK_KEY_ID to label it. Generate one with the
# zero-dependency script baked into this image:
#   docker run --rm -v "$PWD/data:/data" <image> \
#     node scripts/gen-rsk-key.mjs /data/rsk.key
# then start with -e ZEUS_RSK_KEY_FILE=/data/rsk.key. See docs/deployment.md.
FROM node:22-slim AS runner
ENV npm_config_registry=https://registry.npmmirror.com
ENV NODE_ENV=production \
    ZEUS_HOST=0.0.0.0 \
    ZEUS_PORT=8787 \
    ZEUS_STATE_FILE=/data/runtime-state.json
RUN mkdir /data && chown node:node /data
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm cache add @bayjf/model-kit@0.5.0 --registry=https://registry.npmjs.org \
 && npm ci --omit=dev && npm cache clean --force
COPY --from=builder --chown=node:node /app/dist ./dist
COPY --chown=node:node scripts/gen-rsk-key.mjs ./scripts/gen-rsk-key.mjs
# The apollo arm's opencode adapter spawns this driver by absolute path, so it
# has to travel with the image the same way dist does.
COPY --chown=node:node scripts/opencode2-driver.mjs ./scripts/opencode2-driver.mjs
RUN chmod 644 scripts/gen-rsk-key.mjs
USER node
VOLUME ["/data"]
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.ZEUS_PORT||8787)+'/healthz').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "dist/http/serve.js"]
