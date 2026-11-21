import { Body, Controller, Delete, Get, HttpCode, Post, Req } from '@nestjs/common';
import { RequirePermission } from '../access/permission.decorators';
import type { AuthedRequest, AuthUser } from '../auth/session.guard';
import { AppError } from '../common/errors';
import { IdParam } from '../common/id.pipe';
import type { PaymentView } from './dto/views';
import { RecordInPersonDto } from './dto/record-in-person.dto';
import { InPersonService, type InPersonPaymentView } from './in-person.service';

function userOf(req: AuthedRequest): AuthUser {
  if (!req.user) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required'); // PermissionGuard already ensures this
  return req.user;
}

/** Accounting officer routes (old Accounting::* controllers). */
@Controller('accounting')
export class AccountingController {
  constructor(private readonly inPerson: InPersonService) {}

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
}
