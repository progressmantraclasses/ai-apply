import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Injectable,
  Module,
  NotFoundException,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { createHmac, randomUUID, timingSafeEqual } from 'crypto';
import type { BillingCycle, PlanCode } from '@applypilot/shared-types';
import { PRICING_CATALOG, resolvePlanPricing } from '@applypilot/config';
import { createCheckoutOrderSchema, verifyPaymentSchema } from '@applypilot/validation';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser, type AuthenticatedUser } from '../common/current-user.decorator';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { PrismaService } from '../prisma/prisma.module';

@Injectable()
export class BillingService {
  constructor(private readonly prisma: PrismaService) {}

  private getGatewayConfig() {
    const keyId = (process.env.RAZORPAY_KEY_ID || '').trim();
    const keySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
    const hasRazorpay = Boolean(keyId && keySecret);
    const testMode = !hasRazorpay && process.env.PAYMENT_TEST_MODE !== 'false';
    return {
      hasRazorpay,
      keyId: keyId || null,
      keySecret: keySecret || null,
      gateway: hasRazorpay ? 'RAZORPAY' : 'SANDBOX',
      testMode,
    };
  }

  getPlans() {
    const cfg = this.getGatewayConfig();
    return {
      currency: 'INR',
      plans: PRICING_CATALOG,
      gateway: cfg.gateway,
      razorpayKeyId: cfg.keyId,
      testMode: cfg.testMode,
    };
  }

  async getUserBillingStatus(userId: string) {
    const now = new Date();
    await this.prisma.subscription.updateMany({
      where: { userId, status: 'ACTIVE', endsAt: { lte: now } },
      data: { status: 'EXPIRED' },
    });

    const [activeSubscription, subscriptions, payments] = await Promise.all([
      this.prisma.subscription.findFirst({
        where: { userId, status: 'ACTIVE', endsAt: { gt: now } },
        orderBy: { endsAt: 'desc' },
      }),
      this.prisma.subscription.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      this.prisma.paymentTransaction.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
    ]);

    return {
      activeSubscription,
      subscriptions,
      payments,
    };
  }

