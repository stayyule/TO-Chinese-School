import { Module } from '@nestjs/common';
import { FeesModule } from '../fees/fees.module';
import { CheckoutService } from './checkout.service';
import { IdempotencyService } from './idempotency.service';
import { FakeGateway } from './gateway/fake-gateway';
import { PaymentGateway } from './gateway/payment-gateway';
import { ElectivePaymentService } from './elective-payment.service';
import { PayService } from './pay.service';
import { PaymentSettlementService } from './payment-settlement.service';
import { NoopPostPaymentService, PostPaymentService } from './post-payment';
import { ReconcileService } from './reconcile.service';
import { RegistrationController } from './registration.controller';
import { RegistrationOptionsService } from './registration-options.service';

/** Registration checkout, online payment (fake gateway for now), in-person payments, manual transactions and payment reports. */
@Module({
  imports: [FeesModule],
  controllers: [RegistrationController],
  providers: [
    RegistrationOptionsService,
    CheckoutService,
    IdempotencyService,
    PayService,
    ElectivePaymentService,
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
    { provide: PostPaymentService, useClass: NoopPostPaymentService },
  ],
  exports: [RegistrationOptionsService, CheckoutService, IdempotencyService, PaymentGateway, PaymentSettlementService, ReconcileService, PostPaymentService],
})
export class PaymentsModule {}
