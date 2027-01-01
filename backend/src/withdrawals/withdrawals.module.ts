import { Module } from '@nestjs/common';
import { OutboxModule } from '../mail/outbox.module';
import { SchoolYearModule } from '../school-year/school-year.module';
import { WithdrawalApprovalService } from './withdrawal-approval.service';
import { WithdrawalOfficeController, WithdrawalSelfController } from './withdrawal.controller';
import { WithdrawalRequestService } from './withdrawal-request.service';

/** Withdrawal requests and refunds. Refunds are paid by check outside the system; nothing here calls the gateway. */
@Module({
  imports: [OutboxModule, SchoolYearModule],
  controllers: [WithdrawalSelfController, WithdrawalOfficeController],
  providers: [WithdrawalRequestService, WithdrawalApprovalService],
})
export class WithdrawalsModule {}
