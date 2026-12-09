import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AIModule } from './ai/ai.module';
import { AdminModule } from './admin/admin.module';
import { ApplicationsModule } from './applications/applications.module';
import { ATSModule } from './ats/ats.module';
import { AuthModule } from './auth/auth.module';
import { BillingModule } from './billing/billing.module';
import { ClientSurfaceInterceptor } from './common/client-surface.interceptor';
import { HealthModule } from './health/health.module';
import { JobSourcesModule } from './job-sources/job-sources.module';
import { JobsModule } from './jobs/jobs.module';
import { MatchingModule } from './matching/matching.module';
import { NotificationsModule } from './notifications/notifications.module';
import { PrismaModule } from './prisma/prisma.module';
import { ProfilesModule } from './profiles/profiles.module';
import { QueueModule } from './queue/queue.module';
import { RecruiterModule } from './recruiter/recruiter.module';
import { ResumesModule } from './resumes/resumes.module';
import { StorageModule } from './storage/storage.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ThrottlerModule.forRoot([
      {
        ttl: 60_000,
        limit: 300,
      },
    ]),
    PrismaModule,
    StorageModule,
    QueueModule,
    HealthModule,
    AuthModule,
    UsersModule,
    ProfilesModule,
    ResumesModule,
    JobSourcesModule,
    JobsModule,
    AIModule,
    MatchingModule,
    ApplicationsModule,
    ATSModule,
    NotificationsModule,
    BillingModule,
    AdminModule,
    RecruiterModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: ClientSurfaceInterceptor,
    },
  ],
})
export class AppModule {}
