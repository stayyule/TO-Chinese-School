import { Module } from '@nestjs/common';
import { OutboxModule } from '../mail/outbox.module';
import { PostPaymentService } from '../payments/post-payment';
import { AssignmentService } from './assignment.service';
import { EnrollmentPostPaymentService } from './post-payment.service';

/** Class assignment (after payment, by an officer, and automatic) and the registered flag. */
@Module({
  imports: [OutboxModule],
  providers: [AssignmentService, EnrollmentPostPaymentService, { provide: PostPaymentService, useExisting: EnrollmentPostPaymentService }],
  exports: [AssignmentService, EnrollmentPostPaymentService, PostPaymentService],
})
export class EnrollmentModule {}
