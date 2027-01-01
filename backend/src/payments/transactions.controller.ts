import { Controller, Get, Req } from '@nestjs/common';
import { RequirePermission } from '../access/permission.decorators';
import type { AuthedRequest } from '../auth/session.guard';
import { IdParam } from '../common/id.pipe';
import type { InPersonPaymentView } from './in-person.service';
import type { ManualTransactionView } from './manual-transactions.service';
import { TransactionsService, type PersonTransactionsView } from './transactions.service';

/** Reading past payments: by the office for a student, and by a parent for what they paid. */
@Controller()
export class TransactionsController {
  constructor(private readonly transactions: TransactionsService) {}

  @Get('people/:personId/transactions')
  @RequirePermission('people.transactions.read')
  forPerson(@IdParam('personId') personId: number): Promise<PersonTransactionsView> {
    return this.transactions.forStudent(personId);
  }

  @Get('accounting/registration-payments/:id')
  @RequirePermission('payments.detail.read')
  payment(@IdParam('id') id: number): Promise<InPersonPaymentView> {
    return this.transactions.payment(id);
  }

  @Get('registration/manual-transactions')
  @RequirePermission('registration.self.checkout')
  mine(@Req() req: AuthedRequest): Promise<ManualTransactionView[]> {
    return this.transactions.paidBy(req.user?.personId ?? null);
  }

  @Get('registration/manual-transactions/:id')
  @RequirePermission('registration.self.checkout')
  myOne(@IdParam('id') id: number, @Req() req: AuthedRequest): Promise<ManualTransactionView> {
    return this.transactions.paidByOne(req.user?.personId ?? null, id);
  }
}
