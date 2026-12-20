import express, { type Express, type Request, type Response } from 'express';
import { createNestApp } from '../dist/create-app';

let cachedServer: Express | null = null;
let booting: Promise<Express> | null = null;

async function getServer(): Promise<Express> {
  if (cachedServer) return cachedServer;
  if (!booting) {
    booting = (async () => {
      const server = express();
      const app = await createNestApp(server);
      await app.init();
      cachedServer = server;
      return server;
    })().catch((err) => {
      booting = null;
      throw err;
    });
  }
  return booting;
}

/**
 * Vercel Serverless Function entry point for the ApplyJobs NestJS API.
 * Caches the initialized Express/Nest app across warm invocations.
 */
export default async function handler(req: Request, res: Response): Promise<void> {
  const server = await getServer();
  server(req, res);
}
