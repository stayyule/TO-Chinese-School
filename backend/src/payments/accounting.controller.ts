import { Body, Controller, Delete, Get, HttpCode, Post, Query, Req } from '@nestjs/common';
import { RequirePermission } from '../access/permission.decorators';
import type { AuthedRequest, AuthUser } from '../auth/session.guard';
import { AppError } from '../common/errors';
import { IdParam, IdQuery } from '../common/id.pipe';
import type { PaymentView } from './dto/views';
import { RecordInPersonDto } from './dto/record-in-person.dto';
import { InPersonService, type InPersonPaymentView } from './in-person.service';
import { CreateManualTransactionDto } from './dto/manual-transaction.dto';
import { ManualTransactionsService, type ManualTransactionView } from './manual-transactions.service';
import { PaymentReportsService, type ChargesCollectedView } from './payment-reports.service';

function userOf(req: AuthedRequest): AuthUser {
  if (!req.user) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required'); // PermissionGuard already ensures this
  return req.user;
}

/** Accounting officer routes (old Accounting::* controllers). */
@Controller('accounting')
export class AccountingController {
  constructor(
    private readonly inPerson: InPersonService,
    private readonly manual: ManualTransactionsService,
    private readonly reports: PaymentReportsService,
  ) {}

  @Get('in-person-payments')
  @RequirePermission('payments.in_person.read')
  listInPerson(): Promise<InPersonPaymentView[]> {
    return this.inPerson.list();
  }

  @Post('in-person-payments/:id/record')
  @HttpCode(200)
  @RequirePermission('payments.in_person.record')
  recordInPerson(@IdParam('id') id: number, @Body() dto: RecordInPersonDto, @Req() req: AuthedRequest): Promise<PaymentView> {
    return this.inPerson.record(userOf(req), id, dto);
  }

  @Delete('in-person-payments/:id')
  @HttpCode(204)
  @RequirePermission('payments.in_person.remove')
  removeInPerson(@IdParam('id') id: number, @Req() req: AuthedRequest): Promise<void> {
    return this.inPerson.remove(userOf(req), id);
  }

  @Get('manual-transactions')
  @RequirePermission('payments.manual.read')
  listManual(): Promise<ManualTransactionView[]> {
    return this.manual.list();
  }

  @Get('manual-transactions/:id')
  @RequirePermission('payments.manual.read')
  showManual(@IdParam('id') id: number): Promise<ManualTransactionView> {
    return this.manual.get(id);
  }

  @Post('manual-transactions')
  @RequirePermission('payments.manual.create')
  createManual(@Body() dto: CreateManualTransactionDto, @Req() req: AuthedRequest): Promise<ManualTransactionView> {
    return this.manual.create(userOf(req), dto);
  }

  @Get('reports/payments-by-date')
  @RequirePermission('reports.payments.view')
  paymentsByDate(@Query('date') date: string): Promise<InPersonPaymentView[]> {
    return this.reports.paymentsByDate(date);
  }

  @Get('reports/charges-collected')
  @RequirePermission('reports.payments.view')
  chargesCollected(@IdQuery('schoolYearId') schoolYearId: number): Promise<ChargesCollectedView> {
    return this.reports.chargesCollected(schoolYearId);
  }
}
