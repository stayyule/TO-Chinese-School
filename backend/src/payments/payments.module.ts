import { Module } from '@nestjs/common';
import { FeesModule } from '../fees/fees.module';
import { CheckoutService } from './checkout.service';
import { RegistrationController } from './registration.controller';
import { RegistrationOptionsService } from './registration-options.service';

/** Registration checkout, online payment (fake gateway for now), in-person payments, manual transactions and payment reports. */
@Module({
  imports: [FeesModule],
  controllers: [RegistrationController],
  providers: [RegistrationOptionsService, CheckoutService],
  exports: [RegistrationOptionsService, CheckoutService],
})
export class PaymentsModule {}
