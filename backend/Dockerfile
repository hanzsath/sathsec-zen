FROM node:24-alpine AS build
WORKDIR /workspace
COPY package.json package-lock.json ./
COPY prisma.config.ts ./
COPY backend/package.json backend/package.json
COPY frontend/package.json frontend/package.json
RUN npm ci
COPY backend backend
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build npx prisma generate && npm run build -w backend

FROM node:24-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --workspaces=false
COPY --from=build --chown=node:node /workspace/node_modules/.prisma ./node_modules/.prisma
COPY --from=build --chown=node:node /workspace/backend/dist ./dist
COPY --chown=node:node backend/healthcheck.mjs /usr/local/bin/zen-healthcheck.mjs
COPY --chown=node:node infra/container-entrypoint.sh /usr/local/bin/zen-entrypoint
RUN chmod 0555 /usr/local/bin/zen-entrypoint && npm prune --omit=dev
USER node
EXPOSE 4000
ENTRYPOINT ["/usr/local/bin/zen-entrypoint"]
CMD ["node", "dist/server.js"]

FROM build AS migrator
ENV NODE_ENV=production
WORKDIR /workspace
COPY --chown=node:node infra/container-entrypoint.sh /usr/local/bin/zen-entrypoint
RUN chmod 0555 /usr/local/bin/zen-entrypoint
USER node
ENTRYPOINT ["/usr/local/bin/zen-entrypoint"]
