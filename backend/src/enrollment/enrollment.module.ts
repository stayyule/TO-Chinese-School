import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module';
import { OutboxModule } from '../mail/outbox.module';
import { PostPaymentService } from '../payments/post-payment';
import { SchoolYearModule } from '../school-year/school-year.module';
import { AssignmentService } from './assignment.service';
import { InstructorAssignmentController } from './instructor-assignment.controller';
import { InstructorAssignmentService } from './instructor-assignment.service';
import { OfficerController } from './officer.controller';
import { OfficerService } from './officer.service';
import { EnrollmentPostPaymentService } from './post-payment.service';

/** Class assignment (after payment, by an officer, and automatic) and the registered flag. */
@Module({
  imports: [OutboxModule, AccessModule, SchoolYearModule],
  controllers: [OfficerController, InstructorAssignmentController],
  providers: [OfficerService, InstructorAssignmentService, AssignmentService, EnrollmentPostPaymentService, { provide: PostPaymentService, useExisting: EnrollmentPostPaymentService }],
  exports: [AssignmentService, EnrollmentPostPaymentService, PostPaymentService],
})
export class EnrollmentModule {}
