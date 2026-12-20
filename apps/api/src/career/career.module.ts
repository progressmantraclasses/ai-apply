import { Body, Controller, Delete, Get, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { AdminGuard } from '../auth/admin.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AutoApplyModule } from '../auto-apply/auto-apply.module';
import { CurrentUser, type AuthenticatedUser } from '../common/current-user.decorator';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { CoverLettersModule } from '../cover-letters/cover-letters.module';
import { JobsModule } from '../jobs/jobs.module';
import { MatchingModule } from '../matching/matching.module';
import {
  AlertsService,
  AutoRulesService,
  CareerScheduler,
  CareerWatcherService,
  JobHealthService,
  ruleSchema,
  savedSearchSchema,
} from './background.services';
import { CareerService } from './career.service';

const applyPackSchema = z.object({ profileId: z.string().uuid().optional(), coverLetter: z.boolean().default(true), queue: z.boolean().default(false) });
const quickMatchSchema = z.object({
  title: z.string().trim().min(2).max(200),
  company: z.string().trim().min(1).max(200),
  description: z.string().trim().min(20).max(30000),
  location: z.string().trim().max(200).optional(),
});

@ApiTags('Career tools')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('career')
export class CareerController {
  constructor(
    private readonly career: CareerService,
    private readonly alerts: AlertsService,
    private readonly rules: AutoRulesService,
    private readonly health: JobHealthService,
    private readonly watcher: CareerWatcherService,
  ) {}

  @Get('completeness')
  completeness(@CurrentUser() u: AuthenticatedUser, @Query('profileId') profileId?: string) {
    return this.career.completeness(u.userId, profileId);
  }
  @Get('top-picks')
  topPicks(@CurrentUser() u: AuthenticatedUser, @Query('refresh') refresh?: string) {
    return this.career.topPicks(u.userId, refresh === '1');
  }
  @Get('roadmap')
  roadmap(@CurrentUser() u: AuthenticatedUser) {
    return this.career.roadmap(u.userId);
  }
  @Get('insights')
  insights(@CurrentUser() u: AuthenticatedUser) {
    return this.career.insights(u.userId);
  }
  @Get('follow-ups')
  followUps(@CurrentUser() u: AuthenticatedUser) {
    return this.career.followUps(u.userId);
  }
  @Get('calendar')
  calendar(@CurrentUser() u: AuthenticatedUser) {
    return this.career.calendar(u.userId);
  }
  @Post('quick-match')
  quickMatch(@CurrentUser() u: AuthenticatedUser, @Body(new ZodValidationPipe(quickMatchSchema)) body: z.infer<typeof quickMatchSchema>) {
    return this.career.quickMatch(u.userId, body);
  }

  @Get('jobs/:jobId/eligibility')
  eligibility(@CurrentUser() u: AuthenticatedUser, @Param('jobId', ParseUUIDPipe) jobId: string) {
    return this.career.eligibility(u.userId, jobId);
  }
  @Get('jobs/:jobId/duplicate-check')
  duplicate(@CurrentUser() u: AuthenticatedUser, @Param('jobId', ParseUUIDPipe) jobId: string) {
    return this.career.duplicateCheck(u.userId, jobId);
  }
  @Get('jobs/:jobId/resume')
  resume(@CurrentUser() u: AuthenticatedUser, @Param('jobId', ParseUUIDPipe) jobId: string) {
    return this.career.chooseResume(u.userId, jobId);
  }
  @Get('jobs/:jobId/interview-prep')
  prep(@CurrentUser() u: AuthenticatedUser, @Param('jobId', ParseUUIDPipe) jobId: string) {
    return this.career.interviewPrep(u.userId, jobId);
  }
  @Get('jobs/:jobId/referral')
  referral(@CurrentUser() u: AuthenticatedUser, @Param('jobId', ParseUUIDPipe) jobId: string) {
    return this.career.referralHints(u.userId, jobId);
  }
  @Post('jobs/:jobId/apply-pack')
  applyPack(
    @CurrentUser() u: AuthenticatedUser,
    @Param('jobId', ParseUUIDPipe) jobId: string,
    @Body(new ZodValidationPipe(applyPackSchema)) body: z.infer<typeof applyPackSchema>,
  ) {
    return this.career.applyPack(u.userId, jobId, body);
  }

  @Get('queue/:id/diagnosis')
  diagnose(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.career.diagnoseQueueItem(u.userId, id);
  }
  @Post('queue/:id/retry')
  retry(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.career.retryQueueItem(u.userId, id);
  }

  @Get('alerts')
  listAlerts(@CurrentUser() u: AuthenticatedUser) {
    return this.alerts.list(u.userId);
  }
  @Post('alerts')
  createAlert(@CurrentUser() u: AuthenticatedUser, @Body(new ZodValidationPipe(savedSearchSchema)) body: z.infer<typeof savedSearchSchema>) {
    return this.alerts.create(u.userId, body);
  }
  @Patch('alerts/:id')
  updateAlert(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(savedSearchSchema.partial())) body: Partial<z.infer<typeof savedSearchSchema>>,
  ) {
    return this.alerts.update(u.userId, id, body);
  }
  @Delete('alerts/:id')
  deleteAlert(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.alerts.remove(u.userId, id);
  }
  @Post('alerts/:id/run')
  async runAlert(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    if (!(await this.alerts.list(u.userId)).some((a) => a.id === id)) throw new NotFoundException('Alert not found');
    return { found: await this.alerts.runOne(id) };
  }

  @Get('rules')
  listRules(@CurrentUser() u: AuthenticatedUser) {
    return this.rules.list(u.userId);
  }
  @Get('rules/pacing')
  pacing(@CurrentUser() u: AuthenticatedUser) {
    return this.rules.pacing(u.userId);
  }
  @Post('rules')
  createRule(@CurrentUser() u: AuthenticatedUser, @Body(new ZodValidationPipe(ruleSchema)) body: z.infer<typeof ruleSchema>) {
    return this.rules.create(u.userId, body);
  }
  @Patch('rules/:id')
  updateRule(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(ruleSchema.partial())) body: Partial<z.infer<typeof ruleSchema>>,
  ) {
    return this.rules.update(u.userId, id, body);
  }
  @Delete('rules/:id')
  deleteRule(@CurrentUser() u: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.rules.remove(u.userId, id);
  }
  @Post('rules/run')
  runRules(@CurrentUser() u: AuthenticatedUser) {
    return this.rules.runForUser(u.userId);
  }

  @UseGuards(AdminGuard)
  @Post('admin/link-check')
  adminLinkCheck(@Query('limit') limit?: string) {
    return this.health.runBatch(Math.min(200, Number(limit) || 40));
  }
  @UseGuards(AdminGuard)
  @Post('admin/watch-career-pages')
  adminWatch(@Query('limit') limit?: string) {
    return this.watcher.runBatch(Math.min(25, Number(limit) || 5));
  }
}

@Module({
  imports: [MatchingModule, CoverLettersModule, AutoApplyModule, JobsModule],
  controllers: [CareerController],
  providers: [CareerService, AlertsService, AutoRulesService, JobHealthService, CareerWatcherService, CareerScheduler, AdminGuard],
  exports: [CareerService],
})
export class CareerModule {}
