'use strict';

require('reflect-metadata');
const { NestFactory } = require('@nestjs/core');
const { Logger } = require('@nestjs/common');
const { AppModule } = require('./apps/api/dist/app.module');
const { configureNestApp } = require('./apps/api/dist/create-app');

/**
 * Root entrypoint for Vercel's native NestJS preset (it detects the entrypoint by
 * looking for a file that imports `@nestjs/core`). Built artifacts in `apps/api/dist/*`
 * are produced by `npm run build` before Vercel starts this file.
 */
async function bootstrap() {
  const logger = new Logger('Bootstrap');
  const app = configureNestApp(await NestFactory.create(AppModule, { bufferLogs: false }));
  const port = Number(process.env.PORT || process.env.API_PORT || 4000);
  const server = await app.listen(port, '0.0.0.0');
  server.keepAliveTimeout = 70_000;
  server.headersTimeout = 75_000;
  logger.log(`ApplyJobs API listening on http://localhost:${port}/api/v1 (Swagger: /api/docs)`);
}

bootstrap();
