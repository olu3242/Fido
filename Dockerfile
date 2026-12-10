# B14: one image, two processes (web and worker) chosen by start command. Node 22 runs the TypeScript
# sources directly (type stripping), so there is no build step. Internal assets (masters, the visual
# archive, docs, tests) are excluded by .dockerignore and never enter the image.
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends postgresql-client ca-certificates tini \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /srv/fido
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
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
