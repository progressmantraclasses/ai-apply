import { Throttle } from '@nestjs/throttler';
import { Body, Controller, Get, Headers, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import {
  adminLoginSchema,
  candidateOtpRequestSchema,
  candidateOtpVerifySchema,
  forgotPasswordSchema,
  googleAuthSchema,
  loginSchema,
  recruiterAuthSchema,
  recruiterOtpRequestSchema,
  recruiterOtpVerifySchema,
  refreshSchema,
  registerSchema,
  resetPasswordSchema,
} from '@applypilot/validation';
import { CurrentUser, type AuthenticatedUser } from '../common/current-user.decorator';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './jwt-auth.guard';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('register')
  register(@Body(new ZodValidationPipe(registerSchema)) body: { email: string; password: string; fullName?: string }) {
    return this.authService.register(body);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('login')
  login(@Body(new ZodValidationPipe(loginSchema)) body: { email: string; password: string }) {
    return this.authService.login(body);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('otp/request')
  requestCandidateOtp(
    @Body(new ZodValidationPipe(candidateOtpRequestSchema))
    body: { email: string; purpose?: 'login' | 'register' | 'auto' },
  ) {
    return this.authService.requestCandidateOtp(body);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('otp/verify')
  verifyCandidateOtp(
    @Body(new ZodValidationPipe(candidateOtpVerifySchema))
    body: {
      email: string;
      otp: string;
      purpose?: 'login' | 'register' | 'auto';
      fullName?: string;
    },
    @Headers('x-applypilot-client') clientHeader?: string,
  ) {
    return this.authService.verifyCandidateOtp({
      ...body,
      clientSurface: clientHeader?.toLowerCase() === 'extension' ? 'EXTENSION' : 'WEB',
    });
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('admin/login')
  adminLogin(@Body(new ZodValidationPipe(adminLoginSchema)) body: { email: string; password: string }) {
    return this.authService.adminLogin(body);
  }

  @Get('recruiter/check-domain')
  checkRecruiterDomain(@Query('email') email: string) {
    return this.authService.checkRecruiterDomain(email || '');
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('recruiter/auth')
  recruiterAuth(
    @Body(new ZodValidationPipe(recruiterAuthSchema))
    body: { email: string; password: string; fullName?: string; companyName?: string },
  ) {
    return this.authService.recruiterAuth({ ...body, mode: 'auto' });
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('recruiter/login')
  recruiterLogin(
    @Body(new ZodValidationPipe(recruiterAuthSchema))
    body: { email: string; password: string; fullName?: string; companyName?: string },
  ) {
    return this.authService.recruiterAuth({ ...body, mode: 'login' });
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('recruiter/register')
  recruiterRegister(
    @Body(new ZodValidationPipe(recruiterAuthSchema))
    body: { email: string; password: string; fullName?: string; companyName?: string },
  ) {
    return this.authService.recruiterAuth({ ...body, mode: 'register' });
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('recruiter/otp/request')
  requestRecruiterOtp(
    @Body(new ZodValidationPipe(recruiterOtpRequestSchema))
    body: { email: string; purpose?: 'login' | 'register' },
  ) {
    return this.authService.requestRecruiterOtp(body);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('recruiter/otp/verify')
  verifyRecruiterOtp(
    @Body(new ZodValidationPipe(recruiterOtpVerifySchema))
    body: {
      email: string;
      otp: string;
      purpose?: 'login' | 'register';
      fullName?: string;
      companyName?: string;
    },
  ) {
    return this.authService.verifyRecruiterOtp(body);
  }

  @Get('google/config')
  googleConfig() {
    return this.authService.getGoogleConfig();
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('google')
  googleSignIn(
    @Body(new ZodValidationPipe(googleAuthSchema))
    body: {
      credential?: string;
      code?: string;
      redirectUri?: string;
    },
  ) {
    return this.authService.googleSignIn(body);
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('refresh')
  refresh(@Body(new ZodValidationPipe(refreshSchema)) body: { refreshToken: string }) {
    return this.authService.refresh(body.refreshToken);
  }

  @Post('logout')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  logout(
    @CurrentUser() user: AuthenticatedUser,
    @Body(
      new ZodValidationPipe(
        z.object({ refreshToken: z.string().min(10).max(500).optional() }).optional(),
      ),
    )
    body?: { refreshToken?: string },
  ) {
    return this.authService.logout(user.userId, body?.refreshToken);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('forgot-password')
  forgotPassword(@Body(new ZodValidationPipe(forgotPasswordSchema)) body: { email: string }) {
    return this.authService.forgotPassword(body.email);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('reset-password')
  resetPassword(@Body(new ZodValidationPipe(resetPasswordSchema)) body: { token: string; newPassword: string }) {
    return this.authService.resetPassword(body.token, body.newPassword);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  me(@CurrentUser() user: AuthenticatedUser) {
    return this.authService.me(user.userId);
  }
}
