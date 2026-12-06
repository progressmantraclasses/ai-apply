import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthModule } from '../src/auth/auth.module';
import { ATSModule } from '../src/ats/ats.module';
import { JobsService } from '../src/jobs/jobs.module';
import { PrismaModule, PrismaService } from '../src/prisma/prisma.module';
import { ProfilesService } from '../src/profiles/profiles.module';

describe('API Integration (Supertest)', () => {
  let app: INestApplication | undefined;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PrismaModule, AuthModule, ATSModule],
    })
      .overrideProvider(PrismaService)
      .useValue({
        $connect: jest.fn(),
        $disconnect: jest.fn(),
        user: {
          findUnique: jest.fn(async () => ({
            id: 'u1',
            email: 'demo@applypilot.local',
            isActive: true,
          })),
        },
      })
      .overrideProvider(ProfilesService)
      .useValue({ list: jest.fn(async () => []) })
      .overrideProvider(JobsService)
      .useValue({ importUrl: jest.fn(async () => ({})) })
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('rejects unauthenticated access to protected ATS routes', async () => {
    await request(app!.getHttpServer()).get('/api/v1/ats/supported').expect(401);
  });

  it('validates login payload with Zod', async () => {
    await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'not-an-email', password: '' })
      .expect(400);
  });
});
