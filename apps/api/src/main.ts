import { Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { json, urlencoded } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './common/http-exception.filter';

async function bootstrap() {
  const logger = new Logger('Bootstrap');
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: false });

  // Behind nginx / a cloud LB: real client IP (rate limiting) + graceful rolling deploys.
  app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS || 1));
  app.disable('x-powered-by');
  app.enableShutdownHooks();
  app.use(json({ limit: process.env.JSON_BODY_LIMIT || '1mb' }));
  app.use(urlencoded({ extended: true, limit: '1mb' }));
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    if (!req.path.startsWith('/api/docs')) {
      // The API only returns JSON / files: it never needs to run scripts or be framed.
      res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
      // Authenticated responses must never be stored by browsers or shared proxies.
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Pragma', 'no-cache');
    }
    next();
  });

  app.setGlobalPrefix('api/v1');
  app.useGlobalFilters(new HttpExceptionFilter());

  const corsOrigin = process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(',').map((o) => o.trim())
    : [
        'http://localhost:3000',
        'http://localhost:3001',
        'http://127.0.0.1:3000',
        'http://127.0.0.1:3001',
      ];

  // Only the ApplyJobs extension may call the API from a chrome-extension:// origin. Set EXTENSION_IDS (comma
  // separated) in production; without it any extension is accepted (development convenience) and a warning is logged.
  const extensionIds = (process.env.EXTENSION_IDS || '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  if (!extensionIds.length && process.env.NODE_ENV === 'production') {
    logger.warn('EXTENSION_IDS is not set: any browser extension can call this API. Set it to the ApplyJobs extension id.');
  }
  const isAllowedExtension = (origin: string) => {
    if (!origin.startsWith('chrome-extension://')) return false;
    return extensionIds.length === 0 || extensionIds.includes(origin.slice('chrome-extension://'.length));
  };

  app.enableCors({
    origin: (origin, callback) => {
      if (!origin || corsOrigin.includes(origin) || isAllowedExtension(origin)) {
        callback(null, true);
      } else {
        callback(null, false);
      }
    },
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization', 'X-ApplyPilot-Client'],
  });

  if (process.env.NODE_ENV !== 'production' || process.env.ENABLE_SWAGGER === 'true') {
  const swaggerConfig = new DocumentBuilder()
    .setTitle('ApplyJobs API')
    .setDescription('AI-powered universal job discovery and application automation API')
    .setVersion('0.1.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document);
  }

  const port = Number(process.env.PORT || process.env.API_PORT || 4000);
  const server = await app.listen(port, '0.0.0.0');
  // Must exceed the load balancer idle timeout (nginx 65s / ALB 60s) to avoid sporadic 502s.
  server.keepAliveTimeout = 70_000;
  server.headersTimeout = 75_000;
  logger.log(`ApplyJobs API listening on http://localhost:${port}/api/v1 (Swagger: /api/docs)`);
}

bootstrap();
