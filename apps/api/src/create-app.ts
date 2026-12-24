import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ExpressAdapter, type NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { Express, NextFunction, Request, Response } from 'express';
import { json, urlencoded } from 'express';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './common/http-exception.filter';

/**
 * Shared NestJS bootstrap called by `src/main.ts` (local HTTP server and Vercel native NestJS).
 */
export async function createNestApp(expressInstance?: Express): Promise<NestExpressApplication> {
  const app = expressInstance
    ? await NestFactory.create<NestExpressApplication>(AppModule, new ExpressAdapter(expressInstance), { bufferLogs: false })
    : await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: false });
  return configureNestApp(app);
}

/** Applies all middleware, CORS, prefix and Swagger setup to an already-created Nest app. */
export function configureNestApp(app: NestExpressApplication): NestExpressApplication {
  const logger = new Logger('Bootstrap');

  // Behind Vercel / nginx / cloud LB: real client IP (rate limiting) + graceful shutdown.
  app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS || 1));
  app.disable('x-powered-by');
  app.enableShutdownHooks();
  app.use(
    json({
      limit: process.env.JSON_BODY_LIMIT || '1mb',
      verify: (req, _res, buf) => {
        if (buf && buf.length > 0) {
          (req as Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf);
        }
      },
    }),
  );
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
    ? process.env.CORS_ORIGIN.split(',')
        .map((o) => o.trim().replace(/\/+$/, ''))
        .filter(Boolean)
    : [
        'http://localhost:3000',
        'http://localhost:3001',
        'http://127.0.0.1:3000',
        'http://127.0.0.1:3001',
      ];

  const extensionIds = (process.env.EXTENSION_IDS || '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  if (!extensionIds.length && process.env.NODE_ENV === 'production') {
    logger.warn('EXTENSION_IDS is not set: any browser extension can call this API. Set it to the JobSpirit extension id.');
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
      .setTitle('JobSpirit API')
      .setDescription('AI-powered universal job discovery and application automation API')
      .setVersion('0.1.0')
      .addBearerAuth()
      .build();
    const document = SwaggerModule.createDocument(app, swaggerConfig);
    SwaggerModule.setup('api/docs', app, document);
  }

  return app;
}