  async createOrder(
    userId: string,
    input: { planCode: Exclude<PlanCode, 'FREE'>; billingCycle: BillingCycle },
  ) {
    const { amountInr, durationDays } = resolvePlanPricing(input.planCode, input.billingCycle);
    const cfg = this.getGatewayConfig();
    const receipt = `ap_${input.planCode.toLowerCase()}_${Date.now()}`;

    let gatewayOrderId = `sandbox_ord_${randomUUID().replace(/-/g, '').slice(0, 18)}`;

    if (cfg.hasRazorpay && cfg.keyId && cfg.keySecret) {
      const auth = Buffer.from(`${cfg.keyId}:${cfg.keySecret}`).toString('base64');
      const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Basic ${auth}`,
        },
        body: JSON.stringify({
          amount: amountInr * 100,
          currency: 'INR',
          receipt,
          notes: {
            userId,
            planCode: input.planCode,
            billingCycle: input.billingCycle,
          },
        }),
        signal: AbortSignal.timeout(12000),
      });
      if (!rzpRes.ok) {
        const errBody = await rzpRes.text().catch(() => '');
        throw new BadRequestException(`Razorpay order failed: ${errBody.slice(0, 160)}`);
      }
      const orderJson = (await rzpRes.json()) as { id: string };
      gatewayOrderId = orderJson.id;
    } else if (!cfg.testMode) {
      throw new BadRequestException('Payment gateway is not configured');
    }

    const tx = await this.prisma.paymentTransaction.create({
      data: {
        userId,
        gateway: cfg.gateway,
        planCode: input.planCode,
        billingCycle: input.billingCycle,
        amountInr,
        currency: 'INR',
        status: 'PENDING',
        gatewayOrderId,
        receipt,
        metadata: { durationDays },
      },
    });

    return {
      transactionId: tx.id,
      gateway: cfg.gateway,
      razorpayKeyId: cfg.keyId,
      orderId: gatewayOrderId,
      amountInr,
      amountPaise: amountInr * 100,
      currency: 'INR',
      planCode: input.planCode,
      billingCycle: input.billingCycle,
      durationDays,
      testMode: cfg.testMode,
    };
  }

  private async activateTransactionSubscription(params: {
    txId: string;
    paymentId?: string;
    signature?: string;
  }) {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.paymentTransaction.findUnique({ where: { id: params.txId } });
      if (!existing) throw new NotFoundException('Transaction not found');

      if (existing.status === 'COMPLETED' && existing.subscriptionId) {
        const sub = await tx.subscription.findUnique({ where: { id: existing.subscriptionId } });
        return { transaction: existing, subscription: sub };
      }

      const { durationDays } = resolvePlanPricing(existing.planCode, existing.billingCycle);
      const now = new Date();
      const endsAt = new Date(now.getTime() + durationDays * 24 * 60 * 60 * 1000);

      await tx.subscription.updateMany({
        where: { userId: existing.userId, status: 'ACTIVE' },
        data: { status: 'CANCELLED' },
      });

      const sub = await tx.subscription.create({
        data: {
          userId: existing.userId,
          planCode: existing.planCode,
          billingCycle: existing.billingCycle,
          status: 'ACTIVE',
          amountInr: existing.amountInr,
          startsAt: now,
          endsAt,
          autoRenew: existing.billingCycle !== 'THREE_MONTH_PASS',
          metadata: { gateway: existing.gateway, orderId: existing.gatewayOrderId },
        },
      });

      const updatedTx = await tx.paymentTransaction.update({
        where: { id: existing.id },
        data: {
          status: 'COMPLETED',
          subscriptionId: sub.id,
          gatewayPaymentId: params.paymentId || `pay_${existing.gatewayOrderId}`,
          gatewaySignature: params.signature || null,
        },
      });

      await tx.notification.create({
        data: {
          userId: existing.userId,
          type: 'SUBSCRIPTION_ACTIVATED',
          title: `${existing.planCode} (${existing.billingCycle.replace(/_/g, ' ')}) Activated`,
          message: `Your ₹${existing.amountInr} payment succeeded. Access valid until ${endsAt.toLocaleDateString()}.`,
        },
      });

      return { transaction: updatedTx, subscription: sub };
    });
  }

  async verifyOrder(
    userId: string,
    input: { orderId: string; paymentId?: string; signature?: string; simulateSuccess?: boolean },
  ) {
    const tx = await this.prisma.paymentTransaction.findUnique({
      where: { gatewayOrderId: input.orderId },
    });
    if (!tx || tx.userId !== userId) {
      throw new NotFoundException('Checkout order not found');
    }

    if (tx.gateway === 'RAZORPAY') {
      const secret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
      if (!secret || !input.paymentId || !input.signature) {
        throw new BadRequestException('Razorpay payment verification parameters missing');
      }
      const expected = createHmac('sha256', secret)
        .update(`${input.orderId}|${input.paymentId}`)
        .digest('hex');
      const a = Buffer.from(expected, 'utf8');
      const b = Buffer.from(input.signature, 'utf8');
      if (a.length !== b.length || !timingSafeEqual(a, b)) {
        await this.prisma.paymentTransaction.update({
          where: { id: tx.id },
          data: { status: 'FAILED' },
        });
        throw new BadRequestException('Invalid Razorpay payment signature');
      }
    } else if (!input.simulateSuccess) {
      throw new BadRequestException('Sandbox confirmation flag required');
    }

    const activated = await this.activateTransactionSubscription({
      txId: tx.id,
      paymentId: input.paymentId,
      signature: input.signature,
    });

    return {
      verified: true,
      ...activated,
    };
  }

  async handleRazorpayWebhook(signature: string | undefined, payload: unknown) {
    const webhookSecret = (
      process.env.RAZORPAY_WEBHOOK_SECRET ||
      process.env.RAZORPAY_KEY_SECRET ||
      ''
    ).trim();
    if (!webhookSecret || !signature) {
      throw new BadRequestException('Missing Razorpay webhook signature configuration');
    }
    const raw = JSON.stringify(payload);
    const expected = createHmac('sha256', webhookSecret).update(raw).digest('hex');
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(signature, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new BadRequestException('Invalid webhook signature');
    }

    const evt = payload as {
      event?: string;
      payload?: { payment?: { entity?: { id?: string; order_id?: string } } };
    };
    const orderId = evt.payload?.payment?.entity?.order_id;
    const paymentId = evt.payload?.payment?.entity?.id;
    if (!orderId) return { received: true };

    const tx = await this.prisma.paymentTransaction.findUnique({
      where: { gatewayOrderId: orderId },
    });
    if (!tx) return { received: true };

    if (evt.event === 'payment.captured') {
      await this.activateTransactionSubscription({ txId: tx.id, paymentId });
    } else if (evt.event === 'payment.failed') {
      await this.prisma.paymentTransaction.update({
        where: { id: tx.id },
        data: { status: 'FAILED' },
      });
    }
    return { received: true };
  }
}

@ApiTags('Billing')
@Controller('billing')
export class BillingController {
  constructor(private readonly billingService: BillingService) {}

  @Get('plans')
  getPlans() {
    return this.billingService.getPlans();
  }

  @Get('status')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  getStatus(@CurrentUser() user: AuthenticatedUser) {
    return this.billingService.getUserBillingStatus(user.userId);
  }

  @Post('create-order')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  createOrder(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(createCheckoutOrderSchema))
    body: { planCode: Exclude<PlanCode, 'FREE'>; billingCycle: BillingCycle },
  ) {
    return this.billingService.createOrder(user.userId, body);
  }

  @Post('verify')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  verifyOrder(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(verifyPaymentSchema))
    body: { orderId: string; paymentId?: string; signature?: string; simulateSuccess?: boolean },
  ) {
    return this.billingService.verifyOrder(user.userId, body);
  }

  @Post('webhook/razorpay')
  webhook(
    @Headers('x-razorpay-signature') signature: string | undefined,
    @Body() body: unknown,
  ) {
    return this.billingService.handleRazorpayWebhook(signature, body);
  }
}

@Module({
  controllers: [BillingController],
  providers: [BillingService],
  exports: [BillingService],
})
export class BillingModule {}
