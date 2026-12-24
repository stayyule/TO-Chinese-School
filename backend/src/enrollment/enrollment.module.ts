import { Module } from '@nestjs/common';
import { OutboxModule } from '../mail/outbox.module';
import { PostPaymentService } from '../payments/post-payment';
import { AssignmentService } from './assignment.service';
import { OfficerController } from './officer.controller';
import { OfficerService } from './officer.service';
import { EnrollmentPostPaymentService } from './post-payment.service';

/** Class assignment (after payment, by an officer, and automatic) and the registered flag. */
@Module({
  imports: [OutboxModule],
  controllers: [OfficerController],
  providers: [OfficerService, AssignmentService, EnrollmentPostPaymentService, { provide: PostPaymentService, useExisting: EnrollmentPostPaymentService }],
  exports: [AssignmentService, EnrollmentPostPaymentService, PostPaymentService],
})
export class EnrollmentModule {}
