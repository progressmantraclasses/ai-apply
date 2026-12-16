import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AIModule } from './ai/ai.module';
import { AdminModule } from './admin/admin.module';
import { ApplicationsModule } from './applications/applications.module';
import { ATSModule } from './ats/ats.module';
import { AuthModule } from './auth/auth.module';
import { AutoApplyModule } from './auto-apply/auto-apply.module';
import { BillingModule } from './billing/billing.module';
import { CacheModule, CacheService } from './common/cache.module';
import { ClientSurfaceInterceptor } from './common/client-surface.interceptor';
import { RedisThrottlerStorage } from './common/redis-throttler.storage';
import { EmailToolsModule } from './email-tools/email-tools.module';
import { HealthModule } from './health/health.module';
import { JobSourcesModule } from './job-sources/job-sources.module';
import { JobsModule } from './jobs/jobs.module';
import { MailerModule } from './mailer/mailer.module';
import { MatchingModule } from './matching/matching.module';
import { NotificationsModule } from './notifications/notifications.module';
import { CoverLettersModule } from './cover-letters/cover-letters.module';
import { OutreachModule } from './outreach/outreach.module';
import { PrismaModule } from './prisma/prisma.module';
import { ProfilesModule } from './profiles/profiles.module';
import { QueueModule } from './queue/queue.module';
import { RecruiterModule } from './recruiter/recruiter.module';
import { ResumesModule } from './resumes/resumes.module';
import { StorageModule } from './storage/storage.module';
import { UsersModule } from './users/users.module';
import { WaitlistModule } from './waitlist/waitlist.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    CacheModule,
    ThrottlerModule.forRootAsync({
      inject: [CacheService],
      useFactory: (cache: CacheService) => ({
        // Redis-backed so limits hold across every API replica
        storage: new RedisThrottlerStorage(cache),
        throttlers: [{ ttl: 60_000, limit: Number(process.env.RATE_LIMIT_PER_MIN || 300) }],
      }),
    }),
    PrismaModule,
    StorageModule,
    QueueModule,
    MailerModule,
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
    OutreachModule,
    CoverLettersModule,
    AutoApplyModule,
    EmailToolsModule,
    WaitlistModule,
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
