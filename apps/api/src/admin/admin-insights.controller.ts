import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import { AdminGuard } from '../auth/admin.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser, type AuthenticatedUser } from '../common/current-user.decorator';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AdminAuditService, AdminInsightsService } from './admin-insights.service';

const companyActionSchema = z.object({ companyName: z.string().trim().min(1).max(200), active: z.boolean() });
const recruiterUpdateSchema = z
  .object({
    isActive: z.boolean().optional(),
    displayName: z.string().trim().max(120).nullable().optional(),
    companyName: z.string().trim().max(200).nullable().optional(),
    companyDomain: z
      .string()
      .trim()
      .max(200)
      .regex(/^[a-z0-9.-]*$/i, 'Domain may only contain letters, digits, dots and dashes')
      .nullable()
      .optional(),
    jobsVisible: z.boolean().optional(),
  })
  .strict();

const actor = (u: AuthenticatedUser) => ({ userId: u.userId, email: u.email });
const ipOf = (req: Request) => req.ip || req.socket?.remoteAddress || undefined;

@ApiTags('Admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, AdminGuard)
@Controller('admin')
export class AdminInsightsController {
  constructor(
    private readonly insights: AdminInsightsService,
    private readonly audit: AdminAuditService,
  ) {}

  @Get('analytics/users')
  userAnalytics(@Query('days') days?: string) {
    return this.insights.analyticsUsers(days);
  }

  @Get('analytics/payments')
  paymentAnalytics(@Query('days') days?: string) {
    return this.insights.analyticsPayments(days);
  }

  @Get('companies')
  companies(@Query('q') q?: string, @Query('page') page?: string, @Query('limit') limit?: string) {
    return this.insights.listCompanies({ q, page, limit });
  }

  @Get('companies/detail')
  companyDetail(@Query('name') name: string) {
    return this.insights.getCompany(name ?? '');
  }

  @Post('companies/jobs-visibility')
  companyJobs(
    @CurrentUser() admin: AuthenticatedUser,
    @Req() req: Request,
    @Body(new ZodValidationPipe(companyActionSchema)) body: { companyName: string; active: boolean },
  ) {
    return this.insights.setCompanyJobsVisible(actor(admin), body.companyName, body.active, ipOf(req));
  }

  @Post('companies/recruiters-status')
  companyRecruiters(
    @CurrentUser() admin: AuthenticatedUser,
    @Req() req: Request,
    @Body(new ZodValidationPipe(companyActionSchema)) body: { companyName: string; active: boolean },
  ) {
    return this.insights.setCompanyRecruitersActive(actor(admin), body.companyName, body.active, ipOf(req));
  }

  @Patch('recruiters/:id')
  updateRecruiter(
    @CurrentUser() admin: AuthenticatedUser,
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(recruiterUpdateSchema))
    body: { isActive?: boolean; displayName?: string | null; companyName?: string | null; companyDomain?: string | null; jobsVisible?: boolean },
  ) {
    return this.insights.updateRecruiter(actor(admin), id, body, ipOf(req));
  }

  @Get('recruiter-applications/:id')
  applicationDetail(
    @CurrentUser() admin: AuthenticatedUser,
    @Req() req: Request,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.insights.getRecruiterApplicationDetail(actor(admin), id, ipOf(req));
  }

  @Get('audit-log')
  auditLog(
    @Query('before') before?: string,
    @Query('limit') limit?: string,
    @Query('action') action?: string,
    @Query('q') q?: string,
  ) {
    return this.audit.list({ before, limit, action, q });
  }
}
