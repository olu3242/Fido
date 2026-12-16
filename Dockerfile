# B14: one image, two processes (web and worker) chosen by start command. Node 22 runs the TypeScript
# sources directly (type stripping), so there is no build step. Internal assets (masters, the visual
# archive, docs, tests) are excluded by .dockerignore and never enter the image.
FROM mcr.microsoft.com/devcontainers/javascript-node:22-bookworm
RUN apt-get update && apt-get upgrade -y && apt-get install -y --no-install-recommends postgresql-client ca-certificates tini \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /srv/fido
ENV NODE_ENV=production
COPY package.json package-lock.json ./
# Package managers and global development tools are only needed during installation.
# The base uses NVM and a separate npm global prefix; resolve both instead of assuming /usr/local.
RUN npm ci --omit=dev && npm cache clean --force \
 && global_root="$(npm root -g)" && global_prefix="$(npm prefix -g)" \
 && node_prefix="$(dirname "$(dirname "$(readlink -f "$(command -v node)")")")" \
 && rm -rf "$global_root" "$node_prefix/lib/node_modules" /usr/local/lib/node_modules \
 && for prefix in "$global_prefix" "$node_prefix" /usr/local; do \
      for tool in npm npx corepack pnpm pnpx yarn yarnpkg eslint; do rm -f "$prefix/bin/$tool"; done; \
    done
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
