import { Module } from '@nestjs/common';
import { EnrollmentModule } from '../enrollment/enrollment.module';
import { OutboxModule } from '../mail/outbox.module';
import { PaymentsModule } from '../payments/payments.module';
import { BackgroundJobs } from './background-jobs.service';

@Module({ imports: [OutboxModule, PaymentsModule, EnrollmentModule], providers: [BackgroundJobs], exports: [BackgroundJobs] })
export class JobsModule {}
