FROM node:22-alpine AS builder
WORKDIR /app

ARG NEXT_PUBLIC_API_URL=http://localhost:4000/api/v1
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL

COPY package.json tsconfig.base.json ./
COPY packages/shared-types/package.json packages/shared-types/
COPY packages/config/package.json packages/config/
COPY packages/validation/package.json packages/validation/
COPY apps/admin/package.json apps/admin/

RUN npm install --workspace=@applypilot/shared-types --workspace=@applypilot/config --workspace=@applypilot/validation --workspace=@applypilot/admin

COPY packages/shared-types ./packages/shared-types
COPY packages/config ./packages/config
COPY packages/validation ./packages/validation
COPY apps/admin ./apps/admin

RUN npm run build --workspace=@applypilot/shared-types && \
    npm run build --workspace=@applypilot/config && \
    npm run build --workspace=@applypilot/validation && \
    npm run build --workspace=@applypilot/admin

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3001

COPY --from=builder /app/apps/admin/.next/standalone ./
COPY --from=builder /app/apps/admin/.next/static ./apps/admin/.next/static

EXPOSE 3001
USER node
CMD ["node", "apps/admin/server.js"]
