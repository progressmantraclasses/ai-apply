import { Logger } from '@nestjs/common';
import { createNestApp } from './create-app';

async function bootstrap() {
  const logger = new Logger('Bootstrap');
  const app = await createNestApp();
  const port = Number(process.env.PORT || process.env.API_PORT || 4000);
  const server = await app.listen(port, '0.0.0.0');
  // Must exceed the load balancer idle timeout (nginx 65s / ALB 60s) to avoid sporadic 502s.
  server.keepAliveTimeout = 70_000;
  server.headersTimeout = 75_000;
  logger.log(`ApplyJobs API listening on http://localhost:${port}/api/v1 (Swagger: /api/docs)`);
}

bootstrap();
