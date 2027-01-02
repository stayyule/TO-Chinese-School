import { Module } from '@nestjs/common';
import { AccessModule } from './access/access.module';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { ClockModule } from './common/clock.module';
import { CurriculumModule } from './curriculum/curriculum.module';
import { EnrollmentModule } from './enrollment/enrollment.module';
import { FeesModule } from './fees/fees.module';
import { JobsModule } from './jobs/jobs.module';
import { HealthController } from './health.controller';
import { PaymentsModule } from './payments/payments.module';
import { PeopleModule } from './people/people.module';
import { OfficeModule } from './office/office.module';
import { ReportsModule } from './reports/reports.module';
import { DocumentsModule } from './documents/documents.module';
import { InstructionModule } from './instruction/instruction.module';
import { WithdrawalsModule } from './withdrawals/withdrawals.module';
import { SchoolYearModule } from './school-year/school-year.module';
import { PrismaModule } from './prisma/prisma.module';

@Module({ imports: [ClockModule, PrismaModule, AuditModule, AuthModule, AccessModule, PeopleModule, SchoolYearModule, CurriculumModule, FeesModule, EnrollmentModule, PaymentsModule, OfficeModule, InstructionModule, DocumentsModule, ReportsModule, WithdrawalsModule, JobsModule],controllers: [HealthController] })
export class AppModule {}
