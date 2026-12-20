'use strict';

require('reflect-metadata');
const { Logger } = require('@nestjs/common');
const { createNestApp } = require('./apps/api/dist/create-app');

/**
 * Root entrypoint for Vercel's native NestJS preset when the API project's
 * Root Directory is left at the monorepo root (`/`).
 * Built artifact `apps/api/dist/*` is produced by `npm run build` before Vercel starts this file.
 */
async function bootstrap() {
  const logger = new Logger('Bootstrap');
  const app = await createNestApp();
  const port = Number(process.env.PORT || process.env.API_PORT || 4000);
  const server = await app.listen(port, '0.0.0.0');
  server.keepAliveTimeout = 70_000;
  server.headersTimeout = 75_000;
  logger.log(`ApplyJobs API listening on http://localhost:${port}/api/v1 (Swagger: /api/docs)`);
}

bootstrap();
