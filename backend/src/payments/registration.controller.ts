import { Body, Controller, Delete, Get, Headers, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { RequirePermission } from '../access/permission.decorators';
import type { AuthedRequest, AuthUser } from '../auth/session.guard';
import { IdParam, IdQuery } from '../common/id.pipe';
import { AppError } from '../common/errors';
import { CheckoutService } from './checkout.service';
import { CreateCheckoutDto } from './dto/create-checkout.dto';
import { PayDto } from './dto/pay.dto';
import type { PaymentView, RegistrationOptionsView } from './dto/views';
import { IdempotencyService } from './idempotency.service';
import { PayService, type PayResultView } from './pay.service';
import { RegistrationOptionsService } from './registration-options.service';

function userOf(req: AuthedRequest): AuthUser {
  if (!req.user) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required'); // PermissionGuard already ensures this
  return req.user;
}

/** Parent-facing registration and payment (old Student::RegistrationController). */
@Controller('registration')
export class RegistrationController {
  constructor(
    private readonly options: RegistrationOptionsService,
    private readonly checkout: CheckoutService,
    private readonly payments: PayService,
  ) {}

  @Get('options')
  @RequirePermission('registration.self.checkout')
  getOptions(@IdQuery('schoolYearId') schoolYearId: number, @Req() req: AuthedRequest): Promise<RegistrationOptionsView> {
    return this.options.options(req.user?.personId ?? null, schoolYearId);
  }

  @Post('checkouts')
  @RequirePermission('registration.self.checkout')
  create(@Body() dto: CreateCheckoutDto, @Req() req: AuthedRequest): Promise<PaymentView> {
    return this.checkout.create(userOf(req), dto);
  }

  @Get('payments')
  @RequirePermission('registration.self.checkout')
  history(@Req() req: AuthedRequest): Promise<PaymentView[]> {
    return this.checkout.history(userOf(req));
  }

  @Get('payments/:id')
  @RequirePermission('registration.self.checkout')
  show(@IdParam('id') id: number, @Req() req: AuthedRequest): Promise<PaymentView> {
    return this.checkout.get(userOf(req), id);
  }

  @Delete('payments/:id')
  @HttpCode(204)
  @RequirePermission('registration.self.checkout')
  remove(@IdParam('id') id: number, @Req() req: AuthedRequest): Promise<void> {
    return this.checkout.remove(userOf(req), id);
  }

  @Post('payments/:id/request-in-person')
  @HttpCode(200)
  @RequirePermission('registration.self.checkout')
  requestInPerson(@IdParam('id') id: number, @Req() req: AuthedRequest): Promise<PaymentView> {
    return this.checkout.requestInPerson(userOf(req), id);
  }

  /** Outcomes DECLINED/ERROR are normal results in the body (200); AMOUNT_CHANGED is 409. Needs an Idempotency-Key header. */
  @Post('payments/:id/pay')
  @HttpCode(200)
  @RequirePermission('registration.self.checkout')
  async pay(
    @IdParam('id') id: number,
    @Body() dto: PayDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PayResultView> {
    const result = await this.payments.pay(userOf(req), id, dto, IdempotencyService.requireKey(key));
    res.status(result.status);
    return result.body;
  }
}
