import { Body, Controller, Delete, Get, Headers, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { Response } from 'express';
import { RequirePermission } from '../access/permission.decorators';
import type { AuthedRequest, AuthUser } from '../auth/session.guard';
import { IdParam, IdQuery } from '../common/id.pipe';
import { AppError } from '../common/errors';
import { CheckoutService } from './checkout.service';
import { CreateCheckoutDto } from './dto/create-checkout.dto';
import { ElectivePaymentDto } from './dto/elective-payment.dto';
import { PayDto } from './dto/pay.dto';
import { ElectivePaymentService, type ElectiveOptionsView, type ElectivePayResultView } from './elective-payment.service';
import type { PaymentView, RegistrationOptionsView } from './dto/views';
import { IdempotencyService } from './idempotency.service';
import { PayService, type PayResultView } from './pay.service';
import { RegistrationInfoService, type MyAssignmentView } from './registration-info.service';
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
    private readonly electives: ElectivePaymentService,
    private readonly info: RegistrationInfoService,
  ) {}

  @Get('current-year')
  @RequirePermission('registration.self.checkout')
  currentYear(): Promise<{ schoolYear: { id: number; name: string | null } | null }> {
    return this.info.currentYear();
  }

  @Get('gateway-config')
  @RequirePermission('registration.self.checkout')
  gatewayConfig(): { gateway: 'fake' } {
    return this.info.gatewayConfig();
  }

  @Get('my-assignments')
  @RequirePermission('registration.self.checkout')
  myAssignments(@IdQuery('schoolYearId') schoolYearId: number, @Req() req: AuthedRequest): Promise<MyAssignmentView[]> {
    return this.info.myAssignments(req.user?.personId ?? null, schoolYearId);
  }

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

  /** Who can still add an elective class, and what it costs. */
  @Get('elective-options')
  @RequirePermission('registration.self.checkout')
  electiveOptions(@IdQuery('schoolYearId') schoolYearId: number, @Req() req: AuthedRequest): Promise<ElectiveOptionsView> {
    return this.electives.options(userOf(req), schoolYearId);
  }

  /** Elective-only registration of an already registered student; one student per request. */
  @Post('elective-payments')
  @HttpCode(200)
  @RequirePermission('registration.self.checkout')
  async payElective(
    @Body() dto: ElectivePaymentDto,
    @Headers('idempotency-key') key: string | undefined,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ElectivePayResultView> {
    const result = await this.electives.pay(userOf(req), dto, IdempotencyService.requireKey(key));
    res.status(result.status);
    return result.body;
  }
}
