FROM node:22-alpine AS builder
WORKDIR /app
RUN apk add --no-cache openssl

COPY package.json tsconfig.base.json ./
COPY packages/shared-types/package.json packages/shared-types/
COPY packages/config/package.json packages/config/
COPY packages/validation/package.json packages/validation/
COPY packages/ats-adapters/package.json packages/ats-adapters/
COPY apps/api/package.json apps/api/

RUN npm install --workspace=@applypilot/shared-types --workspace=@applypilot/config --workspace=@applypilot/validation --workspace=@applypilot/ats-adapters --workspace=@applypilot/api

COPY packages ./packages
COPY apps/api ./apps/api

RUN npm run build:packages
RUN npx --workspace=@applypilot/api prisma generate
RUN npm run build --workspace=@applypilot/api

FROM node:22-alpine AS runner
WORKDIR /app
RUN apk add --no-cache openssl su-exec
ENV NODE_ENV=production

COPY --from=builder /app/package.json /app/tsconfig.base.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages ./packages
COPY --from=builder /app/apps/api/package.json /app/apps/api/tsconfig.json ./apps/api/
COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY --from=builder /app/apps/api/prisma ./apps/api/prisma

RUN mkdir -p /app/uploads && chown -R node:node /app/uploads
COPY apps/api/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN sed -i 's/$//' /usr/local/bin/docker-entrypoint.sh && chmod +x /usr/local/bin/docker-entrypoint.sh
ENTRYPOINT ["docker-entrypoint.sh"]

EXPOSE 4000
# Migrations must use a DIRECT Postgres URL (not PgBouncer); replicas race safely via Prisma advisory lock.
CMD ["sh", "-c", "DATABASE_URL=\"${MIGRATE_DATABASE_URL:-$DATABASE_URL}\" npx --workspace=@applypilot/api prisma migrate deploy && node apps/api/dist/main.js"]
