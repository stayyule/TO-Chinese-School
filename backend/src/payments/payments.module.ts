import { Module } from '@nestjs/common';
import { EnrollmentModule } from '../enrollment/enrollment.module';
import { FeesModule } from '../fees/fees.module';
import { SchoolYearModule } from '../school-year/school-year.module';
import { AccountingController } from './accounting.controller';
import { CheckoutService } from './checkout.service';
import { IdempotencyService } from './idempotency.service';
import { createGateway } from './gateway/create-gateway';
import { PaymentGateway } from './gateway/payment-gateway';
import { InPersonService } from './in-person.service';
import { ManualTransactionsService } from './manual-transactions.service';
import { PaymentReportsService } from './payment-reports.service';
import { ElectivePaymentService } from './elective-payment.service';
import { PayService } from './pay.service';
import { TransactionsController } from './transactions.controller';
import { TransactionsService } from './transactions.service';
import { PaymentSettlementService } from './payment-settlement.service';
import { ReconcileService } from './reconcile.service';
import { RegistrationController } from './registration.controller';
import { RegistrationInfoService } from './registration-info.service';
import { RegistrationOptionsService } from './registration-options.service';

/** Registration checkout, online payment (fake gateway for now), in-person payments, manual transactions and payment reports. */
@Module({
  imports: [FeesModule, EnrollmentModule, SchoolYearModule],
  controllers: [TransactionsController, RegistrationController, AccountingController],
  providers: [
    RegistrationOptionsService,
    RegistrationInfoService,
    CheckoutService,
    IdempotencyService,
    PayService,
    TransactionsService,
    ElectivePaymentService,
    InPersonService,
    ManualTransactionsService,
    PaymentReportsService,
    PaymentSettlementService,
    ReconcileService,
    {
      provide: PaymentGateway,
      useFactory: (): PaymentGateway => createGateway(process.env),
    },
  ],
  exports: [RegistrationOptionsService, CheckoutService, IdempotencyService, PaymentGateway, PaymentSettlementService, ReconcileService],
})
export class PaymentsModule {}
