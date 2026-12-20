import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Injectable,
  Logger,
  Module,
  NotFoundException,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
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
  private readonly logger = new Logger(BillingService.name);
  constructor(private readonly prisma: PrismaService) {}

  private getGatewayConfig() {
    const keyId = (process.env.RAZORPAY_KEY_ID || '').trim();
    const keySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
    const hasRazorpay = Boolean(keyId && keySecret);
    const isProd = process.env.NODE_ENV === 'production';
    // Never allow sandbox/free activation in production even if PAYMENT_TEST_MODE is accidentally set.
    const testMode =
      !isProd && !hasRazorpay && process.env.PAYMENT_TEST_MODE === 'true';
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
        this.logger.warn(`Razorpay order failed (${rzpRes.status}): ${errBody.slice(0, 200)}`);
        throw new BadRequestException('Payment gateway could not create an order. Please try again.');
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

      if (existing.status !== 'PENDING') {
        throw new BadRequestException(`Transaction cannot be activated from status ${existing.status}`);
      }

      const claimed = await tx.paymentTransaction.updateMany({
        where: { id: existing.id, status: 'PENDING' },
        data: { status: 'COMPLETED' },
      });
      if (claimed.count !== 1) {
        const reloaded = await tx.paymentTransaction.findUnique({ where: { id: existing.id } });
        const sub = reloaded?.subscriptionId
          ? await tx.subscription.findUnique({ where: { id: reloaded.subscriptionId } })
          : null;
        return { transaction: reloaded ?? existing, subscription: sub };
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
        await this.prisma.paymentTransaction.updateMany({
          where: { id: tx.id, status: 'PENDING' },
          data: { status: 'FAILED' },
        });
        throw new BadRequestException('Invalid Razorpay payment signature');
      }
      // Cross-verify captured payment amount/currency/order with Razorpay API when possible.
      const keyId = (process.env.RAZORPAY_KEY_ID || '').trim();
      if (keyId) {
        const auth = Buffer.from(`${keyId}:${secret}`).toString('base64');
        const checkRes = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(input.paymentId)}`, {
          headers: { Authorization: `Basic ${auth}` },
          signal: AbortSignal.timeout(10000),
        });
        if (!checkRes.ok) {
          throw new BadRequestException('Could not confirm payment status with Razorpay');
        }
        const payment = (await checkRes.json()) as {
          order_id?: string;
          amount?: number;
          currency?: string;
          status?: string;
        };
        if (
          payment.order_id !== input.orderId ||
          payment.amount !== tx.amountInr * 100 ||
          payment.currency !== tx.currency ||
          (payment.status !== 'captured' && payment.status !== 'authorized')
        ) {
          throw new BadRequestException('Payment details do not match order');
        }
      }
    } else {
      if (process.env.NODE_ENV === 'production' || process.env.PAYMENT_TEST_MODE !== 'true') {
        throw new ForbiddenException('Sandbox payments are disabled');
      }
      if (!input.simulateSuccess) {
        throw new BadRequestException('Sandbox confirmation flag required');
      }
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

  async handleRazorpayWebhook(
    signature: string | undefined,
    payload: unknown,
    rawBody?: Buffer,
  ) {
    const isProd = process.env.NODE_ENV === 'production';
    const webhookSecret = (
      process.env.RAZORPAY_WEBHOOK_SECRET ||
      (isProd ? '' : process.env.RAZORPAY_KEY_SECRET || '')
    ).trim();
    if (!webhookSecret || !signature) {
      throw new BadRequestException('Missing Razorpay webhook signature configuration');
    }
    if (!rawBody || rawBody.length === 0) {
      throw new BadRequestException('Missing raw webhook body for signature verification');
    }
    const expected = createHmac('sha256', webhookSecret).update(rawBody).digest('hex');
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(signature, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new BadRequestException('Invalid webhook signature');
    }

    const evt = payload as {
      event?: string;
      payload?: {
        payment?: {
          entity?: {
            id?: string;
            order_id?: string;
            amount?: number;
            currency?: string;
            status?: string;
          };
        };
      };
    };
    const entity = evt.payload?.payment?.entity;
    const orderId = entity?.order_id;
    const paymentId = entity?.id;
    if (!orderId) return { received: true };

    const tx = await this.prisma.paymentTransaction.findUnique({
      where: { gatewayOrderId: orderId },
    });
    if (!tx) return { received: true };

    if (evt.event === 'payment.captured') {
      if (
        entity?.status !== 'captured' ||
        entity?.amount !== tx.amountInr * 100 ||
        entity?.currency !== tx.currency
      ) {
        this.logger.warn(`Webhook payment mismatch ignored for order ${orderId}`);
        return { received: true, ignored: true };
      }
      await this.activateTransactionSubscription({ txId: tx.id, paymentId });
    } else if (evt.event === 'payment.failed') {
      await this.prisma.paymentTransaction.updateMany({
        where: { id: tx.id, status: 'PENDING' },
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
    @Req() req: Request & { rawBody?: Buffer },
    @Body() body: unknown,
  ) {
    return this.billingService.handleRazorpayWebhook(signature, body, req.rawBody);
  }
}

@Module({
  controllers: [BillingController],
  providers: [BillingService],
  exports: [BillingService],
})
export class BillingModule {}
