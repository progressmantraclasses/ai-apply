import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  adminLoginSchema,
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

  @Post('register')
  register(@Body(new ZodValidationPipe(registerSchema)) body: { email: string; password: string; fullName?: string }) {
    return this.authService.register(body);
  }

  @Post('login')
  login(@Body(new ZodValidationPipe(loginSchema)) body: { email: string; password: string }) {
    return this.authService.login(body);
  }

  @Post('admin/login')
  adminLogin(@Body(new ZodValidationPipe(adminLoginSchema)) body: { email: string; password: string }) {
    return this.authService.adminLogin(body);
  }

  @Get('recruiter/check-domain')
  checkRecruiterDomain(@Query('email') email: string) {
    return this.authService.checkRecruiterDomain(email || '');
  }

  @Post('recruiter/auth')
  recruiterAuth(
    @Body(new ZodValidationPipe(recruiterAuthSchema))
    body: { email: string; password: string; fullName?: string; companyName?: string },
  ) {
    return this.authService.recruiterAuth({ ...body, mode: 'auto' });
  }

  @Post('recruiter/login')
  recruiterLogin(
    @Body(new ZodValidationPipe(recruiterAuthSchema))
    body: { email: string; password: string; fullName?: string; companyName?: string },
  ) {
    return this.authService.recruiterAuth({ ...body, mode: 'login' });
  }

  @Post('recruiter/register')
  recruiterRegister(
    @Body(new ZodValidationPipe(recruiterAuthSchema))
    body: { email: string; password: string; fullName?: string; companyName?: string },
  ) {
    return this.authService.recruiterAuth({ ...body, mode: 'register' });
  }

  @Post('recruiter/otp/request')
  requestRecruiterOtp(
    @Body(new ZodValidationPipe(recruiterOtpRequestSchema))
    body: { email: string; purpose?: 'login' | 'register' },
  ) {
    return this.authService.requestRecruiterOtp(body);
  }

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

  @Post('refresh')
  refresh(@Body(new ZodValidationPipe(refreshSchema)) body: { refreshToken: string }) {
    return this.authService.refresh(body.refreshToken);
  }

  @Post('logout')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  logout(@CurrentUser() user: AuthenticatedUser, @Body() body: { refreshToken?: string }) {
    return this.authService.logout(user.userId, body?.refreshToken);
  }

  @Post('forgot-password')
  forgotPassword(@Body(new ZodValidationPipe(forgotPasswordSchema)) body: { email: string }) {
    return this.authService.forgotPassword(body.email);
  }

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
