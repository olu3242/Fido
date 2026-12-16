# B14: one image, two processes (web and worker) chosen by start command. Node 22 runs the TypeScript
# sources directly (type stripping), so there is no build step. Internal assets (masters, the visual
# archive, docs, tests) are excluded by .dockerignore and never enter the image.
FROM mcr.microsoft.com/devcontainers/javascript-node:22-bookworm
RUN apt-get update && apt-get upgrade -y && apt-get install -y --no-install-recommends postgresql-client ca-certificates tini \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /srv/fido
ENV NODE_ENV=production
COPY package.json package-lock.json ./
# The npm CLI (and its bundled tar, pacote, sigstore, cross-spawn) is only needed to install; remove it so the
# runtime image carries no package manager and none of its dependency CVEs.
RUN npm ci --omit=dev && npm cache clean --force \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
COPY src ./src
COPY db ./db
COPY app ./app
COPY landing ./landing
COPY fixtures ./fixtures
COPY scripts/backup.sh scripts/restore.sh scripts/verify.ts ./scripts/
RUN mkdir -p /data/storage && chown -R node:node /data /srv/fido
USER node
ENV FIDO_STORAGE_DIR=/data/storage PORT=3000
EXPOSE 3000
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "src/main.ts"]
