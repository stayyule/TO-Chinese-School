import { Module } from '@nestjs/common';
import { EnrollmentModule } from '../enrollment/enrollment.module';
import { FeesModule } from '../fees/fees.module';
import { SchoolYearModule } from '../school-year/school-year.module';
import { AccountingController } from './accounting.controller';
import { CheckoutService } from './checkout.service';
import { IdempotencyService } from './idempotency.service';
import { FakeGateway } from './gateway/fake-gateway';
import { PaymentGateway } from './gateway/payment-gateway';
import { InPersonService } from './in-person.service';
import { ManualTransactionsService } from './manual-transactions.service';
import { PaymentReportsService } from './payment-reports.service';
import { ElectivePaymentService } from './elective-payment.service';
import { PayService } from './pay.service';
import { PaymentSettlementService } from './payment-settlement.service';
import { ReconcileService } from './reconcile.service';
import { RegistrationController } from './registration.controller';
import { RegistrationInfoService } from './registration-info.service';
import { RegistrationOptionsService } from './registration-options.service';

/** Registration checkout, online payment (fake gateway for now), in-person payments, manual transactions and payment reports. */
@Module({
  imports: [FeesModule, EnrollmentModule, SchoolYearModule],
  controllers: [RegistrationController, AccountingController],
  providers: [
    RegistrationOptionsService,
    RegistrationInfoService,
    CheckoutService,
    IdempotencyService,
    PayService,
    ElectivePaymentService,
    InPersonService,
    ManualTransactionsService,
    PaymentReportsService,
    PaymentSettlementService,
    ReconcileService,
    {
      provide: PaymentGateway,
      useFactory: (): PaymentGateway => {
        const mode = process.env.PAYMENT_GATEWAY ?? 'fake';
        if (mode !== 'fake') throw new Error(`PAYMENT_GATEWAY=${mode} is not available yet; only "fake" exists until Authorize.net credentials are provided`);
        return new FakeGateway();
      },
    },
  ],
  exports: [RegistrationOptionsService, CheckoutService, IdempotencyService, PaymentGateway, PaymentSettlementService, ReconcileService],
})
export class PaymentsModule {}
